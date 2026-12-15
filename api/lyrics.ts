/**
 * Lyrics generation (Vercel Function). Uses GEMINI_SONG_KEY on the server so the browser never needs a Gemini key.
 *
 * POST { prompt } -> { text }
 *
 * Env: GEMINI_SONG_KEY
 */
import { GoogleGenAI } from '@google/genai';

const SONG_KEY = process.env.GEMINI_SONG_KEY || '';
const MODEL_TIMEOUT_MS = 15000;

/** Text models for lyrics, best first. A quota (429), retired model (404) or overload error moves on to the next. */
const LYRICS_MODELS: { model: string; config?: object }[] = [
  // Lyrics need no deep reasoning: a low thinking level keeps the 3.8 answer to seconds instead of minutes
  { model: 'gemini-3.8-flash', config: { thinkingConfig: { thinkingLevel: 'low' } } },
  { model: 'gemini-3.1-flash-lite' },
];

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).end(); return; }
  if (!SONG_KEY) { res.status(503).json({ error: 'lyrics server not configured' }); return; }

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const prompt = String(body.prompt || '').trim();
  if (!prompt || prompt.length > 8000) { res.status(400).json({ error: 'bad prompt' }); return; }

  const ai = new GoogleGenAI({ apiKey: SONG_KEY });
  let lastError: unknown = null;
  for (const { model, config } of LYRICS_MODELS) {
    try {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${model} timed out`)), MODEL_TIMEOUT_MS);
      });
      const result = await Promise.race([
        ai.models.generateContent({ model, contents: prompt, config }),
        timeout,
      ]).finally(() => clearTimeout(timer));
      const text = (result.text || '').trim();
      if (text) {
        res.status(200).json({ text });
        return;
      }
      lastError = new Error(`${model} returned no text`);
    } catch (e) {
      lastError = e;
    }
  }

  const message = String((lastError as any)?.message || lastError || 'Lyrics generation failed').slice(0, 400);
  res.status(/429|quota|rate limit|exhaust/i.test(message) ? 429 : 502).json({ error: message });
}
