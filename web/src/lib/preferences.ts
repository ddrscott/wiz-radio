/**
 * User preferences for the radio station.
 * Web UI writes, agents read.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const PREFS_PATH = join(process.cwd(), '..', '.radio', 'dj', 'preferences.json');

export interface Preferences {
  musicCollection: string;
  newsTopics: string[];
  newsIntervalMinutes: number;
  voice: string;
  engine: string;
  bumpersEnabled: boolean;
}

const DEFAULTS: Preferences = {
  musicCollection: 'shuffle',
  newsTopics: ['ai', 'tech'],
  newsIntervalMinutes: 60,
  voice: 'Paul - Frustrated',
  engine: 'voxtral',
  bumpersEnabled: true,
};

export function loadPreferences(): Preferences {
  try {
    const data = JSON.parse(readFileSync(PREFS_PATH, 'utf-8'));
    return { ...DEFAULTS, ...data };
  } catch {
    return { ...DEFAULTS };
  }
}

export function savePreferences(prefs: Partial<Preferences>): Preferences {
  const current = loadPreferences();
  const merged = { ...current, ...prefs };
  const dir = dirname(PREFS_PATH);
  mkdirSync(dir, { recursive: true });
  writeFileSync(PREFS_PATH, JSON.stringify(merged, null, 2) + '\n');
  return merged;
}

export function getPrefsPath(): string {
  return PREFS_PATH;
}
