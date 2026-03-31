/**
 * Command log for user → agent communication.
 * Web server appends; agents poll and consume.
 */

import { appendFileSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const COMMANDS_PATH = join(process.cwd(), '..', '.radio', 'dj', 'commands.jsonl');

export interface Command {
  command: string;
  value?: string;
  topic?: string;
  message?: string;
  preferences?: Record<string, unknown>;
  ts: string;
}

export function appendCommand(cmd: Omit<Command, 'ts'>): void {
  const dir = dirname(COMMANDS_PATH);
  mkdirSync(dir, { recursive: true });
  const line = JSON.stringify({ ...cmd, ts: new Date().toISOString() });
  appendFileSync(COMMANDS_PATH, line + '\n');
}

export function readCommands(): Command[] {
  try {
    const data = readFileSync(COMMANDS_PATH, 'utf-8');
    return data.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  } catch {
    return [];
  }
}

export function commandsMtime(): number {
  try {
    return statSync(COMMANDS_PATH).mtimeMs;
  } catch {
    return 0;
  }
}

export function getCommandsPath(): string {
  return COMMANDS_PATH;
}
