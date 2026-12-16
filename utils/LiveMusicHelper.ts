
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/
import type { PlaybackState, Prompt, InstrumentSet, MusicGenerationMode, PlaybackSnapshot, ChannelKey } from '../types';
import { decode } from './audio';
import type { NoDetail } from './events';
import { uiSounds } from './UISounds';
import { StereoStage } from './StereoStage';
import { SafetyLimiter } from './SafetyLimiter';
import { channelsOf, encodeMp3InWorker, encodeWav, planExport, type ExportFormat } from './AudioExport';
import { takeSongTicket } from './UserQuota';
import { moodPhrase } from '../constants/moods';
import { applyArrangingHabits, formForLength, type Formation, type PerformancePlanStage } from '../music/songForm';
import { GENRE_SONG_BRIEF, VOICE_PERSONAS, describeVoice, fidelityLines, isVocalInstrument, pickOne, stripInstrumentClauses } from '../music/vocabulary';
import { djKnobBias, getDjKnobLimit, type DjPersonality } from '../music/djRules';
import { clampChannelWeight, stageChannelWeight } from '../constants/channelWeights';

// Lyria guidance ranges from 0 to 6 (higher = follows the prompts more strictly, but transitions get abrupt).
// The Guidance knob is the single truth: guidance = knob value x 3 (knob 0..2 = guidance 0..6), so an unset knob means 0.
// While the DJ conducts it turns that knob itself (up to 6 for solos and duets), so the knob always shows the real value.
const LYRIA_GUIDANCE_MAX = 6;
// With the mixer channels locked the DJ keeps guidance at least this high (Lyria default is 4.0)
const LOCKED_GUIDANCE_MIN = 5.2;
const isGuidanceKnob = (p: { text: string }) => p.text.trim().toLowerCase() === 'guidance';
// Solo sections are the exception to the genre knob maximums: the DJ may go past them when it calls for it.
const isGenreOverrideStage = (type?: string, formation?: string) => type === 'solo' || formation === 'solo';
// When the user touches a knob the DJ leaves it alone for this long before it may turn it again.
const USER_KNOB_HOLD_MS = 30000;
// Knob pairs that pull the music in opposite directions — the DJ never engages both at once.
const CONFLICTING_KNOBS: [string, string][] = [
    ['Density', 'Space'], ['Attack', 'Glide'], ['Staccato', 'Glide'],
    ['Brightness', 'Atmosphere'], ['Density', 'Atmosphere']
];
const MELODIC_CHANNELS: ChannelKey[] = ['lead', 'alto', 'harmonic'];
// Channel weights (0..1 slider scale) per formation: the featured voice leads, the rest support.
const FORMATION_SUPPORT_WEIGHT: Record<Formation, number> = { solo: 0, duet: 0.9, trio: 0.8, quartet: 0.75, full: 0.7 };
// Guidance floor for DJ arrangement targets.
const GUIDANCE_FLOOR = 4.0;
const VOICE_GUIDANCE_FLOOR = 4.5;
// A full Lyria 3.5 song takes a while to render (all modes render through api/song.ts).
const SONG_RENDER_TIMEOUT_MS = 300000;

// What each knob asks Lyria for. A bare word like "Groove" is vague to the model; these describe playing
// qualities only, never instruments, so a knob cannot pull extra instruments into a solo or duet.
// {genre} and {style} are filled in at send time. Knobs renamed by the user are sent as typed.
const KNOB_PHRASES: Record<string, string> = {
    // Guidance, Density, Brightness and Variation are real Lyria config values (guidance, density, brightness, topK), not prompts.
    'guidance':      'closely following the described {genre} style and instrumentation',
    'density':       'busy, note-dense playing',
    'dynamics':      'wide dynamic range, soft to loud',
    'groove':        'tight groove, steady pulse',
    'attack':        'sharp percussive attacks',
    'staccato':      'short staccato articulation',
    'brightness':    'bright, sparkling tone',
    'complexity':    'intricate melodies, rich harmony',
    'ornamentation': 'ornamented melodies, trills',
    'variation':     'evolving variations',
    'glide':         'smooth legato, slides',
    'presence':      'intimate, close-miked sound',
    'space':         'spacious, natural reverb',
    'organic':       'organic, human feel',
    'texture':       'rich textures',
    'width':         'wide stereo image',
    'atmosphere':    'atmospheric, ethereal',
    'authenticity':  'authentic {style}, traditional {genre}'
};
interface RecordingSegment {
    startTime: number;
    duration: number;
    buffer: AudioBuffer;
}

export interface SentPrompt { text: string; weight: number }

/** What the main bar tells the engine (each field only when it changes) */
export interface GlobalSettings { genre?: string; style?: string; key?: string; mode?: 'Natural' | 'Minor'; bpm?: number; meter?: string }

/** A Lyria 3.5 interaction as /api/song returns it: the audio and text may sit in steps, outputs or output_audio */
interface SongContentBlock { type?: string; data?: string; mime_type?: string; mimeType?: string; text?: string }
interface SongInteraction {
  steps?: { type?: string; content?: SongContentBlock[] }[];
  outputs?: SongContentBlock[];
  output_audio?: SongContentBlock;
  output_text?: string;
}

export interface LiveMusicHelperEvents {
  'playback-state-changed': PlaybackState;
  'loop-changed-internal': boolean;
  'mode-changed-internal': MusicGenerationMode;
  'handshake-result': boolean;
  /** The vocal direction being sung, null when it ends */
  'vocal-signal-received': string | null;
  'seed-changed': { seed: number | null; locked: boolean };
  'conductor-knobs-update': Map<string, Prompt>;
  'conductor-anticipation': { msg: string };
  'conductor-stage-changed': { name: string; isAi: boolean; type?: string; index?: number };
  'conductor-instruments-update': InstrumentSet;
  'recording-cleared': NoDetail;
  'song-render-started': { prompt: string };
  'song-render-progress': { seconds: number };
  'song-rendered': { duration: number; lyrics: string; prompt: string };
  'song-render-failed': { reason: string; blocked: boolean };
}

export class LiveMusicHelper extends EventTarget {
  /** The events it sends (a type only: see utils/events.ts) */
  declare readonly __events?: LiveMusicHelperEvents;
  public bufferTime = 3.0; // Large buffer: red cursor runs ahead, green starts after buffer fills
  public readonly audioContext: AudioContext;
  private rawGain: GainNode;
  private masterGain: GainNode;
  private recordingDestination: MediaStreamAudioDestinationNode;
  /** Mono / stereo and stereo width, between the raw mix and both the speakers and the recording */
  public readonly stereo: StereoStage;
  public playbackState: PlaybackState = 'stopped';
  private prompts: Map<string, Prompt>;
  private bpm = 120; private key = 'C Major';
  public genre = 'Jazz'; public style = 'Acid Jazz'; private meter = '4/4';
  private mood = 'None';
  public generationMode: MusicGenerationMode = 'DIVERSITY';
  public instruments: InstrumentSet = {
    lead: { instrument: 'Piano', active: true, weight: 1.0, visible: true },
    alto: { instrument: 'Alto Saxophone', active: true, weight: 1.0, visible: true },
    harmonic: { instrument: 'Strings', active: true, weight: 1.0, visible: true },
    bass: { instrument: 'Bass Guitar', active: true, weight: 1.0, visible: true },
    rhythm: { instrument: 'Drum Kit', active: true, weight: 1.0, visible: true }
  };
  public conductorMode = false;
  private soloMuted = false;
  private evolutionValue = 0; 
  private conductorTimer: number | null = null;
  private currentPlan: PerformancePlanStage[] = [];
  private currentPlanIdx = 0;
  private userInteractionCooldowns = new Map<string, number>();
  private djPersonality: DjPersonality | null = null;
  private lyricBlocks: { label: string; lines: string }[] = [];
  private lyricsPrompt = '';
  /** The lyrics as written in the Voice dialog (typed or generated). */
  public lyricsText = '';
  /** How strongly the voices sing (0 soft .. 1 powerful). */
  public voiceIntensity = 0.7;
  /** Lyria temperature: 0.0 to 3.0, default 1.1. Set from the DJ dialog. */
  private temperature = 1.1;
  public setTemperature(value: number) { this.temperature = Math.round(Math.max(0, Math.min(3, value)) * 10) / 10; }
  private static readonly STAGE_GUIDANCE: Record<string, number> = {
      intro: 3.5, outro: 3.5, breakdown: 4.0, build: 4.5, verse: 4.5, main: 4.5, groove: 4.5, percussion: 4.5,
      chorus: 5.0, climax: 5.0, solo: 5.6, duet: 5.6, trio: 5.3
  };
  /** Where the DJ wants guidance for the current section: tight formations (solo, duet) need the model to obey strictly. */
  private djGuidanceTarget(): number {
      const stage = this.currentPlan?.[this.currentPlanIdx];
      let g = LiveMusicHelper.STAGE_GUIDANCE[stage?.type || 'main'] ?? 4.5;
      if (stage && (stage.formation === 'solo' || stage.formation === 'duet')) g = Math.max(g, 5.6);
      if (this.currentVocalSignal) g += 0.4;
      // The genre profile has the last word: guidance (knob x 3) stays inside the genre's Guidance range,
      // except in solo sections where the DJ may override the genre maximum
      const range = this.genreProfile()['Guidance'];
      if (range) g = Math.max(range[0] * 3, isGenreOverrideStage(stage?.type, stage?.formation) ? g : Math.min(range[1] * 3, g));
      // Locked instruments: the model must stick to the selected instruments, so the DJ raises guidance above the
      // genre range (+0.8, at least 5.2). Kept under the Lyria maximum of 6 so section changes do not get too abrupt.
      if (this.instrumentsLocked) g = Math.max(g + 0.8, LOCKED_GUIDANCE_MIN);
      return Math.min(LYRIA_GUIDANCE_MAX, g);
  }
  private genreProfile(): Record<string, [number, number, number]> {
      return LiveMusicHelper.GENRE_KNOB_PROFILES[this.genre] || LiveMusicHelper.GENRE_KNOB_PROFILES['Pop'];
  }
  /** The guidance the app wants right now (the applied one is reported by 'config-applied'). */
  public get intendedGuidance(): number { return this.effectiveGuidance(); }
  /**
   * Guidance sent to Lyria: the Guidance knob (weight x 3), but never under a floor. With guidance near 0 Lyria
   * ignores the prompts, so genre, style and instruments are lost. Floor: 4 (Lyria default), 4.5 with voices on stage,
   * 5.2 with the channels locked.
   */
  private effectiveGuidance(): number {
      let g = 0;
      for (const p of this.prompts.values()) if (isGuidanceKnob(p)) g = p.weight * 3;
      const floor = this.instrumentsLocked ? LOCKED_GUIDANCE_MIN : this.voiceMode && this.isVocalInstrumentActive() ? VOICE_GUIDANCE_FLOOR : GUIDANCE_FLOOR;
      const wanted = Math.max(floor, Math.min(LYRIA_GUIDANCE_MAX, g));
      return Math.round(wanted * 10) / 10;
  }
  private voiceIntensityPhrase(): string {
      const v = this.voiceIntensity;
      return v < 0.35 ? 'soft, intimate, hushed' : v < 0.65 ? 'warm, moderate volume' : v < 0.85 ? 'strong, expressive' : 'powerful, soaring, full-voiced';
  }
  /** The compact vocal prompt (language + opening line, or vowels) sent to Lyria. */
  public get vocalPrompt() { return this.lyricsPrompt; }
  public lyricsLanguage = 'English';
  public lyricsVowelsOnly = false;
  
  private segments: RecordingSegment[] = [];
  public recordedAudioBlob: Blob | null = null; 
  public automationLog: PlaybackSnapshot[] = [];
  
  public maxDurationMinutes: number = 3; 
  
  public elapsedSeconds = 0;
  private playbackStartTime = 0;
  private timeTrackingFrame: number | null = null;
  private loopWaitTimer: number | null = null;

  private lastStateBeforePause: PlaybackState = 'stopped';
  private activeSources = new Set<AudioBufferSourceNode>();
  public isLooping = false; public isRewinding = false; private rewindFrame: number | null = null;

  public fadeIn = 5.0;
  public fadeOut = 10.0;
  private userVolume = 0.8;

  private currentVocalSignal: string | null = null;
  private vocalSignalTimer: number | null = null;
  private conductorActivationTime = 0;

  public isLiraMode = false;

  /** The solo voices (Soprano, Alto, Tenor, Baritone) chosen in the Voice dialog. Each new cast gets new random singers. */
  private voiceCast: { solos: string[] } = { solos: [] };
  private voicePersonas = new Map<string, string>();
  public setVoiceCast(solos: string[]) {
      this.voiceCast = { solos: [...solos] };
      this.voicePersonas.clear();
  }
  /** The singers the prompts describe right now (for the prompt panel). */
  public get voiceDescriptions(): string[] { return [...this.voicePersonas.values()]; }

  /** The artistic voice Lyria is asked for on a voice channel, chosen once at random and kept for the song. */
  private voicePrompt(instrument: string): string {
      const cached = this.voicePersonas.get(instrument);
      if (cached) return cached;
      const n = instrument.toLowerCase();
      const solos = this.voiceCast.solos;
      const persona = (voice: string) => pickOne(VOICE_PERSONAS[voice] || VOICE_PERSONAS.Alto);
      let text: string;
      if (n.includes('rapper') || n.includes('mc ')) text = persona('Rap');
      else if (n.includes('quartet')) {
          const parts = (solos.length >= 3 ? solos : ['Soprano', 'Alto', 'Tenor', 'Baritone']).map(v => v.toLowerCase());
          text = `vocal quartet singing in close harmony, ${parts.join(', ')}`;
      } else if (n.includes('duet')) {
          const pair = n.includes('child') ? ['Girl', 'Boy']
              : n.includes('female') ? ['Soprano', 'Alto']
              : n.includes('male') ? ['Tenor', 'Baritone']
              : solos.length >= 2 ? solos.slice(0, 2) : [pickOne(['Soprano', 'Alto']), pickOne(['Tenor', 'Baritone'])];
          text = `vocal duet, ${pair.map(v => persona(v).replace(' lead vocal', '')).join(' and ')}, harmonies`;
      } else if (/choir|chant|cappella|ensemble|coral/.test(n)) text = describeVoice(instrument);
      else if (n.includes('child')) text = persona(pickOne(['Girl', 'Boy']));
      else if (n.includes('girl')) text = persona('Girl');
      else if (n.includes('boy')) text = persona('Boy');
      else if (n.includes('female') || n.includes('soprano')) text = persona(solos[0] === 'Alto' ? 'Alto' : pickOne(['Soprano', 'Alto']));
      else if (n.includes('male') || n.includes('tenor')) text = persona(solos[0] === 'Baritone' ? 'Baritone' : pickOne(['Tenor', 'Baritone']));
      else text = persona(solos[0] || pickOne(['Soprano', 'Alto', 'Tenor', 'Baritone']));
      this.voicePersonas.set(instrument, text);
      return text;
  }
  public toolbarLocks = {
      genre: false,
      style: false,
      tempo: false,
      key: false,
      mood: false,
      channels: false,
      manifest: false
  };

  // Track the current phase message for recording
  private currentStatusMessage: string = '';
  private lastAppliedStatusMessage: string = '';

  constructor() {
    super(); this.prompts = new Map();
    this.audioContext = new AudioContext({ sampleRate: 48000 });
    
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && this.audioContext.state === 'suspended') {
            this.audioContext.resume();
        }
    });
    this.rawGain = this.audioContext.createGain(); this.masterGain = this.audioContext.createGain(); 
    this.masterGain.gain.value = this.userVolume;
    this.recordingDestination = this.audioContext.createMediaStreamDestination();
    // raw mix -> stereo stage -> safety limiter -> recording (before the volume) and master volume -> speakers
    this.stereo = new StereoStage(this.audioContext);
    const limiter = new SafetyLimiter(this.audioContext);
    this.rawGain.connect(this.stereo.input);
    this.stereo.output.connect(limiter.input);
    limiter.output.connect(this.recordingDestination); limiter.output.connect(this.masterGain);
    this.masterGain.connect(this.audioContext.destination);
  }

  public get masterDestination() { return this._masterDestination; }
  private _masterDestination: AudioNode | null = null;
  public set masterDestination(node: AudioNode | null) {
    // Disconnect everything from masterGain first
    try { this.masterGain.disconnect(); } catch(e) {}
    
    this._masterDestination = node; 
    if (node) { 
        this.masterGain.connect(node); 
    } else {
        this.masterGain.connect(this.audioContext.destination);
    }
  }

  public setVolume(value: number) { 
    this.userVolume = value; 
    if (this.playbackState !== 'playing' && this.playbackState !== 'recording' && this.playbackState !== 'warmup' && this.playbackState !== 'preparing' && this.playbackState !== 'rewinding') {
      this.masterGain.gain.setTargetAtTime(value, this.audioContext.currentTime, 0.05); 
    }
  }

  private updateGainWithFades() {
      if (this.playbackState !== 'playing' && this.playbackState !== 'recording' && this.playbackState !== 'warmup' && this.playbackState !== 'preparing' && this.playbackState !== 'rewinding') {
          return;
      }
      
      if (this.playbackState === 'warmup' || this.playbackState === 'preparing') {
          this.masterGain.gain.setTargetAtTime(0, this.audioContext.currentTime, 0.05);
          return;
      }

      const totalDuration = this.maxDurationMinutes * 60;
      let fadeFactor = 1.0;

      if (this.elapsedSeconds >= totalDuration) {
          fadeFactor = 0;
      } else if (this.elapsedSeconds < this.fadeIn && this.fadeIn > 0) {
          fadeFactor = this.elapsedSeconds / this.fadeIn;
      } else if (this.elapsedSeconds > (totalDuration - this.fadeOut) && this.fadeOut > 0) {
          fadeFactor = (totalDuration - this.elapsedSeconds) / this.fadeOut;
      }

      fadeFactor = Math.max(0, Math.min(1, fadeFactor));
      this.masterGain.gain.setTargetAtTime(this.userVolume * fadeFactor, this.audioContext.currentTime, 0.02);
  }

  public setMaxDuration(minutes: number) { this.maxDurationMinutes = minutes; }
  
  public setLoop(loop: boolean) { 
    this.isLooping = loop; 
    this.dispatchEvent(new CustomEvent('loop-changed-internal', { detail: loop }));
    if (loop && this.segments.length > 0) {
        this.playRecording(0);
    }
  }

  public setFades(fadeIn: number, fadeOut: number) { this.fadeIn = fadeIn; this.fadeOut = fadeOut; }
  public setMood(mood: string) { this.mood = mood; }
  public setEvolution(val: number) { this.evolutionValue = val; }
  public setGenerationMode(mode: MusicGenerationMode) { 
      let effectiveMode = mode;
      // Removed restriction: Allowing VOCALIZATION mode regardless of current instrument state
      this.generationMode = effectiveMode;
      this.dispatchEvent(new CustomEvent('mode-changed-internal', { detail: effectiveMode }));
      // Rebuild the instrument instruction: voices are named in it only while the voice master mode is on
      this.setInstruments(this.instruments);
  }
  
  public setToolbarLocks(locks: Partial<typeof this.toolbarLocks>) {
      this.toolbarLocks = { ...this.toolbarLocks, ...locks };
  }

  public setConductorMode(active: boolean) {
      this.conductorMode = active;
      if (active) {
          this.conductorActivationTime = Date.now();
          const isLive = this.playbackState === 'recording' || this.playbackState === 'warmup' || this.playbackState === 'preparing' || this.playbackState === 'loading';
          const isPlaying = this.playbackState === 'playing';
          
          // The DJ plans the whole song up front
          this.generatePerformancePlan();

          if (isLive || isPlaying) {
              this.startConductor();
              // Force an immediate update
              this.updateConductor();
          }
          this.dispatchEvent(new CustomEvent('handshake-result', { detail: true }));
      } else {
          this.stopConductor();
      }
  }

  public setGlobalSettings(settings: GlobalSettings) {
    if (settings.bpm !== undefined) this.bpm = settings.bpm;
    if (settings.key !== undefined) this.key = settings.key;
    let knobsStale = false;
    if (settings.genre !== undefined) {
        knobsStale = settings.genre !== this.genre;
        this.genre = settings.genre;
    }
    if (settings.style !== undefined) {
        knobsStale = knobsStale || settings.style !== this.style;
        this.style = settings.style;
    }
    // Stage knob targets were baked for the old genre / style: rebuild them so the DJ steers the knobs by the new ones
    if (knobsStale && this.currentPlan?.length) {
        this.currentPlan.forEach(s => { if (s.type) s.targets = this.getKnobTargetsForStage(s.type); });
        if (this.conductorMode) this.updateConductor();
    }
    if (settings.meter !== undefined) this.meter = settings.meter;
  }

  public setInstruments(channels: InstrumentSet) {
      this.instruments = channels;
  }

  /** Regional genres sing in their own tradition. */
  private regionalVocalStyle(): string | null {
      const g = this.genre.toLowerCase();
      if (g.includes('indian')) return 'Hindustani vocal style';
      if (g.includes('irish') || g.includes('celtic')) return 'traditional Irish folk vocal style';
      if (g.includes('spanish') || g.includes('flamenco')) return 'flamenco vocal style';
      if (g.includes('romanian')) return 'Romanian folk vocal style';
      if (g.includes('european')) return 'European folk vocal style';
      return null;
  }

  /** Channels locked in the mixer: only the selected instruments may play, nothing else in the background or in solos. */
  private instrumentsLocked = false;
  public setInstrumentsLocked(locked: boolean) {
      if (this.instrumentsLocked === locked) return;
      this.instrumentsLocked = locked;
      this.setInstruments(this.instruments);
  }

  /** The genre colour the dice picked for the genre on the main bar; goes first in the special instruction. */
  private genreReference: string | null = null;
  public setGenreReference(text: string | null) {
      this.genreReference = text;
      this.setInstruments(this.instruments);
  }
  
  /** Store the lyrics from the Voice dialog (real words only, or open vowels). */
  public setLyrics(text: string, language?: string, vowelsOnly = false) {
      this.lyricsText = text;
      if (language) this.lyricsLanguage = language;
      this.lyricsVowelsOnly = vowelsOnly;
      this.lyricBlocks = [];
      let label = 'verse'; let lines: string[] = [];
      const flush = () => { if (lines.length) this.lyricBlocks.push({ label, lines: lines.join(' / ') }); lines = []; };
      text.split('\n').map(l => l.trim()).filter(Boolean).forEach(l => {
          const header = l.match(/^\[(.+)\]$/);
          if (header) { flush(); label = header[1].toLowerCase(); }
          else lines.push(l);
      });
      flush();
      // Lyria cannot follow lyrics line by line, so only the essentials are handed over once, at the start:
      // the language plus the opening lines, and lets Lyria shape the singing itself.
      const opening = (this.lyricBlocks.find(b => /chorus|hook|refrain/.test(b.label)) ?? this.lyricBlocks[0])?.lines ?? '';
      // Lyria RealTime cannot sing given words: quoted lyric lines only come out as garbled syllables (noise),
      // so the prompt carries the language and the singing style, never the words themselves.
      this.lyricsPrompt = vowelsOnly || !opening
          ? 'wordless vocalise, ah and ooh'
          : `sung in ${this.lyricsLanguage}, verse and chorus song structure`;
  }

  public setDjPersonality(personality: DjPersonality | null) { this.djPersonality = personality; }
  public get djPersonalityChannels() { return this.djPersonality?.channels; }
  public get djPersonalityInfo() { return this.djPersonality; }

  public notifyUserInteraction(id: string) {
      this.userInteractionCooldowns.set(id, Date.now()); 
  }

  /** The voice master mode: only in VOCALIZATION mode are voices, lyrics and vocal directions sent to Lyria. */
  private get voiceMode() { return this.generationMode === 'VOCALIZATION'; }

  public sendVocalSignal(signal: string, durationMs: number = 5000) {
    // Voice master mode (VOCALIZATION) off: no voice instruction goes to Lyria, whatever the voice dialog says
    if (!this.voiceMode) return;

    this.currentVocalSignal = signal;
    this.dispatchEvent(new CustomEvent('vocal-signal-received', { detail: this.currentVocalSignal }));
    
    if (this.vocalSignalTimer) clearTimeout(this.vocalSignalTimer);
    this.vocalSignalTimer = window.setTimeout(() => {
        this.currentVocalSignal = null;
        this.dispatchEvent(new CustomEvent('vocal-signal-received', { detail: null }));
    }, durationMs);
  }

  private currentSeed: number | null = null;
  private seedLocked = false;
  /** Lock the seed so the next recordings repeat the same take (same prompts + same seed = a similar performance). */
  public setSeedLock(locked: boolean) {
      this.seedLocked = locked;
      if (locked && this.currentSeed === null) this.currentSeed = Math.floor(Math.random() * 2147483647);
      this.dispatchEvent(new CustomEvent('seed-changed', { detail: { seed: this.currentSeed, locked: this.seedLocked } }));
  }

  private barSeconds(): number {
      const [num, den] = this.meter.split('/').map(n => parseInt(n, 10));
      const quarters = (num > 0 && den > 0 ? num : 4) * (4 / (num > 0 && den > 0 ? den : 4));
      return quarters * 60 / Math.max(40, this.bpm);
  }

  /** Channels that play right now (voices only in the voice master mode, minus muted solo voices or choir). */
  private playingChannelKeys(): ChannelKey[] {
      return (['lead', 'alto', 'harmonic', 'bass', 'rhythm'] as const).filter((k) => {
          const ch = this.instruments[k];
          if (!ch.active || ch.visible === false || ch.weight <= 0.05 || !ch.instrument) return false;
          if (!isVocalInstrument(ch.instrument)) return true;
          if (!this.voiceMode) return false;
          return ch.instrument.toLowerCase().includes('choir') || !this.soloMuted;
      });
  }

  private knobPhrase(knobText: string): string {
      const key = knobText.trim().toLowerCase();
      // Locked instruments: "traditional {genre}" pulls in the genre's typical instruments, so ask for the playing style only
      if (key === 'authenticity' && this.instrumentsLocked) return `authentic ${this.style} phrasing`;
      const phrase = KNOB_PHRASES[key];
      if (!phrase) return knobText;
      return phrase.replace('{genre}', this.genre).replace('{style}', this.style);
  }

  public toggleSolo(active: boolean) { this.soloMuted = !active; }

  public isVocalInstrumentActive(): boolean {
      return Object.values(this.instruments).some(ch => {
          if (!ch.active || ch.visible === false || !ch.instrument) return false;
          
          const inst = ch.instrument.toLowerCase();
          const isChoir = inst.includes('choir');
          
          if (!isChoir && this.soloMuted && isVocalInstrument(inst)) return false; // Simple heuristic for solo
          
          return isVocalInstrument(ch.instrument);
      });
  }

  /**
   * Dice roll: instead of clearing the knobs, set them to what the genre and style on the main bar call for.
   * Guidance and the real Lyria config knobs (Density, Brightness, Variation) get the genre default; the genre's
   * signature knobs (same choice the DJ makes for a "main" section) get their genre value; the rest sit at the
   * minimum position (0: first light off).
   */
  public applyGenreKnobs() {
      const profile = this.genreProfile();
      const styleAdj = LiveMusicHelper.STYLE_KNOB_ADJUST[this.style] || {};
      const clamp = (v: number) => Math.max(0, Math.min(2, v));
      const target = new Map<string, number>();
      for (const knob of ['Guidance', 'Density', 'Brightness', 'Variation']) {
          const def = profile[knob]?.[2];
          if (def !== undefined) target.set(knob, clamp(def + (styleAdj[knob] || 0) + djKnobBias(this.djPersonality, knob)));
      }
      this.getKnobTargetsForStage('main').forEach(t => target.set(t.parameterName, clamp(t.targetValue)));
      this.prompts.forEach(p => {
          const w = target.get(p.text) ?? 0;
          p.weight = w;
          p.volume = w / 2;
      });
      this.dispatchEvent(new CustomEvent('conductor-knobs-update', { detail: this.prompts }));
  }

  private getNarrativeStructure(genre: string): { name: string, type: string, durationPct: number }[] {
      const templates: { name: string, type: string, durationPct: number }[][] = [];
      
      const isClassical = ['Classic', 'Cinematic', 'Spiritual', 'Victorian', 'Renascentist', 'Ambient', 'Oriental', 'Marching'].includes(genre);
      const isJazz = ['Jazz', 'Blues'].includes(genre);
      const isWestern = ['Western', 'Hawaiian'].includes(genre);
      
      // --- Classical / Traditional / Cinematic / Marching ---
      if (isClassical) {
          if (genre === 'Marching') {
               // 1. Parade Approach (Drum Intro)
               templates.push([
                   { name: "Percussion Roll-off", type: 'percussion', durationPct: 0.15 },
                   { name: "Woodwinds/High Brass", type: 'duet', durationPct: 0.2 },
                   { name: "Full Band Inspection", type: 'climax', durationPct: 0.3 },
                   { name: "Drum Break", type: 'percussion', durationPct: 0.15 },
                   { name: "Final Pass", type: 'climax', durationPct: 0.2 }
               ]);
               // 2. Fanfare Approach (Brass Call)
               templates.push([
                   { name: "Trumpet Call", type: 'solo', durationPct: 0.15 },
                   { name: "Brass Response", type: 'build', durationPct: 0.15 },
                   { name: "Regimental March", type: 'main', durationPct: 0.4 },
                   { name: "Victory Flourish", type: 'climax', durationPct: 0.3 }
               ]);
               // 3. Full Attack
               templates.push([
                   { name: "Attention!", type: 'climax', durationPct: 0.1 },
                   { name: "The March", type: 'main', durationPct: 0.4 },
                   { name: "Sectional Feature", type: 'duet', durationPct: 0.2 },
                   { name: "Grand Review", type: 'climax', durationPct: 0.3 }
               ]);
          } else {
              // 1. The Arc (Standard)
              templates.push([
                  { name: "Overture", type: 'intro', durationPct: 0.15 },
                  { name: "Main Theme (Intimate)", type: 'duet', durationPct: 0.20 },
                  { name: "Development", type: 'main', durationPct: 0.25 },
                  { name: "Dramatic Tension", type: 'build', durationPct: 0.15 },
                  { name: "Finale", type: 'climax', durationPct: 0.25 }
              ]);
              // 2. The Concerto (Solo Focus)
              templates.push([
                  { name: "Solo Introduction", type: 'solo', durationPct: 0.2 },
                  { name: "Orchestral Response", type: 'main', durationPct: 0.2 },
                  { name: "Dialogue", type: 'duet', durationPct: 0.2 },
                  { name: "Virtuoso Cadenza", type: 'solo', durationPct: 0.15 },
                  { name: "Tutti Finale", type: 'climax', durationPct: 0.25 }
              ]);
              // 3. In Media Res (Full Start)
              templates.push([
                  { name: "Impact Start", type: 'climax', durationPct: 0.15 },
                  { name: "Receding Tide", type: 'breakdown', durationPct: 0.2 },
                  { name: "Rebuilding", type: 'build', durationPct: 0.25 },
                  { name: "Theme Return", type: 'main', durationPct: 0.4 }
              ]);
              // 4. Slow Burn (Ambient/Spiritual)
              templates.push([
                  { name: "Drone/Atmosphere", type: 'intro', durationPct: 0.25 },
                  { name: "Whispers", type: 'duet', durationPct: 0.25 },
                  { name: "Awakening", type: 'main', durationPct: 0.25 },
                  { name: "Ascension", type: 'climax', durationPct: 0.25 }
              ]);
          }
      } 
      // --- Western / Hawaiian ---
      else if (isWestern) {
          // 1. Cowboy Ballad (Slow, storytelling)
          templates.push([
              { name: "Lonesome Intro", type: 'intro', durationPct: 0.15 },
              { name: "Campfire Verse", type: 'main', durationPct: 0.25 },
              { name: "Trail Ride", type: 'groove', durationPct: 0.2 },
              { name: "Sunset Chorus", type: 'climax', durationPct: 0.25 },
              { name: "Fade to Prairie", type: 'outro', durationPct: 0.15 }
          ]);
          // 2. Bluegrass Hoedown (Fast, energetic)
          templates.push([
              { name: "Banjo Pickin'", type: 'intro', durationPct: 0.1 },
              { name: "Fiddle Tune", type: 'main', durationPct: 0.25 },
              { name: "Barn Dance", type: 'groove', durationPct: 0.25 },
              { name: "Hoedown Finale", type: 'climax', durationPct: 0.25 },
              { name: "Goodnight Y'all", type: 'outro', durationPct: 0.15 }
          ]);
          // 3. Spaghetti Western (Cinematic, dramatic)
          templates.push([
              { name: "Desert Wind", type: 'intro', durationPct: 0.2 },
              { name: "Gunfighter's Theme", type: 'main', durationPct: 0.25 },
              { name: "Showdown at Noon", type: 'build', durationPct: 0.2 },
              { name: "Final Duel", type: 'climax', durationPct: 0.25 },
              { name: "Ride into Sunset", type: 'outro', durationPct: 0.1 }
          ]);
      }
      // --- Jazz / Blues ---
      else if (isJazz) {
          // 1. Standard Jazz Form
          templates.push([
              { name: "Intro", type: 'intro', durationPct: 0.1 },
              { name: "Head", type: 'main', durationPct: 0.2 },
              { name: "Solo 1", type: 'solo', durationPct: 0.2 },
              { name: "Solo 2 (Rhythm Section)", type: 'trio', durationPct: 0.2 },
              { name: "Head Out", type: 'climax', durationPct: 0.3 }
          ]);
          // 2. Trading Fours
          templates.push([
              { name: "Rhythm Start", type: 'groove', durationPct: 0.15 },
              { name: "Head", type: 'main', durationPct: 0.25 },
              { name: "Call & Response", type: 'duet', durationPct: 0.25 },
              { name: "Collective Improv", type: 'climax', durationPct: 0.2 },
              { name: "Cool Down", type: 'outro', durationPct: 0.15 }
          ]);
          // 3. Ballad (Feature)
          templates.push([
              { name: "Rubato Intro", type: 'solo', durationPct: 0.15 },
              { name: "Ballad Theme", type: 'duet', durationPct: 0.35 },
              { name: "Double Time Feel", type: 'main', durationPct: 0.3 },
              { name: "Outro", type: 'outro', durationPct: 0.2 }
          ]);
      } 
      // --- Pop / Rock / Electronic / Others ---
      else {
          // 1. Verse-Chorus Standard
          templates.push([
              { name: "Intro", type: 'intro', durationPct: 0.1 },
              { name: "Verse 1", type: 'verse', durationPct: 0.15 },
              { name: "Chorus", type: 'chorus', durationPct: 0.15 },
              { name: "Verse 2", type: 'verse', durationPct: 0.15 },
              { name: "Bridge", type: 'breakdown', durationPct: 0.15 },
              { name: "Chorus Out", type: 'climax', durationPct: 0.3 }
          ]);
          // 2. The Build-Up (Electronic style)
          templates.push([
              { name: "Atmosphere", type: 'intro', durationPct: 0.15 },
              { name: "The Pulse", type: 'groove', durationPct: 0.2 },
              { name: "The Rise", type: 'build', durationPct: 0.2 },
              { name: "THE DROP", type: 'climax', durationPct: 0.3 },
              { name: "Outro", type: 'outro', durationPct: 0.15 }
          ]);
          // 3. Instrumental Breakdown
          templates.push([
              { name: "Riff Intro", type: 'main', durationPct: 0.15 },
              { name: "Jam Section", type: 'main', durationPct: 0.25 },
              { name: "Solo Feature", type: 'solo', durationPct: 0.2 },
              { name: "Drum/Bass Break", type: 'percussion', durationPct: 0.15 },
              { name: "Final Push", type: 'climax', durationPct: 0.25 }
          ]);
      }

      // Random selection
      return templates[Math.floor(Math.random() * templates.length)];
  }

  public generatePerformancePlan() {
      this.currentPlan = [];
      const totalSec = this.maxDurationMinutes * 60;
      
      // Get all available keys based on visibility (user preferences in RightSidebar)
      const availableKeys = ['lead', 'alto', 'harmonic', 'bass', 'rhythm'].filter(k =>
          this.instruments[k as keyof InstrumentSet].visible !== false && !!this.instruments[k as keyof InstrumentSet].instrument
      ) as Array<keyof InstrumentSet>;
      // A DJ personality can bench channels; ignore that if it would leave nobody on stage
      const personalityKeys = this.djPersonality ? availableKeys.filter(k => this.djPersonality!.channels[k] !== false) : availableKeys;
      if (personalityKeys.length > 0 && personalityKeys.length < availableKeys.length) availableKeys.splice(0, availableKeys.length, ...personalityKeys);

      this.currentPlanIdx = 0;
      if (availableKeys.length === 0) return;

      // --- STORY GENERATION MODE ---
      
      // 1. Get Narrative Structure (Randomized based on Genre)
      // The DJ's arranging habits reshape it (solo turns, dialogs, breaks, openings, endings)
      const story = applyArrangingHabits(this.getNarrativeStructure(this.genre), this.djPersonality?.arranging, !this.songHasVoices, this.djPersonality?.habits ?? 80);

      // 2. Build Stages
      let currentTime = 0;
      story.forEach(seg => {
          // Normalize duration to avoid rounding gaps, though addStage handles timing
          const dur = seg.durationPct * totalSec;
          this.addStage(currentTime, seg.name, availableKeys, seg.type);
          if (seg.cue) this.currentPlan[this.currentPlan.length - 1].cue = seg.cue;
          currentTime += dur;
      });
      
      this.currentPlanIdx = 0;
  }

  // === GENRE KNOB DATABANK ===
  // Musical instruction profiles for each genre — defines appropriate knob ranges
  // Format: { knob: [min, max, default] } — DJ interpolates within these bounds
  private static readonly GENRE_KNOB_PROFILES: Record<string, Record<string, [number, number, number]>> = {
      'Jazz': {
          'Guidance': [0.8, 1.5, 1.2], 'Authenticity': [0.8, 1.5, 1.0], 'Organic': [0.8, 1.5, 1.2],
          'Dynamics': [0.6, 1.4, 1.0], 'Presence': [0.6, 1.2, 0.9], 'Space': [0.4, 1.0, 0.7],
          'Width': [0.3, 0.8, 0.5], 'Brightness': [0.3, 0.8, 0.5], 'Texture': [0.3, 0.8, 0.5],
          'Atmosphere': [0.4, 1.0, 0.6], 'Groove': [0.8, 1.5, 1.2], 'Complexity': [0.5, 1.2, 0.8],
          'Ornamentation': [0.3, 0.9, 0.6], 'Variation': [0.2, 0.8, 0.4], 'Density': [0.2, 0.7, 0.4],
          'Attack': [0.1, 0.5, 0.3], 'Staccato': [0.0, 0.4, 0.2], 'Glide': [0.2, 0.8, 0.5]
      },
      'Blues': {
          'Guidance': [0.8, 1.5, 1.2], 'Authenticity': [1.0, 1.8, 1.4], 'Organic': [1.0, 1.6, 1.3],
          'Dynamics': [0.7, 1.4, 1.0], 'Presence': [0.7, 1.3, 1.0], 'Space': [0.5, 1.1, 0.8],
          'Width': [0.3, 0.7, 0.5], 'Brightness': [0.2, 0.6, 0.4], 'Texture': [0.4, 0.9, 0.6],
          'Atmosphere': [0.5, 1.0, 0.7], 'Groove': [0.9, 1.5, 1.2], 'Complexity': [0.3, 0.8, 0.5],
          'Ornamentation': [0.4, 1.0, 0.7], 'Variation': [0.2, 0.6, 0.4], 'Density': [0.2, 0.6, 0.4],
          'Attack': [0.2, 0.6, 0.4], 'Staccato': [0.0, 0.3, 0.1], 'Glide': [0.3, 0.9, 0.6]
      },
      'Western': {
          'Guidance': [0.9, 1.6, 1.3], 'Authenticity': [1.2, 1.8, 1.5], 'Organic': [1.0, 1.6, 1.4],
          'Dynamics': [0.5, 1.2, 0.8], 'Presence': [0.6, 1.2, 0.9], 'Space': [0.8, 1.5, 1.2],
          'Width': [0.4, 0.9, 0.6], 'Brightness': [0.3, 0.7, 0.5], 'Texture': [0.2, 0.6, 0.4],
          'Atmosphere': [0.6, 1.2, 0.9], 'Groove': [0.5, 1.0, 0.7], 'Complexity': [0.2, 0.6, 0.4],
          'Ornamentation': [0.3, 0.8, 0.5], 'Variation': [0.2, 0.6, 0.4], 'Density': [0.1, 0.5, 0.3],
          'Attack': [0.1, 0.4, 0.2], 'Staccato': [0.0, 0.3, 0.1], 'Glide': [0.4, 1.0, 0.7]
      },
      'Hawaiian': {
          'Guidance': [0.9, 1.6, 1.3], 'Authenticity': [1.2, 1.8, 1.5], 'Organic': [1.0, 1.6, 1.4],
          'Dynamics': [0.4, 1.0, 0.7], 'Presence': [0.5, 1.1, 0.8], 'Space': [0.9, 1.5, 1.2],
          'Width': [0.4, 0.9, 0.6], 'Brightness': [0.4, 0.8, 0.6], 'Texture': [0.2, 0.5, 0.3],
          'Atmosphere': [0.7, 1.3, 1.0], 'Groove': [0.4, 0.9, 0.6], 'Complexity': [0.1, 0.5, 0.3],
          'Ornamentation': [0.2, 0.6, 0.4], 'Variation': [0.1, 0.5, 0.3], 'Density': [0.1, 0.4, 0.2],
          'Attack': [0.0, 0.3, 0.1], 'Staccato': [0.0, 0.2, 0.1], 'Glide': [0.5, 1.1, 0.8]
      },
      'Electronic': {
          'Guidance': [0.8, 1.4, 1.1], 'Authenticity': [0.3, 0.8, 0.5], 'Organic': [0.2, 0.6, 0.4],
          'Dynamics': [0.8, 1.5, 1.2], 'Presence': [0.7, 1.4, 1.0], 'Space': [0.3, 0.8, 0.5],
          'Width': [0.5, 1.2, 0.8], 'Brightness': [0.5, 1.2, 0.8], 'Texture': [0.6, 1.3, 0.9],
          'Atmosphere': [0.4, 1.0, 0.7], 'Groove': [0.8, 1.5, 1.2], 'Complexity': [0.4, 1.0, 0.7],
          'Ornamentation': [0.2, 0.7, 0.4], 'Variation': [0.4, 1.0, 0.7], 'Density': [0.6, 1.3, 1.0],
          'Attack': [0.5, 1.2, 0.8], 'Staccato': [0.3, 0.9, 0.6], 'Glide': [0.2, 0.7, 0.4]
      },
      'Gaming': {
          'Guidance': [0.8, 1.4, 1.1], 'Authenticity': [0.4, 0.9, 0.6], 'Organic': [0.3, 0.7, 0.5],
          'Dynamics': [0.9, 1.6, 1.3], 'Presence': [0.8, 1.5, 1.1], 'Space': [0.4, 0.9, 0.6],
          'Width': [0.6, 1.3, 0.9], 'Brightness': [0.5, 1.1, 0.8], 'Texture': [0.5, 1.2, 0.8],
          'Atmosphere': [0.5, 1.1, 0.8], 'Groove': [0.7, 1.4, 1.0], 'Complexity': [0.5, 1.1, 0.8],
          'Ornamentation': [0.3, 0.8, 0.5], 'Variation': [0.5, 1.1, 0.8], 'Density': [0.5, 1.2, 0.9],
          'Attack': [0.6, 1.3, 0.9], 'Staccato': [0.4, 1.0, 0.7], 'Glide': [0.3, 0.8, 0.5]
      },
      'Rock': {
          'Guidance': [0.9, 1.5, 1.2], 'Authenticity': [0.6, 1.2, 0.9], 'Organic': [0.5, 1.1, 0.8],
          'Dynamics': [1.0, 1.6, 1.3], 'Presence': [0.9, 1.5, 1.2], 'Space': [0.3, 0.7, 0.5],
          'Width': [0.6, 1.2, 0.9], 'Brightness': [0.6, 1.2, 0.9], 'Texture': [0.5, 1.0, 0.7],
          'Atmosphere': [0.3, 0.8, 0.5], 'Groove': [0.7, 1.3, 1.0], 'Complexity': [0.4, 0.9, 0.6],
          'Ornamentation': [0.3, 0.7, 0.5], 'Variation': [0.3, 0.8, 0.5], 'Density': [0.6, 1.2, 0.9],
          'Attack': [0.7, 1.4, 1.0], 'Staccato': [0.4, 0.9, 0.6], 'Glide': [0.1, 0.5, 0.3]
      },
      'Hip Hop': {
          'Guidance': [0.9, 1.5, 1.2], 'Authenticity': [0.6, 1.1, 0.8], 'Organic': [0.3, 0.8, 0.5],
          'Dynamics': [0.8, 1.4, 1.1], 'Presence': [0.9, 1.5, 1.2], 'Space': [0.3, 0.8, 0.5],
          'Width': [0.4, 0.9, 0.6], 'Brightness': [0.3, 0.8, 0.5], 'Texture': [0.5, 1.0, 0.7],
          'Atmosphere': [0.3, 0.8, 0.5], 'Groove': [1.1, 1.7, 1.4], 'Complexity': [0.3, 0.8, 0.5],
          'Ornamentation': [0.2, 0.6, 0.4], 'Variation': [0.4, 0.9, 0.6], 'Density': [0.4, 0.9, 0.6],
          'Attack': [0.8, 1.4, 1.1], 'Staccato': [0.5, 1.0, 0.7], 'Glide': [0.1, 0.5, 0.3]
      },
      'Pop': {
          'Guidance': [0.9, 1.5, 1.2], 'Authenticity': [0.5, 1.0, 0.7], 'Organic': [0.4, 0.9, 0.6],
          'Dynamics': [0.8, 1.4, 1.1], 'Presence': [0.8, 1.4, 1.1], 'Space': [0.4, 0.8, 0.6],
          'Width': [0.5, 1.1, 0.8], 'Brightness': [0.6, 1.2, 0.9], 'Texture': [0.4, 0.9, 0.6],
          'Atmosphere': [0.4, 0.9, 0.6], 'Groove': [0.8, 1.4, 1.1], 'Complexity': [0.3, 0.8, 0.5],
          'Ornamentation': [0.3, 0.7, 0.5], 'Variation': [0.4, 0.9, 0.6], 'Density': [0.5, 1.0, 0.7],
          'Attack': [0.5, 1.0, 0.7], 'Staccato': [0.3, 0.7, 0.5], 'Glide': [0.3, 0.7, 0.5]
      },
      'Classic': {
          'Guidance': [1.0, 1.8, 1.4], 'Authenticity': [1.4, 2.0, 1.7], 'Organic': [1.2, 1.8, 1.5],
          'Dynamics': [0.6, 1.4, 1.0], 'Presence': [0.7, 1.3, 1.0], 'Space': [0.8, 1.5, 1.2],
          'Width': [0.7, 1.4, 1.0], 'Brightness': [0.4, 0.9, 0.6], 'Texture': [0.5, 1.0, 0.7],
          'Atmosphere': [0.7, 1.4, 1.0], 'Groove': [0.3, 0.8, 0.5], 'Complexity': [0.6, 1.3, 0.9],
          'Ornamentation': [0.5, 1.1, 0.8], 'Variation': [0.3, 0.8, 0.5], 'Density': [0.3, 0.8, 0.5],
          'Attack': [0.2, 0.6, 0.4], 'Staccato': [0.2, 0.6, 0.4], 'Glide': [0.5, 1.1, 0.8]
      },
      'Opera': {
          'Guidance': [1.1, 1.8, 1.5], 'Authenticity': [1.5, 2.0, 1.8], 'Organic': [1.3, 1.8, 1.6],
          'Dynamics': [0.8, 1.6, 1.2], 'Presence': [0.9, 1.5, 1.2], 'Space': [0.9, 1.6, 1.3],
          'Width': [0.8, 1.5, 1.1], 'Brightness': [0.5, 1.0, 0.7], 'Texture': [0.6, 1.1, 0.8],
          'Atmosphere': [0.8, 1.5, 1.1], 'Groove': [0.2, 0.6, 0.4], 'Complexity': [0.7, 1.4, 1.0],
          'Ornamentation': [0.6, 1.2, 0.9], 'Variation': [0.4, 0.9, 0.6], 'Density': [0.4, 0.9, 0.6],
          'Attack': [0.3, 0.7, 0.5], 'Staccato': [0.2, 0.6, 0.4], 'Glide': [0.6, 1.2, 0.9]
      },
      'Marching': {
          'Guidance': [1.0, 1.7, 1.4], 'Authenticity': [1.3, 1.9, 1.6], 'Organic': [0.8, 1.4, 1.1],
          'Dynamics': [0.9, 1.6, 1.3], 'Presence': [1.0, 1.6, 1.3], 'Space': [0.5, 1.0, 0.7],
          'Width': [0.8, 1.4, 1.1], 'Brightness': [0.6, 1.1, 0.8], 'Texture': [0.4, 0.9, 0.6],
          'Atmosphere': [0.4, 0.9, 0.6], 'Groove': [0.8, 1.4, 1.1], 'Complexity': [0.4, 0.9, 0.6],
          'Ornamentation': [0.3, 0.8, 0.5], 'Variation': [0.2, 0.6, 0.4], 'Density': [0.6, 1.2, 0.9],
          'Attack': [0.7, 1.3, 1.0], 'Staccato': [0.6, 1.2, 0.9], 'Glide': [0.1, 0.4, 0.2]
      },
      'Ambient': {
          'Guidance': [0.8, 1.4, 1.1], 'Authenticity': [0.9, 1.6, 1.3], 'Organic': [1.0, 1.7, 1.4],
          'Dynamics': [0.3, 0.9, 0.6], 'Presence': [0.4, 1.0, 0.7], 'Space': [1.0, 1.8, 1.5],
          'Width': [0.7, 1.4, 1.0], 'Brightness': [0.2, 0.6, 0.4], 'Texture': [0.6, 1.2, 0.9],
          'Atmosphere': [0.9, 1.6, 1.3], 'Groove': [0.1, 0.5, 0.3], 'Complexity': [0.3, 0.8, 0.5],
          'Ornamentation': [0.2, 0.6, 0.4], 'Variation': [0.3, 0.8, 0.5], 'Density': [0.1, 0.5, 0.3],
          'Attack': [0.0, 0.3, 0.1], 'Staccato': [0.0, 0.2, 0.1], 'Glide': [0.7, 1.4, 1.0]
      },
      'Spiritual': {
          'Guidance': [1.0, 1.7, 1.4], 'Authenticity': [1.4, 2.0, 1.7], 'Organic': [1.2, 1.8, 1.5],
          'Dynamics': [0.4, 1.0, 0.7], 'Presence': [0.6, 1.2, 0.9], 'Space': [1.0, 1.7, 1.4],
          'Width': [0.6, 1.2, 0.9], 'Brightness': [0.3, 0.7, 0.5], 'Texture': [0.4, 0.9, 0.6],
          'Atmosphere': [0.9, 1.6, 1.3], 'Groove': [0.2, 0.6, 0.4], 'Complexity': [0.4, 0.9, 0.6],
          'Ornamentation': [0.4, 0.9, 0.6], 'Variation': [0.2, 0.6, 0.4], 'Density': [0.2, 0.6, 0.4],
          'Attack': [0.1, 0.4, 0.2], 'Staccato': [0.0, 0.3, 0.1], 'Glide': [0.6, 1.2, 0.9]
      },
      'African': {
          'Guidance': [0.9, 1.6, 1.3], 'Authenticity': [1.2, 1.8, 1.5], 'Organic': [1.1, 1.7, 1.4],
          'Dynamics': [0.7, 1.4, 1.0], 'Presence': [0.7, 1.3, 1.0], 'Space': [0.6, 1.2, 0.9],
          'Width': [0.4, 0.9, 0.6], 'Brightness': [0.5, 1.0, 0.7], 'Texture': [0.5, 1.0, 0.7],
          'Atmosphere': [0.6, 1.2, 0.9], 'Groove': [1.0, 1.6, 1.3], 'Complexity': [0.5, 1.0, 0.7],
          'Ornamentation': [0.4, 0.9, 0.6], 'Variation': [0.4, 0.9, 0.6], 'Density': [0.4, 0.9, 0.6],
          'Attack': [0.4, 0.9, 0.6], 'Staccato': [0.3, 0.8, 0.5], 'Glide': [0.3, 0.8, 0.5]
      },
      'Indian': {
          'Guidance': [1.0, 1.7, 1.4], 'Authenticity': [1.3, 1.9, 1.6], 'Organic': [1.1, 1.7, 1.4],
          'Dynamics': [0.5, 1.1, 0.8], 'Presence': [0.7, 1.3, 1.0], 'Space': [0.7, 1.4, 1.0],
          'Width': [0.5, 1.0, 0.7], 'Brightness': [0.4, 0.9, 0.6], 'Texture': [0.5, 1.0, 0.7],
          'Atmosphere': [0.7, 1.3, 1.0], 'Groove': [0.6, 1.2, 0.9], 'Complexity': [0.6, 1.2, 0.9],
          'Ornamentation': [0.6, 1.2, 0.9], 'Variation': [0.4, 0.9, 0.6], 'Density': [0.3, 0.7, 0.5],
          'Attack': [0.2, 0.6, 0.4], 'Staccato': [0.1, 0.5, 0.3], 'Glide': [0.5, 1.1, 0.8]
      },
      'Irish': {
          'Guidance': [0.9, 1.6, 1.3], 'Authenticity': [1.2, 1.8, 1.5], 'Organic': [1.1, 1.7, 1.4],
          'Dynamics': [0.6, 1.3, 0.9], 'Presence': [0.7, 1.3, 1.0], 'Space': [0.7, 1.3, 1.0],
          'Width': [0.4, 0.9, 0.6], 'Brightness': [0.5, 1.0, 0.7], 'Texture': [0.3, 0.8, 0.5],
          'Atmosphere': [0.6, 1.2, 0.9], 'Groove': [0.7, 1.3, 1.0], 'Complexity': [0.4, 0.9, 0.6],
          'Ornamentation': [0.5, 1.0, 0.7], 'Variation': [0.3, 0.8, 0.5], 'Density': [0.3, 0.7, 0.5],
          'Attack': [0.3, 0.7, 0.5], 'Staccato': [0.2, 0.6, 0.4], 'Glide': [0.4, 0.9, 0.6]
      },
      'Spanish': {
          'Guidance': [0.9, 1.6, 1.3], 'Authenticity': [1.2, 1.8, 1.5], 'Organic': [1.0, 1.6, 1.3],
          'Dynamics': [0.7, 1.4, 1.0], 'Presence': [0.8, 1.4, 1.1], 'Space': [0.6, 1.2, 0.9],
          'Width': [0.5, 1.0, 0.7], 'Brightness': [0.5, 1.0, 0.7], 'Texture': [0.4, 0.9, 0.6],
          'Atmosphere': [0.6, 1.2, 0.9], 'Groove': [0.8, 1.4, 1.1], 'Complexity': [0.5, 1.0, 0.7],
          'Ornamentation': [0.5, 1.0, 0.7], 'Variation': [0.4, 0.9, 0.6], 'Density': [0.4, 0.8, 0.6],
          'Attack': [0.4, 0.9, 0.6], 'Staccato': [0.3, 0.8, 0.5], 'Glide': [0.4, 0.9, 0.6]
      },
      'Oriental': {
          'Guidance': [1.0, 1.7, 1.4], 'Authenticity': [1.3, 1.9, 1.6], 'Organic': [1.1, 1.7, 1.4],
          'Dynamics': [0.4, 1.0, 0.7], 'Presence': [0.6, 1.2, 0.9], 'Space': [0.8, 1.5, 1.2],
          'Width': [0.5, 1.0, 0.7], 'Brightness': [0.3, 0.8, 0.5], 'Texture': [0.4, 0.9, 0.6],
          'Atmosphere': [0.8, 1.4, 1.1], 'Groove': [0.4, 0.9, 0.6], 'Complexity': [0.5, 1.0, 0.7],
          'Ornamentation': [0.5, 1.0, 0.7], 'Variation': [0.3, 0.7, 0.5], 'Density': [0.2, 0.6, 0.4],
          'Attack': [0.1, 0.5, 0.3], 'Staccato': [0.1, 0.4, 0.2], 'Glide': [0.6, 1.2, 0.9]
      },
      'Romanian': {
          'Guidance': [0.9, 1.6, 1.3], 'Authenticity': [1.2, 1.8, 1.5], 'Organic': [1.1, 1.7, 1.4],
          'Dynamics': [0.6, 1.3, 0.9], 'Presence': [0.7, 1.3, 1.0], 'Space': [0.7, 1.3, 1.0],
          'Width': [0.4, 0.9, 0.6], 'Brightness': [0.4, 0.9, 0.6], 'Texture': [0.4, 0.9, 0.6],
          'Atmosphere': [0.6, 1.2, 0.9], 'Groove': [0.7, 1.3, 1.0], 'Complexity': [0.5, 1.0, 0.7],
          'Ornamentation': [0.5, 1.0, 0.7], 'Variation': [0.4, 0.9, 0.6], 'Density': [0.3, 0.7, 0.5],
          'Attack': [0.3, 0.7, 0.5], 'Staccato': [0.2, 0.6, 0.4], 'Glide': [0.4, 0.9, 0.6]
      },
      'European': {
          'Guidance': [0.9, 1.6, 1.3], 'Authenticity': [1.2, 1.8, 1.5], 'Organic': [1.1, 1.7, 1.4],
          'Dynamics': [0.6, 1.3, 0.9], 'Presence': [0.7, 1.3, 1.0], 'Space': [0.7, 1.3, 1.0],
          'Width': [0.4, 0.9, 0.6], 'Brightness': [0.4, 0.9, 0.6], 'Texture': [0.4, 0.9, 0.6],
          'Atmosphere': [0.6, 1.2, 0.9], 'Groove': [0.7, 1.3, 1.0], 'Complexity': [0.5, 1.0, 0.7],
          'Ornamentation': [0.5, 1.0, 0.7], 'Variation': [0.4, 0.9, 0.6], 'Density': [0.3, 0.7, 0.5],
          'Attack': [0.3, 0.7, 0.5], 'Staccato': [0.2, 0.6, 0.4], 'Glide': [0.4, 0.9, 0.6]
      },
      'Victorian': {
          'Guidance': [1.0, 1.7, 1.4], 'Authenticity': [1.3, 1.9, 1.6], 'Organic': [1.0, 1.6, 1.3],
          'Dynamics': [0.6, 1.3, 0.9], 'Presence': [0.7, 1.3, 1.0], 'Space': [0.8, 1.4, 1.1],
          'Width': [0.6, 1.2, 0.9], 'Brightness': [0.4, 0.9, 0.6], 'Texture': [0.5, 1.0, 0.7],
          'Atmosphere': [0.7, 1.3, 1.0], 'Groove': [0.4, 0.9, 0.6], 'Complexity': [0.5, 1.0, 0.7],
          'Ornamentation': [0.5, 1.0, 0.7], 'Variation': [0.3, 0.7, 0.5], 'Density': [0.3, 0.7, 0.5],
          'Attack': [0.2, 0.6, 0.4], 'Staccato': [0.2, 0.6, 0.4], 'Glide': [0.5, 1.0, 0.7]
      },
      'Renascentist': {
          'Guidance': [1.0, 1.7, 1.4], 'Authenticity': [1.4, 2.0, 1.7], 'Organic': [1.1, 1.7, 1.4],
          'Dynamics': [0.5, 1.1, 0.8], 'Presence': [0.6, 1.2, 0.9], 'Space': [0.9, 1.5, 1.2],
          'Width': [0.5, 1.0, 0.7], 'Brightness': [0.4, 0.8, 0.6], 'Texture': [0.4, 0.9, 0.6],
          'Atmosphere': [0.8, 1.4, 1.1], 'Groove': [0.3, 0.7, 0.5], 'Complexity': [0.5, 1.0, 0.7],
          'Ornamentation': [0.5, 1.0, 0.7], 'Variation': [0.2, 0.6, 0.4], 'Density': [0.2, 0.6, 0.4],
          'Attack': [0.1, 0.5, 0.3], 'Staccato': [0.1, 0.4, 0.2], 'Glide': [0.5, 1.1, 0.8]
      }
  };

  // Style adjustments — the genre profile is the base, the style on the main bar shifts it (added to the genre default,
  // and widening the genre's min/max by the same amount). Styles not listed use the genre profile unchanged.
  private static readonly STYLE_KNOB_ADJUST: Record<string, Record<string, number>> = {
      // Jazz
      'Acid Jazz': { Groove: +0.3, Texture: +0.2, Brightness: +0.2 }, 'Jazz Fusion': { Complexity: +0.4, Density: +0.3, Dynamics: +0.2 },
      'Bebop': { Complexity: +0.4, Staccato: +0.3, Variation: +0.3, Density: +0.2 }, 'Cool Jazz': { Space: +0.3, Dynamics: -0.3, Brightness: -0.2 },
      'Smooth Jazz': { Density: -0.1, Glide: +0.2, Dynamics: -0.2, Brightness: +0.1 },
      // Blues
      'Delta Blues': { Authenticity: +0.2, Density: -0.1, Glide: +0.2 }, 'Chicago Blues': { Presence: +0.2, Groove: +0.2 },
      'Texas Blues': { Attack: +0.2, Presence: +0.2 }, 'Blues Rock': { Dynamics: +0.3, Attack: +0.3, Density: +0.2 }, 'Soul Blues': { Groove: +0.2, Glide: +0.2, Organic: +0.1 },
      // Electronic
      'Techno': { Groove: +0.3, Density: +0.2, Organic: -0.1 }, 'Drum & Bass': { Density: +0.3, Attack: +0.3, Staccato: +0.2, Groove: +0.2 },
      'Vaporwave': { Space: +0.3, Glide: +0.3, Attack: -0.2, Density: -0.2 }, 'Deep House': { Groove: +0.2, Atmosphere: +0.2, Attack: -0.1 },
      'Synthwave': { Brightness: +0.2, Atmosphere: +0.3, Width: +0.2 },
      // Rock
      'Classic Rock': { Authenticity: +0.2, Organic: +0.2 }, 'Shoegaze': { Texture: +0.4, Space: +0.3, Atmosphere: +0.3, Attack: -0.3, Brightness: -0.2 },
      'Heavy Metal': { Dynamics: +0.3, Attack: +0.3, Density: +0.3, Brightness: -0.1, Glide: -0.1 }, 'Indie Rock': { Texture: +0.1, Organic: +0.2 },
      // Pop / Hip Hop
      'Synth-Pop': { Brightness: +0.2, Organic: -0.2 }, 'Disco Pop': { Groove: +0.3, Brightness: +0.2 }, 'K-Pop': { Dynamics: +0.2, Complexity: +0.2, Variation: +0.2 },
      'Indie Pop': { Organic: +0.3, Density: -0.1 }, 'Pop Rock': { Dynamics: +0.2, Attack: +0.2 },
      'Boom Bap': { Groove: +0.2, Texture: +0.2, Organic: +0.2 }, 'Trap': { Attack: +0.3, Staccato: +0.3, Space: +0.2 }, 'Lo-Fi Hip Hop': { Texture: +0.3, Dynamics: -0.3, Brightness: -0.2, Space: +0.2 },
      'Drill': { Attack: +0.2, Staccato: +0.3, Atmosphere: +0.2 }, 'Cloud Rap': { Space: +0.4, Atmosphere: +0.4, Attack: -0.3 }, 'Jazz Rap': { Organic: +0.3, Complexity: +0.2 },
      // Ambient
      'Dark Ambient': { Atmosphere: +0.2, Brightness: -0.2, Texture: +0.2 }, 'Deep Space': { Space: +0.3, Width: +0.2 }, 'Cinematic': { Dynamics: +0.4, Width: +0.3, Presence: +0.2 },
      'Industrial Decay': { Texture: +0.4, Attack: +0.2, Organic: -0.3 }, 'Nature Soundscape': { Organic: +0.3, Texture: +0.1 }, 'Lofi Chill': { Dynamics: -0.1, Texture: +0.2 },
      // Gaming
      '8-Bit Retro': { Organic: -0.3, Staccato: +0.3, Brightness: +0.2 }, 'Epic Boss': { Dynamics: +0.3, Density: +0.2, Presence: +0.2 },
      'Stealth': { Dynamics: -0.4, Density: -0.3, Space: +0.2 }, 'Survival Horror': { Atmosphere: +0.3, Brightness: -0.3, Dynamics: -0.1 }, 'Cozy Simulation': { Dynamics: -0.3, Brightness: +0.1, Organic: +0.2 },
      'Racing Arcade': { Groove: +0.2, Attack: +0.2, Density: +0.2 },
      // Classical / early
      'Baroque': { Ornamentation: +0.3, Complexity: +0.2, Staccato: +0.1 }, 'Romantic': { Dynamics: +0.2, Glide: +0.2 }, 'Impressionist': { Atmosphere: +0.3, Texture: +0.2 },
      'Minimalist Classical': { Density: -0.2, Variation: -0.2, Space: +0.2 }, 'Viennese Waltz': { Groove: +0.2, Glide: +0.1 }, 'Cathedral': { Space: +0.3, Atmosphere: +0.2 },
      'Tudor Dance': { Groove: +0.3, Staccato: +0.2 }, 'Village Festival': { Groove: +0.3, Brightness: +0.2 },
      // Spiritual
      'Gregorian Chant': { Space: +0.3, Density: -0.2, Dynamics: -0.2 }, 'Byzantine Chant': { Glide: +0.2, Space: +0.2 }, 'Gospel': { Dynamics: +0.4, Groove: +0.3, Presence: +0.2 },
      'Zen Meditation': { Space: +0.3, Density: -0.3, Dynamics: -0.3 }, 'Shamanic Pulse': { Groove: +0.3, Atmosphere: +0.2 },
      // Regional
      'Afrobeats': { Groove: +0.2, Brightness: +0.2 }, 'Bhangra': { Groove: +0.4, Attack: +0.3, Dynamics: +0.3 }, 'Carnatic': { Ornamentation: +0.3, Complexity: +0.2 },
      'Hindustani': { Glide: +0.2, Ornamentation: +0.2 }, 'Bollywood': { Dynamics: +0.3, Width: +0.2, Brightness: +0.2 }, 'Tabla Solo/Raga': { Density: -0.1, Ornamentation: +0.3 },
      'Jig': { Groove: +0.3, Staccato: +0.2, Dynamics: +0.2 }, 'Reel': { Groove: +0.3, Attack: +0.2, Dynamics: +0.3 }, 'Air': { Space: +0.3, Dynamics: -0.3, Glide: +0.2, Groove: -0.3 },
      'Celtic Folk': { Atmosphere: +0.2, Organic: +0.2 }, 'Celtic Punk/Rock': { Dynamics: +0.4, Attack: +0.4, Density: +0.3, Organic: -0.3 },
      'Salsa': { Groove: +0.4, Dynamics: +0.3, Density: +0.2 }, 'Bossa Nova': { Dynamics: -0.3, Staccato: +0.1, Space: +0.2 }, 'Tango': { Staccato: +0.2, Dynamics: +0.2, Ornamentation: +0.2 },
      'Reggaeton': { Groove: +0.4, Attack: +0.2, Organic: -0.3 }, 'Flamenco': { Attack: +0.3, Ornamentation: +0.3, Dynamics: +0.3 }, 'Bolero': { Dynamics: -0.2, Glide: +0.2 }, 'Paso Doble': { Dynamics: +0.3, Staccato: +0.3 },
      'Manele': { Ornamentation: +0.3, Groove: +0.3, Brightness: +0.2 }, 'Russian Folk': { Ornamentation: +0.2, Dynamics: +0.2, Glide: +0.1 }, 'French Musette': { Groove: +0.2, Staccato: +0.2, Brightness: +0.1 }, 'Tarantella': { Groove: +0.3, Attack: +0.2, Staccato: +0.2 }, 'Neapolitan Song': { Glide: +0.3, Space: +0.2, Groove: -0.2 }, 'Korean Folk': { Ornamentation: +0.3, Glide: +0.3, Space: +0.2 },
      'Doina': { Space: +0.4, Groove: -0.4, Ornamentation: +0.3, Glide: +0.2, Dynamics: -0.2 },
      'Hora': { Groove: +0.3, Dynamics: +0.2 }, 'Sârbă': { Groove: +0.3, Staccato: +0.3, Attack: +0.2 }, 'Colinde': { Space: +0.2, Atmosphere: +0.2, Groove: -0.2 },
      'Bluegrass': { Attack: +0.3, Staccato: +0.2, Density: +0.3, Groove: +0.2 }, 'Honky Tonk': { Groove: +0.2, Attack: +0.2 }, 'Spaghetti Western': { Space: +0.3, Atmosphere: +0.3, Dynamics: +0.2 },
      'Cowboy Ballad': { Dynamics: -0.2, Space: +0.2, Groove: -0.2 }, 'Rockabilly': { Groove: +0.3, Attack: +0.3, Staccato: +0.2 },
      'Slack Key Guitar': { Glide: +0.2, Dynamics: -0.1 }, 'Traditional Hula': { Groove: +0.2, Authenticity: +0.1 }, 'Island Reggae': { Groove: +0.4, Space: +0.1, Dynamics: -0.1 },
      'Military Fanfare': { Attack: +0.3, Staccato: +0.2, Dynamics: +0.3 }, 'Ceremonial': { Dynamics: -0.2, Space: +0.2 },
      // Styles added later: each moves the genre profile toward what makes the style itself
      'R&B': { Groove: +0.2, Glide: +0.3, Space: +0.2, Attack: -0.2, Dynamics: -0.1, Brightness: -0.1 },
      'Freestyle Rap': { Groove: +0.2, Presence: +0.3, Variation: +0.2, Density: -0.1 }, 'Old School': { Groove: +0.2, Organic: +0.2, Brightness: +0.1 },
      'G-Funk': { Groove: +0.3, Glide: +0.3, Space: +0.2, Attack: -0.2 }, 'Conscious Rap': { Organic: +0.3, Presence: +0.2, Complexity: +0.2, Attack: -0.1 },
      'Arctic Tundra': { Space: +0.3, Brightness: -0.2, Atmosphere: +0.2, Density: -0.1 }, 'Solar Wind': { Brightness: +0.3, Width: +0.3, Atmosphere: +0.2 },
      'Deep Forest': { Organic: +0.3, Texture: +0.3, Space: +0.1 }, 'Australian Desert': { Space: +0.3, Organic: +0.2, Density: -0.2 },
      'African Jungle': { Organic: +0.3, Texture: +0.3, Groove: +0.3, Density: +0.2 }, 'Vast Ocean': { Width: +0.4, Space: +0.3, Glide: +0.3, Dynamics: +0.1 },
      'RPG Adventure': { Dynamics: +0.2, Complexity: +0.2, Authenticity: +0.1, Organic: +0.2 }, 'Cyberpunk': { Brightness: +0.2, Texture: +0.3, Organic: -0.3, Attack: +0.2 },
      'Dungeon Crawler': { Atmosphere: +0.3, Brightness: -0.3, Dynamics: -0.1, Space: +0.2 }, 'Platformer Bounce': { Staccato: +0.4, Groove: +0.3, Brightness: +0.3, Attack: +0.2 },
      'Victory Theme': { Dynamics: +0.3, Brightness: +0.3, Width: +0.2, Attack: +0.2 },
      'Modern Classical': { Space: +0.3, Texture: +0.3, Complexity: +0.2, Density: -0.1 }, 'Opera/Dramatic': { Dynamics: +0.3, Glide: +0.2, Presence: +0.2 },
      'Baroque Opera': { Ornamentation: +0.4, Staccato: +0.2, Complexity: +0.2, Dynamics: -0.1 }, 'Romantic Opera': { Dynamics: +0.3, Glide: +0.3, Width: +0.2 },
      'Contemporary Opera': { Complexity: +0.4, Texture: +0.3, Brightness: +0.1, Authenticity: -0.2 },
      'Royal Court': { Staccato: +0.1, Dynamics: +0.1, Brightness: +0.2, Space: +0.1 }, 'Minstrel Ballad': { Presence: +0.3, Organic: +0.2, Density: -0.2, Dynamics: -0.1 },
      'Gothic Horror': { Brightness: -0.3, Atmosphere: +0.4, Dynamics: +0.2, Space: +0.2 }, 'Parlour Waltz': { Glide: +0.2, Groove: +0.2, Dynamics: -0.1 },
      'Steampunk Factory': { Attack: +0.3, Staccato: +0.3, Density: +0.3, Texture: +0.3, Groove: +0.2 }, 'Industrial Revolution': { Attack: +0.3, Groove: +0.3, Density: +0.2, Texture: +0.2 },
      'Detective Mystery': { Space: +0.3, Atmosphere: +0.3, Brightness: -0.2, Dynamics: -0.1 },
      'New Age Healing': { Space: +0.3, Density: -0.2, Dynamics: -0.3, Glide: +0.2, Atmosphere: +0.3 }, 'Christmas Carols': { Brightness: +0.3, Dynamics: +0.1, Organic: +0.1, Groove: +0.1 },
      'Malian Blues': { Glide: +0.3, Groove: +0.3, Ornamentation: +0.2, Organic: +0.2 }, 'Highlife': { Groove: +0.3, Brightness: +0.3, Staccato: +0.2 },
      'Desert Rock': { Glide: +0.2, Attack: +0.2, Dynamics: +0.2, Groove: +0.2, Space: +0.1 }, 'Marabi/Soweto': { Groove: +0.3, Dynamics: +0.1, Staccato: +0.1, Presence: +0.1 },
      'Folk': { Organic: +0.3, Presence: +0.2, Density: -0.2, Dynamics: -0.1 }, 'Guitar': { Presence: +0.3, Ornamentation: +0.2, Density: -0.2, Organic: +0.2 },
      'Arabic Classical': { Ornamentation: +0.4, Glide: +0.4, Complexity: +0.2, Density: -0.1 }, 'Japanese Folk': { Space: +0.3, Density: -0.3, Dynamics: -0.2, Staccato: +0.1 },
      'Chinese Traditional': { Glide: +0.2, Ornamentation: +0.2, Space: +0.2, Brightness: +0.1 }, 'Turkish Folk': { Ornamentation: +0.3, Groove: +0.3, Glide: +0.2 },
      'Balinese Gamelan': { Brightness: +0.3, Groove: +0.3, Texture: +0.3, Density: +0.2, Glide: -0.2 },
      'Lautareasca': { Ornamentation: +0.4, Glide: +0.3, Dynamics: +0.2, Presence: +0.2 }, 'Bănățeană': { Groove: +0.2, Staccato: +0.1, Brightness: +0.1 },
      'Geampara': { Groove: +0.3, Attack: +0.2, Staccato: +0.2, Dynamics: +0.2 }, 'Invârtită': { Groove: +0.4, Attack: +0.3, Staccato: +0.2, Dynamics: +0.2 },
      'Etno-Dance': { Groove: +0.3, Organic: -0.3, Brightness: +0.2, Density: +0.2 }, 'Plugușorul': { Groove: +0.3, Attack: +0.3, Dynamics: +0.2, Staccato: +0.2, Space: -0.2 },
      'Country': { Groove: +0.2, Brightness: +0.2, Density: +0.1, Organic: +0.1 }, 'Americana': { Organic: +0.2, Space: +0.2, Dynamics: -0.1 },
      'Outlaw Country': { Attack: +0.2, Dynamics: +0.2, Brightness: -0.2, Authenticity: +0.1 }, 'Alt-Country': { Texture: +0.2, Dynamics: +0.2, Organic: +0.1 },
      'Texas Swing': { Groove: +0.3, Staccato: +0.2, Density: +0.2, Complexity: +0.2 }, 'Folk Revival': { Presence: +0.3, Organic: +0.3, Density: -0.2 },
      'Western Swing': { Groove: +0.3, Staccato: +0.2, Density: +0.2, Complexity: +0.3, Brightness: +0.1 }
  };

  // Stage modifiers — how much to adjust from the genre default for each stage type
  private static readonly STAGE_MODIFIERS: Record<string, Record<string, number>> = {
      'intro':      { 'Density': -0.3, 'Dynamics': -0.3, 'Space': +0.3, 'Atmosphere': +0.3, 'Brightness': -0.2, 'Attack': -0.2 },
      'percussion': { 'Groove': +0.5, 'Attack': +0.4, 'Density': +0.3, 'Dynamics': +0.3, 'Staccato': +0.3 },
      'verse':      { 'Groove': +0.2, 'Dynamics': +0.1, 'Presence': +0.1, 'Density': +0.1, 'Variation': +0.1 },
      'main':       { 'Groove': +0.2, 'Dynamics': +0.1, 'Presence': +0.1, 'Density': +0.1, 'Variation': +0.1 },
      'chorus':     { 'Dynamics': +0.5, 'Width': +0.4, 'Brightness': +0.3, 'Density': +0.3, 'Presence': +0.4, 'Attack': +0.3, 'Atmosphere': +0.2 },
      'climax':     { 'Dynamics': +0.5, 'Width': +0.4, 'Brightness': +0.3, 'Density': +0.3, 'Presence': +0.4, 'Attack': +0.3, 'Atmosphere': +0.2 },
      'build':      { 'Dynamics': +0.3, 'Density': +0.2, 'Atmosphere': +0.3, 'Variation': +0.2, 'Presence': +0.2 },
      'solo':       { 'Presence': +0.5, 'Ornamentation': +0.4, 'Dynamics': +0.3, 'Space': -0.1, 'Authenticity': +0.3, 'Organic': +0.3 },
      'duet':       { 'Presence': +0.3, 'Space': +0.2, 'Dynamics': +0.2, 'Organic': +0.2, 'Authenticity': +0.2 },
      'trio':       { 'Groove': +0.3, 'Presence': +0.2, 'Organic': +0.2, 'Ornamentation': +0.1 },
      'breakdown':  { 'Density': -0.4, 'Space': +0.4, 'Atmosphere': +0.4, 'Dynamics': -0.3, 'Brightness': -0.3, 'Attack': -0.3 },
      'groove':     { 'Groove': +0.5, 'Density': +0.3, 'Attack': +0.2, 'Dynamics': +0.2, 'Staccato': +0.2 },
      'outro':      { 'Space': +0.5, 'Atmosphere': +0.5, 'Dynamics': -0.4, 'Density': -0.4, 'Brightness': -0.3, 'Glide': +0.3 }
  };

  // DJ knob choice for a stage: up to 2 genre "anchor" knobs (the genre's signature, kept across stages so the
  // DJ stays in genre) plus stage "flavor" knobs, never more than the genre's knob limit and never a contradictory pair.
  // Every knob not returned here is driven to 0 while the DJ is in control.
  private getKnobTargetsForStage(type: string): { parameterName: string; targetValue: number }[] {
      const profile = this.genreProfile();
      const stageMod = LiveMusicHelper.STAGE_MODIFIERS[type] || {};

      // Genre default + stage modifier, always inside the genre's own min/max (the genre range is the ceiling);
      // solo sections may override the genre maximum (up to the knob's full scale)
      const override = isGenreOverrideStage(type);
      // The style on the main bar shifts the genre profile: its default and its limits move together
      const styleAdj = LiveMusicHelper.STYLE_KNOB_ADJUST[this.style] || {};
      const valueOf = (knob: string) => {
          const [min, max, defaultVal] = profile[knob];
          const adj = styleAdj[knob] || 0;
          const lo = Math.max(0, min + Math.min(0, adj));
          const hi = Math.min(2, max + Math.max(0, adj));
          return Math.max(lo, Math.min(override ? 2 : hi, defaultVal + adj + (stageMod[knob] || 0) + djKnobBias(this.djPersonality, knob)));
      };
      const conflicts = (a: string, b: string) =>
          CONFLICTING_KNOBS.some(([x, y]) => (x === a && y === b) || (x === b && y === a));

      const knobLimit = getDjKnobLimit(this.genre, this.djPersonality?.maxKnobs);
      const chosen: string[] = [];
      const tryAdd = (knob: string) => {
          if (chosen.length >= knobLimit || chosen.includes(knob) || !profile[knob]) return;
          if (chosen.some(c => conflicts(c, knob))) return;
          if (valueOf(knob) < 0.3) return; // A knob the genre barely allows is not worth a slot
          chosen.push(knob);
      };

      // 1. Genre anchors: the two highest genre defaults ('Guidance' is generic, not a musical colour)
      Object.entries(profile)
          .filter(([knob]) => knob !== 'Guidance')
          .sort((a, b) => (b[1][2] + (styleAdj[b[0]] || 0) + djKnobBias(this.djPersonality, b[0])) - (a[1][2] + (styleAdj[a[0]] || 0) + djKnobBias(this.djPersonality, a[0])))
          .slice(0, 2)
          .forEach(([knob]) => tryAdd(knob));

      // 2. Stage flavor: knobs this section boosts, strongest first, with a light shuffle between near-equals
      Object.entries(stageMod)
          .filter(([, mod]) => mod > 0)
          .map(([knob, mod]) => [knob, mod + Math.random() * 0.1] as [string, number])
          .sort((a, b) => b[1] - a[1])
          .forEach(([knob]) => tryAdd(knob));

      return chosen.map(parameterName => ({ parameterName, targetValue: valueOf(parameterName) }));
  }

  private addStage(time: number, name: string, availableKeys: Array<keyof InstrumentSet>, type: string) {
      const melodic = MELODIC_CHANNELS.filter(k => availableKeys.includes(k));
      const shuffled = <T>(arr: T[]) => [...arr].sort(() => Math.random() - 0.5);
      const isGrooveGenre = !['Classic', 'Cinematic', 'Spiritual', 'Victorian', 'Renascentist', 'Ambient', 'Oriental', 'Opera'].includes(this.genre);

      // Build a lineup of exactly `size` channels: preferred channels first (in order), then any other available one.
      // The first channel in the lineup is the featured voice.
      const lineupOf = (preferred: Array<ChannelKey | undefined>, size: number): ChannelKey[] => {
          const lineup: ChannelKey[] = [];
          [...preferred, ...availableKeys].forEach(k => {
              if (k && availableKeys.includes(k) && !lineup.includes(k) && lineup.length < size) lineup.push(k);
          });
          return lineup;
      };
      const melody = availableKeys.includes('lead') ? 'lead' : (availableKeys.includes('alto') ? 'alto' : melodic[0]);

      let lineup: ChannelKey[];
      switch (type) {
          case 'intro':
          case 'outro':
              // Sparse: one harmonic/melodic voice opens or closes the piece
              lineup = lineupOf(['harmonic', 'lead', 'alto'], 1);
              break;
          case 'percussion':
              lineup = lineupOf(['rhythm', 'bass'], 1);
              break;
          case 'solo':
              // True solo: one melodic instrument, unaccompanied
              lineup = lineupOf(shuffled(melodic), 1);
              break;
          case 'duet':
              // Two melodic voices in dialogue (random pairing for variety)
              lineup = lineupOf(shuffled(melodic), 2);
              break;
          case 'groove':
              // Rhythm section duet
              lineup = lineupOf(['bass', 'rhythm'], 2);
              break;
          case 'trio':
              // Soloist over a rhythm section (groove genres) or over harmony + bass (classical genres)
              lineup = lineupOf([shuffled(melodic)[0], 'bass', isGrooveGenre ? 'rhythm' : 'harmonic'], 3);
              break;
          case 'breakdown':
              // Drums and lead drop out: inner voices carry the bridge
              lineup = lineupOf(['alto', 'harmonic', 'bass'], 3);
              break;
          case 'verse':
          case 'main':
              // Quartet: one melody over harmony, bass and drums (avoids competing melodies)
              lineup = lineupOf([melody, 'harmonic', 'bass', 'rhythm'], 4);
              break;
          default:
              // chorus / climax / build: full band, lead melody on top
              lineup = lineupOf([melody], 5);
              break;
      }
      if (lineup.length === 0) lineup = [availableKeys[0]];

      const formation = (['solo', 'duet', 'trio', 'quartet', 'full'] as Formation[])[Math.min(lineup.length, 5) - 1];
      const featured = lineup[0];
      const stage: PerformancePlanStage = {
          stageName: name,
          stageStartTimeSec: time,
          activeChannels: { lead: false, alto: false, harmonic: false, bass: false, rhythm: false },
          channelWeights: { lead: 0, alto: 0, harmonic: 0, bass: 0, rhythm: 0 },
          targets: this.getKnobTargetsForStage(type),
          formation,
          featured,
          type
      };

      // Featured voice at full weight, supporting players slightly under it so the formation stays readable
      lineup.forEach(k => {
          stage.activeChannels[k] = true;
          stage.channelWeights[k] = stageChannelWeight(k, k === featured ? 1.0 : FORMATION_SUPPORT_WEIGHT[formation]);
      });

      const formationLabel = formation === 'solo'
          ? `${this.instruments[featured].instrument} Solo`
          : formation === 'full' ? 'Full Band' : formation.charAt(0).toUpperCase() + formation.slice(1);
      stage.stageName = `${name} · ${formationLabel}`;

      this.currentPlan.push(stage);
  }

  private startConductor() { if (this.conductorTimer) clearInterval(this.conductorTimer); if (!this.conductorMode) return; this.conductorTimer = window.setInterval(() => this.updateConductor(), 200); }
  public stopConductor() { 
      if (this.conductorTimer) { 
          clearInterval(this.conductorTimer); 
          this.conductorTimer = null; 
      } 
  }
  
  private updateConductor() {
      if (!this.conductorMode || (this.playbackState !== 'playing' && this.playbackState !== 'recording' && this.playbackState !== 'warmup' && this.playbackState !== 'preparing')) return;
      // A Lyria 3.5 song is finished audio: the DJ arranged it up front, there is nothing to conduct while it plays
      if (this.songTake && this.playbackState === 'playing') return;
      if (Date.now() - this.conductorActivationTime < 5000) return;
      
      const elapsed = this.elapsedSeconds;
      const nextStage = this.currentPlan?.[this.currentPlanIdx + 1];
      
      // Anticipation Messaging
      if (nextStage) {
          const timeToNext = nextStage.stageStartTimeSec - elapsed;
          if (timeToNext > 0 && timeToNext < 10) {
              let msg = "";
              if (timeToNext < 3) {
                  msg = `PREPARING ${nextStage.stageName.toUpperCase()}...`;
              } else {
                  msg = `NEXT: ${nextStage.stageName.toUpperCase()} IN ${Math.ceil(timeToNext)}S...`;
              }
              this.dispatchEvent(new CustomEvent('conductor-anticipation', { detail: { msg } }));
          }
      }

      if (nextStage && elapsed >= nextStage.stageStartTimeSec) {
          this.currentPlanIdx++;
          const currentStage = this.currentPlan[this.currentPlanIdx];
          this.currentStatusMessage = currentStage.stageName;

          this.synchronizeInstrumentsWithStage();

          this.dispatchEvent(new CustomEvent('conductor-stage-changed', { detail: { name: currentStage.stageName, isAi: false, type: currentStage.type, index: this.currentPlanIdx } }));
          this.interpolateParameters();
      }
      this.interpolateParameters();
  }

  private synchronizeInstrumentsWithStage() {
      // Conductor STRICTLY controls weights and active state based on the Plan.
      // It does NOT change instrument strings.
      
      const currentStage = this.currentPlan[this.currentPlanIdx];
      if (!currentStage) return;

      let instrumentsModified = false;
      const currentSetup = { ...this.instruments };
      const channels = ['lead', 'alto', 'harmonic', 'bass', 'rhythm'] as const;

      const now = Date.now();
      channels.forEach(ch => {
          // If channel is not visible in manifest, ignore it
          if (currentSetup[ch].visible === false) return;
          // A channel you touched in the last 30 seconds stays as you left it
          if (now - (this.userInteractionCooldowns.get(ch) || 0) < USER_KNOB_HOLD_MS) return;

          const targetActive = currentStage.activeChannels[ch];
          
          if (currentSetup[ch].active !== targetActive) {
              currentSetup[ch].active = targetActive;
              instrumentsModified = true;
          }
      });

      if (instrumentsModified) {
          this.instruments = currentSetup;
          this.dispatchEvent(new CustomEvent('conductor-instruments-update', { detail: this.instruments }));
      }
  }

  private interpolateParameters() {
      const currentTimeMs = Date.now();
      const currentStage = this.currentPlan?.[this.currentPlanIdx];
      if (!currentStage) return;

      // The DJ turns the Guidance knob to follow the section (eased in small steps: a jump makes the music change
      // abruptly). If you touched the knob, it is yours for the next 30 seconds.
      const guidanceKnob = Array.from(this.prompts.values()).find(isGuidanceKnob);
      if (guidanceKnob && currentTimeMs - (this.userInteractionCooldowns.get(guidanceKnob.promptId) || 0) >= USER_KNOB_HOLD_MS) {
          const targetWeight = this.djGuidanceTarget() / 3;
          const diff = targetWeight - guidanceKnob.weight;
          if (Math.abs(diff) > 0.005) {
              guidanceKnob.weight = Math.max(0, Math.min(2, guidanceKnob.weight + Math.sign(diff) * Math.min(Math.abs(diff), 0.04)));
              guidanceKnob.volume = guidanceKnob.weight / 2;
              this.dispatchEvent(new CustomEvent('conductor-knobs-update', { detail: this.prompts }));
          }
      }

      // A channel you touched (instrument, weight, on/off) is also yours for 30 seconds
      const interactionCooldownMs = USER_KNOB_HOLD_MS;
      // Dynamic base step based on evolution. Higher evolution = faster cuts.
      const baseStep = 0.05 + (this.evolutionValue > 5 ? 0.05 : 0);
      // Warm-up: right after the DJ takes over the knobs move slowly, then the DJ settles into its normal pace
      const warmupSec = this.djPersonality?.warmup ?? 0;
      const warm = warmupSec > 0 ? Math.max(0.3, Math.min(1, 0.3 + 0.7 * ((currentTimeMs - this.conductorActivationTime) / 1000 / warmupSec))) : 1;
      const step = baseStep * (1.0 + (this.evolutionValue / 10.0)) * warm;
      // Knobs leaving the mix are pulled out faster so new ones can enter without breaking the knob cap
      const retireStep = Math.max(step, 0.15);

      const knobLimit = getDjKnobLimit(this.genre, this.djPersonality?.maxKnobs);
      const eagerness = this.djPersonality ? 0.5 + this.djPersonality.eagerness / 100 : 1;
      if (currentStage.targets) {
          // Knobs outside the stage's selection target 0, so at most knobLimit stay engaged
          // (knobs the user turned recently are theirs: the DJ neither moves nor counts them)
          const targets: Record<string, number> = {};
          currentStage.targets.forEach(t => { targets[t.parameterName] = t.targetValue; });
          const targetOf = (p: Prompt) => targets[p.text] ?? 0;

          const isEngaged = (p: Prompt) => p.weight > 0.01;
          // The Guidance knob is handled above (it follows the section), not as one of the DJ's musical knobs
          const isUserHeld = (p: Prompt) => currentTimeMs - (this.userInteractionCooldowns.get(p.promptId) || 0) < USER_KNOB_HOLD_MS;
          let engagedCount = 0;
          this.prompts.forEach(p => { if (isEngaged(p) && !isUserHeld(p) && !isGuidanceKnob(p)) engagedCount++; });

          const retiring: Prompt[] = [], adjusting: Prompt[] = [], entering: Prompt[] = [];
          this.prompts.forEach(p => {
              if (isUserHeld(p) || isGuidanceKnob(p)) return;
              const target = targetOf(p);
              if (Math.abs(target - p.weight) <= 0.01) return;
              if (target === 0) retiring.push(p);
              else if (isEngaged(p)) adjusting.push(p);
              else entering.push(p);
          });

          // Two hands: retire first, then adjust engaged knobs, and only then bring in new knobs while under the cap
          const hands: Prompt[] = [];
          for (const p of [...retiring, ...adjusting, ...entering]) {
              if (hands.length >= 2) break;
              if (entering.includes(p)) {
                  if (engagedCount >= knobLimit) continue;
                  engagedCount++;
              }
              hands.push(p);
          }

          hands.forEach(p => {
              const target = targetOf(p);
              const diff = target - p.weight;
              const move = Math.sign(diff) * Math.min(Math.abs(diff), (target === 0 ? retireStep : step) * eagerness);
              p.weight = Math.max(0, Math.min(2.0, p.weight + move));
              p.volume = p.weight / 2;
          });
          if (hands.length > 0) { this.dispatchEvent(new CustomEvent('conductor-knobs-update', { detail: this.prompts })); }
      }

      if (currentStage.channelWeights || currentStage.activeChannels) {
          let channelChanged = false;
          const channels = ['lead', 'alto', 'harmonic', 'bass', 'rhythm'] as const;
          channels.forEach(ch => {
              const lastInteracted = this.userInteractionCooldowns.get(ch) || 0;
              if (currentTimeMs - lastInteracted < interactionCooldownMs) return;

              if (this.instruments[ch].visible === false) {
                  if (this.instruments[ch].active || this.instruments[ch].weight > 0) {
                      this.instruments[ch].active = false;
                      this.instruments[ch].weight = 0;
                      channelChanged = true;
                  }
                  return;
              }

              let targetWeight = currentStage.channelWeights?.[ch] ?? stageChannelWeight(ch, 1.0);
              // The DJ's voice intensity scales how loud the voice channels are
              if (targetWeight > 0 && isVocalInstrument(this.instruments[ch].instrument)) targetWeight *= 0.35 + 0.65 * this.voiceIntensity;
              const currentWeight = this.instruments[ch].weight;
              const weightDiff = targetWeight - currentWeight;
              
              if (Math.abs(weightDiff) > 0.005) {
                  // For DJ, if target is 0, cut faster
                  const cutBonus = (targetWeight === 0) ? 0.08 : 0;
                  const move = Math.sign(weightDiff) * Math.min(Math.abs(weightDiff), 0.05 + cutBonus); 
                  this.instruments[ch].weight = clampChannelWeight(ch, currentWeight + move);
                  channelChanged = true;
              }

              const targetActiveFromPlan = currentStage.activeChannels?.[ch];
              if (targetActiveFromPlan !== undefined && this.instruments[ch].active !== targetActiveFromPlan) {
                  this.instruments[ch].active = targetActiveFromPlan;
                  channelChanged = true;
              }
          });
          if (channelChanged) { 
              this.dispatchEvent(new CustomEvent('conductor-instruments-update', { detail: this.instruments })); 
          }
      }
  }

  private startTimeTracking() {
    this.stopTimeTracking();
    if (this.loopWaitTimer) { clearTimeout(this.loopWaitTimer); this.loopWaitTimer = null; }
    this.playbackStartTime = performance.now();
    const startOffset = this.elapsedSeconds;
    let smoothedElapsed = startOffset;
    const tick = () => {
      if (this.playbackState === 'playing' || this.playbackState === 'recording' || this.playbackState === 'warmup' || this.playbackState === 'preparing') {
        const now = performance.now();
        const duration = (now - this.playbackStartTime) / 1000;
        const rawElapsed = startOffset + duration;

        // Exponential moving average to smooth out rAF timing jitter
        const alpha = 0.3;
        smoothedElapsed = smoothedElapsed + alpha * (rawElapsed - smoothedElapsed);
        // Snap to 1ms precision to eliminate sub-millisecond oscillation
        const nextElapsed = Math.round(smoothedElapsed * 1000) / 1000;

        if (this.playbackState === 'recording') {
            this.recordSnapshot(nextElapsed);
        } else if (this.playbackState === 'playing') {
            this.applySnapshot(nextElapsed);
        }

        if (this.playbackState === 'playing' && this.recordedDuration > 0) {
           if (nextElapsed >= this.recordedDuration) {
               this.pauseInternal();
               this.elapsedSeconds = this.recordedDuration; 
               if (this.isLooping) {
                   this.setPlaybackState('loop-waiting');
                   this.loopWaitTimer = window.setTimeout(() => { this.elapsedSeconds = 0; this.playRecording(0); }, 5000);
               } else this.stop();
               return; 
           }
        }
        this.elapsedSeconds = nextElapsed;
        this.updateGainWithFades();
        this.timeTrackingFrame = requestAnimationFrame(tick);
      }
    };
    this.timeTrackingFrame = requestAnimationFrame(tick);
  }

  private recordSnapshot(timestamp: number) {
      const snapshot: PlaybackSnapshot = {
          timestamp,
          promptWeights: new Map(),
          channelWeights: {
              lead: this.instruments.lead.weight,
              alto: this.instruments.alto.weight,
              harmonic: this.instruments.harmonic.weight,
              bass: this.instruments.bass.weight,
              rhythm: this.instruments.rhythm.weight,
          },
          channelActive: {
              lead: this.instruments.lead.active,
              alto: this.instruments.alto.active,
              harmonic: this.instruments.harmonic.active,
              bass: this.instruments.bass.active,
              rhythm: this.instruments.rhythm.active,
          },
          statusMessage: this.currentStatusMessage,
          isAiPhase: false
      };
      this.prompts.forEach((p, id) => snapshot.promptWeights.set(id, p.weight));
      this.automationLog.push(snapshot);
  }

  private applySnapshot(timestamp: number) {
      if (this.automationLog.length === 0) return;
      let low = 0; let high = this.automationLog.length - 1; let idx = 0;
      while (low <= high) {
          let mid = (low + high) >>> 1;
          if (this.automationLog[mid].timestamp < timestamp) { idx = mid; low = mid + 1; } 
          else { high = mid - 1; }
      }
      const snapshot = this.automationLog[idx];
      if (!snapshot) return;

      if (snapshot.statusMessage && snapshot.statusMessage !== this.lastAppliedStatusMessage) {
          this.lastAppliedStatusMessage = snapshot.statusMessage;
          this.dispatchEvent(new CustomEvent('conductor-stage-changed', { 
              detail: { name: snapshot.statusMessage, isAi: false } 
          }));
      }

      let promptsChanged = false;
      snapshot.promptWeights.forEach((weight, id) => {
          const p = this.prompts.get(id);
          if (p && Math.abs(p.weight - weight) > 0.001) {
              p.weight = weight; p.volume = weight / 2; promptsChanged = true;
          }
      });
      if (promptsChanged) this.dispatchEvent(new CustomEvent('conductor-knobs-update', { detail: this.prompts }));
      let instrumentsChanged = false;
      const channels = ['lead', 'alto', 'harmonic', 'bass', 'rhythm'] as const;
      channels.forEach(ch => {
          const targetWeight = snapshot.channelWeights[ch];
          const targetActive = snapshot.channelActive[ch];
          if (Math.abs(this.instruments[ch].weight - targetWeight) > 0.001 || this.instruments[ch].active !== targetActive) {
              this.instruments[ch].weight = targetWeight;
              this.instruments[ch].active = targetActive;
              instrumentsChanged = true;
          }
      });
      if (instrumentsChanged) this.dispatchEvent(new CustomEvent('conductor-instruments-update', { detail: this.instruments }));
  }

  private stopTimeTracking() { if (this.timeTrackingFrame) cancelAnimationFrame(this.timeTrackingFrame); this.timeTrackingFrame = null; }

  /** All generation modes (DIVERSITY, QUALITY, VOCALIZATION) render through Lyria 3.5. */
  public async record(): Promise<boolean> {
    return this.renderSong();
  }

  private setPlaybackState(state: PlaybackState) { 
    this.playbackState = state; 
    this.dispatchEvent(new CustomEvent('playback-state-changed', { detail: state })); 
    const totalSec = this.maxDurationMinutes * 60;
    const isAtEnd = this.elapsedSeconds >= (totalSec - 0.5);
    if ((state === 'stopped' || state === 'paused') && !isAtEnd) {
        this.masterGain.gain.setTargetAtTime(this.userVolume, this.audioContext.currentTime, 0.05);
    }
  }

  public readonly setWeightedPrompts = (prompts: Map<string, Prompt>) => { this.prompts = prompts; };
  
  private pauseInternal() {
    this.stopConductor(); this.stopTimeTracking();
    this.activeSources.forEach(s => { try { s.stop(); } catch(e) {} });
    this.activeSources.clear();
  }

  public async pause(manual = true) { 
    this.pauseInternal();
    if (this.loopWaitTimer) { clearTimeout(this.loopWaitTimer); this.loopWaitTimer = null; }
    if (manual) { this.isLooping = false; this.dispatchEvent(new CustomEvent('loop-changed-internal', { detail: false })); }
    this.lastStateBeforePause = this.playbackState; 
    this.setPlaybackState('paused'); 
  }

  public async resume() { 
    if (this.lastStateBeforePause === 'playing') await this.playRecording(this.elapsedSeconds);
    else if (this.lastStateBeforePause === 'recording') { this.setPlaybackState('recording'); this.startConductor(); this.startTimeTracking(); }
    else this.setPlaybackState('stopped');
  }

  /** Verses and lines per verse that fit the song: ~1 verse per minute at 120 BPM, more when faster, fewer when slower. */
  public lyricPlan(): { verses: number; lines: number } {
      const minutes = Math.max(0.5, this.maxDurationMinutes);
      const verses = Math.max(1, Math.min(5, Math.round(minutes * (this.bpm / 120))));
      const lines = this.bpm < 80 ? 3 : this.bpm > 150 ? 6 : 4;
      return { verses, lines };
  }

  /** Runs a text prompt through the server (/api/lyrics, backed by GEMINI_SONG_KEY) and returns the text, or "Error: ..." on failure. */
  private async runLyricsModels(prompt: string): Promise<string> {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 35000);
      try {
          const res = await fetch('/api/lyrics', {
              method: 'POST',
              credentials: 'same-origin',
              signal: ctrl.signal,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ prompt }),
          });
          const data = await res.json().catch(() => null);
          if (!res.ok) {
              const err = data?.error || `HTTP ${res.status}`;
              console.error('Lyrics generation failed:', err);
              return `Error: ${err}`;
          }
          const text = String(data?.text || '').trim();
          return text || 'Error: Lyrics server returned no text';
      } catch (e) {
          console.error('Lyrics generation failed:', e);
          return `Error: ${e instanceof Error ? e.message : String(e)}`;
      } finally {
          clearTimeout(timer);
      }
  }

  /** The brief for new lyrics: genre, style, mood, language, length, tempo and meter. */
  private lyricsBrief(genre: string, lang: string, verseCount: number, lineCount: number, style?: string, mood?: string, withTitle = false): string {
      const plan = this.lyricPlan();
      const verses = verseCount > 0 ? verseCount : plan.verses;
      const lines = lineCount > 0 ? lineCount : plan.lines;
      const feel = this.bpm < 80 ? 'slow and spacious: long, held syllables and room to breathe'
          : this.bpm > 150 ? 'fast and driving: short, punchy, rhythmic lines'
          : 'mid-tempo: a relaxed, natural flow';
      const titleLine = withTitle ? `Start with one line "TITLE: <a short, catchy song title, at most 5 words, in ${lang}>", then the lyrics.` : '';
      return `Write the lyrics of a ${genre} song${style ? ` in ${style} style` : ''}${mood && mood !== 'None' ? ` with a ${mood} mood` : ''}, sung in ${lang}.
             Song: about ${Math.round(this.maxDurationMinutes * 10) / 10} minutes, ${this.bpm} BPM, ${this.meter} time, in ${this.key}. Tempo feel: ${feel}.
             Structure: ${verses} verse${verses > 1 ? 's' : ''} of ${lines} short lines each, with a 2-line [Chorus] between them.
             Fit the words to the ${this.meter} meter at ${this.bpm} BPM: stress the strong beats, keep every line singable in one or two bars, at most ${this.bpm > 150 ? 6 : 8} words each.
             Use ONLY real, correctly spelled ${lang} words that a native speaker would say (or open vowel sounds such as Ah, Oh, Ooh). Never invent nonsense words or fake syllables.
             Keep the vocabulary, imagery and rhythm authentic to ${genre}${genre === 'Hip Hop' ? ' (rhymed rap bars with strong flow)' : ''}.
             ${titleLine}
             Return ONLY ${withTitle ? 'that title line and ' : ''}the lyrics in block format ([Verse 1], [Chorus], [Verse 2], ...). No intro, outro, translation, explanations or commentary.`;
  }

  /** Splits a "TITLE: ..." first line off a model answer. */
  private static splitTitle(text: string): { title: string; lyrics: string } {
      const m = text.match(/^\s*\**\s*TITLE\s*:\s*(.+?)\s*\**\s*(?:\r?\n|$)/i);
      if (!m) return { title: '', lyrics: text.trim() };
      return { title: m[1].replace(/^["'“”]+|["'“”]+$/g, '').trim(), lyrics: text.slice(m[0].length).trim() };
  }

  /** Pass verseCount/lineCount of 0 to size the lyrics from the song length and tempo. */
  public async generateLyrics(genre: string, lang: string, verseCount: number, lineCount: number, songTitle?: string, style?: string, mood?: string): Promise<string> {
      const prompt = songTitle
          ? `Translate or adapt 2 verses of the song "${songTitle}" into ${lang}. The style should fit a ${genre} genre.`
          : this.lyricsBrief(genre, lang, verseCount, lineCount, style, mood);
      return this.runLyricsModels(prompt);
  }

  /** Lyrics and the song title from ONE model call (used by Generate and the dice). title is '' if the model gave none. */
  public async generateSong(genre: string, lang: string, style?: string, mood?: string): Promise<{ title: string; lyrics: string }> {
      const text = await this.runLyricsModels(this.lyricsBrief(genre, lang, 0, 0, style, mood, true));
      if (text.startsWith('Error')) return { title: '', lyrics: text };
      return LiveMusicHelper.splitTitle(text);
  }

  /** Generates a short, catchy title for an instrumental song (no lyrics). */
  public async generateTitle(genre: string, lang: string, style?: string, mood?: string): Promise<string> {
      const prompt = `Write a short, catchy instrumental song title (at most 5 words) in ${lang} for a ${genre}${style ? ` in ${style} style` : ''}${mood && mood !== 'None' ? ` with a ${mood} mood` : ''} at ${this.bpm} BPM in ${this.key}. Return ONLY the title text, with no quotes, labels, or extra commentary.`;
      const text = await this.runLyricsModels(prompt);
      if (text.startsWith('Error')) return '';
      return text.split(/\r?\n/)[0].replace(/^\s*\**\s*TITLE\s*:\s*/i, '').replace(/^["'“”*]+|["'“”*]+$/g, '').trim();
  }

  /** A title for lyrics that already exist (typed or written earlier), from the same model chain. */
  public async stop(resetToZero = false) {
    this.stopTimeTracking(); uiSounds.stopRewindSound();
    this.isLooping = false; this.dispatchEvent(new CustomEvent('loop-changed-internal', { detail: false }));
    if (this.loopWaitTimer) { clearTimeout(this.loopWaitTimer); this.loopWaitTimer = null; }
    if (this.rewindFrame) cancelAnimationFrame(this.rewindFrame); this.isRewinding = false;
    this.activeSources.forEach(s => { try { s.stop(); } catch(e) {} });
    this.activeSources.clear();
    const totalSec = this.maxDurationMinutes * 60;
    const isAtEnd = this.elapsedSeconds >= (totalSec - 0.5);
    if (resetToZero) this.elapsedSeconds = 0;
    if (!isAtEnd) {
        this.masterGain.gain.setTargetAtTime(this.userVolume, this.audioContext.currentTime, 0.05);
    } else {
        this.masterGain.gain.setTargetAtTime(0, this.audioContext.currentTime, 0.05);
    }
    this.setPlaybackState('stopped'); 
    this.lastAppliedStatusMessage = '';
  }

  public async startRewind() {
      if (this.playbackState !== 'stopped') return;
      if (this.elapsedSeconds <= 0.05 && !this.isRewinding) return;
      this.stopTimeTracking();
      if (this.loopWaitTimer) { clearTimeout(this.loopWaitTimer); this.loopWaitTimer = null; }
      this.isRewinding = true; this.setPlaybackState('rewinding');
      uiSounds.startRewindSound();
      const rewindStartTime = performance.now();
      let lastFrameTime = rewindStartTime;
      const animateRewind = () => {
          const now = performance.now(); 
          const frameDelta = (now - lastFrameTime) / 1000; 
          lastFrameTime = now;
          const timeSinceStart = (now - rewindStartTime) / 1000;
          const currentSpeedMultiplier = 1.0 * Math.pow(50, Math.min(1, timeSinceStart / 4.0));
          this.elapsedSeconds = Math.max(0, this.elapsedSeconds - (frameDelta * currentSpeedMultiplier)); 
          if (this.elapsedSeconds > 0) { this.rewindFrame = requestAnimationFrame(animateRewind); }
          else { this.isRewinding = false; uiSounds.stopRewindSound(); this.setPlaybackState('stopped'); }
      };
      this.rewindFrame = requestAnimationFrame(animateRewind);
  }

  public async clearRecording() { 
      this.isLooping = false; this.dispatchEvent(new CustomEvent('loop-changed-internal', { detail: false }));
      await this.stop(true); this.segments = []; this.recordedAudioBlob = null; this.automationLog = [];
  }
  public get recordedDuration() { return this.segments.reduce((max, s) => Math.max(max, s.startTime + s.duration), 0); }

  public async playRecording(startTimeOffset?: number) {
    if (this.segments.length === 0) return;
    this.lastAppliedStatusMessage = '';
    this.activeSources.forEach(s => { try { s.stop(); } catch(e) {} });
    this.activeSources.clear();
    let offset = startTimeOffset !== undefined ? startTimeOffset : this.elapsedSeconds;
    if (this.recordedDuration > 0 && offset >= this.recordedDuration - 0.1) offset = 0;
    this.elapsedSeconds = offset;
    this.setPlaybackState('playing');
    const now = this.audioContext.currentTime;
    this.segments.forEach(segment => {
        const segmentEndTime = segment.startTime + segment.duration;
        if (segmentEndTime <= offset) return;
        const source = this.audioContext.createBufferSource();
        source.buffer = segment.buffer;
        const gain = this.audioContext.createGain();
        source.connect(gain); gain.connect(this.rawGain); 
        let segmentOffset = offset - segment.startTime;
        source.start(now, segmentOffset, segment.duration - segmentOffset);
        this.activeSources.add(source);
        source.onended = () => this.activeSources.delete(source);
    });
    if (this.conductorMode) this.startConductor();
    this.startTimeTracking();
  }

  // === Lyria 3.5 song rendering (all modes: DIVERSITY, QUALITY, VOCALIZATION) ===
  // Every take is rendered as a finished stereo MP3 by Lyria 3.5 (lyria-3.5): instrumental in DIVERSITY/QUALITY,
  // or with singers and timed lyrics in VOCALIZATION. When the DJ is on, it arranges the sections up front.

  /** All modes now render through Lyria 3.5. */
  public get usesSongModel(): boolean {
      return true;
  }
  /** The rendered song will have singers (voice mode on, a voice or choir on stage); otherwise it is instrumental. */
  public get songHasVoices(): boolean {
      return this.voiceMode && this.playingChannelKeys().some(k => isVocalInstrument(this.instruments[k].instrument));
  }
  /** The take on the timeline is a rendered Lyria 3.5 song (not a live recording). */
  public songTake = false;
  /** The user still has songs in the quota (kept up to date by index.tsx). */
  public songQuotaOk = true;
  /** Set when the API refused the song model for quota / tier reasons (free tier: 0 requests). Live takes are used then. */
  public songModelBlocked: string | null = null;

  private renderToken = 0;

  /**
   * Length of the song in seconds, from the lyrics, tempo and meter: every sung line takes about two bars (one more
   * for long lines), sections are separated by two bars of music, plus a four bar intro and outro.
   * Null when there are no real lyrics to measure (the length then stays the user's choice).
   */
  public estimateSongSeconds(): number | null {
      if (this.lyricsVowelsOnly) return null;
      const lines: string[] = []; let sections = 0;
      this.lyricsText.split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach(l => {
          if (/^\[.+\]$/.test(l)) sections++; else lines.push(l);
      });
      if (lines.length === 0) return null;
      if (sections === 0) sections = Math.ceil(lines.length / 4);
      const bars = 8 + sections * 2 + lines.reduce((sum, l) => sum + (l.split(/\s+/).length > 9 ? 3 : 2), 0);
      return Math.max(20, Math.min(600, Math.round(bars * this.barSeconds())));
  }

  /**
   * The DJ's arrangement of an instrumental Lyria 3.5 song: its performance plan in bars (whole four-bar phrases),
   * with the instruments that play each section and the DJ's cues. Null without the DJ or without a plan.
   */
  public djSongPlan(minutes: number): string[] | null {
      const dj = this.djPersonality;
      if (!this.conductorMode || !dj || this.currentPlan.length === 0) return null;
      const planSec = Math.max(1, this.maxDurationMinutes * 60);
      const totalBars = Math.max(16, Math.round(minutes * 60 / this.barSeconds() / 4) * 4);
      // Section boundaries on four-bar phrases; sections shorter than a phrase join the one before
      const starts = this.currentPlan.map(s => Math.round(s.stageStartTimeSec / planSec * totalBars / 4) * 4);
      const sections: { stage: PerformancePlanStage; from: number; to: number }[] = [];
      this.currentPlan.forEach((stage, i) => {
          const from = Math.min(starts[i], totalBars - 4);
          const to = i + 1 < starts.length ? Math.min(starts[i + 1], totalBars) : totalBars;
          if (to - from < 4 && sections.length) { sections[sections.length - 1].to = Math.max(sections[sections.length - 1].to, to); return; }
          if (to > from) sections.push({ stage, from, to });
      });
      if (sections.length) sections[sections.length - 1].to = totalBars;
      const typeCue: Record<string, string> = {
          intro: 'quiet, setting the scene', outro: 'winding down, resolving to the tonic', solo: 'a solo, free and expressive',
          duet: 'two instruments in dialog', trio: 'a small ensemble', groove: 'the rhythm section locks the groove',
          main: 'the main theme', verse: 'the main theme', chorus: 'the hook, fuller and brighter', build: 'building tension',
          breakdown: 'stripped back, a new melodic idea', percussion: 'percussion alone', climax: 'the full ensemble at its peak'
      };
      const lines = sections.map(({ stage, from, to }) => {
          const name = stage.stageName.split(' · ')[0];
          const players = (Object.keys(stage.activeChannels) as ChannelKey[]).filter(k => stage.activeChannels[k] && this.instruments[k]?.instrument)
              .map(k => this.instruments[k].instrument);
          const who = stage.formation === 'full' ? 'full ensemble' : stage.formation === 'solo' ? `${players[0]} alone` : players.length > 1 ? `${players.slice(0, -1).join(', ')} and ${players[players.length - 1]}` : players.join('');
          const lead = stage.featured && stage.formation !== 'solo' && players.length > 1 ? `, ${this.instruments[stage.featured].instrument} leads` : '';
          // Since Lyria 3.5 renders the whole piece in one pass, bake the DJ's per-section knob flavor into each section cue
          const stageKnobs = (stage.targets || [])
              .filter(t => t.targetValue >= 0.7 && t.parameterName.toLowerCase() !== 'guidance')
              .sort((a, b) => b.targetValue - a.targetValue)
              .slice(0, 2)
              .map(t => this.knobPhrase(t.parameterName));
          const feel = stageKnobs.length ? `; ${stageKnobs.join(', ')}` : '';
          return `[${name}] bars ${from + 1}-${to}: ${who}${lead}; ${stage.cue || typeCue[stage.type || ''] || 'develop the theme'}${feel}.`;
      });
      return [
          `Song structure (${totalBars} bars total — follow these sections in order with clear transitions):`,
          ...lines
      ];
  }

  /**
   * The DJ's performance plan for a song with voices: how each section of the lyrics (or of the genre's form when
   * Lyria writes the words) is sung and accompanied, shaped by the DJ's arranging habits (a cappella openings,
   * call and response with the choir, instrumental solo breaks, key lifts, tag endings...). The DJ never changes the
   * voices or the words: it only arranges how they are performed. Null without the DJ.
   */
  public djVocalPlan(minutes: number): string[] | null {
      const dj = this.djPersonality;
      if (!this.conductorMode || !dj) return null;
      const keys = this.playingChannelKeys();
      const voiceKeys = keys.filter(k => isVocalInstrument(this.instruments[k].instrument));
      if (voiceKeys.length === 0) return null;
      const instruments = keys.filter(k => !isVocalInstrument(this.instruments[k].instrument)).map(k => this.instruments[k].instrument);
      const lead = this.instruments[voiceKeys[0]].instrument.toLowerCase();
      const second = voiceKeys[1] ? this.instruments[voiceKeys[1]].instrument.toLowerCase() : '';
      const chance = dj.habits ?? 80;
      const habits = dj.arranging ?? [];
      const has = (h: string) => habits.includes(h) && Math.random() * 100 < chance;
      const soloist = instruments.length ? instruments[Math.floor(Math.random() * instruments.length)] : '';
      const melodic = instruments.find(i => !/drum|percussion|shaker|cajon|tabla|bodhran|conga|bongo|timpani|snare|cowbell|clap/i.test(i)) || instruments[0] || '';
      const light = instruments.filter(i => !/drum|percussion|snare|timpani/i.test(i)).slice(0, 2);

      // The sections in singing order: the lyrics' own tags, else the genre's form trimmed to the length
      let names: string[] = [];
      if (this.lyricsText.trim() && !this.lyricsVowelsOnly) names = this.lyricsText.split(/\r?\n/).map(l => l.trim()).filter(l => /^\[.+\]$/.test(l)).map(l => l.slice(1, -1));
      if (names.length === 0) {
          const brief = GENRE_SONG_BRIEF[this.genre];
          names = formForLength(brief?.form ?? '[Intro] -> [Verse 1] -> [Chorus] -> [Verse 2] -> [Chorus] -> [Outro]', minutes)
              .split('->').map(p => p.trim().replace(/^\[|\]$/g, ''));
      }
      const kind = (n: string) => /intro/i.test(n) ? 'intro' : /outro|coda|ending/i.test(n) ? 'outro'
          : /chorus|refrain|hook|estribillo/i.test(n) ? 'chorus' : /pre-?chorus|build/i.test(n) ? 'pre'
          : /bridge|middle/i.test(n) ? 'bridge' : /solo|instrumental|interlude|break|falseta/i.test(n) ? 'break' : 'verse';
      const seen: Record<string, number> = {};
      const sections = names.map(n => { seen[n] = (seen[n] || 0) + 1; return { label: seen[n] > 1 ? `[${n}] (time ${seen[n]})` : `[${n}]`, kind: kind(n), cues: [] as string[] }; });
      const sung = sections.filter(s => !['intro', 'outro', 'break'].includes(s.kind));
      const verses = sections.filter(s => s.kind === 'verse');
      const choruses = sections.filter(s => s.kind === 'chorus');
      const lastChorus = choruses[choruses.length - 1];
      const bridge = sections.find(s => s.kind === 'bridge');
      const band = instruments.length ? 'the band' : 'the voices';

      // The default performance: sparse verses, the second voice joins on the choruses, the last one is the biggest
      sections.forEach(s => {
          if (s.kind === 'intro') s.cues.push(instruments.length ? `${melodic || band} alone, setting the mood, no vocals` : 'a hummed opening');
          else if (s.kind === 'outro') s.cues.push(instruments.length ? 'the band winds down, resolving to the tonic' : 'the voices fade on a held chord');
          else if (s.kind === 'break') s.cues.push(instruments.length ? `instrumental, ${soloist} leads, no vocals` : 'wordless humming');
          else if (s.kind === 'verse') s.cues.push(`${lead}${light.length ? ` over ${light.join(' and ')}` : ''}, intimate`);
          else if (s.kind === 'pre') s.cues.push('building, the band rises under the voice');
          else if (s.kind === 'bridge') s.cues.push('stripped back, a new color');
          else s.cues.push(`${lead}${second ? ` with the ${second} in harmony` : ''}, ${instruments.length ? 'full band' : 'full voices'}`);
      });
      if (lastChorus && choruses.length > 1) lastChorus.cues.push('the biggest chorus');

      // The DJ's habits
      const firstSung = sung[0];
      let aCappella = false;
      if ((has('a cappella opening') || has('unaccompanied verse')) && firstSung && instruments.length) { firstSung.cues = [`${lead} alone, a cappella, no instruments; the band enters at the next section`]; aCappella = true; }
      else if (has('free rubato opening') && firstSung) firstSung.cues.push('free time (rubato), the steady beat starts at the next section');
      if (has('hook first') && sections[0]?.kind === 'intro' && choruses.length) sections[0].cues = ['the intro already plays the chorus melody, the hook up front'];
      if (has('long intro') && sections[0]?.kind === 'intro') sections[0].cues.push('long and patient');
      // After an a cappella opening the layers build up under the next verse
      const layered = verses.find(v => !(aCappella && v === firstSung));
      if (has('layers enter one by one') && layered && instruments.length > 1) layered.cues.push('the instruments enter one at a time under the voice');
      if (has('slow build')) sung.forEach((s, i) => { if (i > 0 && i < sung.length - 1) s.cues.push('a little fuller than before'); });
      if (has('call and response') && choruses[0]) choruses.forEach(c => c.cues.push(second ? `call and response: the ${lead} sings each line, the ${second} answers` : instruments.length ? `call and response: the voice sings each line, ${melodic} answers` : 'call and response between the voices'));
      if ((has('instrument dialog') || has('instrument trading')) && melodic) (bridge || verses[1] || verses[0])?.cues.push(`the voice and ${melodic} trade phrases`);
      if (has('stop-time break') && instruments.length) (bridge || verses[verses.length - 1])?.cues.push('stop-time: the band hits only beat one while the voice sings the gaps');
      if (has('no drums')) sections.forEach(s => s.cues = s.cues.map(c => c.replace('full band', 'full ensemble'))) ;
      const inserts: { after: typeof sections[number]; text: string }[] = [];
      if ((has('solo turns') || has('surprise solo')) && soloist && choruses[0] && !sections.some(s => s.kind === 'break'))
          inserts.push({ after: choruses[0], text: `an 8-bar instrumental solo by ${soloist}, no vocals` });
      if (has('percussion break') && lastChorus && instruments.some(i => /drum|percussion|cajon|tabla|conga|bongo|clap|bodhran/i.test(i)))
          inserts.push({ after: sections[Math.max(0, sections.indexOf(lastChorus) - 1)], text: 'a 4-bar percussion break, hand claps, no vocals' });
      if (has('build and drop') && lastChorus) lastChorus.cues.push('after a bar of silence everything drops in at once');
      if (has('key lift') && lastChorus) lastChorus.cues.push('key change: up a whole step');
      if (has('cinematic swell') && lastChorus) lastChorus.cues.push('a broad cinematic swell');
      if (has('grand finale') && lastChorus) lastChorus.cues.push('grand and triumphant');
      if (has('stabs') && choruses[0]) choruses.forEach(c => c.cues.push('short accented stabs from the band'));
      if (has('soft dynamics')) sung.forEach(s => s.cues.push('soft'));
      const end = sections[sections.length - 1];
      if (has('tag ending') && lastChorus) lastChorus.cues.push('tag ending: the last line repeated three times');
      else if (has('accelerando ending') && end) end.cues.push('accelerando to a fiery finish');
      else if (has('fade out') && end) end.cues.push('slow fade out');

      const out: string[] = [];
      sections.forEach(s => {
          out.push(`${s.label}: ${s.cues.join('; ')}.`);
          inserts.filter(x => x.after === s).forEach(x => out.push(`Then ${x.text}.`));
      });
      return ['Performance directions (instrumental and dynamic cues only — never sing these):', ...out];
  }

  /** Channel role label for the Lyria 3.5 instrument mix line. */
  private songChannelRole(k: ChannelKey): string {
      if (this.isLiraMode) {
          return ({ lead: 'lead melody', alto: 'harmony', harmonic: 'orchestral backing', bass: 'brass', rhythm: 'percussion' } as Record<ChannelKey, string>)[k];
      }
      return ({ lead: 'lead melody', alto: 'countermelody', harmonic: 'chords', bass: 'bassline', rhythm: 'rhythm' } as Record<ChannelKey, string>)[k];
  }

  /** Formats active instrumental channels ordered by mix weight so Lyria 3.5 respects fader balance. */
  private describeWeightedInstruments(instKeys: ChannelKey[]): string {
      const sorted = [...instKeys].sort((a, b) => this.instruments[b].weight - this.instruments[a].weight);
      return sorted.map(k => {
          const ch = this.instruments[k];
          const w = ch.weight;
          const level = w >= 1.1 ? 'featured front' : w >= 0.75 ? 'prominent' : w >= 0.4 ? 'supporting' : 'subtle background';
          return `${ch.instrument} (${level} ${this.songChannelRole(k)})`;
      }).join(', ');
  }

  /**
   * Translates all active initial knobs (including Guidance, Density, Brightness and Variation) into non-conflicting
   * musical instructions weighted by each knob's position (0..2).
   */
  private describeKnobSettings(): string[] {
      const active = Array.from(this.prompts.values())
          .filter(p => p.weight > 0.15)
          .sort((a, b) => b.weight - a.weight);
      if (active.length === 0) return [];

      // Resolve conflicting knob pairs by keeping whichever knob is turned higher
      const dropped = new Set<string>();
      for (const [a, b] of CONFLICTING_KNOBS) {
          const ka = active.find(p => p.text.trim().toLowerCase() === a.toLowerCase());
          const kb = active.find(p => p.text.trim().toLowerCase() === b.toLowerCase());
          if (ka && kb) dropped.add((ka.weight >= kb.weight ? kb : ka).text.trim().toLowerCase());
      }

      const kept = active.filter(p => !dropped.has(p.text.trim().toLowerCase())).slice(0, 6);
      const guidance = kept.find(p => p.text.trim().toLowerCase() === 'guidance');
      const musical = kept.filter(p => p.text.trim().toLowerCase() !== 'guidance');

      const out: string[] = [];
      if (musical.length) {
          const phrased = musical.map(p => {
              const phrase = this.knobPhrase(p.text);
              return p.weight >= 1.35 ? `strong ${phrase}` : p.weight < 0.6 ? `subtle ${phrase}` : phrase;
          });
          out.push(`Playing style & tone: ${phrased.join('; ')}.`);
      }
      if (guidance && guidance.weight >= 1.1) {
          out.push(`Adherence: follow the specified ${this.style || this.genre} idiom and exact instrumentation closely.`);
      }
      return out;
  }

  /**
   * Translates the active mode (DIVERSITY / QUALITY / VOCALIZATION) and DJ personality sliders into pure musical
   * direction up front — since Lyria 3.5 renders the full song in one pass and cannot be steered live.
   */
  private describeModeAndDj(instrumental: boolean): string[] {
      const dj = this.conductorMode ? this.djPersonality : null;
      const lines: string[] = [];

      if (this.generationMode === 'DIVERSITY') {
          const highDiv = (dj?.diversity ?? 50) >= 65 || this.temperature >= 1.4;
          lines.push(highDiv
              ? 'Direction (Diversity): adventurous, evolving arrangement with strong section contrasts, solo/duet spotlights, inventive harmonic turns and expressive improvisation.'
              : 'Direction (Diversity): varied phrasing, dynamic ensemble shifts between sparse and full sections, and creative melodic/rhythmic interplay.');
      } else if (this.generationMode === 'QUALITY') {
          lines.push('Direction (Quality): cohesive, polished studio production with pristine instrument separation, refined phrasing and faithful genre craft.');
      } else if (!instrumental) {
          lines.push('Direction (Vocals): clear, natural vocal delivery seated cleanly in front of a balanced accompaniment with breathing room between phrases.');
      }

      if (dj) {
          const traits: string[] = [];
          const energy = dj.energy ?? 50;
          const complexity = dj.complexity ?? 50;
          const atmosphere = dj.atmosphere ?? 50;
          const eagerness = dj.eagerness ?? 50;
          if (energy >= 70) traits.push('high-energy drive with bold dynamic peaks');
          else if (energy <= 35) traits.push('calm, restrained, intimate dynamics');
          if (complexity >= 70) traits.push('intricate counterpoint and ornate melodic detail');
          else if (complexity <= 35) traits.push('clean, direct, uncluttered phrasing');
          if (atmosphere >= 70) traits.push('lush spatial depth and warm room resonance');
          else if (atmosphere <= 35) traits.push('tight, dry, punchy close-miked clarity');
          if (eagerness >= 75) traits.push('lively momentum and brisk transitions from the opening bar');
          else if (eagerness <= 35) traits.push('patient, unhurried unfolding with gradual transitions');
          if (this.temperature >= 1.5) traits.push('exploratory improvisations and surprising musical twists');
          else if (this.temperature <= 0.8) traits.push('steady, classic, predictable form');
          if (traits.length) lines.push(`Performance character: ${traits.join('; ')}.`);
      } else if (this.temperature >= 1.5) {
          lines.push('Performance character: bold, exploratory improvisations and unexpected twists.');
      } else if (this.temperature <= 0.8) {
          lines.push('Performance character: steady, predictable phrasing and classic form.');
      }

      return lines;
  }

  /**
   * Builds a cleanly structured Lyria 3.5 prompt with dedicated sections so the model parses each dimension accurately:
   *   1. MUSIC DESCRIPTION (genre, style, authenticity, sound feel)
   *   2. MUSIC PARAMETERS (tempo, meter, key, duration, mode, weighted instrumentation, vocal cast)
   *   3. MOOD & EXPRESSION (mood, knob parameters, DJ performance character, production)
   *   4. STRUCTURE & ARRANGEMENT (progression arrows and/or DJ section plan)
   *   5. LYRICS (completely separated from musical instructions)
   */
  public buildSongPrompt(): string {
      const keys = this.playingChannelKeys();
      // Without the voice mode the song is instrumental: the channel instruments are played, any voice on a channel is not sung
      const voiceKeys = this.voiceMode ? keys.filter(k => isVocalInstrument(this.instruments[k].instrument)) : [];
      const instKeys = keys.filter(k => !isVocalInstrument(this.instruments[k].instrument));
      const voices = voiceKeys.map(k => this.voicePrompt(this.instruments[k].instrument));
      const minutes = Math.max(0.5, Math.round(this.maxDurationMinutes * 2) / 2);
      const styleTag = !this.style || this.style.toLowerCase().includes(this.genre.toLowerCase()) ? (this.style || this.genre) : `${this.style} ${this.genre}`;
      const regional = this.regionalVocalStyle();
      const brief = GENRE_SONG_BRIEF[this.genre];
      const instrumental = voices.length === 0;
      const hasInstruments = instKeys.length > 0;
      const lyrics = this.lyricsText.trim();
      const lyricsGiven = !instrumental && !!lyrics && !this.lyricsVowelsOnly;
      // An instrumental with the DJ on follows the DJ's section-by-section arrangement instead of a generic form
      const djPlan = instrumental ? this.djSongPlan(minutes) : null;
      // A song with voices and the DJ on: the DJ's performance plan for the singers and the band
      const vocalPlan = instrumental ? null : this.djVocalPlan(minutes);

      // Keep genre feel pure: strip competing instrument names whenever explicit channels are selected
      const soundFeel = brief
          ? (hasInstruments ? stripInstrumentClauses(brief.sound) : brief.sound)
          : this.genreReference
              ? (hasInstruments ? stripInstrumentClauses(this.genreReference) : this.genreReference)
              : '';

      const section = (title: string, body: string[]) => {
          const clean = body.filter(Boolean);
          return clean.length ? `### ${title}\n${clean.join('\n')}` : '';
      };

      // 1. Music description
      const descriptionBlock = section('MUSIC DESCRIPTION', [
          `Create a ${minutes}-minute ${styleTag} ${instrumental ? 'instrumental piece with no vocals' : 'song with vocals'}.`,
          `Genre: ${this.genre} | Style: ${this.style}`,
          ...fidelityLines(this.genre, this.style, hasInstruments),
          soundFeel ? `Sound feel: ${soundFeel}.` : '',
      ]);

      // 2. Music parameters (technical specs, weighted instrumentation, vocal cast)
      const paramsBlock = section('MUSIC PARAMETERS', [
          `Tempo: ${this.bpm} BPM | Meter: ${this.meter} | Key: ${this.key} | Duration: ${minutes} min`,
          hasInstruments
              ? `Instrumentation (strictly only these, ordered by mix prominence): ${this.describeWeightedInstruments(instKeys)}.${this.instrumentsLocked ? ' Do not add any other instruments.' : ''}`
              : instrumental ? '' : 'Instrumentation: A cappella (voices only, no instruments).',
          voices.length
              ? `Vocals: ${voices.join('; ')}, ${this.voiceIntensityPhrase()}${regional ? `, ${regional}` : ''}${brief && !this.lyricsVowelsOnly ? `, ${brief.vocals}` : ''}.`
              : brief && !instrumental && !this.lyricsVowelsOnly ? `Vocals: ${brief.vocals}.` : '',
      ]);

      // 3. Mood, knobs & musical expression (including DJ personality character)
      const moodAndKnobsBlock = section('MOOD & EXPRESSION', [
          this.mood && this.mood !== 'None' ? `Mood: ${moodPhrase(this.mood)}.` : '',
          ...this.describeKnobSettings(),
          ...this.describeModeAndDj(instrumental),
          djPlan ? '' : this.evolutionValue > 0 ? 'Arrangement arc: progressive, building and evolving across sections.' : this.evolutionValue < 0 ? 'Arrangement arc: steady, restrained and minimal.' : '',
          instrumental
              ? 'Production: clear, memorable melody, clean high-fidelity stereo mix. Instrumental only: no singing, no vocals, no spoken words.'
              : 'Production: clear, memorable sung melody, clean high-fidelity stereo mix.',
      ]);

      // 4. Structure & arrangement (Lyria progression arrows + DJ section cues)
      const progression = instrumental
          ? formForLength('[Intro] -> [Theme A] -> [Theme B] -> [Development] -> [Theme A] -> [Outro]', minutes)
          : formForLength(brief?.form ?? '[Intro] -> [Verse 1] -> [Chorus] -> [Verse 2] -> [Chorus] -> [Outro]', minutes);
      const structureLines: string[] = [];
      if (djPlan) {
          structureLines.push(...djPlan);
      } else if (instrumental || (!lyricsGiven && !this.lyricsVowelsOnly)) {
          structureLines.push(`Progression: ${progression}`);
      }
      if (vocalPlan) {
          structureLines.push(...vocalPlan);
      }
      if (lyricsGiven) {
          structureLines.push(vocalPlan
              ? 'Follow the section order of the lyrics exactly, with the instrumental parts of the performance directions; no extra lyrics.'
              : 'Follow the section order of the lyrics exactly; add a short instrumental intro and outro, and no extra lyrics.');
      }
      const structureBlock = section('STRUCTURE & ARRANGEMENT', structureLines);

      // 5. Lyrics (strictly separated from musical instructions)
      let lyricsBlock = '';
      if (!instrumental) {
          if (this.lyricsVowelsOnly) {
              lyricsBlock = section('LYRICS', ['Wordless vocalise on open vowels (ah, oh, ooh), no words.']);
          } else if (lyrics) {
              lyricsBlock = section('LYRICS', [
                  `Language: ${this.lyricsLanguage}`,
                  `Delivery: Sing these lyrics verbatim with clear pronunciation.\n\n${lyrics}`,
              ]);
          } else {
              lyricsBlock = section('LYRICS', [
                  `Language: ${this.lyricsLanguage}`,
                  `Write original lyrics in ${this.lyricsLanguage}, sung clearly, fitting ${this.meter} time at ${this.bpm} BPM.`,
              ]);
          }
      }

      return [descriptionBlock, paramsBlock, moodAndKnobsBlock, structureBlock, lyricsBlock]
          .filter(Boolean)
          .join('\n\n');
  }

  /** Asks the server to render the song with Lyria 3.5 and returns the interaction. */
  private static async fetchSong(prompt: string): Promise<SongInteraction> {
      const devSecret = import.meta.env.VITE_DEV_SONG_SECRET;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), SONG_RENDER_TIMEOUT_MS);
      try {
          const res = await fetch('/api/song', {
              method: 'POST', credentials: 'same-origin', signal: ctrl.signal,
              headers: { 'Content-Type': 'application/json', ...(devSecret ? { 'x-dev-secret': devSecret } : {}) },
              body: JSON.stringify({ prompt, ticket: takeSongTicket() })
          });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error(`${res.status} ${data?.error || 'the song server did not answer'}`);
          return data;
      } finally {
          clearTimeout(timer);
      }
  }

  /** Pulls the audio (base64 + mime type) and the text parts out of a Lyria 3 interaction, whatever the response shape. */
  private static readSongResponse(interaction: SongInteraction | null): { audio: string | null; mime: string; text: string } {
      const blocks: SongContentBlock[] = [];
      (interaction?.steps || []).forEach(s => { if (s?.type === 'model_output') blocks.push(...(s.content || [])); });
      blocks.push(...(interaction?.outputs || []));
      if (interaction?.output_audio) blocks.push({ type: 'audio', ...interaction.output_audio });
      const audioBlock = [...blocks].reverse().find(b => b?.type === 'audio' && b.data);
      const text = blocks.filter(b => b?.type === 'text' && b.text).map(b => b.text).join('\n').trim() || String(interaction?.output_text || '').trim();
      return { audio: audioBlock?.data ?? null, mime: audioBlock?.mime_type || audioBlock?.mimeType || 'audio/mpeg', text };
  }

  /**
   * Renders the take as one song with Lyria 3.5 and puts it on the timeline.
   * Fires 'song-render-progress' while waiting, 'song-rendered' (with the sung lyrics) or 'song-render-failed'.
   */
  public async renderSong(): Promise<boolean> {
      await this.stop(true);
      const token = ++this.renderToken;
      this.segments = []; this.recordedAudioBlob = null; this.elapsedSeconds = 0; this.automationLog = [];
      this.dispatchEvent(new CustomEvent('recording-cleared'));
      this.audioContext.resume();
      // The DJ arranges each song afresh, for the lineup and length of this take
      if (this.conductorMode && !this.songHasVoices) this.generatePerformancePlan();
      const prompt = this.buildSongPrompt();
      this.dispatchEvent(new CustomEvent('song-render-started', { detail: { prompt } }));
      this.setPlaybackState('loading');
      const started = Date.now();
      const progress = window.setInterval(() => {
          this.dispatchEvent(new CustomEvent('song-render-progress', { detail: { seconds: Math.round((Date.now() - started) / 1000) } }));
      }, 5000);
      try {
          // The paid key lives on the server (api/song.ts): it renders the song when it gets the quota ticket
          const interaction = await LiveMusicHelper.fetchSong(prompt);
          if (token !== this.renderToken) return false; // stopped or overtaken while rendering
          const { audio, mime, text } = LiveMusicHelper.readSongResponse(interaction);
          if (!audio) throw new Error(text ? `Lyria returned no audio: ${text.slice(0, 160)}` : 'Lyria returned no audio');
          const bytes = decode(audio);
          const blob = new Blob([bytes], { type: mime });
          const buffer = await this.audioContext.decodeAudioData(bytes.buffer.slice(0) as ArrayBuffer);
          if (token !== this.renderToken) return false;
          this.segments = [{ startTime: 0, duration: buffer.duration, buffer }];
          this.recordedAudioBlob = blob;
          this.songTake = true;
          // Lyria wrote the words itself: keep them so the Voice dialog shows what is sung
          if (this.songHasVoices && !this.lyricsText.trim() && text && !this.lyricsVowelsOnly) this.setLyrics(text, this.lyricsLanguage, false);
          this.setPlaybackState('stopped');
          this.dispatchEvent(new CustomEvent('song-rendered', { detail: { duration: buffer.duration, lyrics: text, prompt } }));
          return true;
      } catch (e) {
          if (token !== this.renderToken) return false;
          const reason = e instanceof Error ? e.message : String(e);
          // Quota or tier refusal: the same key will keep failing, so later takes go live straight away
          const blocked = /\b429\b|rate limit|quota|tier/i.test(reason);
          if (blocked) this.songModelBlocked = reason;
          this.setPlaybackState('stopped');
          this.dispatchEvent(new CustomEvent('song-render-failed', { detail: { reason, blocked } }));
          return false;
      } finally {
          clearInterval(progress);
      }
  }

  /** Stop pressed while a song renders: the result is thrown away when it arrives. */
  public cancelSongRender() { this.renderToken++; }

  /** Length of the recording in bars of the current tempo and meter (a free meter counts as 4 beats). */
  private recordedBars(): number {
    const seconds = this.segments.reduce((sum, seg) => sum + seg.duration, 0);
    const [num, den] = this.meter.split('/').map(Number);
    // Compound meters (6/8, 9/8, 12/8) beat in dotted quarters, other eighth meters in pairs of eighths
    const beats = !num || !den ? 4 : den === 8 ? (num % 3 === 0 ? num / 3 : num / 2) : num;
    return Math.max(1, Math.round(seconds * this.bpm / 60 / beats));
  }

  /** File name of a song without a name: Genre-Style-Mood-tempo-bars, e.g. Jazz-CoolJazz-Chill-90BPM-25BAR */
  private defaultSongName(): string {
    const part = (t: string) => t.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, '');
    return [this.genre, this.style, this.mood && this.mood !== 'None' ? this.mood : '', `${this.bpm}BPM`, `${this.recordedBars()}BAR`]
      .map(part).filter(Boolean).join('-');
  }

  /**
   * Saves the take in the chosen format (see utils/AudioExport.ts): the file the app has when it already is in that
   * format, otherwise WAV or MP3 encoded from the decoded take. Returns the file name and a note when the format
   * could not be honoured (WebM of a song), or null when there is nothing to save.
   */
  public async download(format: ExportFormat = 'mp3', songName = '', onProgress?: (done: number) => void): Promise<{ filename: string; note?: string } | null> {
    const take = this.segments[0]?.buffer;
    if (!take || !this.recordedAudioBlob) return null;
    const plan = planExport(format, this.recordedAudioBlob.type);
    let blob: Blob;
    if (plan.kind === 'original') blob = this.recordedAudioBlob;
    else if (plan.format === 'wav') blob = new Blob([encodeWav(channelsOf(take), take.sampleRate)], { type: 'audio/wav' });
    else blob = new Blob(await encodeMp3InWorker(channelsOf(take), take.sampleRate, onProgress), { type: 'audio/mpeg' });
    // A named song (Voice dialog) is saved under its name, spaces replaced by underscores
    const named = songName.trim().replace(/[\/:*?"<>|]/g, '').replace(/\s+/g, '_');
    const filename = `${named || this.defaultSongName()}.${plan.ext}`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    // Revoked a moment later: some browsers start the download after the click returns
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return { filename, note: plan.note };
  }
}
