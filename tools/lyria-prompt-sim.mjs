// Dev tool: checks which prompts Lyria 3.5 accepts or rejects.
//
//   npm run sim:prompts                 built-in corpus (the kinds of prompts GameDJ sends)
//   npm run sim:prompts -- my.json      your own list: ["prompt one", "prompt two", ...]
//
// Sends every prompt to Lyria 3.5 (uses GEMINI_SONG_KEY from private/.env, never printed) and lists any
// the server rejects. Results are also written to tools/lyria-prompt-sim.out.json.
import fs from "node:fs";
import { GoogleGenAI } from "@google/genai";

const env = fs.readFileSync(new URL("../private/.env", import.meta.url), "utf8");
const key = /GEMINI_SONG_KEY=(.+)/.exec(env)?.[1]?.trim();
if (!key) throw new Error("GEMINI_SONG_KEY not found in private/.env");

const SUFFIX = " IMPORTANT: Only use these instruments: lead Piano, bass Electric Bass.";
const builtIn = [
  // What GameDJ sends today (should pass)
  "Hip Hop, Freestyle Rap style, C Minor, 90 BPM, energetic",
  "dusty boom bap drums with jazzy sampled loops" + SUFFIX,
  "The arrangement features: lead rap vocals, rhythmic spoken flow, bass Synth Bass, rhythm Drum Kit",
  "Solo performance: Piano playing alone, unaccompanied. No other instruments.",
  "solo human singing voice, warm, moderate volume",
  "chamber choir vocals, ooh and aah harmonies",
  'vocals sung in Spanish: "La luna canta en el mar / mi corazon quiere bailar"',
  "vocalise on open vowels, ah oh ooh",
  "A CAPPELLA RAP: drums and instruments drop out completely, only the rapper with tight rhythmic flow",
  "high fidelity studio recording, clean balanced mix, each instrument clear and distinct",
  "progressive, dynamic and complex music",
  // Known to be rejected: artist names (the old dice-roll references), and a few odd ones
  "Kendrick Lamar style", "Miles Davis style", "Daft Punk style", "Taylor Swift style", "The Weeknd vibe", "Wu-Tang Clan grit",
  "gritty east coast rap", "boys choir",
];
const prompts = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2], "utf8")) : builtIn;

const ai = new GoogleGenAI({ apiKey: key, apiVersion: "v1beta" });
const out = [];
for (const p of prompts) {
  try {
    await ai.interactions.create({ model: "lyria-3.5", input: p });
    out.push({ prompt: p, filtered: false, reason: null });
  } catch (e) {
    out.push({ prompt: p, filtered: true, reason: String(e?.message || e) });
  }
}

out.forEach((o) => console.log((o.filtered ? "FILTERED " : "ok       ") + JSON.stringify(o.prompt)));
console.log(`\n${out.filter((o) => o.filtered).length} of ${out.length} prompts filtered`);
fs.writeFileSync(new URL("./lyria-prompt-sim.out.json", import.meta.url), JSON.stringify(out, null, 2));
process.exit(0);
