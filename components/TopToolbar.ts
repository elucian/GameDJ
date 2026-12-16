
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/
import { css, html, LitElement } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { pickAnyStyle, pickHomeStyle, pickPreferredInstrument } from '../utils/DjPicks';
import { live } from 'lit/directives/live.js';
import type { PlaybackState, InstrumentSet } from '../types';
import { isVocalInstrument } from '../music/vocabulary';
import { FALLBACK_POOLS, getLyriaPool } from '../constants/instruments';
import { MOODS, canonicalMood } from '../constants/moods';
import { STYLE_MOODS, moodsFor, pickStyleMood } from '../constants/styleMoods';


import { uiSounds } from '../utils/UISounds';

import type { NoDetail } from '../utils/events';
export { MOODS };


interface StyleSignature {
    bpm: number;
    bpmRange: [number, number];
    meters: string[];
    keys: string[]; 
    mode: 'Natural' | 'Minor';
    defaultMode?: 'Lyra' | 'Band';
    mood: string;
    manifest: { lead: boolean; alto: boolean; harmonic: boolean; bass: boolean; rhythm: boolean };
    instrumentPools: { 
        lead: string[]; 
        alto: string[];
        harmonic: string[]; 
        bass: string[]; 
        rhythm: string[]; 
    };
}

interface GenreDefinition {
    genre: string;
    styles: Record<string, StyleSignature>;
}

export const MUSIC_DATA: Record<string, GenreDefinition> = {
  'Pop': {
    genre: 'Pop',
    styles: {
      'Synth-Pop': {
        bpm: 120, bpmRange: [100, 130], meters: ['4/4'], keys: ['C Minor', 'Bb Major', 'G Minor', 'Eb Major', 'F Minor', 'A Minor'], mode: 'Minor', mood: 'Energetic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Synthesizer', 'Bell Synth', 'Electric Guitar', 'Vocal Chops'], alto: ['Synthesizer', 'Pads', 'Electric Piano'], harmonic: ['Synthesizer', 'Pads', 'Electric Piano'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Electronic Drums', 'Drum Kit'] }
      },
      'Disco Pop': {
        bpm: 124, bpmRange: [115, 130], meters: ['4/4'], keys: ['D Major', 'G Major', 'A Major', 'E Minor', 'B Minor', 'C Major', 'F Major'], mode: 'Natural', mood: 'Groovy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Saxophone', 'Electric Guitar', 'Trumpet'], alto: ['Saxophone', 'Brass Section'], harmonic: ['Piano', 'Strings', 'Electric Piano'], bass: ['Electric Bass', 'Synth Bass'], rhythm: ['Drum Kit', 'Electronic Drums'] }
      },
      'K-Pop': {
        bpm: 128, bpmRange: [110, 145], meters: ['4/4'], keys: ['A Minor', 'E Minor', 'F# Minor', 'B Minor', 'C# Minor', 'G Major', 'C Major'], mode: 'Minor', mood: 'Energetic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Vocal Chops', 'Synthesizer'], alto: ['Bell Synth', 'Synthesizer'], harmonic: ['Synthesizer', 'Stab Chords'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Electronic Drums', 'Drum Kit'] }
      },
      'R&B': {
        bpm: 90, bpmRange: [60, 120], meters: ['4/4', '6/8'], keys: ['Ab Major', 'F Minor', 'Db Major', 'Eb Major', 'C Minor', 'Bb Major', 'Gb Major', 'B Major'], mode: 'Minor', mood: 'Sexy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { 
          lead: ['Vocal Chops', 'Synthesizer', 'Saxophone', 'Electric Guitar'], 
          alto: ['Electric Piano', 'Pads', 'Brass Section', 'Saxophone'], 
          harmonic: ['Electric Piano', 'Pads', 'Piano', 'Organ'], 
          bass: ['Synth Bass', 'Electric Bass'], 
          rhythm: ['Electronic Drums', 'Drum Kit'] 
        }
      },
      'Indie Pop': {
        bpm: 110, bpmRange: [90, 125], meters: ['4/4'], keys: ['G Major', 'C Major', 'D Major', 'A Major', 'E Major', 'B Major', 'F# Major'], mode: 'Natural', mood: 'Nostalgic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Electric Guitar', 'Whistle'], alto: ['Acoustic Guitar', 'Clarinet', 'Low Whistle'], harmonic: ['Acoustic Guitar', 'Piano'], bass: ['Electric Bass', 'Synth Bass'], rhythm: ['Drum Kit', 'Electronic Drums'] }
      },
      'Pop Rock': {
        bpm: 122, bpmRange: [110, 140], meters: ['4/4'], keys: ['E Major', 'A Major', 'G Major', 'D Major', 'B Major', 'C Major'], mode: 'Natural', mood: 'Uplifting',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Electric Guitar', 'Acoustic Guitar'], alto: ['Electric Guitar', 'Piano'], harmonic: ['Piano', 'Electric Guitar'], bass: ['Electric Bass', 'Synth Bass'], rhythm: ['Drum Kit', 'Electronic Drums'] }
      }
    }
  },
  'Hip Hop': {
    genre: 'Hip Hop',
    styles: {
      'Freestyle Rap': {
        bpm: 90, bpmRange: [80, 100], meters: ['4/4'], keys: ['C Minor', 'F Minor', 'A Minor', 'G Minor', 'D Minor'], mode: 'Minor', mood: 'Energetic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Male Rapper', 'Female Rapper', 'MC Vocals'], alto: ['Vocal Chops', 'Piano', 'Saxophone'], harmonic: ['Electric Piano', 'Pads', 'Piano'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Drum Kit', 'Electronic Drums'] }
      },
      'Boom Bap': {
        bpm: 92, bpmRange: [85, 98], meters: ['4/4'], keys: ['A Minor', 'D Minor', 'E Minor', 'C Minor', 'G Minor'], mode: 'Minor', mood: 'Groovy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Male Rapper', 'MC Vocals', 'Saxophone'], alto: ['Piano', 'Trumpet', 'Vibraphone'], harmonic: ['Electric Piano', 'Piano', 'Organ'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Drum Kit', 'Snare Drum', 'Bass Drum'] }
      },
      'Trap': {
        bpm: 140, bpmRange: [130, 150], meters: ['4/4'], keys: ['F# Minor', 'C Minor', 'G Minor', 'D Minor', 'A Minor'], mode: 'Minor', mood: 'Dark',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Male Rapper', 'Female Rapper', 'Bell Synth'], alto: ['Vocal Chops', 'Synthesizer', 'Bell Synth'], harmonic: ['Pads', 'Synthesizer', 'Stab Chords'], bass: ['Synth Bass'], rhythm: ['Electronic Drums', 'Cowbell'] }
      },
      'Old School': {
        bpm: 100, bpmRange: [92, 112], meters: ['4/4'], keys: ['C Major', 'G Major', 'E Minor', 'A Minor', 'F Major'], mode: 'Natural', mood: 'Party',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Male Rapper', 'MC Vocals', 'Synthesizer'], alto: ['Synthesizer', 'Electric Guitar', 'Trumpet'], harmonic: ['Electric Piano', 'Stab Chords', 'Organ'], bass: ['Electric Bass', 'Synth Bass'], rhythm: ['Drum Kit', 'Electronic Drums', 'Congas'] }
      },
      'Lo-Fi Hip Hop': {
        bpm: 78, bpmRange: [65, 90], meters: ['4/4'], keys: ['D Minor', 'A Minor', 'F Major', 'C Major', 'E Minor'], mode: 'Natural', mood: 'Peaceful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Electric Piano', 'Piano', 'Acoustic Guitar', 'Vibraphone'], alto: ['Saxophone', 'Flute', 'Vibraphone'], harmonic: ['Electric Piano', 'Pads', 'Piano'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Drum Kit', 'Shakers'] }
      },
      'G-Funk': {
        bpm: 94, bpmRange: [86, 102], meters: ['4/4'], keys: ['G Minor', 'D Minor', 'A Minor', 'F Minor'], mode: 'Minor', mood: 'Groovy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Male Rapper', 'Synthesizer'], alto: ['Synthesizer', 'Electric Guitar', 'Vocal Chops'], harmonic: ['Electric Piano', 'Organ', 'Pads'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Drum Kit', 'Electronic Drums'] }
      },
      'Drill': {
        bpm: 142, bpmRange: [136, 146], meters: ['4/4'], keys: ['F Minor', 'C# Minor', 'G Minor', 'A Minor'], mode: 'Minor', mood: 'Ominous',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Male Rapper', 'MC Vocals'], alto: ['Bell Synth', 'Strings', 'Pads'], harmonic: ['Pads', 'Strings', 'Synthesizer'], bass: ['Synth Bass'], rhythm: ['Electronic Drums', 'Industrial Percussion'] }
      },
      'Jazz Rap': {
        bpm: 88, bpmRange: [80, 98], meters: ['4/4'], keys: ['D Minor', 'G Minor', 'Bb Major', 'F Major', 'C Minor'], mode: 'Natural', mood: 'Soulful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Male Rapper', 'MC Vocals', 'Trumpet'], alto: ['Saxophone', 'Trumpet', 'Vibraphone', 'Flute'], harmonic: ['Piano', 'Electric Piano'], bass: ['Double Bass', 'Electric Bass'], rhythm: ['Drum Kit', 'Snare Drum'] }
      },
      'Conscious Rap': {
        bpm: 86, bpmRange: [78, 96], meters: ['4/4'], keys: ['A Minor', 'E Minor', 'C Minor', 'D Minor', 'F Major'], mode: 'Minor', mood: 'Sentimental',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Male Rapper', 'Female Rapper', 'MC Vocals'], alto: ['Piano', 'Strings', 'Cello'], harmonic: ['Piano', 'Strings', 'Electric Piano'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Drum Kit', 'Percussion'] }
      },
      'Cloud Rap': {
        bpm: 130, bpmRange: [120, 140], meters: ['4/4'], keys: ['E Minor', 'A Minor', 'F# Minor', 'D Major'], mode: 'Minor', mood: 'Dreamy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Male Rapper', 'Female Rapper', 'Vocal Chops'], alto: ['Bell Synth', 'Pads', 'Vocal Chops'], harmonic: ['Pads', 'Synthesizer', 'Electric Piano'], bass: ['Synth Bass'], rhythm: ['Electronic Drums'] }
      }
    }
  },
  'Blues': {
    genre: 'Blues',
    styles: {
      'Delta Blues': {
        bpm: 75, bpmRange: [60, 90], meters: ['4/4', '12/8'], keys: ['E Major', 'A Major', 'G Major', 'B Major', 'D Major'], mode: 'Natural', mood: 'Melancholic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Acoustic Guitar', 'Harmonica'], alto: ['Acoustic Guitar', 'Harmonica'], harmonic: ['Acoustic Guitar', 'Piano'], bass: ['Double Bass'], rhythm: [] }
      },
      'Chicago Blues': {
        bpm: 110, bpmRange: [90, 130], meters: ['4/4'], keys: ['A Major', 'D Major', 'G Major', 'C Major', 'E Major', 'F Major'], mode: 'Natural', mood: 'Groovy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Electric Guitar', 'Harmonica'], alto: ['Saxophone', 'Trumpet'], harmonic: ['Piano', 'Electric Guitar', 'Organ'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Drum Kit', 'Hand Drum'] }
      },
      'Texas Blues': {
        bpm: 130, bpmRange: [110, 160], meters: ['4/4'], keys: ['Eb Major', 'Bb Major', 'E Major', 'Ab Major', 'A Major', 'G Major'], mode: 'Natural', mood: 'Intense',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Electric Guitar', 'Harmonica'], alto: ['Electric Guitar', 'Organ'], harmonic: ['Piano', 'Electric Guitar', 'Organ'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Drum Kit', 'Hand Drum'] }
      },
      'Blues Rock': {
        bpm: 120, bpmRange: [100, 145], meters: ['4/4'], keys: ['E Minor', 'A Minor', 'D Minor', 'G Minor', 'B Minor', 'C Minor'], mode: 'Minor', mood: 'Energetic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Electric Guitar', 'Synthesizer', 'Harmonica'], alto: ['Organ', 'Electric Guitar'], harmonic: ['Organ', 'Electric Guitar', 'Piano'], bass: ['Electric Bass', 'Synth Bass'], rhythm: ['Drum Kit', 'Electronic Drums'] }
      },
      'Soul Blues': {
        bpm: 85, bpmRange: [70, 100], meters: ['4/4', '6/8'], keys: ['C Major', 'F Major', 'Bb Major', 'G Major', 'Eb Major', 'Ab Major'], mode: 'Natural', mood: 'Sentimental',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Trumpet', 'Saxophone', 'Harmonica'], alto: ['Trombone', 'Brass Section'], harmonic: ['Electric Piano', 'Brass Section', 'Organ'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Drum Kit', 'Hand Drum'] }
      }
    }
  },
  'Jazz': {
    genre: 'Jazz',
    styles: {
      'Acid Jazz': {
        bpm: 110, bpmRange: [100, 120], meters: ['4/4', '3/4'], keys: ['C Minor', 'A Minor', 'F Minor', 'D Minor', 'G Minor', 'Bb Minor', 'Eb Minor'], mode: 'Minor', mood: 'Groovy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Saxophone', 'Trumpet', 'Synthesizer'], alto: ['Vibraphone', 'Electric Piano'], harmonic: ['Electric Piano', 'Electric Guitar', 'Organ'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Drum Kit', 'Hand Drum'] }
      },
      'Jazz Fusion': {
        bpm: 130, bpmRange: [110, 150], meters: ['4/4', '5/4', '7/8'], keys: ['G Major', 'D Major', 'C Major', 'F Major', 'Bb Major', 'Eb Major', 'Ab Major'], mode: 'Natural', mood: 'Intense',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Electric Violin', 'Synthesizer'], alto: ['Electric Piano', 'Vibraphone'], harmonic: ['Electric Piano', 'Electric Guitar', 'Synthesizer'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Drum Kit', 'Electronic Drums'] }
      },
      'Bebop': {
        bpm: 180, bpmRange: [160, 240], meters: ['4/4'], keys: ['Bb Major', 'Eb Major', 'F Major', 'Ab Major', 'Db Major', 'G Major'], mode: 'Natural', mood: 'Energetic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Saxophone', 'Trumpet'], alto: ['Trumpet', 'Clarinet', 'Saxophone'], harmonic: ['Piano', 'Electric Piano'], bass: ['Double Bass', 'Electric Bass'], rhythm: ['Drum Kit'] }
      },
      'Cool Jazz': {
        bpm: 90, bpmRange: [70, 110], meters: ['4/4', '3/4'], keys: ['C Major', 'G Major', 'A Major', 'F Major', 'D Minor', 'Bb Major'], mode: 'Natural', mood: 'Peaceful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Trumpet', 'Clarinet'], alto: ['Saxophone', 'Flute'], harmonic: ['Piano', 'Electric Piano'], bass: ['Double Bass', 'Electric Bass'], rhythm: ['Drum Kit', 'Hand Drum'] }
      },
      'Smooth Jazz': {
        bpm: 95, bpmRange: [80, 110], meters: ['4/4'], keys: ['F Major', 'Bb Major', 'Eb Major', 'Ab Major', 'Db Major', 'G Major'], mode: 'Natural', mood: 'Romantic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Saxophone', 'Flute'], alto: ['Electric Piano', 'Vibraphone'], harmonic: ['Electric Piano', 'Electric Guitar', 'Pads'], bass: ['Electric Bass', 'Synth Bass'], rhythm: ['Drum Kit', 'Electronic Drums'] }
      }
    }
  },
  'Electronic': {
    genre: 'Electronic',
    styles: {
      'Techno': {
        bpm: 128, bpmRange: [124, 132], meters: ['4/4'], keys: ['C Minor', 'F Minor', 'G Minor', 'A Minor', 'D Minor', 'B Minor'], mode: 'Minor', mood: 'Intense',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Synthesizer', 'Bell Synth'], alto: ['Synthesizer', 'Pads'], harmonic: ['Pads', 'Synthesizer', 'Stab Chords'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Electronic Drums', 'Industrial Percussion'] }
      },
      'Drum & Bass': {
        bpm: 174, bpmRange: [165, 180], meters: ['4/4'], keys: ['F Minor', 'C Minor', 'G Minor', 'E Minor', 'Bb Minor', 'A Minor'], mode: 'Minor', mood: 'Energetic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Synthesizer', 'Bell Synth'], alto: ['Synthesizer', 'Pads'], harmonic: ['Pads', 'Synthesizer'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Electronic Drums', 'Industrial Percussion'] }
      },
      'Vaporwave': {
        bpm: 85, bpmRange: [70, 100], meters: ['4/4'], keys: ['E Major', 'A Major', 'D Major', 'B Major', 'F# Major', 'Db Major'], mode: 'Natural', mood: 'Dreamy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Saxophone', 'Synthesizer'], alto: ['Piano', 'Electric Piano'], harmonic: ['Electric Piano', 'Pads'], bass: ['Electric Bass', 'Synth Bass'], rhythm: ['Electronic Drums', 'Drum Kit'] }
      },
      'Deep House': {
        bpm: 122, bpmRange: [118, 126], meters: ['4/4'], keys: ['A Minor', 'E Minor', 'D Minor', 'G Minor', 'B Minor', 'C Minor'], mode: 'Minor', mood: 'Groovy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Piano', 'Synthesizer'], alto: ['Electric Piano', 'Pads'], harmonic: ['Pads', 'Electric Piano', 'Organ'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Electronic Drums', 'Hand Drum'] }
      },
      'Synthwave': {
        bpm: 110, bpmRange: [90, 130], meters: ['4/4'], keys: ['C Minor', 'G Minor', 'Bb Major', 'F Minor', 'Eb Major', 'A Minor', 'D Minor'], mode: 'Minor', mood: 'Nostalgic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Synthesizer', 'Bell Synth'], alto: ['Pads', 'Synthesizer'], harmonic: ['Pads', 'Synthesizer', 'Electric Piano'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Electronic Drums', 'Drum Kit'] }
      }
    }
  },
  'Rock': {
    genre: 'Rock',
    styles: {
      'Classic Rock': {
        bpm: 120, bpmRange: [100, 140], meters: ['4/4', '12/8'], keys: ['E Major', 'A Major', 'G Major', 'D Major', 'C Major', 'F Major'], mode: 'Natural', mood: 'Energetic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Electric Guitar', 'Acoustic Guitar'], alto: ['Piano', 'Organ', 'Electric Guitar'], harmonic: ['Organ', 'Electric Guitar', 'Piano'], bass: ['Electric Bass', 'Synth Bass'], rhythm: ['Drum Kit', 'Hand Drum'] }
      },
      'Shoegaze': {
        bpm: 110, bpmRange: [90, 120], meters: ['4/4'], keys: ['G Major', 'D Major', 'A Major', 'E Major', 'B Major', 'C# Minor'], mode: 'Natural', mood: 'Dreamy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Electric Guitar', 'Synthesizer'], alto: ['Electric Guitar', 'Strings'], harmonic: ['Strings', 'Electric Guitar', 'Pads'], bass: ['Electric Bass', 'Synth Bass'], rhythm: ['Drum Kit', 'Electronic Drums'] }
      },
      'Heavy Metal': {
        bpm: 150, bpmRange: [120, 190], meters: ['4/4', '3/4'], keys: ['E Minor', 'A Minor', 'D Minor', 'C# Minor', 'F# Minor', 'B Minor', 'G Minor'], mode: 'Minor', mood: 'Aggressive',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Electric Guitar'], alto: ['Electric Guitar', 'Organ'], harmonic: ['Electric Guitar', 'Organ'], bass: ['Electric Bass', 'Synth Bass'], rhythm: ['Drum Kit'] }
      },
      'Indie Rock': {
        bpm: 125, bpmRange: [110, 145], meters: ['4/4'], keys: ['D Major', 'G Major', 'C Major', 'A Major', 'E Major', 'F Major'], mode: 'Natural', mood: 'Uplifting',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Electric Guitar', 'Acoustic Guitar'], alto: ['Acoustic Guitar', 'Piano', 'Low Whistle'], harmonic: ['Acoustic Guitar', 'Piano', 'Electric Guitar'], bass: ['Electric Bass', 'Synth Bass'], rhythm: ['Drum Kit', 'Hand Drum'] }
      }
    }
  },
  'Ambient': {
    genre: 'Ambient',
    styles: {
      'Deep Space': {
        bpm: 60, bpmRange: [40, 80], meters: ['Free'], keys: ['C Minor', 'G Minor', 'D Minor', 'F Minor', 'Eb Minor', 'A Minor'], mode: 'Minor', mood: 'Mysterious',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Synthesizer', 'Ocarina'], alto: ['Pads', 'Synthesizer'], harmonic: ['Pads', 'Synthesizer'], bass: ['Synth Bass', 'Double Bass'], rhythm: [] }
      },
      'Lofi Chill': {
        bpm: 85, bpmRange: [75, 95], meters: ['4/4'], keys: ['A Minor', 'D Minor', 'E Minor', 'C Major', 'F Major', 'G Major', 'Bb Major'], mode: 'Minor', mood: 'Peaceful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Piano', 'Electric Piano', 'Ocarina'], alto: ['Electric Piano', 'Acoustic Guitar'], harmonic: ['Acoustic Guitar', 'Pads', 'Piano'], bass: ['Electric Bass', 'Synth Bass'], rhythm: ['Electronic Drums', 'Hand Drum'] }
      },
      'Cinematic': {
        bpm: 70, bpmRange: [50, 100], meters: ['4/4', '3/4'], keys: ['D Minor', 'G Minor', 'A Minor', 'C Minor', 'E Minor', 'F Minor', 'B Minor'], mode: 'Minor', mood: 'Cinematic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Cello', 'French Horn', 'Ocarina'], alto: ['Viola', 'French Horn'], harmonic: ['Strings', 'Piano'], bass: ['Double Bass', 'Timpani'], rhythm: ['Taiko Drums', 'Timpani'] }
      },
      'Nature Soundscape': {
        bpm: 50, bpmRange: [30, 70], meters: ['Free'], keys: ['F Major', 'C Major', 'G Major', 'D Major', 'Bb Major', 'Eb Major'], mode: 'Natural', mood: 'Peaceful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Flute', 'Pan Flute', 'Ocarina'], alto: ['Flute', 'Harp', 'Pan Flute'], harmonic: ['Pads', 'Harp'], bass: ['Double Bass', 'Synth Bass'], rhythm: [] }
      },
      'Dark Ambient': {
        bpm: 45, bpmRange: [30, 60], meters: ['Free'], keys: ['D Minor', 'Bb Minor', 'Ab Minor', 'C# Minor', 'F Minor', 'E Minor'], mode: 'Minor', mood: 'Ominous',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Synthesizer', 'Ocarina'], alto: ['Pads', 'Synthesizer'], harmonic: ['Pads', 'Synthesizer'], bass: ['Double Bass', 'Synth Bass'], rhythm: [] }
      },
      'Arctic Tundra': {
        bpm: 40, bpmRange: [30, 55], meters: ['Free'], keys: ['Eb Major', 'C Minor', 'F Minor', 'Db Major', 'Ab Major'], mode: 'Natural', mood: 'Ethereal',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Crystal Lead', 'Synthesizer', 'Ocarina'], alto: ['Pads', 'Crystal Lead'], harmonic: ['Pads', 'Synthesizer'], bass: ['Double Bass', 'Synth Bass'], rhythm: [] }
      },
      'Solar Wind': {
        bpm: 55, bpmRange: [45, 70], meters: ['Free'], keys: ['A Major', 'F# Minor', 'E Major', 'C# Minor', 'B Major'], mode: 'Natural', mood: 'Ethereal',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Synthesizer', 'Ocarina'], alto: ['Pads', 'Synthesizer'], harmonic: ['Pads', 'Synthesizer'], bass: ['Synth Bass', 'Double Bass'], rhythm: [] }
      },
      'Industrial Decay': {
        bpm: 65, bpmRange: [50, 80], meters: ['4/4', 'Free'], keys: ['F Minor', 'B Minor', 'C Minor', 'G# Minor', 'Eb Minor'], mode: 'Minor', mood: 'Ominous',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Synthesizer', 'Violin', 'Ocarina'], alto: ['Pads', 'Synthesizer'], harmonic: ['Pads', 'Synthesizer'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Industrial Percussion', 'Electronic Drums'] }
      },
      'Deep Forest': {
        bpm: 40, bpmRange: [40, 65], meters: ['Free', '4/4'], keys: ['G Major', 'E Minor', 'A Minor', 'C Major', 'D Major', 'F Major'], mode: 'Natural', mood: 'Mysterious',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Flute', 'Pan Flute', 'Ocarina'], alto: ['Clarinet', 'Flute', 'Low Whistle', 'Pan Flute'], harmonic: ['Harp', 'Acoustic Guitar'], bass: ['Double Bass', 'Synth Bass'], rhythm: [] }
      },
      'Australian Desert': {
        bpm: 45, bpmRange: [35, 60], meters: ['Free'], keys: ['D Minor', 'A Minor', 'E Minor', 'B Minor', 'G Minor'], mode: 'Minor', mood: 'Spiritual',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Didgeridoo', 'Flute', 'Ocarina'], alto: ['Bassoon', 'Flute'], harmonic: ['Pads', 'Synthesizer'], bass: ['Didgeridoo', 'Double Bass'], rhythm: ['Hand Drum', 'Taiko Drums'] }
      },
      'African Jungle': {
        bpm: 90, bpmRange: [75, 110], meters: ['4/4'], keys: ['F Major', 'C Major', 'G Major', 'Bb Major', 'D Major'], mode: 'Natural', mood: 'Energetic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Kalimba', 'Flute', 'Ocarina'], alto: ['Saxophone', 'Flute'], harmonic: ['Harp', 'Pads'], bass: ['Electric Bass', 'Synth Bass'], rhythm: ['Djembe', 'Hand Drum', 'Congas'] }
      },
      'Vast Ocean': {
        bpm: 35, bpmRange: [25, 50], meters: ['Free'], keys: ['Bb Major', 'Eb Major', 'F Major', 'Ab Major', 'Db Major'], mode: 'Natural', mood: 'Peaceful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Cello', 'Choir', 'Ocarina'], alto: ['Pads', 'French Horn'], harmonic: ['Pads', 'Harp'], bass: ['Double Bass', 'Synth Bass'], rhythm: [] }
      }
    }
  },
  'Gaming': {
    genre: 'Gaming',
    styles: {
      '8-Bit Retro': {
        bpm: 140, bpmRange: [120, 160], meters: ['4/4'], keys: ['C Major', 'G Major', 'F Major', 'A Minor', 'D Minor', 'E Minor'], mode: 'Natural', mood: 'Whimsical',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Pulse Wave', 'Synthesizer', 'Ocarina'], alto: ['Synthesizer', 'Marimba'], harmonic: ['Synthesizer', 'Stab Chords'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Electronic Drums', 'Drum Kit'] }
      },
      'Epic Boss': {
        bpm: 150, bpmRange: [130, 170], meters: ['4/4', '7/8'], keys: ['E Minor', 'D Minor', 'B Minor', 'C Minor', 'F Minor', 'G Minor'], mode: 'Minor', mood: 'Intense',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Synthesizer', 'Organ', 'Ocarina'], alto: ['Brass Section', 'Organ'], harmonic: ['Brass Section', 'Strings'], bass: ['Synth Bass', 'Timpani', 'Electric Bass'], rhythm: ['Taiko Drums', 'Timpani'] }
      },
      'RPG Adventure': {
        bpm: 115, bpmRange: [90, 140], meters: ['3/4', '4/4'], keys: ['G Major', 'D Major', 'E Minor', 'A Minor', 'F Major', 'C Major'], mode: 'Natural', mood: 'Epic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Violin', 'Oboe', 'Ocarina'], alto: ['Flute', 'Viola'], harmonic: ['Harp', 'Acoustic Guitar', 'Strings'], bass: ['Double Bass', 'Cello'], rhythm: ['Hand Drum', 'Timpani'] }
      },
      'Cyberpunk': {
        bpm: 105, bpmRange: [90, 120], meters: ['4/4'], keys: ['C Minor', 'F Minor', 'Gb Major', 'Eb Minor', 'Bb Minor', 'G Minor'], mode: 'Minor', mood: 'Intense',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Synthesizer', 'Ocarina'], alto: ['Synthesizer', 'Pads'], harmonic: ['Synthesizer', 'Pads'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Electronic Drums', 'Industrial Percussion'] }
      },
      'Stealth': {
        bpm: 90, bpmRange: [75, 110], meters: ['4/4', '5/4'], keys: ['A Minor', 'E Minor', 'D Minor', 'F# Minor', 'B Minor', 'G Minor'], mode: 'Minor', mood: 'Tense',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Synthesizer', 'Trumpet', 'Ocarina'], alto: ['Synthesizer', 'Pads'], harmonic: ['Pads', 'Piano'], bass: ['Synth Bass', 'Double Bass'], rhythm: ['Electronic Drums', 'Hand Drum'] }
      },
      'Dungeon Crawler': {
        bpm: 70, bpmRange: [50, 90], meters: ['4/4', '3/4'], keys: ['D Minor', 'A Minor', 'G Minor', 'E Phrygian', 'B Minor'], mode: 'Minor', mood: 'Dark',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Cello', 'Oboe', 'Ocarina'], alto: ['Viola', 'Cello'], harmonic: ['Strings', 'Organ'], bass: ['Double Bass', 'Cello'], rhythm: ['Taiko Drums', 'Timpani'] }
      },
      'Racing Arcade': {
        bpm: 160, bpmRange: [140, 180], meters: ['4/4'], keys: ['G Major', 'E Major', 'A Major', 'F Major', 'D Major', 'B Major'], mode: 'Natural', mood: 'Energetic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Electric Guitar', 'Synthesizer', 'Ocarina'], alto: ['Synthesizer', 'Electric Guitar'], harmonic: ['Pads', 'Synthesizer'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Drum Kit', 'Electronic Drums'] }
      },
      'Cozy Simulation': {
        bpm: 95, bpmRange: [80, 110], meters: ['4/4', '3/4'], keys: ['C Major', 'G Major', 'F Major', 'D Major', 'A Major', 'Bb Major'], mode: 'Natural', mood: 'Peaceful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Clarinet', 'Whistle', 'Ocarina'], alto: ['Flute', 'Ukulele'], harmonic: ['Ukulele', 'Acoustic Guitar', 'Piano'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Hand Drum', 'Shakers'] }
      },
      'Platformer Bounce': {
        bpm: 132, bpmRange: [110, 150], meters: ['4/4'], keys: ['C Major', 'F Major', 'G Major', 'Bb Major', 'D Major', 'Eb Major'], mode: 'Natural', mood: 'Joyful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Synthesizer', 'Marimba', 'Ocarina'], alto: ['Marimba', 'Woodblock'], harmonic: ['Synthesizer', 'Ukulele'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Electronic Drums', 'Drum Kit'] }
      },
      'Survival Horror': {
        bpm: 60, bpmRange: [40, 80], meters: ['Free', '3/4'], keys: ['D Minor', 'Eb Minor', 'F Minor', 'C# Minor', 'G Minor', 'B Minor'], mode: 'Minor', mood: 'Ominous',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Violin', 'Choir', 'Ocarina'], alto: ['Viola', 'Pads'], harmonic: ['Pads', 'Piano'], bass: ['Double Bass', 'Synth Bass'], rhythm: ['Electronic Drums', 'Industrial Percussion'] }
      },
      'Victory Theme': {
        bpm: 135, bpmRange: [120, 150], meters: ['4/4'], keys: ['C Major', 'Eb Major', 'F Major', 'Bb Major', 'D Major', 'G Major'], mode: 'Natural', mood: 'Triumphal',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { 
            lead: ['Trumpet', 'Synthesizer', 'Electric Guitar', 'Brass Section', 'Ocarina'], 
            alto: ['French Horn', 'Synthesizer', 'Strings', 'Trumpet'], 
            harmonic: ['Brass Section', 'Strings', 'Synthesizer'], 
            bass: ['Tuba', 'Synth Bass', 'Timpani', 'Electric Bass'], 
            rhythm: ['Snare Drum', 'Cymbals', 'Timpani', 'Taiko Drums'] 
        }
      }
    }
  },
  'Classic': {
    genre: 'Classic',
    styles: {
      'Baroque': {
        bpm: 80, bpmRange: [60, 100], meters: ['4/4', '3/4'], keys: ['G Major', 'C Major', 'D Major', 'A Minor', 'D Minor', 'F Major'], mode: 'Natural', mood: 'Elegant',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { 
            lead: ['Violin', 'Oboe', 'Trumpet', 'Recorder', 'Flute', 'Harpsichord', 'Organ'], 
            alto: ['Viola', 'Flute', 'Recorder', 'Oboe', 'Violin', 'Clarinet'], 
            harmonic: ['Harpsichord', 'Harp', 'Strings', 'Organ', 'Lute', 'Piano'], 
            bass: ['Cello', 'Double Bass', 'Bassoon', 'Tuba', 'Organ'], 
            rhythm: ['Timpani', 'Snare Drum']
        }
      },
      'Romantic': {
        bpm: 70, bpmRange: [50, 90], meters: ['3/4', '4/4'], keys: ['Eb Major', 'Ab Major', 'C Minor', 'F Minor', 'G Minor', 'Bb Major', 'Db Major'], mode: 'Minor', mood: 'Romantic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { 
            lead: ['Cello', 'Violin', 'Piano', 'Clarinet', 'French Horn', 'Oboe', 'Flute'], 
            alto: ['Viola', 'French Horn', 'Clarinet', 'English Horn', 'Trumpet', 'Cello'], 
            harmonic: ['Piano', 'Strings', 'Harp', 'Woodwinds', 'Brass Section'], 
            bass: ['Double Bass', 'Tuba', 'Trombone', 'Bassoon', 'Cello', 'Timpani'], 
            rhythm: ['Timpani', 'Snare Drum', 'Cymbals', 'Bass Drum'] 
        }
      },
      'Impressionist': {
        bpm: 65, bpmRange: [40, 85], meters: ['Free', '3/4', '4/4'], keys: ['Gb Major', 'Db Major', 'Cb Major', 'Eb Minor', 'Bb Minor', 'Ab Major', 'F# Major'], mode: 'Natural', mood: 'Dreamy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { 
            lead: ['Flute', 'Harp', 'Oboe', 'Clarinet', 'Violin', 'English Horn', 'Piano'], 
            alto: ['Clarinet', 'Flute', 'Viola', 'English Horn', 'French Horn', 'Harp'], 
            harmonic: ['Piano', 'Harp', 'Strings', 'Woodwinds', 'Celesta', 'Vibraphone'], 
            bass: ['Cello', 'Double Bass', 'Bass Clarinet', 'Bassoon', 'Harp'], 
            rhythm: ['Wind Chimes', 'Triangle', 'Cymbals'] 
        }
      },
      'Modern Classical': {
        bpm: 110, bpmRange: [80, 150], meters: ['4/4', '5/8', '7/8'], keys: ['C Major', 'F Minor', 'D Major', 'A Major', 'Eb Major', 'G Minor', 'B Minor'], mode: 'Natural', mood: 'Intense',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { 
            lead: ['Violin', 'Clarinet', 'Piano', 'Marimba', 'Xylophone', 'Trumpet', 'Cello'], 
            alto: ['Viola', 'Flute', 'Saxophone', 'French Horn', 'Clarinet', 'Oboe'], 
            harmonic: ['Piano', 'Marimba', 'Strings', 'Brass Section', 'Woodwinds'], 
            bass: ['Double Bass', 'Cello', 'Tuba', 'Bass Trombone', 'Bassoon'], 
            rhythm: ['Hand Drum', 'Woodblock', 'Snare Drum', 'Timpani', 'Suspended Cymbal'] 
        }
      },
      'Opera/Dramatic': {
        bpm: 75, bpmRange: [50, 110], meters: ['4/4', '3/4'], keys: ['D Minor', 'G Minor', 'A Major', 'C Major', 'E Minor', 'F Major', 'Bb Major'], mode: 'Minor', mood: 'Dramatic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { 
            lead: ['Cello', 'Violin', 'Oboe', 'Trumpet', 'Soprano Voice', 'Tenor Voice'],
            alto: ['Viola', 'Choir', 'French Horn', 'English Horn', 'Clarinet'], 
            harmonic: ['Strings', 'Organ', 'Brass Section', 'Harp', 'Piano', 'Choir'], 
            bass: ['Double Bass', 'Tuba', 'Trombone', 'Bassoon', 'Timpani'], 
            rhythm: ['Timpani', 'Gong', 'Cymbals', 'Snare Drum'] 
        }
      },
      'Viennese Waltz': {
        bpm: 170, bpmRange: [140, 200], meters: ['3/4'], keys: ['D Major', 'G Major', 'C Major', 'F Major', 'Bb Major', 'Eb Major', 'A Major'], mode: 'Natural', mood: 'Elegant',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { 
            lead: ['Violin', 'Flute', 'Piano', 'Accordion', 'Clarinet', 'Oboe'], 
            alto: ['Viola', 'French Horn', 'Clarinet', 'Violin', 'Flute'], 
            harmonic: ['Piano', 'Strings', 'Accordion', 'Harp', 'French Horn'], 
            bass: ['Double Bass', 'Cello', 'Tuba', 'Bassoon'], 
            rhythm: ['Snare Drum', 'Triangle'] 
        }
      },
      'Minimalist Classical': {
        bpm: 120, bpmRange: [100, 140], meters: ['4/4', '5/4'], keys: ['C Major', 'A Minor', 'E Minor', 'G Major', 'D Minor', 'F Major'], mode: 'Natural', mood: 'Meditative',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { 
            lead: ['Piano', 'Marimba', 'Violin', 'Clarinet', 'Electric Organ', 'Cello'], 
            alto: ['Clarinet', 'Viola', 'Violin', 'Flute', 'Marimba'], 
            harmonic: ['Piano', 'Strings', 'Marimba', 'Organ', 'Electric Piano'], 
            bass: ['Double Bass', 'Cello', 'Bass Clarinet', 'Synth Bass', 'Bassoon'], 
            rhythm: ['Hand Drum', 'Shakers', 'Woodblock', 'Metronome'] 
        }
      }
    }
  },
  'Renascentist': {
    genre: 'Renascentist',
    styles: {
      'Royal Court': {
        bpm: 120, bpmRange: [110, 130], meters: ['4/4', '2/2'], keys: ['G Major', 'C Major', 'F Major', 'D Major', 'Bb Major', 'A Minor'], mode: 'Natural', mood: 'Elegant',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Lute', 'Recorder'], alto: ['Recorder', 'Lute'], harmonic: ['Harpsichord', 'Harp'], bass: ['Viola da Gamba', 'Double Bass', 'Cello'], rhythm: ['Hand Drum', 'Tambourine'] }
      },
      'Cathedral': {
        bpm: 70, bpmRange: [60, 80], meters: ['Free', '4/4'], keys: ['D Minor', 'A Minor', 'G Minor', 'E Minor', 'F Major', 'C Major'], mode: 'Minor', mood: 'Spiritual',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Choir'], alto: ['Choir', 'Recorder'], harmonic: ['Choir', 'Organ'], bass: ['Choir', 'Double Bass'], rhythm: [] }
      },
      'Minstrel Ballad': {
        bpm: 85, bpmRange: [70, 100], meters: ['3/4', '4/4'], keys: ['D Minor', 'G Major', 'C Major', 'A Minor', 'F Major', 'E Minor'], mode: 'Natural', mood: 'Sentimental',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Lute', 'Recorder', 'Pipe Flute'], alto: ['Lute', 'Recorder', 'Pipe Flute'], harmonic: ['Harp', 'Lute'], bass: ['Cello', 'Double Bass'], rhythm: ['Tambourine', 'Hand Drum'] }
      },
      'Tudor Dance': {
        bpm: 130, bpmRange: [115, 145], meters: ['6/8', '2/2'], keys: ['G Major', 'D Major', 'F Major', 'C Major', 'A Minor', 'E Minor'], mode: 'Natural', mood: 'Joyful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Violin', 'Recorder'], alto: ['Recorder', 'Lute'], harmonic: ['Lute', 'Harpsichord'], bass: ['Viola da Gamba', 'Double Bass', 'Cello'], rhythm: ['Hand Drum', 'Tambourine'] }
      },
      'Village Festival': {
        bpm: 110, bpmRange: [90, 130], meters: ['4/4', '3/4'], keys: ['A Minor', 'E Minor', 'D Major', 'G Major', 'C Major', 'F Major'], mode: 'Natural', mood: 'Joyful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Lute', 'Recorder', 'Pipe Flute'], alto: ['Recorder', 'Lute', 'Pipe Flute'], harmonic: ['Harpsichord', 'Harp'], bass: ['Viola da Gamba', 'Double Bass', 'Cello'], rhythm: ['Hand Drum', 'Tambourine'] }
      }
    }
  },
  'Victorian': {
    genre: 'Victorian',
    styles: {
      'Gothic Horror': {
        bpm: 60, bpmRange: [50, 75], meters: ['4/4', '3/4'], keys: ['C Minor', 'D Minor', 'G Minor', 'F Minor', 'B Minor', 'E Minor', 'A Minor'], mode: 'Minor', mood: 'Ominous',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Cello', 'Organ'], alto: ['Organ', 'Viola'], harmonic: ['Strings', 'Organ'], bass: ['Brass Section', 'Double Bass'], rhythm: ['Timpani', 'Taiko Drums'] }
      },
      'Parlour Waltz': {
        bpm: 105, bpmRange: [90, 120], meters: ['3/4'], keys: ['Eb Major', 'Ab Major', 'Bb Major', 'F Major', 'G Major', 'C Major'], mode: 'Natural', mood: 'Elegant',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Flute', 'Clarinet', 'Recorder'], alto: ['Clarinet', 'Flute', 'Recorder'], harmonic: ['Piano', 'Harp'], bass: ['Cello', 'Double Bass'], rhythm: [] }
      },
      'Steampunk Factory': {
        bpm: 125, bpmRange: [110, 140], meters: ['4/4', '7/8'], keys: ['A Minor', 'G Minor', 'E Minor', 'D Minor', 'C Minor', 'F# Minor'], mode: 'Minor', mood: 'Intense',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Accordion', 'Violin', 'Harmonica'], alto: ['Harmonica', 'Accordion'], harmonic: ['Piano', 'Harpsichord'], bass: ['Tuba', 'Double Bass'], rhythm: ['Industrial Percussion', 'Drum Kit'] }
      },
      'Industrial Revolution': {
        bpm: 115, bpmRange: [100, 130], meters: ['4/4', '2/4'], keys: ['C Minor', 'D Minor', 'G Minor', 'F Minor', 'A Minor'], mode: 'Minor', mood: 'Tense',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Whistle', 'Trumpet'], alto: ['Trumpet', 'Brass Section'], harmonic: ['Strings', 'Pads'], bass: ['Tuba', 'Double Bass'], rhythm: ['Industrial Percussion', 'Drum Kit'] }
      },
      'Detective Mystery': {
        bpm: 80, bpmRange: [65, 95], meters: ['4/4', '5/4'], keys: ['D Minor', 'A Minor', 'E Minor', 'C Minor', 'B Minor', 'G Minor'], mode: 'Minor', mood: 'Mysterious',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Violin', 'Cello'], alto: ['Clarinet', 'Flute'], harmonic: ['Piano', 'Harp'], bass: ['Double Bass', 'Cello'], rhythm: ['Drum Kit', 'Hand Drum'] }
      }
    }
  },
  'Spiritual': {
    genre: 'Spiritual',
    styles: {
      'Gregorian Chant': {
        bpm: 50, bpmRange: [40, 60], meters: ['Free'], keys: ['D Dorian', 'A Aeolian', 'D Minor', 'A Minor', 'E Minor', 'G Mixolydian'], mode: 'Natural', mood: 'Spiritual',
        manifest: { lead: true, alto: true, harmonic: false, bass: true, rhythm: false },
        instrumentPools: { lead: ['Choir'], alto: ['Choir'], harmonic: [], bass: ['Double Bass'], rhythm: [] }
      },
      'Byzantine Chant': {
        bpm: 55, bpmRange: [45, 65], meters: ['Free'], keys: ['D Minor', 'E Minor', 'A Minor', 'B Minor', 'G Minor', 'C Minor'], mode: 'Minor', mood: 'Spiritual',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Choir'], alto: ['Choir'], harmonic: ['Choir', 'Pads'], bass: ['Double Bass'], rhythm: [] }
      },
      'Gospel': {
        bpm: 90, bpmRange: [70, 120], meters: ['4/4', '12/8'], keys: ['Db Major', 'Ab Major', 'Gb Major', 'Eb Major', 'Bb Major', 'F Major', 'C Major'], mode: 'Natural', mood: 'Uplifting',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Choir'], alto: ['Choir', 'Saxophone'], harmonic: ['Piano', 'Choir', 'Organ'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Drum Kit', 'Hand Drum', 'Tambourine'] }
      },
      'New Age Healing': {
        bpm: 60, bpmRange: [40, 80], meters: ['Free', '4/4'], keys: ['C Major', 'G Major', 'F Major', 'D Major', 'A Major', 'Bb Major', 'Eb Major'], mode: 'Natural', mood: 'Meditative',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Flute', 'Harp'], alto: ['Harp', 'Pads'], harmonic: ['Pads', 'Harp'], bass: ['Double Bass', 'Synth Bass'], rhythm: ['Bells', 'Wind Chimes'] }
      },
      'Shamanic Pulse': {
        bpm: 100, bpmRange: [80, 120], meters: ['4/4', '2/4'], keys: ['A Minor', 'E Minor', 'D Minor', 'G Minor', 'B Minor', 'C Minor', 'F# Minor'], mode: 'Minor', mood: 'Hypnotic',
        manifest: { lead: true, alto: true, harmonic: false, bass: true, rhythm: true },
        instrumentPools: { lead: ['Flute', 'Pan Flute'], alto: ['Flute', 'Low Whistle', 'Pan Flute'], harmonic: [], bass: ['Didgeridoo', 'Double Bass'], rhythm: ['Hand Drum', 'Taiko Drums'] }
      },
      'Zen Meditation': {
        bpm: 40, bpmRange: [30, 50], meters: ['Free'], keys: ['G Major', 'D Major', 'A Major', 'E Major', 'C Major', 'F Major'], mode: 'Natural', mood: 'Meditative',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Shakuhachi', 'Pipe Flute'], alto: ['Flute', 'Koto', 'Pipe Flute'], harmonic: ['Koto', 'Pads'], bass: ['Double Bass'], rhythm: ['Hand Drum', 'Bells'] }
      },
      'Christmas Carols': {
        bpm: 85, bpmRange: [65, 115], meters: ['4/4', '3/4', '6/8'], keys: ['G Major', 'C Major', 'D Major', 'F Major', 'Bb Major', 'A Major', 'Eb Major'], mode: 'Natural', mood: 'Joyful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { 
          lead: ['Choir', 'Violin', 'Recorder', 'Flute'], 
          alto: ['Flute', 'Viola', 'Recorder'],
          harmonic: ['Piano', 'Organ', 'Harp', 'Acoustic Guitar'], 
          bass: ['Double Bass', 'Electric Bass'], 
          rhythm: ['Bells', 'Hand Drum', 'Tambourine'] 
        }
      }
    }
  },
  'African': {
    genre: 'African',
    styles: {
      'Afrobeats': {
        bpm: 110, bpmRange: [100, 120], meters: ['4/4'], keys: ['F Major', 'G Minor', 'Bb Major', 'Eb Major', 'C Minor', 'Ab Major'], mode: 'Natural', mood: 'Groovy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Saxophone', 'Electric Guitar'], alto: ['Trumpet', 'Saxophone'], harmonic: ['Piano', 'Pads'], bass: ['Electric Bass', 'Synth Bass'], rhythm: ['Electronic Drums', 'Hand Drum', 'Congas'] }
      },
      'Malian Blues': {
        bpm: 90, bpmRange: [80, 110], meters: ['4/4'], keys: ['G Major', 'C Major', 'D Major', 'A Minor', 'E Minor', 'F Major'], mode: 'Natural', mood: 'Soulful',
        manifest: { lead: true, alto: true, harmonic: false, bass: true, rhythm: true },
        instrumentPools: { lead: ['Kora', 'Acoustic Guitar'], alto: ['Kora', 'Acoustic Guitar'], harmonic: [], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Hand Drum', 'Djembe'] }
      },
      'Highlife': {
        bpm: 115, bpmRange: [100, 130], meters: ['4/4'], keys: ['C Major', 'G Major', 'D Major', 'F Major', 'Bb Major', 'Eb Major'], mode: 'Natural', mood: 'Uplifting',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Trumpet', 'Electric Guitar'], alto: ['Saxophone', 'Trumpet'], harmonic: ['Piano', 'Organ'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Hand Drum', 'Drum Kit', 'Congas'] }
      },
      'Desert Rock': {
        bpm: 100, bpmRange: [85, 115], meters: ['4/4'], keys: ['D Minor', 'G Minor', 'A Minor', 'E Minor', 'B Minor', 'C Minor'], mode: 'Minor', mood: 'Hypnotic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Electric Guitar'], alto: ['Electric Guitar', 'Acoustic Guitar'], harmonic: ['Acoustic Guitar', 'Electric Guitar'], bass: ['Electric Bass', 'Synth Bass'], rhythm: ['Hand Drum', 'Drum Kit'] }
      },
      'Marabi/Soweto': {
        bpm: 125, bpmRange: [110, 140], meters: ['4/4'], keys: ['C Major', 'F Major', 'G Major', 'Bb Major', 'D Major', 'Eb Major'], mode: 'Natural', mood: 'Joyful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Saxophone', 'Trumpet'], alto: ['Trumpet', 'Saxophone'], harmonic: ['Piano', 'Acoustic Guitar', 'Organ'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Drum Kit', 'Hand Drum'] }
      }
    }
  },
  'Indian': {
    genre: 'Indian',
    styles: {
      'Hindustani': {
        bpm: 65, bpmRange: [40, 120], meters: ['16-beat', '7-beat'], keys: ['C Major', 'G Major', 'D Major', 'C# Major', 'F# Major', 'B Major', 'E Major'], mode: 'Natural', mood: 'Meditative',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Sitar', 'Bansuri', 'Sarod'], alto: ['Bansuri', 'Sarod'], harmonic: ['Tanpura'], bass: ['Double Bass'], rhythm: ['Tabla'] }
      },
      'Bhangra': {
        bpm: 135, bpmRange: [120, 150], meters: ['4/4'], keys: ['D Major', 'G Major', 'A Major', 'C Major', 'F Major', 'Bb Major'], mode: 'Natural', mood: 'Energetic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Tumbi', 'Sitar'], alto: ['Harmonium', 'Sitar'], harmonic: ['Harmonium'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Electronic Drums', 'Tabla'] }
      },
      'Carnatic': {
        bpm: 90, bpmRange: [70, 130], meters: ['8-beat', '7-beat'], keys: ['C Major', 'G Major', 'F Major', 'D Major', 'A Major', 'Bb Major'], mode: 'Natural', mood: 'Spiritual',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Violin', 'Veena', 'Flute'], alto: ['Veena', 'Viola'], harmonic: ['Tanpura'], bass: ['Double Bass'], rhythm: ['Tabla'] }
      },
      'Bollywood': {
        bpm: 120, bpmRange: [100, 140], meters: ['4/4'], keys: ['D Minor', 'G Minor', 'A Major', 'C Minor', 'E Minor', 'Bb Major', 'F Minor'], mode: 'Minor', mood: 'Romantic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Trumpet', 'Sitar'], alto: ['Sitar', 'Viola'], harmonic: ['Strings', 'Piano'], bass: ['Electric Bass'], rhythm: ['Tabla', 'Drum Kit'] }
      },
      'Tabla Solo/Raga': {
        bpm: 110, bpmRange: [60, 180], meters: ['16-beat', '10-beat', '12-beat'], keys: ['C Major', 'D Major', 'E Major', 'F Major', 'G Major', 'A Major'], mode: 'Natural', mood: 'Meditative',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Sitar', 'Harmonium'], alto: ['Harmonium', 'Tanpura'], harmonic: ['Tanpura'], bass: ['Double Bass'], rhythm: ['Tabla'] }
      }
    }
  },
  'Irish': {
    genre: 'Irish',
    styles: {
      'Folk': {
        bpm: 115, bpmRange: [90, 130], meters: ['4/4', '3/4'], keys: ['D Major', 'G Major', 'A Major', 'E Dorian', 'A Mixolydian', 'C Major', 'F Major'], mode: 'Natural', mood: 'Sentimental',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Violin', 'Whistle', 'Recorder', 'Pan Flute', 'Ocarina'], alto: ['Violin', 'Whistle', 'Recorder', 'Low Whistle', 'Pan Flute'], harmonic: ['Acoustic Guitar', 'Harp'], bass: ['Double Bass'], rhythm: ['Hand Drum'] }
      },
      'Jig': {
        bpm: 110, bpmRange: [100, 130], meters: ['6/8'], keys: ['D Major', 'G Major', 'A Major', 'E Minor', 'B Minor', 'A Dorian'], mode: 'Natural', mood: 'Joyful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Violin', 'Whistle', 'Recorder', 'Ocarina'], alto: ['Whistle', 'Recorder', 'Low Whistle'], harmonic: ['Harp', 'Acoustic Guitar'], bass: ['Double Bass', 'Cello'], rhythm: ['Hand Drum', 'Tambourine'] }
      },
      'Reel': {
        bpm: 125, bpmRange: [115, 140], meters: ['4/4', '2/2'], keys: ['G Major', 'D Major', 'A Minor', 'E Minor', 'A Major', 'B Minor', 'C Major'], mode: 'Natural', mood: 'Energetic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Violin', 'Flute', 'Recorder', 'Ocarina'], alto: ['Violin', 'Flute', 'Recorder', 'Low Whistle'], harmonic: ['Acoustic Guitar', 'Harp'], bass: ['Double Bass', 'Cello'], rhythm: ['Hand Drum', 'Tambourine'] }
      },
      'Air': {
        bpm: 60, bpmRange: [40, 80], meters: ['Free'], keys: ['D Major', 'G Major', 'A Minor', 'E Minor', 'F Major', 'C Major', 'Bb Major'], mode: 'Natural', mood: 'Melancholic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Whistle', 'Cello', 'Harmonica', 'Recorder', 'Pan Flute', 'Ocarina'], alto: ['Flute', 'Whistle', 'Recorder', 'Low Whistle', 'Pan Flute'], harmonic: ['Harp', 'Acoustic Guitar'], bass: ['Double Bass', 'Cello'], rhythm: [] }
      },
      'Celtic Folk': {
        bpm: 100, bpmRange: [70, 125], meters: ['4/4', '3/4', '6/8'], keys: ['D Major', 'G Major', 'A Dorian', 'E Minor', 'D Dorian', 'A Minor', 'C Major'], mode: 'Natural', mood: 'Sentimental',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Violin', 'Whistle', 'Flute', 'Bagpipes', 'Ocarina'], alto: ['Low Whistle', 'Whistle', 'Accordion', 'Violin', 'Recorder'], harmonic: ['Harp', 'Acoustic Guitar'], bass: ['Double Bass', 'Cello'], rhythm: ['Hand Drum', 'Tambourine'] }
      },
      'Celtic Punk/Rock': {
        bpm: 140, bpmRange: [125, 160], meters: ['4/4'], keys: ['D Major', 'G Major', 'A Minor', 'E Minor', 'B Minor', 'A Major', 'C Major'], mode: 'Natural', mood: 'Energetic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Violin', 'Electric Guitar', 'Bagpipes', 'Harmonica', 'Ocarina'], alto: ['Electric Guitar', 'Accordion', 'Harmonica', 'Whistle', 'Low Whistle'], harmonic: ['Electric Guitar', 'Acoustic Guitar'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Drum Kit', 'Hand Drum'] }
      }
    }
  },
  'Spanish': {
    genre: 'Spanish',
    styles: {
      'Salsa': {
        bpm: 180, bpmRange: [160, 210], meters: ['4/4'], keys: ['A Minor', 'D Minor', 'G Minor', 'C Minor', 'F Minor', 'E Minor', 'B Minor'], mode: 'Minor', mood: 'Energetic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Trumpet', 'Trombone', 'Saxophone'], alto: ['Saxophone', 'Trumpet', 'Piano'], harmonic: ['Piano', 'Electric Piano', 'Tres'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Congas', 'Bongos', 'Timbales', 'Hand Drum'] }
      },
      'Bossa Nova': {
        bpm: 120, bpmRange: [100, 140], meters: ['4/4'], keys: ['F Major', 'C Major', 'G Major', 'Bb Major', 'Eb Major', 'D Minor', 'A Minor'], mode: 'Natural', mood: 'Romantic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Spanish Guitar', 'Flute', 'Saxophone'], alto: ['Flute', 'Electric Piano', 'Solo Female'], harmonic: ['Piano', 'Electric Piano', 'Acoustic Guitar'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Hand Drum', 'Shakers', 'Congas'] }
      },
      'Guitar': {
        bpm: 115, bpmRange: [90, 140], meters: ['4/4', '3/4'], keys: ['A Minor', 'E Minor', 'D Minor', 'G Major', 'B Minor', 'F# Minor', 'C Major'], mode: 'Minor', mood: 'Sentimental',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Spanish Guitar', 'Classical Guitar', 'Flamenco Guitar'], alto: ['Acoustic Guitar', 'Solo Male'], harmonic: ['Acoustic Guitar', 'Piano'], bass: ['Double Bass', 'Electric Bass'], rhythm: ['Hand Drum', 'Shakers'] }
      },
      'Tango': {
        bpm: 115, bpmRange: [100, 130], meters: ['4/4', '2/4'], keys: ['A Minor', 'D Minor', 'G Minor', 'C Minor', 'E Major', 'F Minor', 'B Minor'], mode: 'Minor', mood: 'Dramatic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Accordion', 'Violin', 'Bandoneon'], alto: ['Viola', 'Accordion', 'Violin'], harmonic: ['Piano', 'Accordion'], bass: ['Double Bass', 'Cello'], rhythm: [] }
      },
      'Reggaeton': {
        bpm: 95, bpmRange: [85, 105], meters: ['4/4'], keys: ['C Minor', 'Bb Major', 'G Minor', 'F Minor', 'Eb Major', 'Ab Major'], mode: 'Minor', mood: 'Sexy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Synthesizer', 'Electric Guitar', 'Solo Female'], alto: ['Synthesizer', 'Pads', 'Solo Male'], harmonic: ['Pads', 'Electric Guitar'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Electronic Drums', 'Hand Drum'] }
      },
      'Flamenco': {
        bpm: 140, bpmRange: [110, 170], meters: ['12/8', '3/4', '4/4'], keys: ['A Minor', 'E Phrygian', 'D Minor', 'E Minor', 'B Minor', 'F# Phrygian'], mode: 'Minor', mood: 'Dramatic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { 
          lead: ['Flamenco Guitar', 'Violin', 'Solo Male'], 
          alto: ['Acoustic Guitar', 'Flute', 'Solo Female'],
          harmonic: ['Acoustic Guitar', 'Piano'], 
          bass: ['Double Bass', 'Electric Bass'], 
          rhythm: ['Hand Drum', 'Tambourine', 'Stomps', 'Palmas'] 
        }
      },
      'Bolero': {
        bpm: 85, bpmRange: [75, 95], meters: ['4/4', '3/4'], keys: ['A Minor', 'D Minor', 'E Major', 'G Minor', 'C Major', 'F Major', 'Bb Major'], mode: 'Minor', mood: 'Romantic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Spanish Guitar', 'Violin', 'Solo Female'], alto: ['Trumpet', 'Saxophone', 'Solo Male'], harmonic: ['Acoustic Guitar', 'Piano'], bass: ['Double Bass', 'Electric Bass'], rhythm: ['Percussion', 'Shakers', 'Congas'] }
      },
      'Paso Doble': {
        bpm: 120, bpmRange: [110, 130], meters: ['2/4'], keys: ['G Major', 'C Major', 'F Major', 'A Minor', 'E Major', 'D Major'], mode: 'Natural', mood: 'Dramatic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Trumpet', 'Brass Section'], alto: ['Trumpet', 'Accordion'], harmonic: ['Strings', 'Brass Section'], bass: ['Tuba', 'Double Bass'], rhythm: ['Hand Drum', 'Tambourine', 'Snare Drum'] }
      }
    }
  },
  'Oriental': {
    genre: 'Oriental',
    styles: {
      'Arabic Classical': {
        bpm: 90, bpmRange: [70, 110], meters: ['10/8', '8/4', '4/4'], keys: ['D Minor', 'G Minor', 'A Minor', 'C Minor', 'E Minor', 'F Minor', 'B Minor'], mode: 'Minor', mood: 'Meditative',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Oud', 'Flute'], alto: ['Flute', 'Oud'], harmonic: ['Qanun', 'Pads'], bass: ['Double Bass', 'Electric Bass'], rhythm: ['Hand Drum', 'Tabla'] }
      },
      'Japanese Folk': {
        bpm: 75, bpmRange: [60, 100], meters: ['Free', '4/4'], keys: ['G Major', 'D Major', 'A Minor', 'E Minor', 'C Major', 'B Minor'], mode: 'Natural', mood: 'Peaceful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Koto', 'Shakuhachi'], alto: ['Shakuhachi', 'Flute'], harmonic: ['Koto', 'Pads'], bass: ['Double Bass'], rhythm: ['Taiko Drums', 'Hand Drum'] }
      },
      'Chinese Traditional': {
        bpm: 85, bpmRange: [60, 110], meters: ['4/4', '2/4'], keys: ['C Major', 'G Major', 'D Major', 'F Major', 'Bb Major', 'A Major'], mode: 'Natural', mood: 'Peaceful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Erhu', 'Flute'], alto: ['Pipa', 'Erhu'], harmonic: ['Guzheng', 'Pipa'], bass: ['Double Bass'], rhythm: ['Hand Drum', 'Taiko Drums'] }
      },
      'Turkish Folk': {
        bpm: 110, bpmRange: [90, 130], meters: ['7/8', '9/8', '5/8', '4/4'], keys: ['A Minor', 'E Minor', 'D Minor', 'G Minor', 'B Minor', 'C Minor'], mode: 'Minor', mood: 'Soulful',
        manifest: { lead: true, alto: true, harmonic: false, bass: true, rhythm: true },
        instrumentPools: { lead: ['Bağlama', 'Zurna'], alto: ['Bağlama', 'Zurna'], harmonic: [], bass: ['Double Bass', 'Electric Bass'], rhythm: ['Hand Drum', 'Tabla'] }
      },
      'Korean Folk': {
        bpm: 84, bpmRange: [55, 120], meters: ['3/4', '6/8', '12/8', '4/4'], keys: ['A Minor', 'E Minor', 'D Minor', 'G Major', 'C Major', 'B Minor'], mode: 'Minor', mood: 'Melancholic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Haegeum', 'Daegeum', 'Piri'], alto: ['Gayageum', 'Daegeum', 'Haegeum'], harmonic: ['Gayageum', 'Geomungo'], bass: ['Geomungo', 'Double Bass'], rhythm: ['Janggu', 'Buk Drum'] }
      },
      'Balinese Gamelan': {
        bpm: 120, bpmRange: [90, 140], meters: ['Free', '4/4'], keys: ['C Major', 'G Major', 'D Major', 'F Major', 'Bb Major'], mode: 'Natural', mood: 'Meditative',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Bell Synth', 'Marimba'], alto: ['Marimba', 'Bell Synth'], harmonic: ['Marimba', 'Pads'], bass: ['Double Bass', 'Synth Bass'], rhythm: ['Hand Drum', 'Gong'] }
      }
    }
  },
  'Romanian': {
    genre: 'Romanian',
    styles: {
      'Manele': {
        bpm: 100, bpmRange: [85, 115], meters: ['4/4', '2/4'], keys: ['C Minor', 'D Minor', 'G Minor', 'A Minor', 'E Minor', 'B Minor', 'F Minor', 'C# Minor'], mode: 'Minor', mood: 'Party',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Synthesizer', 'Saxophone', 'Accordion', 'Harmonica', 'Pan Flute'], alto: ['Saxophone', 'Accordion', 'Harmonica', 'Low Whistle'], harmonic: ['Piano', 'Electric Guitar'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Hand Drum', 'Electronic Drums'] }
      },
      'Doina': {
        bpm: 50, bpmRange: [40, 65], meters: ['Free'], keys: ['E Minor', 'A Minor', 'D Minor', 'B Minor', 'G Minor', 'C Minor', 'F# Minor'], mode: 'Minor', mood: 'Melancholic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Caval', 'Violin', 'Pan Flute', 'Pipe Flute'], alto: ['Flute', 'Violin', 'Low Whistle', 'Pan Flute', 'Pipe Flute'], harmonic: ['Cimbalom', 'Pads'], bass: ['Double Bass'], rhythm: [] }
      },
      'Hora': {
        bpm: 120, bpmRange: [100, 140], meters: ['3/4', '2/4', '4/4'], keys: ['A Minor', 'D Minor', 'G Major', 'E Minor', 'C Major', 'F Major', 'B Minor'], mode: 'Minor', mood: 'Joyful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Violin', 'Accordion', 'Harmonica', 'Pan Flute'], alto: ['Accordion', 'Viola', 'Harmonica', 'Pan Flute'], harmonic: ['Cimbalom'], bass: ['Double Bass'], rhythm: ['Hand Drum'] }
      },
      'Sârbă': {
        bpm: 155, bpmRange: [140, 180], meters: ['2/4', '4/4'], keys: ['A Minor', 'E Minor', 'D Minor', 'G Minor', 'C Minor', 'B Minor', 'F# Minor'], mode: 'Minor', mood: 'Energetic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Violin', 'Accordion', 'Flute', 'Harmonica', 'Pan Flute'], alto: ['Accordion', 'Saxophone', 'Harmonica', 'Low Whistle', 'Pan Flute'], harmonic: ['Cimbalom', 'Acoustic Guitar'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Hand Drum'] }
      },
      'Lautareasca': {
        bpm: 130, bpmRange: [110, 160], meters: ['4/4', '2/2'], keys: ['D Minor', 'G Minor', 'A Minor', 'C Minor', 'E Minor', 'B Minor', 'F Minor'], mode: 'Minor', mood: 'Sentimental',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Violin', 'Accordion', 'Harmonica', 'Pan Flute'], alto: ['Accordion', 'Cimbalom', 'Harmonica', 'Pan Flute'], harmonic: ['Acoustic Guitar', 'Cimbalom'], bass: ['Double Bass'], rhythm: [] }
      },
      'Bănățeană': {
        bpm: 110, bpmRange: [95, 125], meters: ['4/4', '2/4'], keys: ['C Minor', 'G Minor', 'A Minor', 'D Minor', 'E Minor', 'F Minor', 'B Minor'], mode: 'Minor', mood: 'Groovy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Accordion', 'Saxophone', 'Harmonica'], alto: ['Saxophone', 'Accordion', 'Harmonica', 'Low Whistle'], harmonic: ['Electric Piano', 'Accordion'], bass: ['Electric Bass'], rhythm: ['Drum Kit', 'Tambourine'] }
      },
      'Geampara': {
        bpm: 140, bpmRange: [120, 165], meters: ['7/8', '7/16', '9/8'], keys: ['A Minor', 'E Phrygian', 'D Minor', 'G Dorian', 'E Minor', 'B Minor', 'C Minor'], mode: 'Minor', mood: 'Groovy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Accordion', 'Violin', 'Harmonica'], alto: ['Accordion', 'Viola', 'Harmonica'], harmonic: ['Cimbalom'], bass: ['Double Bass'], rhythm: ['Hand Drum'] }
      },
      'Invârtită': {
        bpm: 105, bpmRange: [90, 120], meters: ['3/4', '3/8', '4/4'], keys: ['G Major', 'D Major', 'A Minor', 'E Minor', 'C Major', 'F Major', 'B Minor'], mode: 'Natural', mood: 'Energetic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Violin', 'Clarinet'], alto: ['Accordion', 'Viola', 'Harmonica'], harmonic: ['Acoustic Guitar', 'Cimbalom'], bass: ['Double Bass'], rhythm: ['Hand Drum', 'Tambourine'] }
      },
      'Etno-Dance': {
        bpm: 132, bpmRange: [124, 140], meters: ['4/4'], keys: ['C Minor', 'A Minor', 'F# Minor', 'G Minor', 'E Minor', 'B Minor', 'D Minor', 'F Minor'], mode: 'Minor', mood: 'Party',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Synthesizer', 'Accordion', 'Harmonica'], alto: ['Synthesizer', 'Accordion', 'Harmonica'], harmonic: ['Synthesizer', 'Electric Guitar'], bass: ['Synth Bass', 'Electric Bass'], rhythm: ['Electronic Drums', 'Hand Drum'] }
      },
      'Colinde': {
        bpm: 90, bpmRange: [70, 110], meters: ['4/4', '3/4', '2/4'], keys: ['A Minor', 'E Minor', 'G Major', 'C Major', 'D Minor', 'F Major', 'B Minor'], mode: 'Minor', mood: 'Spiritual',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Accordion', "Choir", 'Violin', 'Harmonica', 'Recorder', 'Pan Flute'], alto: ['Viola', 'Accordion', 'Harmonica', 'Recorder', 'Low Whistle', 'Pan Flute'], harmonic: ['Acoustic Guitar', 'Accordion', 'Piano', 'Harpsichord'], bass: ['Double Bass', 'Electric Bass', 'Recorder'], rhythm: ['Bells', 'Hand Drum'] }
      },
      'Plugușorul': {
        bpm: 120, bpmRange: [100, 140], meters: ['2/4', '4/4'], keys: ['A Minor', 'E Minor', 'D Minor', 'G Major', 'C Major', 'B Minor', 'F# Minor'], mode: 'Minor', mood: 'Joyful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Flute', 'Accordion', 'Violin', 'Caval', 'Harmonica', 'Pan Flute', 'Pipe Flute'], alto: ['Caval', 'Flute', 'Low Whistle', 'Pan Flute', 'Pipe Flute'], harmonic: ['Cimbalom', 'Acoustic Guitar'], bass: ['Double Bass'], rhythm: ['Hand Drum', 'Tambourine', 'Stomps'] }
      }
    }
  },
  'European': {
    genre: 'European',
    styles: {
      'Russian Folk': {
        bpm: 104, bpmRange: [70, 150], meters: ['2/4', '4/4', '3/4'], keys: ['A Minor', 'D Minor', 'E Minor', 'G Minor', 'B Minor', 'C Minor'], mode: 'Minor', mood: 'Melancholic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Balalaika', 'Accordion', 'Violin', 'Flute'], alto: ['Domra', 'Bayan Accordion', 'Balalaika'], harmonic: ['Balalaika', 'Accordion', 'Strings'], bass: ['Contrabass Balalaika', 'Double Bass'], rhythm: ['Tambourine', 'Hand Drum'] }
      },
      'French Musette': {
        bpm: 150, bpmRange: [120, 185], meters: ['3/4'], keys: ['G Major', 'C Major', 'F Major', 'D Minor', 'A Minor', 'E Minor'], mode: 'Natural', mood: 'Nostalgic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Accordion', 'Violin', 'Clarinet'], alto: ['Accordion', 'Acoustic Guitar', 'Clarinet'], harmonic: ['Acoustic Guitar', 'Banjo', 'Piano'], bass: ['Double Bass'], rhythm: ['Brushed Snare', 'Hand Drum'] }
      },
      'Tarantella': {
        bpm: 168, bpmRange: [140, 195], meters: ['6/8', '12/8'], keys: ['A Minor', 'D Minor', 'E Minor', 'G Minor', 'C Major', 'G Major'], mode: 'Minor', mood: 'Upbeat',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Mandolin', 'Accordion', 'Violin', 'Clarinet'], alto: ['Accordion', 'Mandolin', 'Acoustic Guitar'], harmonic: ['Acoustic Guitar', 'Accordion'], bass: ['Double Bass'], rhythm: ['Tambourine', 'Castanets'] }
      },
      'Neapolitan Song': {
        bpm: 80, bpmRange: [60, 104], meters: ['4/4', '3/4', '6/8'], keys: ['C Minor', 'G Minor', 'A Minor', 'D Minor', 'F Major', 'Bb Major'], mode: 'Minor', mood: 'Emotional',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Mandolin', 'Violin', 'Classical Guitar'], alto: ['Mandolin', 'Classical Guitar', 'Accordion'], harmonic: ['Classical Guitar', 'Strings', 'Piano'], bass: ['Double Bass', 'Cello'], rhythm: ['Tambourine', 'Hand Drum'] }
      }
    }
  },
  'Western': {
    genre: 'Western',
    styles: {
      'Bluegrass': {
        bpm: 145, bpmRange: [120, 180], meters: ['4/4', '2/4'], keys: ['G Major', 'C Major', 'D Major', 'A Major', 'B Major', 'E Major', 'F Major'], mode: 'Natural', mood: 'Energetic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Banjo', 'Mandolin', 'Violin', 'Harmonica', 'Mandocello', 'Viola', 'Cello', 'Accordion'], alto: ['Violin', 'Mandocello', 'Viola', 'Cello', 'Accordion'], harmonic: ['Acoustic Guitar', 'Banjo'], bass: ['Double Bass'], rhythm: [] }
      },
      'Country': {
        bpm: 105, bpmRange: [80, 125], meters: ['4/4'], keys: ['G Major', 'C Major', 'D Major', 'E Major', 'A Major', 'F Major', 'Bb Major'], mode: 'Natural', mood: 'Nostalgic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Violin', 'Harmonica', 'Acoustic Guitar', 'Banjo', 'Mandolin', 'Accordion'], alto: ['Electric Guitar', 'Pedal Steel', 'Piano', 'Viola', 'Cello'], harmonic: ['Acoustic Guitar', 'Piano'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Drum Kit', 'Hand Drum'] }
      },
      'Americana': {
        bpm: 92, bpmRange: [75, 115], meters: ['4/4', '3/4'], keys: ['A Minor', 'E Minor', 'G Major', 'D Major', 'C Major', 'B Minor', 'F# Minor', 'A Major'], mode: 'Natural', mood: 'Sentimental',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Acoustic Guitar', 'Harmonica', 'Banjo', 'Violin', 'Mandolin', 'Accordion'], alto: ['Violin', 'Cello', 'Accordion', 'Viola'], harmonic: ['Acoustic Guitar', 'Organ', 'Piano'], bass: ['Double Bass', 'Electric Bass'], rhythm: ['Hand Drum', 'Drum Kit'] }
      },
      'Outlaw Country': {
        bpm: 110, bpmRange: [90, 130], meters: ['4/4'], keys: ['E Major', 'A Major', 'G Major', 'D Major', 'B Major', 'C Major', 'F# Major'], mode: 'Natural', mood: 'Intense',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Electric Guitar', 'Harmonica', 'Violin', 'Banjo', 'Accordion'], alto: ['Electric Guitar', 'Piano', 'Viola', 'Cello'], harmonic: ['Acoustic Guitar', 'Piano'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Drum Kit', 'Hand Drum'] }
      },
      'Honky Tonk': {
        bpm: 115, bpmRange: [100, 130], meters: ['4/4', '2/4'], keys: ['C Major', 'G Major', 'D Major', 'A Major', 'E Major', 'F Major', 'Bb Major'], mode: 'Natural', mood: 'Groovy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Violin', 'Pedal Steel', 'Harmonica', 'Banjo', 'Mandolin', 'Accordion'], alto: ['Pedal Steel', 'Accordion', 'Harmonica', 'Viola', 'Cello'], harmonic: ['Piano', 'Acoustic Guitar'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Drum Kit', 'Hand Drum'] }
      },
      'Rockabilly': {
        bpm: 165, bpmRange: [140, 190], meters: ['4/4', '2/2'], keys: ['E Major', 'A Major', 'G Major', 'C Major', 'D Major', 'B Major', 'F Major'], mode: 'Natural', mood: 'Energetic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Electric Guitar', 'Acoustic Guitar', 'Piano', 'Violin', 'Banjo', 'Accordion'], alto: ['Acoustic Guitar', 'Piano', 'Viola', 'Cello'], harmonic: ['Electric Guitar', 'Piano'], bass: ['Double Bass', 'Electric Bass'], rhythm: ['Drum Kit', 'Hand Drum'] }
      },
      'Alt-Country': {
        bpm: 115, bpmRange: [95, 135], meters: ['4/4'], keys: ['G Major', 'D Major', 'E Minor', 'A Minor', 'C Major', 'B Minor', 'F# Minor', 'E Major'], mode: 'Natural', mood: 'Melancholic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Electric Guitar', 'Harmonica', 'Violin', 'Banjo', 'Mandolin', 'Accordion'], alto: ['Strings', 'Cello', 'Viola'], harmonic: ['Acoustic Guitar', 'Organ'], bass: ['Electric Bass', 'Double Bass'], rhythm: ['Drum Kit', 'Hand Drum'] }
      },
      'Texas Swing': {
        bpm: 135, bpmRange: [120, 155], meters: ['4/4', '2/4'], keys: ['C Major', 'G Major', 'F Major', 'D Major', 'Bb Major', 'A Major', 'Eb Major'], mode: 'Natural', mood: 'Groovy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Violin', 'Trumpet', 'Clarinet', 'Banjo', 'Mandolin', 'Accordion'], alto: ['Saxophone', 'Pedal Steel', 'Viola', 'Cello'], harmonic: ['Piano', 'Acoustic Guitar'], bass: ['Double Bass', 'Electric Bass'], rhythm: ['Drum Kit', 'Hand Drum'] }
      },
      'Spaghetti Western': {
        bpm: 85, bpmRange: [70, 105], meters: ['4/4'], keys: ['D Minor', 'A Minor', 'E Minor', 'G Minor', 'C Minor', 'B Minor', 'F# Minor'], mode: 'Minor', mood: 'Cinematic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Trumpet', 'Harmonica', 'Electric Guitar', 'Violin', 'Banjo', 'Accordion'], alto: ['Trumpet', 'Electric Guitar', 'Viola', 'Cello'], harmonic: ['Strings', 'Acoustic Guitar'], bass: ['Double Bass', 'Electric Bass'], rhythm: ['Timpani', 'Drum Kit'] }
      },
      'Folk Revival': {
        bpm: 95, bpmRange: [80, 110], meters: ['4/4', '3/4'], keys: ['C Major', 'G Major', 'F Major', 'D Major', 'A Minor', 'E Minor', 'Bb Major'], mode: 'Natural', mood: 'Peaceful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Acoustic Guitar', 'Harmonica', 'Recorder', 'Violin', 'Banjo', 'Mandolin', 'Accordion'], alto: ['Harmonica', 'Acoustic Guitar', 'Recorder', 'Whistle', 'Low Whistle', 'Viola', 'Cello'], harmonic: ['Harp', 'Acoustic Guitar'], bass: ['Double Bass', 'Cello'], rhythm: [] },
      },
      'Western Swing': {
        bpm: 135, bpmRange: [120, 160], meters: ['4/4'], keys: ['G Major', 'C Major', 'D Major', 'A Major', 'F Major', 'Bb Major', 'E Major'], mode: 'Natural', mood: 'Groovy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Violin', 'Lap Steel', 'Electric Guitar', 'Banjo', 'Mandolin', 'Accordion'], alto: ['Saxophone', 'Trumpet', 'Low Whistle', 'Viola', 'Cello'], harmonic: ['Piano', 'Acoustic Guitar'], bass: ['Double Bass', 'Electric Bass'], rhythm: ['Drum Kit', 'Hand Drum'] }
      },
      'Cowboy Ballad': {
        bpm: 68, bpmRange: [50, 85], meters: ['3/4', '4/4'], keys: ['C Major', 'G Major', 'D Major', 'A Minor', 'E Minor', 'F Major', 'A Major'], mode: 'Natural', mood: 'Melancholic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: false },
        instrumentPools: { lead: ['Acoustic Guitar', 'Harmonica', 'Electric Guitar', 'Violin', 'Banjo', 'Mandolin', 'Accordion'], alto: ['Violin', 'Oboe', 'Low Whistle', 'Viola', 'Cello'], harmonic: ['Acoustic Guitar', 'Piano'], bass: ['Double Bass', 'Electric Bass'], rhythm: [] }
      }
    }
  },
  'Hawaiian': {
    genre: 'Hawaiian',
    styles: {
      'Slack Key Guitar': {
        bpm: 90, bpmRange: [70, 110], meters: ['4/4'], keys: ['G Major', 'C Major', 'F Major', 'D Major', 'Bb Major', 'A Major', 'Eb Major'], mode: 'Natural', mood: 'Peaceful',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Ukulele', 'Acoustic Guitar'], alto: ['Acoustic Guitar', 'Low Whistle'], harmonic: ['Lap Steel Guitar', 'Acoustic Guitar'], bass: ['Double Bass', 'Electric Bass'], rhythm: ['Hand Drum', 'Shakers'] }
      },
      'Traditional Hula': {
        bpm: 75, bpmRange: [60, 95], meters: ['4/4'], keys: ['G Major', 'C Major', 'F Major', 'D Major', 'A Major', 'Bb Major'], mode: 'Natural', mood: 'Spiritual',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Ukulele', 'Whistle'], alto: ['Acoustic Guitar', 'Low Whistle'], harmonic: ['Lap Steel Guitar', 'Acoustic Guitar'], bass: ['Double Bass', 'Electric Bass'], rhythm: ['Hand Drum', 'Shakers'] }
      },
      'Island Reggae': {
        bpm: 100, bpmRange: [90, 115], meters: ['4/4'], keys: ['C Major', 'G Major', 'F Major', 'Bb Major', 'D Major', 'A Major', 'Eb Major'], mode: 'Natural', mood: 'Groovy',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Saxophone', 'Trumpet', 'Ukulele'], alto: ['Electric Guitar', 'Low Whistle'], harmonic: ['Lap Steel Guitar', 'Electric Piano'], bass: ['Electric Bass', 'Synth Bass'], rhythm: ['Electronic Drums', 'Hand Drum'] }
      }
    }
  },
  'Marching': {
    genre: 'Marching',
    styles: {
      'Military Fanfare': {
        bpm: 112, bpmRange: [100, 124], meters: ['2/4', '4/4', '6/8'], keys: ['Bb Major', 'Eb Major', 'F Major', 'C Major', 'Ab Major'], mode: 'Natural', mood: 'Triumphal',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { 
            lead: ['Trumpet', 'Piccolo', 'Cornet'], 
            alto: ['Trumpet', 'French Horn', 'Alto Saxophone'], 
            harmonic: ['Brass Section', 'Trombone', 'Baritone Horn'], 
            bass: ['Tuba', 'Trombone', 'Sousaphone'], 
            rhythm: ['Snare Drum', 'Cymbals', 'Bass Drum', 'Tenor Drum'] 
        }
      },
      'Ceremonial': {
         bpm: 80, bpmRange: [70, 90], meters: ['4/4'], keys: ['C Major', 'G Major', 'D Major'], mode: 'Natural', mood: 'Heroic',
         manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
         instrumentPools: { lead: ['Trumpet', 'Bugle'], alto: ['French Horn', 'Trombone'], harmonic: ['Brass Section', 'Euphonium'], bass: ['Tuba', 'Sousaphone'], rhythm: ['Snare Drum', 'Timpani', 'Bass Drum'] }
      }
    }
  }
  ,
  'Opera': {
    genre: 'Opera',
    styles: {
      'Baroque Opera': {
        bpm: 70, bpmRange: [50, 90], meters: ['4/4', '3/4'], keys: ['D Minor', 'G Minor', 'A Minor', 'C Major'], mode: 'Minor', mood: 'Dramatic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Soprano Voice', 'Tenor Voice'], alto: ['Strings', 'Harpsichord'], harmonic: ['Strings', 'Organ'], bass: ['Double Bass', 'Bassoon'], rhythm: ['Timpani', 'Snare Drum'] }
      },
      'Romantic Opera': {
        bpm: 80, bpmRange: [60, 110], meters: ['4/4', '6/8'], keys: ['E Minor', 'A Minor', 'D Minor', 'C Major'], mode: 'Minor', mood: 'Romantic',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Soprano Voice', 'Baritone Voice'], alto: ['Strings', 'French Horn'], harmonic: ['Strings', 'Piano'], bass: ['Double Bass', 'Timpani'], rhythm: ['Timpani', 'Cymbals'] }
      },
      'Contemporary Opera': {
        bpm: 90, bpmRange: [70, 130], meters: ['4/4', '5/4'], keys: ['D Minor', 'E Minor', 'F Minor', 'A Minor'], mode: 'Minor', mood: 'Mysterious',
        manifest: { lead: true, alto: true, harmonic: true, bass: true, rhythm: true },
        instrumentPools: { lead: ['Soprano Voice', 'Tenor Voice', 'Synthesizer'], alto: ['Strings', 'Synthesizer'], harmonic: ['Strings', 'Piano'], bass: ['Double Bass', 'Synth Bass'], rhythm: ['Percussion', 'Electronic Drums'] }
      }
    }
  }
};

/**
 * Generous Band pool for a genre: every instrument used by any of its styles. Modern genres also share their
 * pools with each other (a sax in a rock band, a piano in trap...), traditional and regional genres stay authentic.
 */
export function getBandPool(genre: string, channel: keyof InstrumentSet): string[] {
  const genres = GENRE_MAP_MODERN.includes(genre) && !NON_MIXING_MODERN.includes(genre) ? GENRE_MAP_MODERN.filter(g => !NON_MIXING_MODERN.includes(g)) : [genre];
  const all = new Set<string>();
  genres.forEach(g => Object.values(MUSIC_DATA[g]?.styles || {}).forEach(st => (st.instrumentPools[channel] || []).forEach(i => { if (g === genre || !isVocalInstrument(i)) all.add(i); })));
  return Array.from(all);
}

/** Instruments strictly from this genre's styles (used to enrich voice-mode pools without cross-genre bleed). */
export function getGenreBandPool(genre: string, channel: keyof InstrumentSet): string[] {
  const all = new Set<string>();
  Object.values(MUSIC_DATA[genre]?.styles || {}).forEach(st => (st.instrumentPools[channel] || []).forEach(i => all.add(i)));
  return Array.from(all);
}

const NON_MIXING_MODERN = ['Ambient', 'Gaming'];
const GENRE_MAP_MODERN = ['Hip Hop', 'Jazz', 'Pop', 'Blues', 'Electronic', 'Rock', 'Ambient', 'Gaming'];
const GENRE_MAP_TRADITIONAL = ['Classic', 'Opera', 'Marching', 'Renascentist', 'Victorian', 'Spiritual'];
const GENRE_MAP_REGIONAL = ['African', 'Indian', 'Irish', 'Spanish', 'Oriental', 'Romanian', 'European', 'Western', 'Hawaiian'];

// Final Alto Replacement Audit
// The default mood of a style is the first of its Lyria mood list (constants/styleMoods.ts); an old name is translated
Object.values(MUSIC_DATA).forEach(genreDef => Object.entries(genreDef.styles).forEach(([name, st]) => { st.mood = STYLE_MOODS[name]?.[0] ?? canonicalMood(st.mood); }));

Object.values(MUSIC_DATA).forEach(genreDef => {
    Object.values(genreDef.styles).forEach(style => {
        if (style.instrumentPools.alto) {
            style.instrumentPools.alto = style.instrumentPools.alto.map(inst => inst === 'Mandolin' ? 'Mandocello' : inst);
        }
    });
});

// Favorite instruments (harmonica, mandocello, accordion, whistle, low whistle) offered in more genres, as lead and alto choices.
// Only where they fit the tradition: modern and regional genres broadly, traditional genres just where they belong.
const FAVORITE_INSTRUMENTS: Record<string, string[]> = {
    'Pop': ['Harmonica', 'Accordion', 'Mandocello', 'Whistle', 'Low Whistle'],
    'Hip Hop': ['Harmonica', 'Whistle'],
    'Rock': ['Accordion', 'Mandocello', 'Low Whistle'],
    'Blues': ['Accordion', 'Mandocello', 'Whistle'],
    'Jazz': ['Accordion', 'Mandocello', 'Low Whistle'],
    'Electronic': ['Harmonica', 'Accordion', 'Whistle', 'Low Whistle'],
    'Gaming': ['Harmonica', 'Accordion', 'Mandocello', 'Whistle', 'Low Whistle'],
    'Spiritual': ['Harmonica', 'Low Whistle'],
    'Renascentist': ['Mandocello', 'Whistle'],
    'Classic': ['Mandocello'],
    'Irish': ['Mandocello', 'Whistle', 'Low Whistle'],
    'Spanish': ['Mandocello', 'Low Whistle'],
    'Romanian': ['Mandocello', 'Whistle', 'Low Whistle'],
    'European': ['Mandocello', 'Harmonica'],
    'African': ['Harmonica', 'Accordion', 'Whistle'],
    'Hawaiian': ['Harmonica', 'Whistle', 'Low Whistle'],
    'Indian': ['Harmonica', 'Accordion', 'Low Whistle'],
    'Oriental': ['Harmonica', 'Low Whistle'],
    'Victorian': ['Mandocello', 'Whistle'],
    'Western': ['Whistle', 'Low Whistle']
};
Object.entries(FAVORITE_INSTRUMENTS).forEach(([genre, favorites]) => {
    Object.values(MUSIC_DATA[genre]?.styles || {}).forEach(style => {
        (['lead', 'alto'] as const).forEach(channel => {
            const pool = style.instrumentPools[channel];
            if (!pool || !style.manifest[channel]) return;
            favorites.forEach(inst => { if (!pool.includes(inst)) pool.push(inst); });
        });
    });
});

const STORAGE_KEY_GENRE = 'gamedj_genre';
const STORAGE_KEY_STYLE = 'gamedj_style';

export function getCachedGenreAndStyle(): { genre: string; style: string } | null {
  try {
    if (typeof localStorage !== 'undefined') {
      const savedGenre = localStorage.getItem(STORAGE_KEY_GENRE);
      const savedStyle = localStorage.getItem(STORAGE_KEY_STYLE);
      if (savedGenre && MUSIC_DATA[savedGenre]) {
        const availableStyles = Object.keys(MUSIC_DATA[savedGenre].styles);
        const effectiveStyle = (savedStyle && availableStyles.includes(savedStyle))
          ? savedStyle
          : (availableStyles[0] || 'Acid Jazz');
        return { genre: savedGenre, style: effectiveStyle };
      }
    }
  } catch {
    // Gracefully handle environments with restricted localStorage
  }
  return null;
}

export function saveCachedGenreAndStyle(genre: string, style: string) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY_GENRE, genre);
      localStorage.setItem(STORAGE_KEY_STYLE, style);
    }
  } catch {
    // Gracefully handle environments with restricted localStorage
  }
}

/** A new instrument setup for the genre and style (the Band channels follow it) */
export interface StyleMatrixUpdate {
  manifest: StyleSignature['manifest'];
  instruments: Record<string, string>;
  weights: Record<string, number>;
  style: string;
  pools: StyleSignature['instrumentPools'];
  locks?: { manifest: boolean; channels: boolean };
}

export interface TopToolbarEvents {
  'tempo-state': { bpm: number; min: number; max: number; locked: boolean };
  'locks-changed': { genre: boolean; style: boolean; tempo: boolean; key: boolean; mood: boolean };
  'genre-changed': string;
  'style-changed': string;
  'mood-changed': string;
  'key-changed': { key: string; mode: 'Natural' | 'Minor' };
  'bpm-changed': number;
  'meter-changed': string;
  'style-matrix-update': StyleMatrixUpdate;
  /** Bubbles to window */
  'show-about': NoDetail;
}

@customElement('top-toolbar')
export class TopToolbar extends LitElement {
  /** The events it sends (a type only: see utils/events.ts) */
  declare readonly __events?: TopToolbarEvents;
  static styles = css`
    :host { display: flex; align-items: center; justify-content: space-between; height: 100%; background: var(--surface-color); border-bottom: 1px solid var(--border-color); padding: 0; box-sizing: border-box; color: var(--text-color); user-select: none; gap: 0; font-family: 'Google Sans', sans-serif; width: 100%; overflow: hidden; transition: background-color 0.3s ease, border-color 0.3s ease; }
    .logo { font-weight: bold; font-size: 16px; color: var(--accent-color); display: flex; align-items: center; gap: 5px; padding: 0 8px; flex-shrink: 0; transition: padding 0.2s; }
    .logo-stack { display: flex; flex-direction: column; align-items: center; justify-content: flex-end; align-self: stretch; flex-shrink: 0; padding: 0 8px 3px; box-sizing: border-box; }
    .logo-stack .logo { flex: 1; }
    .logo-stack .logo { padding: 0; cursor: pointer; }
    .logo-stack .logo:hover .brand-text { text-decoration: underline; }
    .dj-name { font-size: 12.5px; font-weight: 700; color: #c0c4c8; white-space: nowrap; line-height: 1.1; text-align: center; }
    .dj-name .dj-tag { color: #ff8c00; }
    :host-context(body.light-theme) .dj-name { color: #4a4a4a; }
    :host-context(body.light-theme) .dj-name .dj-tag { color: #7a4a1e; }
    .brand-text { display: block; }
    @media (max-width: 1024px) {
      .brand-text { display: none; }
      .logo { padding: 0 6px; }
    }
    .logo span.version-badge { background: transparent; color: var(--accent-color); border: 1px solid var(--accent-color); padding: 1px 5px; border-radius: 4px; font-size: 11.5px; font-weight: 800; }
    .divider { width: 1px; height: 100%; background: var(--border-color); flex-shrink: 0; }
    .control-group { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; justify-content: center; padding: 0 5px; margin-bottom: 3px; box-sizing: border-box; }
    .control-group.fixed { flex: 0 0 auto; }
    .control-group.group-genre { flex: 1.15; min-width: 85px; }
    .control-group.group-style { flex: 1.39; min-width: 103px; }
    /* MOOD and KEY widened a further 10%, taken from TEMPO */
    .control-group.group-mood { flex: 0 1 144px; min-width: 119px; max-width: 175px; }
    .control-group.group-key { flex: 0 1 140px; min-width: 119px; max-width: 167px; }
    /* METER takes the room of the old BARS box (bars are a read-out, now under EVL in the song manifest) */
    .control-group.group-meter { flex: 0 0 134px; min-width: 134px; }

    .label-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: 2px; width: 100%; }
    .label { font-size: 11.5px; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.5px; font-weight: 700; white-space: nowrap; }
    .row { display: flex; align-items: center; gap: 4px; width: 100%; }
    .slider-container { display: flex; align-items: center; gap: 4px; flex: 1; min-width: 50px; }
    input[type=range] { -webkit-appearance: none; background: transparent; width: 100%; height: 4px; border-radius: 2px; background: var(--border-color); outline: none; flex: 1; border: none; }
    input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; height: 14px; width: 9px; border-radius: 1px; background: silver; cursor: pointer; margin-top: -5px; box-shadow: 0 1px 3px rgba(0,0,0,0.6); border: 1px solid #999; }
    
    select, select::picker(select) {
      appearance: base-select; /* Unlock picker styling */
    }

    select { 
      background: var(--surface-active); color: var(--text-heading); 
      border: 1px solid var(--border-active); border-radius: 4px; padding: 0 3px; 
      font-size: 16.73px; outline: none; cursor: pointer; font-family: monospace; 
      width: 100%; height: 28px; 
      display: flex; align-items: center; line-height: 22px;
    }
    
    option, optgroup { 
      font-size: 16.73px; 
      padding-top: 0px;
      padding-bottom: 0px;
      margin: 0px;
      line-height: 0.59; 
    }

    @media (max-width: 1200px) {
      option, optgroup {
        padding-top: 0px;
        padding-bottom: 0px;
        line-height: 0.59;
      }
    }

    optgroup { font-weight: 800; text-decoration: underline; background: #111; color: var(--accent-color); margin-top: 0px; margin-bottom: 0px; }

    /* Lyrics are written for the genre, style, mood and tempo shown here: nothing can change until they are ready */
    :host([lyricsbusy]) .control-group { pointer-events: none; opacity: 0.55; cursor: not-allowed; }
    .blocked { cursor: not-allowed; }
    .blocked > * { pointer-events: none; }
    .select-genre, .select-style, .select-10vw { width: 100%; min-width: 0; flex: 1; }
    .select-mood, .select-7vw { width: 100%; min-width: 0; flex: 1; }
    .select-key { width: 100%; min-width: 0; flex: 1; }
    .select-meter { width: 100%; min-width: 0; flex: 1; padding: 0 4px; }
    .value-display { font-family: monospace; font-size: 16.73px; color: var(--accent-color); min-width: 28px; text-align: right; }
    .lock-btn { background: rgba(0,0,0,0.3); border: 1px solid rgba(255, 255, 255, 0.05); padding: 2px; border-radius: 3px; cursor: pointer; display: flex; align-items: center; justify-content: center; color: #777; transition: all 0.15s ease-out; width: 18px; height: 18px; box-sizing: border-box; box-shadow: inset 0 1px 1px rgba(255,255,255,0.05); }
    .lock-btn:hover { background: rgba(255,255,255,0.1); color: #bbb; transform: translateY(-0.5px); }
    .lock-btn.locked { color: #ffcc00; background: rgba(255, 204, 0, 0.15); border-color: rgba(255, 204, 0, 0.3); box-shadow: 0 0 10px rgba(255, 204, 0, 0.1); }
    .lock-btn svg { width: 12px; height: 12px; fill: currentColor; }

    /* Phones: the toolbar dissolves into the page column (display: contents): the logo on top (order 1),
       then the song controls one on top of the next (order 3), label on the left and the control filling the row */
    @media (max-width: 700px) {
      :host { display: contents; }
      .divider { display: none; }
      .logo-stack {
        order: 1; flex-direction: row; justify-content: space-between; align-items: center; align-self: stretch;
        padding: 3px 10px; background: var(--surface-color); border-bottom: 1px solid var(--border-color);
      }
      .logo-stack .logo { flex: 0 0 auto; }
      .brand-text { display: block; }
      .control-group, .control-group.fixed,
      .control-group.group-genre, .control-group.group-style, .control-group.group-mood,
      .control-group.group-key, .control-group.group-meter {
        order: 3; flex: 0 0 auto; width: 100%; min-width: 0; max-width: none;
        flex-direction: row; align-items: center; gap: 8px; padding: 2px 10px; margin: 0;
        background: var(--surface-color);
      }
      .control-group.group-meter { border-bottom: 1px solid var(--border-color); }
      .label-row { width: 92px; flex: 0 0 92px; margin: 0; }
      .row { flex: 1; min-width: 0; }
      select { height: 28px; }
    }
    @media (max-width: 700px) and (max-height: 640px) {
      select { height: 24px; }
      .control-group, .control-group.fixed, .control-group.group-genre, .control-group.group-style, .control-group.group-mood,
      .control-group.group-key, .control-group.group-meter { padding-top: 1px; padding-bottom: 1px; }
    }
  `;

  @property({ type: String }) playbackState: PlaybackState = 'stopped';
  /** Lyrics are being written in the background: the song settings are frozen until they are ready. */
  @property({ type: Boolean, reflect: true }) lyricsBusy = false;
  @property({ type: Boolean }) hasRecording = false;
  /** Name of the DJ on deck, shown under the logo (there is always a DJ: the Robot after a dice roll) */
  @state() private djName = '';
  private onDjConfig = ((e: CustomEvent) => { this.djName = e.detail?.name || ''; }) as EventListener;
  private onDjActive = (() => {
      if (!this.djName) this.djName = window.liveMusicHelper?.djPersonalityInfo?.name || '';
  }) as EventListener;
  connectedCallback() {
    super.connectedCallback();
    window.addEventListener('send-dj-config', this.onDjConfig);
    window.addEventListener('dj-active-changed', this.onDjActive);
  }
  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener('send-dj-config', this.onDjConfig);
    window.removeEventListener('dj-active-changed', this.onDjActive);
  }
  @state() public bpm = 110;
  @state() public key = 'C Minor';
  @state() public mode: 'Natural' | 'Minor' = 'Minor';
  @state() public genre = 'Jazz';
  @state() public musicStyle = 'Acid Jazz';
  @state() public currentMood = 'None';
  @state() public meter = '4/4';
  @state() private locked = { genre: false, style: false, tempo: false, key: false, mood: false };

  @state() private bpmRange: [number, number] = [100, 120];

  /** The tempo slider lives in the manifest panel: tell it the tempo, its range and the lock. */
  protected updated(changed: Map<string, unknown>) {
    if (changed.has('bpm') || changed.has('bpmRange') || changed.has('locked')) this.emitTempoState();
  }
  public emitTempoState() {
    this.dispatch('tempo-state', { bpm: this.bpm, min: this.bpmRange[0], max: this.bpmRange[1], locked: this.locked.tempo });
  }

  /** The tempo lock button is in the manifest panel now. */


  constructor() {
    super();
    const cached = getCachedGenreAndStyle();
    if (cached) {
      this.genre = cached.genre;
      this.musicStyle = cached.style;
      const genreData = MUSIC_DATA[this.genre];
      const sig = genreData?.styles[this.musicStyle];
      if (sig) {
        this.bpm = sig.bpm;
        this.bpmRange = sig.bpmRange;
        this.meter = sig.meters[0];
        this.key = sig.keys[0];
        this.mode = this.key.toLowerCase().includes('minor') ? 'Minor' : 'Natural';
        this.currentMood = canonicalMood(sig.mood) || 'None';
      }
    }
  }

  public get locks() { return this.locked; }
  private toggleLock(key: keyof typeof this.locked) {
      uiSounds.playTick();
      this.locked = { ...this.locked, [key]: !this.locked[key] };
      this.dispatch('locks-changed', this.locked);
  }

  public randomize(suppressEvents: boolean = false): string {
    // 1. GENRE
    if (!this.locked.genre) {
      const allGenres = Object.keys(MUSIC_DATA);
      this.genre = allGenres[Math.floor(Math.random() * allGenres.length)];
      if (!suppressEvents) this.dispatch('genre-changed', this.genre);
    }
    
    const genreData = MUSIC_DATA[this.genre];
    const availableStyles = genreData ? Object.keys(genreData.styles) : [];
    
    // 2. STYLE
    if (!this.locked.style) {
        if (availableStyles.length > 0) {
            const randomIndex = Math.floor(Math.random() * availableStyles.length);
            this.musicStyle = availableStyles[randomIndex];
            console.log(`Randomized style to ${this.musicStyle} (index ${randomIndex}) from ${availableStyles.length} options`);
            if (!suppressEvents) this.dispatch('style-changed', this.musicStyle);
        }
    } else if (availableStyles.length > 0 && !availableStyles.includes(this.musicStyle)) {
        this.musicStyle = availableStyles[0];
        if (!suppressEvents) this.dispatch('style-changed', this.musicStyle);
    }

    this.rollStyleSettings(suppressEvents);
    return this.genre;
  }

  /**
   * The DJ plays a folk style of its own country: one of `homes` ([genre, style]) becomes the genre and style,
   * and mood, key, tempo and meter follow that style (each unless locked). Returns the pick, or null when
   * the genre or style is locked or no home style exists in the app.
   */
  public djPickHomeStyle(homes: [string, string][]): [string, string] | null {
    if (this.locked.style) return null;
    const candidates = this.locked.genre ? homes.filter(([g]) => g === this.genre) : homes;
    const pick = pickHomeStyle(MUSIC_DATA, candidates);
    if (!pick) return null;
    const [genre, style] = pick;
    this.genre = genre;
    this.musicStyle = style;
    this.rollStyleSettings(true);
    return [genre, style];
  }

  /**
   * The Robot DJ studies humanity: any genre (every genre equally likely), then any style of it, becomes the genre and
   * style; mood, key, tempo and meter follow that style (each unless locked). Null when the genre or style is locked.
   */
  public djPickAnyStyle(): [string, string] | null {
    if (this.locked.genre || this.locked.style) return null;
    const pick = pickAnyStyle(MUSIC_DATA);
    if (!pick) return null;
    const [genre, style] = pick;
    this.genre = genre;
    this.musicStyle = style;
    this.rollStyleSettings(true);
    return [genre, style];
  }

  /** Mood, key, tempo and meter from the current style's signature (steps 3 to 6 of the dice), each unless locked. */
  private rollStyleSettings(suppressEvents: boolean) {
    const sig = MUSIC_DATA[this.genre]?.styles[this.musicStyle];
    if (!sig) return;

    // 3. MOOD
    if (!this.locked.mood) {
        // High probability of picking the style's defined mood, else a random global mood
        this.currentMood = (Math.random() > 0.3) ? canonicalMood(sig.mood) : (pickStyleMood(this.genre, this.musicStyle) ?? MOODS[Math.floor(Math.random() * MOODS.length)]);
        if (!suppressEvents) this.dispatch('mood-changed', this.currentMood);
    }

    // 4. KEY
    if (!this.locked.key) {
        this.key = sig.keys[Math.floor(Math.random() * sig.keys.length)];
        this.mode = this.key.toLowerCase().includes('minor') ? 'Minor' : 'Natural';
        if (!suppressEvents) this.dispatch('key-changed', { key: this.key, mode: this.mode });
    }

    // 5. TEMPO
    if (!this.locked.tempo) {
        const range = sig.bpmRange[1] - sig.bpmRange[0];
        this.bpm = Math.floor(sig.bpmRange[0] + Math.random() * range);
        this.bpmRange = sig.bpmRange;
        this.dispatch('bpm-changed', this.bpm);

        // 6. Time Signature (Meter)
        this.meter = sig.meters[Math.floor(Math.random() * sig.meters.length)];
        this.dispatch('meter-changed', this.meter);
    }
    
    saveCachedGenreAndStyle(this.genre, this.musicStyle);
    this.requestUpdate();
  }

  /** DJ picks the master mood before the baton is raised (respects the mood lock). */
  public djPickMood(): string {
    if (this.locked.mood) return this.currentMood;
    const sig = MUSIC_DATA[this.genre]?.styles[this.musicStyle];
    this.currentMood = (sig?.mood && Math.random() < 0.6) ? canonicalMood(sig.mood) : (pickStyleMood(this.genre, this.musicStyle) ?? MOODS[Math.floor(Math.random() * MOODS.length)]);
    this.dispatch('mood-changed', this.currentMood);
    return this.currentMood;
  }

  /**
   * DJ variation during play: nudges tempo, key or rhythm (meter) within what the style allows.
   * Returns a short description of what changed, or null when everything is locked.
   */
  public djVary(): string | null {
    const sig = MUSIC_DATA[this.genre]?.styles[this.musicStyle];
    if (!sig) return null;
    const options: Array<'tempo' | 'key' | 'rhythm'> = [];
    if (!this.locked.tempo) { options.push('tempo'); if (sig.meters.length > 1) options.push('rhythm'); }
    if (!this.locked.key && sig.keys.length > 1) options.push('key');
    if (options.length === 0) return null;

    const pick = options[Math.floor(Math.random() * options.length)];
    if (pick === 'tempo') {
        const [lo, hi] = sig.bpmRange;
        const delta = Math.round((Math.random() * 2 - 1) * Math.max(4, this.bpm * 0.08));
        const next = Math.max(lo, Math.min(hi, this.bpm + delta));
        if (next === this.bpm) return null;
        this.bpm = next;
        this.dispatch('bpm-changed', this.bpm);
        return `TEMPO ${this.bpm} BPM`;
    }
    if (pick === 'rhythm') {
        const others = sig.meters.filter((m: string) => m !== this.meter);
        this.meter = others[Math.floor(Math.random() * others.length)];
        this.dispatch('meter-changed', this.meter);
        return `RHYTHM ${this.meter}`;
    }
    const others = sig.keys.filter((k: string) => k !== this.key);
    this.key = others[Math.floor(Math.random() * others.length)];
    this.mode = this.key.toLowerCase().includes('minor') ? 'Minor' : 'Natural';
    this.dispatch('key-changed', { key: this.key, mode: this.mode });
    return `KEY ${this.key}`;
  }

  public reset() {
     if (!this.locked.genre) {
         this.genre = 'Jazz'; 
         this.dispatch('genre-changed', this.genre);
     }
     
     const genreData = MUSIC_DATA[this.genre];
     const availableStyles = genreData ? Object.keys(genreData.styles) : [];
     if (!this.locked.style || !availableStyles.includes(this.musicStyle)) {
         this.musicStyle = availableStyles[0] || 'Acid Jazz';
         this.dispatch('style-changed', this.musicStyle);
     }

     if (!this.locked.mood) {
         this.currentMood = 'None';
         this.dispatch('mood-changed', 'None');
     }
     const sig = genreData?.styles[this.musicStyle];
     if (sig) {
         if (!this.locked.tempo) {
             this.bpm = sig.bpm;
             this.meter = sig.meters[0];
             this.bpmRange = sig.bpmRange;
             this.dispatch('bpm-changed', this.bpm);
             this.dispatch('meter-changed', this.meter);
         }
         if (!this.locked.key) {
             this.key = sig.keys[0];
             this.mode = this.key.toLowerCase().includes('minor') ? 'Minor' : 'Natural';
             this.dispatch('key-changed', { key: this.key, mode: this.mode });
         }
     }
     this.randomizeInstruments();
  }

  public async randomizeInstruments(locks?: { manifest: boolean; channels: boolean }, currentInstruments?: InstrumentSet, isLiraMode: boolean = false, favoriteInstruments?: string[]) {
      const genreDef = MUSIC_DATA[this.genre];
      const sig = genreDef.styles[this.musicStyle];
      if (!sig) return;

      const chosenInstruments: Record<string, string> = {};
      const channels = ['lead', 'alto', 'harmonic', 'bass', 'rhythm'] as const;
      const usedInstruments = new Set<string>();

      // Lyria / voice mode: combine the genre's Lyria orchestra/voice/small-ensemble pool with the active style and
      // genre band pools so dice rolls and DJs have rich genre-specific instrument choices while vocals stay on lead/alto.
      const poolFor = (ch: typeof channels[number], widen: boolean): string[] => {
          const stylePool = sig.instrumentPools[ch] || [];
          if (isLiraMode) {
              const voiceSlot = ch === 'lead' || ch === 'alto';
              const genreBand = [...stylePool, ...getGenreBandPool(this.genre, ch)].filter(i => voiceSlot || !isVocalInstrument(i));
              const merged = Array.from(new Set([...getLyriaPool(this.genre, ch), ...genreBand]));
              return merged.length > 0 ? merged : (FALLBACK_POOLS[ch] || []);
          }
          const pool = widen ? Array.from(new Set([...stylePool, ...getBandPool(this.genre, ch)])) : stylePool;
          return pool.length > 0 ? pool : (FALLBACK_POOLS[ch] || []);
      };

      // First pass: handle locked channels to reserve their instruments
      if (locks?.channels && currentInstruments) {
          channels.forEach(ch => {
              const pool = poolFor(ch, true);
              const cur = currentInstruments[ch].instrument;
              if (cur && pool.includes(cur)) {
                  chosenInstruments[ch] = cur;
                  usedInstruments.add(cur);
              }
          });
      }

      // Second pass: pick unique instruments for remaining channels (favoring the DJ's favorite instruments when they fit)
      channels.forEach(ch => {
          if (chosenInstruments[ch] !== undefined) return;

          const widen = Math.random() < 0.35 || !!favoriteInstruments?.length;
          const pool = poolFor(ch, widen);

          // Filter out already used instruments to ensure uniqueness across channels
          let availablePool = pool.filter((item: string) => !usedInstruments.has(item));
          if (availablePool.length === 0) {
              availablePool = pool; // Fallback if pool is exhausted
          }

          const chosen = pickPreferredInstrument(availablePool, favoriteInstruments);
          chosenInstruments[ch] = chosen;
          if (chosen) {
              usedInstruments.add(chosen);
          }
      });

      this.dispatch('style-matrix-update', { 
          manifest: sig.manifest, 
          instruments: chosenInstruments, 
          weights: channels.reduce((acc, ch) => {
              acc[ch] = Math.random() * 0.9 + 0.05; // 5% to 95%
              return acc;
          }, {} as Record<string, number>),
          style: this.musicStyle, 
          pools: sig.instrumentPools,
          locks: locks
      });
  }

  /** The tempo slider in the manifest panel sets the tempo. */
  public setBpm(bpm: number) { this.bpm = bpm; this.dispatch('bpm-changed', this.bpm); }
  
  private onGenreChange(e: Event) { 
      uiSounds.playTick(); 
      const input = e.target as HTMLSelectElement; 
      this.genre = input.value; 
      
      const genreData = MUSIC_DATA[this.genre];
      const availableStyles = genreData ? Object.keys(genreData.styles) : [];
      
      if (this.locked.style && !availableStyles.includes(this.musicStyle)) {
          this.locked.style = false;
          this.musicStyle = availableStyles[0] || '';
      } else if (!this.locked.style) {
          this.musicStyle = availableStyles[0] || '';
      }

      saveCachedGenreAndStyle(this.genre, this.musicStyle);
      this.dispatch('genre-changed', this.genre); 
      if (this.musicStyle) {
          const sig = genreData?.styles[this.musicStyle];
          if (sig) {
              if (!this.locked.tempo) {
                  this.bpm = sig.bpm;
                  this.meter = sig.meters[0];
                  this.bpmRange = sig.bpmRange;
                  this.dispatch('bpm-changed', this.bpm);
                  this.dispatch('meter-changed', this.meter);
              }
              if (!this.locked.key) {
                  this.key = sig.keys[0];
                  this.mode = this.key.toLowerCase().includes('minor') ? 'Minor' : 'Natural';
                  this.dispatch('key-changed', { key: this.key, mode: this.mode });
              }
              if (!this.locked.mood && sig.mood) {
                  this.currentMood = canonicalMood(sig.mood);
                  this.dispatch('mood-changed', this.currentMood);
              }
          }
          this.dispatch('style-changed', this.musicStyle); 
      }
  }

  private onStyleChange(e: Event) { 
      uiSounds.playTick(); 
      const input = e.target as HTMLSelectElement; 
      this.musicStyle = input.value; 
      saveCachedGenreAndStyle(this.genre, this.musicStyle);
      const genreData = MUSIC_DATA[this.genre];
      const sig = genreData?.styles[this.musicStyle];
      if (sig) {
          if (!this.locked.tempo) {
              this.bpm = sig.bpm;
              this.meter = sig.meters[0];
              this.bpmRange = sig.bpmRange;
              this.dispatch('bpm-changed', this.bpm);
              this.dispatch('meter-changed', this.meter);
          }
          if (!this.locked.key) {
              this.key = sig.keys[0];
              this.mode = this.key.toLowerCase().includes('minor') ? 'Minor' : 'Natural';
              this.dispatch('key-changed', { key: this.key, mode: this.mode });
          }
          if (!this.locked.mood && sig.mood) {
              this.currentMood = canonicalMood(sig.mood);
              this.dispatch('mood-changed', this.currentMood);
          }
      }
      this.dispatch('style-changed', this.musicStyle); 
  }

  private onKeyChange(e: Event) {
      uiSounds.playTick();
      const input = e.target as HTMLSelectElement;
      this.key = input.value;
      this.mode = this.key.toLowerCase().includes('minor') ? 'Minor' : 'Natural';
      this.dispatch('key-changed', { key: this.key, mode: this.mode });
  }

  private onMeterChange(e: Event) {
      uiSounds.playTick();
      const input = e.target as HTMLSelectElement;
      this.meter = input.value;
      this.dispatch('meter-changed', this.meter);
  }

  private onMoodChange(e: Event) {
      uiSounds.playTick();
      const input = e.target as HTMLSelectElement;
      this.currentMood = input.value;
      this.dispatch('mood-changed', this.currentMood);
  }

  private dispatch<K extends keyof TopToolbarEvents>(name: K, detail?: TopToolbarEvents[K]) {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }

  render() {
    const isRecording = this.playbackState === 'recording' || this.playbackState === 'warmup' || this.playbackState === 'preparing' || this.playbackState === 'loading';
    const genreData = MUSIC_DATA[this.genre];
    const styles = genreData ? Object.keys(genreData.styles) : [];
    const keys = genreData?.styles[this.musicStyle]?.keys || ['C Major'];
    const meters = genreData?.styles[this.musicStyle]?.meters || ['4/4'];

    return html`
      <div class="logo-stack">
        <div class="logo" title="About" @click=${() => this.dispatchEvent(new CustomEvent('show-about', { bubbles: true, composed: true }))}>
          <span class="brand-text">GameDJ</span>
          <span class="version-badge">V3.0</span>
        </div>
        <div class="dj-name"><span class="dj-tag">Active:</span> ${this.djName || 'Robot'}</div>
      </div>
      <div class="divider"></div>

      <div class="control-group group-genre">
        <div class="label-row">
          <span class="label">Genre</span>
          ${this.renderLock(this.locked.genre, () => this.toggleLock('genre'))}
        </div>
        <div class="row ${isRecording ? 'blocked' : ''}">
          <!-- Each select is driven by its options' live .selected (select.value is set by lit before the options change) -->
          <select class="select-genre" @change=${this.onGenreChange} tabindex=${isRecording ? '-1' : '0'}>
            <optgroup label="MODERN">${GENRE_MAP_MODERN.map(g => html`<option value=${g} .selected=${live(g === this.genre)}>${g}</option>`)}</optgroup>
            <optgroup label="TRADITIONAL">${GENRE_MAP_TRADITIONAL.map(g => html`<option value=${g} .selected=${live(g === this.genre)}>${g}</option>`)}</optgroup>
            <optgroup label="REGIONAL">${GENRE_MAP_REGIONAL.map(g => html`<option value=${g} .selected=${live(g === this.genre)}>${g}</option>`)}</optgroup>
          </select>
        </div>
      </div>

      <div class="divider"></div>

      <div class="control-group group-style">
        <div class="label-row">
          <span class="label">Style</span>
          ${this.renderLock(this.locked.style, () => this.toggleLock('style'))}
        </div>
        <div class="row ${isRecording ? 'blocked' : ''}">
          <select class="select-style" @change=${this.onStyleChange} tabindex=${isRecording ? '-1' : '0'}>
            ${styles.map(s => html`<option value=${s} .selected=${live(s === this.musicStyle)}>${s}</option>`)}
          </select>
        </div>
      </div>

      <div class="divider"></div>

      <div class="control-group group-mood">
        <div class="label-row">
          <span class="label">Mood</span>
          ${this.renderLock(this.locked.mood, () => this.toggleLock('mood'))}
        </div>
        <div class="row">
          <select class="select-mood" @change=${this.onMoodChange}>
            <option value="None" .selected=${live(this.currentMood === 'None')}>None</option>
            ${moodsFor(this.genre, this.musicStyle).length ? html`<optgroup label="Suits ${this.musicStyle || this.genre}">${moodsFor(this.genre, this.musicStyle).map(m => html`<option value=${m} .selected=${live(m === this.currentMood)}>${m}</option>`)}</optgroup>` : ''}
            <optgroup label="${moodsFor(this.genre, this.musicStyle).length ? 'Other moods' : 'Moods'}">${MOODS.filter(m => m !== 'None' && !moodsFor(this.genre, this.musicStyle).includes(m)).map(m => html`<option value=${m} .selected=${live(m === this.currentMood)}>${m}</option>`)}</optgroup>
          </select>
        </div>
      </div>

      <div class="divider"></div>

      <div class="control-group group-key">
        <div class="label-row">
          <span class="label">Key / Mode</span>
          ${this.renderLock(this.locked.key, () => this.toggleLock('key'))}
        </div>
        <div class="row">
          <select class="select-key" @change=${this.onKeyChange}>
             ${keys.map(k => html`<option value=${k} .selected=${live(k === this.key)}>${k}</option>`)}
          </select>
        </div>
      </div>

      <div class="divider"></div>

      <div class="control-group group-meter">
        <div class="label-row">
          <span class="label">Meter</span>
          ${this.renderLock(this.locked.tempo, () => this.toggleLock('tempo'))}
        </div>
        <div class="row">
          <select class="select-meter" @change=${this.onMeterChange}>
            ${meters.map(m => html`<option value=${m} .selected=${live(m === this.meter)}>${m}</option>`)}
          </select>
        </div>
      </div>
    `;
  }

  private renderLock(isLocked: boolean, clickHandler: () => void) {
    return html`
      <div class="lock-btn ${isLocked ? 'locked' : ''}" @click=${clickHandler}>
        <svg viewBox="0 0 24 24">
          <path d="${isLocked 
            ? 'M12,2A5,5,0,0,0,7,7v3H6a2,2,0,0,0-2,2v8a2,2,0,0,0,2,2H18a2,2,0,0,0,2-2V12a2,2,0,0,0-2-2H17V7A5,5,0,0,0,12,2ZM9,10V7a3,3,0,0,1,6,0v3Z' 
            : 'M12,2A5,5,0,0,0,7,7v3H6c-1.1,0-2,.9-2,2v8c0,1.1,.9,2,2,2H18c1.1,0,2-.9,2-2V12c0-1.1-.9-2-2-2H18c1.1,0,2-.9,2-2V12c0-1.1-.9-2-2-2H9V7c0-1.66,1.34-3,3-3s3,1.34,3,3v2h2V7c0-2.76-2.24-5-5-5S7,4.24,7,7v3H6c-1.1,0-2,.9-2,2v8c0,1.1,.9,2,2,2H18c1.1,0,2-.9,2-2V12c0-1.1-.9-2-2-2H9V7c0-.55,.45-1,1-1s1,.45,1,1v1h2V7c0-.55-.45-1-1-1Z'}"/>
        </svg>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'top-toolbar': TopToolbar;
  }
}