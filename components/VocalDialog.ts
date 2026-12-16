import { css, html, LitElement } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { chooseLyricsLanguage } from '../music/vocabulary';

import type { NoDetail } from '../utils/events';
export interface VocalDialogEvents {
  'vocal-dialog-cancelled': NoDetail;
  'request-lyrics-generation': { genre: string; lang: string; verseCount: number; lineCount: number };
  'voice-lock-changed': boolean;
  /** A short notice for the toast */
  'toast': string;
  'voices-applied': { solos: string[]; choir: string };
  'send-vocal-command': string;
  'lyrics-set': string;
  /** The sponge wiped the lyrics, the title and the voices. */
  'lyrics-cleared': NoDetail;
}

@customElement('vocal-dialog')
export class VocalDialog extends LitElement {
  /** The events it sends (a type only: see utils/events.ts) */
  declare readonly __events?: VocalDialogEvents;
  @property({ type: Boolean, reflect: true }) show = false;
  @property({ type: String }) genre = 'Pop';
  /** Style of the main bar: the voice dice pick the lyrics language for it (Japanese Folk sings Japanese). */
  @property({ type: String }) musicStyle = '';
  
  /** Lyrics you typed or generated for this song: real words in the chosen language, or open vowels. */
  @property({ type: String }) vocalText = '';
  @property({ type: Boolean }) generating = false;
  /** Why the last lyrics request failed: shown in the lyrics tab in place of the lyrics hint. */
  @property({ type: String }) lyricsError = '';
  /** The song's name: becomes the file name when the song is downloaded. */
  @property({ type: String }) songName = '';
  @state() private tab: 'voices' | 'lyrics' = 'voices';
  @state() private lyricsLang = 'Auto';
  /** Language locked: the voice dice keep the language. Unlocked: the dice pick one that suits the style. Generate never changes it. */
  @state() private langLocked = false;
  /** Locked: the dice put exactly these voices on stage. (The DJ only rolls the dialog when it has no voices at all.) */
  @property({ type: Boolean }) locked = false;
  private languages = ['Auto', 'English', 'Spanish', 'French', 'Portuguese', 'Italian', 'German', 'Latin', 'Korean', 'Japanese', 'Mandarin Chinese', 'Hindi', 'Punjabi', 'Tamil', 'Arabic', 'Turkish', 'Indonesian', 'Greek', 'Russian', 'Romanian', 'Swahili', 'Zulu', 'Yoruba', 'Irish Gaelic', 'Hawaiian'];
  @state() private activeSoloVoices = {
    'Soprano': false,
    'Alto': false,
    'Tenor': false,
    'Baritone': false
  };
  @state() private selectedChoir = 'None';
  private choirOptions = ['None', 'Church', 'Chamber', 'Gospel', 'Military', 'Youth', 'Children', 'Mixed'];

  static styles = css`
    :host { pointer-events: none; display: block; }
    :host([show]) { pointer-events: auto; }
    .modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.7);
      display: flex;
      justify-content: center;
      align-items: center;
      z-index: 999999;
      pointer-events: auto;
    }
    .vocal-prompt-overlay {
      background: var(--surface-color);
      border: 1px solid var(--border-color);
      padding: 24px;
      display: flex;
      flex-direction: column;
      gap: 16px;
      box-shadow: 0 0 30px rgba(0,0,0,0.8);
      border-radius: 20px;
      width: 352px; /* 10% wider than 320px */
      position: relative;
    }
    h3 { margin: 0 0 5px 0; color: var(--text-color); font-size: 16px; }
    .label { font-size: 12px; color: var(--text-muted); font-weight: bold; margin-bottom: 4px; display: block; }
    .voice-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
      margin-bottom: 12px;
    }
    .checkbox-item, .radio-item {
      display: flex;
      align-items: center;
      gap: 8px;
      color: var(--text-color);
      cursor: pointer;
      padding: 6px 8px;
      border: 1px solid var(--border-color);
      border-radius: 6px;
      transition: background 0.2s;
      font-size: 13px;
    }
    .checkbox-item:hover, .radio-item:hover { background: var(--bg-color); }
    .radio-item {
      position: relative;
      padding-left: 28px !important;
    }
    .radio-item::before {
      content: '';
      position: absolute;
      left: 8px;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      border: 1px solid var(--border-color);
      background: var(--bg-color);
    }
    .radio-item.active::before {
      background: var(--accent-color);
      border-color: var(--accent-color);
      box-shadow: inset 0 0 0 2px var(--bg-color);
    }
    .checkbox-item.active, .radio-item.active { 
      border-color: var(--accent-color); 
      background: var(--bg-color); 
      color: var(--accent-color);
      font-weight: bold;
    }
    
    .tabs { display: flex; gap: 6px; }
    .tab-btn {
      flex: 1; padding: 6px; border: 1px solid var(--border-color); border-radius: 6px;
      background: var(--bg-color); color: var(--text-muted); font-size: 12px; letter-spacing: 1px;
    }
    .tab-btn.active { border-color: var(--accent-color); color: var(--accent-color); }
    .lyrics-tools { display: flex; gap: 8px; align-items: stretch; margin-bottom: 4px; }
    .lyrics-tools select {
      flex: 1; min-width: 0; padding: 6px; border-radius: 6px; background: var(--bg-color);
      color: var(--text-color); border: 1px solid var(--border-color); font-size: 12px;
    }
    .lang-lock {
      flex: 0 0 auto; width: 28px; padding: 0; border-radius: 6px; border: 1px solid var(--border-color);
      background: var(--bg-color); color: var(--text-color); font-size: 12px; cursor: pointer;
    }
    .lang-lock.active { border-color: var(--accent-color); background: var(--accent-color); color: #000; }
    .generate-btn, .copy-btn { flex: 1; padding: 6px 10px; background: #0b4c0b; color: #fff; cursor: pointer; border: none; border-radius: 6px; font-size: 12px; }
    .generate-btn:hover, .copy-btn:hover { background: #1e601e; }
    .generate-btn[disabled], .copy-btn[disabled] { cursor: not-allowed; background: #333; }
    .slider-container { margin: 0 0 12px 0; }
    input[type=range] { 
      width: 100%; 
      margin-top: 4px; 
      accent-color: var(--accent-color); 
      filter: brightness(0.8);
      opacity: 0.8;
    }
    input[type=range]:hover { filter: brightness(1); opacity: 1; }

    .dialog-buttons {
      display: flex;
      gap: 10px;
      margin-top: 10px;
    }
    button {
      flex: 1;
      padding: 10px;
      cursor: pointer;
      border: none;
      border-radius: 8px;
      font-weight: 600;
      transition: opacity 0.2s;
    }
    .close-x-btn {
      position: absolute;
      top: 10px;
      right: 10px;
      width: 24px;
      height: 24px;
      border-radius: 50%;
      border: 1px solid var(--border-color);
      background: var(--bg-color);
      color: var(--text-color);
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      font-size: 14px;
    }
    /* Header row: the title on the left, the tool buttons on the right (the close button sits in the corner) */
    .head-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding-right: 32px; margin-bottom: 6px; }
    .head-row h3 { margin: 0; }
    .tools { display: flex; gap: 6px; }
    .tools .close-x-btn { position: static; }
    .close-x-btn:hover { background: var(--accent-color); color: #000; }
    .lock-btn { font-size: 12px; }
    .lock-btn.active { border-color: var(--accent-color); background: var(--accent-color); color: #000; }
    .random-dice-btn {
      width: 24px; height: 24px; border-radius: 50%; border: 1px solid var(--border-color);
      background: var(--bg-color); color: var(--text-color); cursor: pointer;
      display: flex; align-items: center; justify-content: center; font-size: 14px;
    }
    .random-dice-btn:hover { background: var(--accent-color); color: #000; }
    
    .apply-btn { background: #1e601e; color: #fff; }
    .cancel-btn { background: transparent; border: 1px solid var(--border-color); color: var(--text-color); }
    .apply-btn:hover, .cancel-btn:hover { background: var(--accent-color); color: #000; }
  `;

  render() {
    if (!this.show) return html``;
    return html`
      <div class="modal-backdrop" @click=${(e: Event) => { if (e.target === e.currentTarget) this.show = false; }}>
        <div class="vocal-prompt-overlay">
            <button class="close-x-btn" @click=${() => this.show = false}>✕</button>
            <input type="file" id="uploadInput" style="display:none" @change=${this.loadSongFile} accept=".json">
            <div class="head-row">
              <h3>Song Setup</h3>
              <div class="tools">
            <button class="close-x-btn" @click=${() => this.wipeAll()} title="Clear: remove the lyrics and the song title, unselect all voices">🧽</button>
            <button class="close-x-btn" @click=${() => this.rollDice()} title="Pick voices that suit the genre and style (unless locked). With no lyrics yet, also writes lyrics and a song title">🎲</button>
            <button class="close-x-btn" @click=${this.triggerUpload} title="Upload Settings">⬆</button>
            <button class="close-x-btn" @click=${this.saveSongFile} title="Download Settings">⬇</button>
            <button class="close-x-btn lock-btn ${this.locked ? 'active' : ''}" @click=${() => this.toggleLock()}
                    title=${this.locked ? 'Voice settings locked: the dice put exactly these voices on stage' : 'Lock the voice settings so the dice use exactly these voices'}>${this.locked ? '🔒' : '🔓'}</button>

              </div>
            </div>
            <div class="slider-container">
              <label class="label">Title</label>
              <input type="text" aria-label="Title" .value=${this.songName} @input=${(e: Event) => this.songName = (e.target as HTMLInputElement).value} style="width:100%; box-sizing:border-box; padding:4px;">
            </div>

            ${this.renderSolo()}

            <div class="tabs">
                <button class="tab-btn ${this.tab === 'voices' ? 'active' : ''}" @click=${() => this.tab = 'voices'}>CHOIR</button>
                <button class="tab-btn ${this.tab === 'lyrics' ? 'active' : ''}" @click=${() => this.tab = 'lyrics'}>LYRICS</button>
            </div>

            ${this.tab === 'voices' ? this.renderChoir() : this.renderLyrics()}

            <div class="dialog-buttons">
                <button class="cancel-btn" @click=${() => this.cancelSelection()}>Cancel</button>
                <button class="apply-btn" @click=${() => this.applySelection()}>Apply</button>
            </div>
        </div>
      </div>
    `;
  }

  private cancelSelection() {
      this.activeSoloVoices = { Soprano: false, Alto: false, Tenor: false, Baritone: false };
      this.selectedChoir = 'None';
      this.vocalText = '';
      this.songName = '';
      this.dispatchEvent(new CustomEvent('vocal-dialog-cancelled', { 
          bubbles: true, 
          composed: true 
      }));
      this.show = false;
  }

  /**
   * Dice: randomizes what is not locked. The voices (solo formation and choir) change unless the voice settings are
   * locked; the language changes unless the language is locked. Lyrics and song title are never touched, and the
   * voice mode is not switched on or off (the formation only reaches the channels with Apply).
   */
  /** Reset button (power): clears the song (lyrics, title, voices, choir) without closing or firing cancel. */
  public resetSong() {
      this.activeSoloVoices = { Soprano: false, Alto: false, Tenor: false, Baritone: false };
      this.selectedChoir = 'None';
      this.vocalText = '';
      this.songName = '';
      this.lyricsError = '';
  }

  /** The DJ found no voices: it rolls the whole dialog (voices, choir, language), also when the settings are locked. */
  public randomizeForDj() { if (!this.locked) this.randomizeFormation(true); }

  /** Voices or a choir are chosen in the dialog. */
  public get hasVoiceSetup() { const v = this.getVoices(); return v.solos.length > 0 || v.choir !== 'None'; }

  /** A random formation that suits the genre and the style (rap gets male voices, opera a quartet and a church choir...). */
  private suggestVoices(): { solos: string[]; choir: string } {
      const t = `${this.genre} ${this.musicStyle}`.toLowerCase();
      const has = (...w: string[]) => w.some(k => t.includes(k));
      const one = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
      const chance = (p: number) => Math.random() < p;
      if (has('child', 'lullaby', 'nursery', 'kids')) return { solos: ['Soprano'], choir: chance(0.6) ? 'Children' : 'None' };
      if (has('gospel')) return { solos: one([['Soprano', 'Tenor'], ['Alto'], ['Soprano', 'Alto', 'Tenor']]), choir: 'Gospel' };
      if (has('opera', 'classical', 'baroque', 'choral', 'sacred', 'gregorian', 'church', 'medieval', 'requiem', 'orchestral'))
          return { solos: one([['Soprano', 'Tenor'], ['Soprano', 'Alto', 'Tenor', 'Baritone'], ['Soprano']]), choir: one(['Church', 'Chamber', 'Mixed']) };
      if (has('military', 'march', 'anthem', 'sea shanty', 'shanty')) return { solos: ['Baritone', 'Tenor'], choir: 'Military' };
      if (has('rap', 'hip hop', 'hip-hop', 'trap', 'drill', 'grime', 'reggaeton')) return { solos: one([['Baritone'], ['Tenor'], ['Baritone', 'Tenor']]), choir: 'None' };
      if (has('metal', 'rock', 'punk', 'grunge', 'hardcore', 'emo')) return { solos: one([['Baritone'], ['Tenor'], ['Tenor', 'Baritone']]), choir: chance(0.2) ? 'Mixed' : 'None' };
      if (has('folk', 'country', 'bluegrass', 'blues', 'celtic', 'acoustic', 'singer')) return { solos: one([['Alto'], ['Baritone'], ['Alto', 'Baritone']]), choir: 'None' };
      if (has('jazz', 'soul', 'r&b', 'rnb', 'funk', 'bossa', 'swing', 'lounge')) return { solos: one([['Alto'], ['Soprano'], ['Tenor'], ['Alto', 'Tenor']]), choir: chance(0.2) ? 'Gospel' : 'None' };
      if (has('pop', 'dance', 'disco', 'k-pop', 'j-pop', 'synth', 'house', 'edm', 'trance', 'electro', 'techno', 'indie'))
          return { solos: one([['Soprano'], ['Alto'], ['Soprano', 'Tenor'], ['Alto', 'Baritone']]), choir: 'None' };
      return { solos: one([['Soprano'], ['Alto'], ['Tenor'], ['Baritone'], ['Alto', 'Tenor']]), choir: chance(0.25) ? 'Mixed' : 'None' };
  }

  /** The dice button: re-rolls what is not locked, and writes lyrics and a title when there are no lyrics yet. */
  private rollDice() {
      this.randomizeFormation();
      if (!this.vocalText.trim() && !this.generating) this.requestGeneration();
  }

  /** The sponge: wipes the lyrics and the song title and unselects every voice and choir. */
  private wipeAll() {
      this.vocalText = '';
      this.songName = '';
      this.lyricsError = '';
      this.setVoices([], 'None');
      this.dispatchEvent(new CustomEvent('lyrics-cleared', { bubbles: true, composed: true }));
  }

  private randomizeFormation(force = false) {
      if (!this.locked || force) {
          // Voices and choir that suit the genre and the style
          const pick = this.suggestVoices();
          this.setVoices(pick.solos, pick.choir);
      }

      // Language unlocked: the dice pick one that suits the style (then the genre) and show it in the dropdown
      if (!this.langLocked) {
          const pick = chooseLyricsLanguage(this.genre, this.musicStyle);
          this.lyricsLang = this.languages.includes(pick) ? pick : 'Auto';
      }
      
      this.requestUpdate();
  }

  private renderSolo() {
    return html`
      <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
        <span class="label">FORMATION</span>
      </div>
      <div class="voice-grid">
          ${Object.keys(this.activeSoloVoices).map(voice => html`
              <div class="checkbox-item ${this.activeSoloVoices[voice as keyof typeof this.activeSoloVoices] ? 'active' : ''}"
                   @click=${() => this.toggleSolo(voice as keyof typeof this.activeSoloVoices)}>
                  <input type="checkbox" .checked=${this.activeSoloVoices[voice as keyof typeof this.activeSoloVoices]} style="pointer-events:none">
                  ${voice}
              </div>
          `)}
      </div>`;
  }

  // The CHOIR label is replaced by the CHOIR / LYRICS tab buttons above
  private renderChoir() {
    return html`
      <div class="voice-grid">
          ${this.choirOptions.map(option => html`
              <div class="radio-item ${this.selectedChoir === option ? 'active' : ''}" @click=${() => this.selectedChoir = option}>${option}</div>
          `)}
      </div>`;
  }

  private renderLyrics() {
    return html`
      <div class="lyrics-tools">
          <select @change=${(e: Event) => this.lyricsLang = (e.target as HTMLSelectElement).value} title="Language of the lyrics">
              ${this.languages.map(l => html`<option value=${l} .selected=${live(l === this.lyricsLang)}>${l === 'Auto' ? 'Auto (by style)' : l}</option>`)}
          </select>
          <button class="lang-lock ${this.langLocked ? 'active' : ''}" @click=${() => this.langLocked = !this.langLocked}
                  title=${this.langLocked ? 'Language locked: the voice dice keep it' : 'Language unlocked: the voice dice pick one that suits the style'}>${this.langLocked ? '🔒' : '🔓'}</button>
          <button class="generate-btn" ?disabled=${this.generating} @click=${() => this.requestGeneration()}>${this.generating ? 'Writing...' : 'Generate'}</button>
          <button class="copy-btn" ?disabled=${!this.vocalText.trim()} @click=${this.copyLyrics}>Copy</button>
      </div>
      ${this.lyricsError ? html`<div style="color:#ff3b30;font-size:12px;font-weight:700;margin-bottom:4px;overflow-wrap:anywhere">FAILED: ${this.lyricsError}</div>` : ''}
      <textarea rows="7" style="width:100%;box-sizing:border-box;background:var(--bg-color);color:var(--text-color);border:1px solid ${this.lyricsError ? '#ff3b30' : 'var(--border-color)'};border-radius:6px;padding:6px;font-size:12px;resize:vertical"
                placeholder=${this.lyricsError ? `FAILED: ${this.lyricsError}` : 'Write your own lyrics or generate them. Lyria treats them as a hint for the language and mood of the vocals.'}
                .value=${this.vocalText} @input=${(e: Event) => this.vocalText = (e.target as HTMLTextAreaElement).value}></textarea>`;
  }

  private requestGeneration() {
      if (this.generating) return;
      this.dispatchEvent(new CustomEvent('request-lyrics-generation', {
          detail: { genre: this.genre, lang: this.lyricsLang, verseCount: 0, lineCount: 0 }, bubbles: true, composed: true
      }));
  }

  private toggleLock() {
      this.locked = !this.locked;
      this.dispatchEvent(new CustomEvent('voice-lock-changed', { detail: this.locked, bubbles: true, composed: true }));
  }

  /** Language chosen for the lyrics ('Auto' = picked by genre). */
  public get language() { return this.lyricsLang; }
  private toggleSolo(voice: keyof typeof this.activeSoloVoices) {
      this.activeSoloVoices = { ...this.activeSoloVoices, [voice]: !this.activeSoloVoices[voice] };
  }

  public getVoices(): { solos: string[]; choir: string } {
      return { solos: Object.entries(this.activeSoloVoices).filter(([, on]) => on).map(([v]) => v), choir: this.selectedChoir };
  }

  /** Set the options without sending anything (used to mirror the channels). */
  public setVoices(solos: string[], choir: string) {
      this.activeSoloVoices = { Soprano: false, Alto: false, Tenor: false, Baritone: false };
      solos.forEach(v => { if (v in this.activeSoloVoices) this.activeSoloVoices[v as keyof typeof this.activeSoloVoices] = true; });
      this.selectedChoir = this.choirOptions.includes(choir) ? choir : 'None';
  }

  private triggerUpload() {
    this.shadowRoot?.getElementById('uploadInput')?.click();
  }

  private saveSongFile() {
      const data = JSON.stringify({
          solos: this.getVoices().solos,
          choir: this.getVoices().choir,
          vocalText: this.vocalText,
          lyricsLang: this.lyricsLang,
          langLocked: this.langLocked,
          genre: this.genre,
          style: window.topToolbar?.musicStyle || 'Synth-Pop',
          songName: this.songName
      });
      const blob = new Blob([data], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${this.songName.replace(/\s+/g, '_') || 'voice_settings'}.json`;
      a.click();
      URL.revokeObjectURL(url);
  }

  private loadSongFile(e: Event) {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (event) => {
          const data = JSON.parse(event.target?.result as string);
          this.setVoices(data.solos, data.choir);
          this.vocalText = data.vocalText;
          this.lyricsLang = data.lyricsLang;
          if (typeof data.langLocked === 'boolean') this.langLocked = data.langLocked;
          this.genre = data.genre;
          this.songName = data.songName;
          if (data.style && window.topToolbar) {
              window.topToolbar.musicStyle = data.style;
          }
          this.requestUpdate();
      };
      reader.readAsText(file);
  }

  private copyLyrics() {
      navigator.clipboard.writeText(this.vocalText).then(() => {
          this.dispatchEvent(new CustomEvent('toast', { detail: 'Lyrics copied to clipboard', bubbles: true, composed: true }));
      });
  }

  private applySelection() {
      const solos = Object.entries(this.activeSoloVoices)
          .filter(([_, active]) => active)
          .map(([voice]) => voice);
          
      const choirPart = this.selectedChoir !== 'None' ? `${this.selectedChoir} Choir` : '';
      
      const config = [...solos];
      if (choirPart) config.push(choirPart);
      
      const active = config.length > 0;
      
      // Instruction for Lyira with routing and volume
      // Lyria has no routing or per-voice volume: it only understands a short description of the voices
      const directive = active ? `VOCAL CONFIG: ${config.join(', ')}` : 'VOCAL CONFIG: None';
      
      // Your choice re-tunes the voice channels
      this.dispatchEvent(new CustomEvent('voices-applied', { detail: this.getVoices() }));
      this.dispatchEvent(new CustomEvent('send-vocal-command', { detail: directive }));
      this.dispatchEvent(new CustomEvent('lyrics-set', { detail: this.vocalText, bubbles: true, composed: true }));
      this.show = false;
  }
}
