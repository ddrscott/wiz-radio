/**
 * Append-only activity log for agent events.
 * Agents append lines; server tails and broadcasts.
 */

import { appendFileSync, readFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const ACTIVITY_PATH = join(process.cwd(), '..', '.radio', 'dj', 'activity.jsonl');

export interface ActivityEvent {
  agent: string;
  status: string;
  detail: string;
  ts: string;
}

export function appendActivity(event: Omit<ActivityEvent, 'ts'>): void {
  const dir = dirname(ACTIVITY_PATH);
  mkdirSync(dir, { recursive: true });
  const line = JSON.stringify({ ...event, ts: new Date().toISOString() });
  appendFileSync(ACTIVITY_PATH, line + '\n');
}

export function readRecentActivity(limit: number = 50): ActivityEvent[] {
  try {
    const data = readFileSync(ACTIVITY_PATH, 'utf-8');
    const lines = data.trim().split('\n').filter(Boolean);
    return lines.slice(-limit).map(line => JSON.parse(line)).reverse();
  } catch {
    return [];
  }
}

export function activityMtime(): number {
  try {
    return statSync(ACTIVITY_PATH).mtimeMs;
  } catch {
    return 0;
  }
}

export function getActivityPath(): string {
  return ACTIVITY_PATH;
}
