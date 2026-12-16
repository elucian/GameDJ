import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHANNEL_WEIGHT_MAX, clampChannelWeight, stageChannelWeight } from '../constants/channelWeights';
import { fidelityTags } from '../music/vocabulary';
import type { InstrumentSet } from '../types';

describe('channel weight ceilings', () => {
  it('lets the lead go above the other channels', () => {
    expect(CHANNEL_WEIGHT_MAX.lead).toBeGreaterThan(1);
    for (const k of ['alto', 'harmonic', 'bass', 'rhythm'] as const) expect(CHANNEL_WEIGHT_MAX[k]).toBe(1);
  });

  it('keeps a weight between 0 and the channel\'s ceiling', () => {
    expect(clampChannelWeight('lead', 3)).toBe(CHANNEL_WEIGHT_MAX.lead);
    expect(clampChannelWeight('bass', 3)).toBe(1);
    expect(clampChannelWeight('lead', -1)).toBe(0);
  });

  it('boosts only the lead in a DJ stage, and the lead stays above the others as a supporting player', () => {
    expect(stageChannelWeight('lead', 1)).toBe(CHANNEL_WEIGHT_MAX.lead);
    expect(stageChannelWeight('bass', 1)).toBe(1);
    expect(stageChannelWeight('lead', 0.7)).toBeGreaterThan(stageChannelWeight('bass', 0.7));
    expect(stageChannelWeight('lead', 0)).toBe(0);
  });
});

describe('fidelityTags without instruments', () => {
  it('names no instrument of its own when the channels choose them', () => {
    const plain = fidelityTags('Hawaiian', 'Hula').join(' ');
    expect(plain).toMatch(/ukulele/);
    const lean = fidelityTags('Hawaiian', 'Hula', true).join(' ');
    expect(lean).not.toMatch(/ukulele|guitar/i);
    expect(lean).toMatch(/authentic traditional/);
  });

  it('keeps the rest of the tag and still answers for genres that name no instrument', () => {
    expect(fidelityTags('Irish', 'Reel', true)[0]).toMatch(/modal melodies/);
    expect(fidelityTags('Rock', 'Rock', true)).toEqual(fidelityTags('Rock', 'Rock'));
  });
});

// --- Lyria 3.5 song prompts across all modes (DIVERSITY, QUALITY, VOCALIZATION) ---

/** An object that accepts any call or property, like a Web Audio node */
function fakeNode(): any {
  const target = function () {};
  return new Proxy(target, {
    get: (t: any, k) => (k in t ? t[k] : k === 'then' ? undefined : (t[k] = typeof k === 'string' && /^(create|connect|disconnect|resume|start|stop|set)/.test(k) ? () => fakeNode() : fakeNode())),
    set: (t: any, k, v) => { t[k] = v; return true; },
    apply: () => fakeNode(),
  });
}

const ch = (instrument: string, over: Partial<InstrumentSet['lead']> = {}) => ({ instrument, active: true, weight: 1, visible: true, volume: 1, ...over });
const band = (over: Partial<InstrumentSet> = {}): InstrumentSet => ({
  lead: ch('Trumpet'), alto: ch('', { active: false, visible: false }), harmonic: ch('Piano'),
  bass: ch('Upright Bass'), rhythm: ch('Drum Kit'), ...over,
} as InstrumentSet);

async function makeHelper(setup: (h: any) => void) {
  const { LiveMusicHelper } = await import('../utils/LiveMusicHelper');
  const h: any = new LiveMusicHelper();
  h.setGlobalSettings({ genre: 'Jazz', style: 'Cool Jazz', key: 'C Major', bpm: 100, meter: '4/4' });
  h.setInstruments(band());
  setup(h);
  return h;
}

describe('Lyria 3.5 all-mode song prompts', () => {
  beforeEach(() => {
    vi.stubGlobal('AudioContext', class { constructor() { return fakeNode(); } });
    vi.stubGlobal('document', { addEventListener: () => {} });
    vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout, setInterval, clearInterval }));
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  it('uses Lyria 3.5 (usesSongModel = true) across DIVERSITY, QUALITY and VOCALIZATION modes', async () => {
    const h = await makeHelper(() => {});
    for (const mode of ['DIVERSITY', 'QUALITY', 'VOCALIZATION'] as const) {
      h.setGenerationMode(mode);
      expect(h.usesSongModel).toBe(true);
    }
  });

  it('builds an instrumental prompt with weighted instruments and adventurous direction in DIVERSITY mode', async () => {
    const h = await makeHelper(helper => {
      helper.setGenerationMode('DIVERSITY');
      helper.setInstruments(band({
        lead: ch('Trumpet', { weight: 1.4 }),
        harmonic: ch('Piano', { weight: 0.8 }),
        bass: ch('Upright Bass', { weight: 0.55 }),
        rhythm: ch('Drum Kit', { weight: 0.25 }),
      }));
    });
    const prompt = h.buildSongPrompt();
    expect(prompt).toContain('instrumental piece with no vocals');
    expect(prompt).toContain('Trumpet (featured front lead melody)');
    expect(prompt).toContain('Piano (prominent chords)');
    expect(prompt).toContain('Upright Bass (supporting bassline)');
    expect(prompt).toContain('Drum Kit (subtle background rhythm)');
    expect(prompt.indexOf('Trumpet')).toBeLessThan(prompt.indexOf('Drum Kit'));
    expect(prompt).toMatch(/Direction \(Diversity\)/);
  });

  it('includes initial knob settings (including Density, Brightness, Variation, Guidance) and resolves conflicts', async () => {
    const h = await makeHelper(helper => {
      helper.setGenerationMode('QUALITY');
      helper.setWeightedPrompts(new Map([
        ['k0', { promptId: 'k0', text: 'Density', weight: 1.6, volume: 0.8, color: '#fff' }],
        ['k1', { promptId: 'k1', text: 'Space', weight: 0.4, volume: 0.2, color: '#fff' }], // conflicts with Density
        ['k2', { promptId: 'k2', text: 'Brightness', weight: 1.5, volume: 0.75, color: '#fff' }],
        ['k3', { promptId: 'k3', text: 'Variation', weight: 0.5, volume: 0.25, color: '#fff' }],
        ['k4', { promptId: 'k4', text: 'Guidance', weight: 1.4, volume: 0.7, color: '#fff' }],
      ]));
    });
    const prompt = h.buildSongPrompt();
    expect(prompt).toMatch(/strong busy, note-dense playing/);
    expect(prompt).toMatch(/strong bright, sparkling tone/);
    expect(prompt).toMatch(/subtle evolving variations/);
    expect(prompt).not.toMatch(/spacious, natural reverb/); // weaker conflicting knob dropped
    expect(prompt).toMatch(/Adherence: follow the specified/);
    expect(prompt).toMatch(/Direction \(Quality\)/);
  });

  it('describes DJ personality and section plan cleanly without leaking DJ names or competing instruments', async () => {
    const h = await makeHelper(helper => {
      helper.setGlobalSettings({ genre: 'Hawaiian', style: 'Traditional Hula', key: 'C Major', bpm: 100, meter: '4/4' });
      helper.setGenerationMode('DIVERSITY');
      helper.setDjPersonality({
        name: 'Viktor', country: 'Russia', eagerness: 80, diversity: 90, complexity: 85, energy: 80, atmosphere: 75,
        channels: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        arranging: ['slow build', 'grand finale'], habits: 85,
      });
      helper.setConductorMode(true);
    });
    const prompt = h.buildSongPrompt();
    expect(prompt).toMatch(/Performance character:/);
    expect(prompt).toMatch(/high-energy drive/);
    expect(prompt).toMatch(/intricate counterpoint/);
    expect(prompt).toMatch(/Song structure \(\d+ bars total/);
    expect(prompt).not.toMatch(/DJ Viktor/i);
    expect(prompt).not.toMatch(/ukulele|slack key/i);
  });

  it('builds a vocal song prompt with structured sections and separated lyrics in VOCALIZATION mode', async () => {
    const h = await makeHelper(helper => {
      helper.setGenerationMode('VOCALIZATION');
      helper.setMood('Dreamy');
      helper.setInstruments(band({ lead: ch('Solo Female') }));
      helper.setLyrics('[Verse 1]\nMidnight lights along the bay', 'English', false);
    });
    const prompt = h.buildSongPrompt();
    expect(prompt).toContain('### MUSIC DESCRIPTION');
    expect(prompt).toContain('### MUSIC PARAMETERS');
    expect(prompt).toContain('### MOOD & EXPRESSION');
    expect(prompt).toContain('### STRUCTURE & ARRANGEMENT');
    expect(prompt).toContain('### LYRICS');
    expect(prompt).toContain('song with vocals');
    expect(prompt).toContain('Vocals:');
    expect(prompt).toMatch(/Direction \(Vocals\)/);
    expect(prompt.indexOf('### MUSIC DESCRIPTION')).toBeLessThan(prompt.indexOf('### MUSIC PARAMETERS'));
    expect(prompt.indexOf('### MUSIC PARAMETERS')).toBeLessThan(prompt.indexOf('### MOOD & EXPRESSION'));
    expect(prompt.indexOf('### MOOD & EXPRESSION')).toBeLessThan(prompt.indexOf('### LYRICS'));
    expect(prompt).toContain('### LYRICS\nLanguage: English\nDelivery: Sing these lyrics verbatim with clear pronunciation.\n\n[Verse 1]\nMidnight lights along the bay');
  });

  it('routes record() directly to renderSong() instead of the retired live model', async () => {
    const h = await makeHelper(helper => helper.setGenerationMode('DIVERSITY'));
    const spy = vi.spyOn(h, 'renderSong').mockResolvedValue(true);
    await h.record();
    expect(spy).toHaveBeenCalledOnce();
  });
});
