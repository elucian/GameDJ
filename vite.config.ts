import path from 'path';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { GoogleGenAI } from '@google/genai';

/** Local dev middleware for /api/lyrics so lyrics work before deploying api/lyrics.ts to Vercel. */
function devLyricsPlugin(songKey: string): Plugin {
  const LYRICS_MODELS: { model: string; config?: object }[] = [
    { model: 'gemini-3.8-flash', config: { thinkingConfig: { thinkingLevel: 'low' } } },
    { model: 'gemini-3.1-flash-lite' },
  ];
  return {
    name: 'dev-lyrics-api',
    configureServer(server) {
      server.middlewares.use('/api/lyrics', async (req, res, next) => {
        if (req.method !== 'POST' || !songKey) return next();
        let raw = '';
        req.on('data', chunk => { raw += chunk; });
        req.on('end', async () => {
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'no-store');
          let prompt = '';
          try { prompt = String(JSON.parse(raw || '{}').prompt || '').trim(); } catch { /* bad json */ }
          if (!prompt || prompt.length > 8000) { res.statusCode = 400; res.end(JSON.stringify({ error: 'bad prompt' })); return; }
          const ai = new GoogleGenAI({ apiKey: songKey });
          let lastError: unknown = null;
          for (const { model, config } of LYRICS_MODELS) {
            try {
              const result = await ai.models.generateContent({ model, contents: prompt, config });
              const text = (result.text || '').trim();
              if (text) { res.statusCode = 200; res.end(JSON.stringify({ text })); return; }
              lastError = new Error(`${model} returned no text`);
            } catch (e) { lastError = e; }
          }
          const message = String((lastError as any)?.message || lastError || 'Lyrics generation failed').slice(0, 400);
          res.statusCode = /429|quota|rate limit|exhaust/i.test(message) ? 429 : 502;
          res.end(JSON.stringify({ error: message }));
        });
      });
    },
  };
}

export default defineConfig(({ mode }) => {
    // Secrets live in ./private/.env (git-ignored); a root .env / .env.local still works as before
    const env = { ...loadEnv(mode, '.', ''), ...loadEnv(mode, 'private', '') };
    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
        // Local development calls the deployed api/* functions (quota, Ko-fi, songs) through this proxy
        proxy: { '/api': { target: env.DEV_API_TARGET || 'https://game-dj.com', changeOrigin: true, cookieDomainRewrite: '' } },
      },
      plugins: [devLyricsPlugin(env.GEMINI_SONG_KEY || '')],
      define: {
        // The free key (a project without billing) is the only key in the browser: it serves Lyria RealTime and the
        // cheap text calls. The paid song key (GEMINI_SONG_KEY) stays on the server.
        'import.meta.env.VITE_API_KEY': JSON.stringify(env.GEMINI_LIVE_KEY),
        // Dev server only: lets local songs skip the quota ticket (never part of a production build)
        'import.meta.env.VITE_DEV_SONG_SECRET': JSON.stringify(mode === 'development' ? env.DEV_SONG_SECRET || '' : ''),
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      },
      // The MP3 export worker (utils/mp3.worker.ts) loads the encoder on demand, so it is built as an ES module
      worker: { format: 'es' },
      build: {
        rollupOptions: {
          output: {
            manualChunks(id) {
              // The MP3 encoder (LGPL-3.0) stays its own file, loaded only when an MP3 is exported
              if (id.includes('@breezystack/lamejs')) return 'lamejs';
              if (id.includes('node_modules')) {
                return 'vendor';
              }
              if (id.includes('components')) {
                return 'components';
              }
            }
          }
        }
      }
    };
});
