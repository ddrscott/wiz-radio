/**
 * wiz-dj server
 *
 * Hono on Node.js — serves the SPA, queue API, audio files,
 * and WebSocket for streaming audio.
 */

import { Hono } from 'hono';
import { serveStatic } from '@hono/node-server/serve-static';
import { createNodeWebSocket } from '@hono/node-ws';
import { serve } from '@hono/node-server';
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { queueRoutes } from './routes/queue';
import { playbackRoutes } from './routes/playback';
import { chatRoutes } from './routes/chat';
import { addClient, removeClient } from './lib/ws-manager';
import * as queue from './lib/queue';
import { startDjLoop, signalTrackEnded, requestSkip, listCollections } from './services/dj-loop';
import { preferencesRoutes } from './routes/preferences';
import { commandsRoutes } from './routes/commands';
import { startActivityWatcher, getRecentActivity } from './services/activity-watcher';

const app = new Hono();

// WebSocket upgrade helper
const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });

// ── Static files ──────────────────────────────────────────

// Client bundle
app.use('/dist/*', serveStatic({ root: './public' }));

// Audio files from .radio/ directory
const radioDir = join(process.cwd(), '..', '.radio');
app.get('/audio/*', async (c) => {
  const filePath = c.req.path.replace('/audio/', '');
  const fullPath = join(radioDir, filePath);

  if (!existsSync(fullPath)) {
    return c.json({ error: 'Not found' }, 404);
  }

  const data = readFileSync(fullPath);
  const ext = fullPath.split('.').pop()?.toLowerCase();
  const contentType = ext === 'mp3' ? 'audio/mpeg' : ext === 'wav' ? 'audio/wav' : 'application/octet-stream';

  return new Response(data, {
    headers: { 'Content-Type': contentType, 'Accept-Ranges': 'bytes' },
  });
});

// ── API routes ────────────────────────────────────────────

app.route('/api/queue', queueRoutes);
app.route('/api/playback', playbackRoutes);
app.route('/api/chat', chatRoutes);
app.route('/api/preferences', preferencesRoutes);
app.route('/api/commands', commandsRoutes);

// Recent activity feed
app.get('/api/activity', (c) => {
  return c.json(getRecentActivity());
});

// Music collections
app.get('/api/collections', (c) => {
  return c.json(listCollections());
});

// ── WebSocket ─────────────────────────────────────────────

app.get('/ws', upgradeWebSocket(() => {
  let clientId: string;

  return {
    onOpen(_evt, ws) {
      const client = addClient(ws);
      clientId = client.id;
      console.log(`[ws] Client connected: ${clientId}`);
      ws.send(JSON.stringify({ type: 'queue-updated', queue: queue.load() }));
    },
    onMessage(evt) {
      try {
        const msg = JSON.parse(String(evt.data));
        switch (msg.type) {
          case 'skip':
            requestSkip();
            break;
          case 'track-ended':
            signalTrackEnded();
            break;
        }
      } catch {}
    },
    onClose() {
      removeClient(clientId);
      console.log(`[ws] Client disconnected: ${clientId}`);
    },
  };
}));

// ── SPA shell (catch-all) ─────────────────────────────────

const shellHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>wiz-dj</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Space+Mono:wght@400;700&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="/dist/main.css" />
</head>
<body>
  <div id="app"></div>
  <script src="/dist/app.js" type="module"></script>
</body>
</html>`;

app.get('*', (c) => {
  return c.html(shellHtml);
});

// ── Start ─────────────────────────────────────────────────

const port = parseInt(process.env.PORT || '3737', 10);

const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(`\n  wiz-dj running at http://localhost:${info.port}\n`);
  startActivityWatcher();
  startDjLoop().catch(console.error);
});

injectWebSocket(server);
