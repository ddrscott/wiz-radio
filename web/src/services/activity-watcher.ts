// web/src/services/activity-watcher.ts
/**
 * Watches .radio/dj/activity.jsonl for new lines.
 * Broadcasts each new activity event to all WebSocket clients.
 */

import { watch, readFileSync, mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { getActivityPath, type ActivityEvent } from '../lib/activity';
import { broadcastJson } from '../lib/ws-manager';

let lastSize = 0;
let watcher: ReturnType<typeof watch> | null = null;
const recentEvents: ActivityEvent[] = [];
const MAX_RECENT = 50;

function ensureFile(): void {
  const path = getActivityPath();
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true });
  if (!existsSync(path)) {
    writeFileSync(path, '');
  }
}

function processNewLines(): void {
  const path = getActivityPath();
  try {
    const data = readFileSync(path, 'utf-8');
    const currentSize = Buffer.byteLength(data, 'utf-8');

    if (currentSize <= lastSize) {
      if (currentSize < lastSize) lastSize = 0;
      else return;
    }

    const newContent = data.slice(lastSize);
    lastSize = currentSize;

    const lines = newContent.trim().split('\n').filter(Boolean);
    for (const line of lines) {
      try {
        const event: ActivityEvent = JSON.parse(line);
        recentEvents.unshift(event);
        if (recentEvents.length > MAX_RECENT) recentEvents.pop();
        broadcastJson({ type: 'agent-activity', ...event });
      } catch {
        // Skip malformed lines
      }
    }
  } catch {
    // File might not exist yet
  }
}

export function getRecentActivity(): ActivityEvent[] {
  return recentEvents;
}

export function startActivityWatcher(): void {
  ensureFile();
  const path = getActivityPath();

  // Read existing content to set lastSize and populate recent
  try {
    const data = readFileSync(path, 'utf-8');
    lastSize = Buffer.byteLength(data, 'utf-8');
    const lines = data.trim().split('\n').filter(Boolean);
    for (const line of lines.slice(-MAX_RECENT)) {
      try { recentEvents.unshift(JSON.parse(line)); } catch {}
    }
  } catch {}

  watcher = watch(path, () => {
    processNewLines();
  });

  // Also poll every 2s as fs.watch can miss events
  setInterval(processNewLines, 2000);

  console.log('[activity] Watcher started');
}

export function stopActivityWatcher(): void {
  watcher?.close();
  watcher = null;
}
