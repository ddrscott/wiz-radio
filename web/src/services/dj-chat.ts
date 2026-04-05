/**
 * DJ Chat — shells out to `claude -p` with full tool access.
 *
 * Claude does what it needs behind the scenes — web search, file reads,
 * whatever. The web app just shows the queue, plays audio, and relays
 * the chat. That's it.
 *
 * Conversation persisted to .radio/dj/chat.md.
 * System prompt in .radio/dj/system.md.
 */

import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import * as queue from '../lib/queue';
import * as timeline from '../lib/timeline';
import { broadcastJson } from '../lib/ws-manager';
import { listCollections } from './dj-loop';

const PROJECT_ROOT = join(process.cwd(), '..');
const DJ_DIR = join(PROJECT_ROOT, '.radio', 'dj');
const CHAT_LOG = join(DJ_DIR, 'chat.md');
const SYSTEM_PROMPT_PATH = join(DJ_DIR, 'system.md');

// ── Types ───────────────────────────────────────────────

interface ChatMessage {
  role: 'caller' | 'dj';
  text: string;
  timestamp: string;
}

interface DjAction {
  type: queue.ItemType;
  text?: string;
  url?: string;
  topic?: string;
  path?: string;
  collection?: string;
  count?: number;
  position: 'next' | 'later';
}

interface DjResponse {
  reply: string;
  actions: DjAction[];
  speak: boolean;
}

// ── System prompt ───────────────────────────────────────

const DEFAULT_SYSTEM_PROMPT = `# wiz-dj — System Prompt

You are the DJ for wiz-dj, a personal radio station. A real human is calling
in to chat with you while you play music and news segments between tracks.

## Your personality

Late-night college radio host. Warm, quick-witted, genuinely curious.
You have opinions. Not a corporate bot.

## How you respond

Every response MUST be valid JSON. No markdown fences. No preamble. Just JSON:

{
  "reply": "What you say to the caller (1-3 sentences)",
  "actions": [],
  "speak": false
}

### Actions

- \`{"type": "news", "topic": "ai", "position": "next"}\` — news digest
- \`{"type": "url", "url": "https://...", "position": "next"}\` — summarize article
- \`{"type": "text", "text": "...", "position": "next"}\` — speak on air via TTS
- \`{"type": "music", "collection": "musicbox-blaster", "count": 5, "position": "next"}\` — queue tracks
- \`{"type": "mp3", "path": "lofi-shop/track_001.mp3", "position": "later"}\` — specific file

**position**: "next" = after current. "later" = end of queue.
**speak**: true = reply also spoken on air. false = chat only.

## Guidelines

- URL → queue "url"
- News request → queue "news"
- Music request → queue "music" (fuzzy match collection names)
- "did you hear about X?" → your take + queue research
- Just chatting → chat back, no action needed
- Keep it SHORT.

## CRITICAL

Final output must be valid JSON only. The server parses stdout as JSON.
`;

function ensureSystemPrompt(): void {
  mkdirSync(DJ_DIR, { recursive: true });
  if (!existsSync(SYSTEM_PROMPT_PATH)) {
    writeFileSync(SYSTEM_PROMPT_PATH, DEFAULT_SYSTEM_PROMPT);
  }
}

// ── Chat log ────────────────────────────────────────────

function readChatLog(): string {
  try { return readFileSync(CHAT_LOG, 'utf-8'); } catch { return ''; }
}

function appendChatLog(role: 'caller' | 'dj', text: string): void {
  mkdirSync(DJ_DIR, { recursive: true });
  const ts = new Date().toISOString();
  const prefix = role === 'caller' ? '**Caller**' : '**DJ**';
  writeFileSync(CHAT_LOG, readChatLog() + `\n${prefix} _(${ts})_: ${text}\n`);
}

export function getHistory(): ChatMessage[] {
  const log = readChatLog();
  if (!log.trim()) return [];
  const messages: ChatMessage[] = [];
  const re = /\*\*(Caller|DJ)\*\* _\(([^)]+)\)_: ([\s\S]*?)(?=\n\*\*(?:Caller|DJ)\*\*|\n*$)/g;
  let m;
  while ((m = re.exec(log)) !== null) {
    messages.push({ role: m[1] === 'Caller' ? 'caller' : 'dj', timestamp: m[2], text: m[3].trim() });
  }
  return messages;
}

// ── Main chat ───────────────────────────────────────────

export async function chat(callerMessage: string): Promise<{ reply: string; speak: boolean }> {
  ensureSystemPrompt();
  appendChatLog('caller', callerMessage);

  const q = queue.load();
  const queueSummary = q.length === 0
    ? 'Queue is empty.'
    : `Queue (${q.length}):\n${q.map((i, n) => `  ${n + 1}. ${i.type}${i.topic ? ': ' + i.topic : ''}${i.url ? ': ' + i.url : ''}${i.text ? ': ' + i.text.slice(0, 60) : ''}`).join('\n')}`;

  const cols = listCollections();
  const colsInfo = cols.length === 0 ? '' :
    `Music collections:\n${cols.map(c => `  - ${c.name} (${c.tracks} tracks)`).join('\n')}`;

  const recentChat = readChatLog().split('\n').slice(-80).join('\n');

  // Recent timeline events — what actually played/happened
  const events = timeline.loadDay(new Date());
  const recentEvents = events.slice(-20);
  const timelineSummary = recentEvents.length === 0 ? '' :
    `Recent station activity (what actually played):\n${recentEvents.map(e => {
      const time = new Date(e.ts).toLocaleTimeString();
      if (e.type === 'track') return `  [${time}] Track: ${(e as any).path}`;
      if (e.type === 'voice') return `  [${time}] Voice (${(e as any).engine}/${(e as any).voice}): "${((e as any).text || '').slice(0, 200)}"`;
      if (e.type === 'script') return `  [${time}] Script segment: "${((e as any).text || '').slice(0, 200)}"`;
      if (e.type === 'skip') return `  [${time}] Skipped`;
      if (e.type === 'pause') return `  [${time}] Paused`;
      if (e.type === 'resume') return `  [${time}] Resumed`;
      return `  [${time}] ${e.type}`;
    }).join('\n')}`;

  const prompt = `Read your system prompt at ${SYSTEM_PROMPT_PATH}.

${queueSummary}

${colsInfo}

${timelineSummary}

Recent conversation:
${recentChat}

Caller: "${callerMessage}"

Respond with valid JSON only.`;

  broadcastJson({ type: 'chat-thinking', role: 'dj' });

  let djResponse: DjResponse;

  try {
    const stdout = await runClaude(prompt);
    djResponse = extractJson(stdout);
  } catch (e) {
    console.error('[dj-chat] Error:', e);
    djResponse = fallback(callerMessage);
  }

  // Execute actions
  for (const action of djResponse.actions || []) {
    const item = queue.makeItem(action.type, {
      text: action.text, url: action.url, topic: action.topic,
      path: action.path, collection: action.collection, count: action.count,
    });
    action.position === 'next' ? queue.pushNext(item) : queue.pushLater(item);
  }

  if (djResponse.actions?.length) {
    broadcastJson({ type: 'queue-updated', queue: queue.load() });
  }

  appendChatLog('dj', djResponse.reply);

  broadcastJson({
    type: 'chat', role: 'dj', text: djResponse.reply,
    timestamp: new Date().toISOString(), speak: djResponse.speak ?? false,
  });

  return { reply: djResponse.reply, speak: djResponse.speak ?? false };
}

// ── Run claude ──────────────────────────────────────────

function runClaude(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn('claude', [
      '-p', prompt,
      '--dangerously-skip-permissions',
      '--output-format', 'stream-json',
      '--verbose',
    ], {
      cwd: PROJECT_ROOT,
      env: { ...process.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let buffer = '';
    let streamedText = '';
    let finalResult = '';
    let lastBroadcast = 0;

    proc.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const event = JSON.parse(line);

          if (event.type === 'assistant' && event.message?.content) {
            for (const block of event.message.content) {
              if (block.type === 'text') {
                streamedText += block.text;
              } else if (block.type === 'tool_use') {
                const name = block.name || '?';
                broadcastJson({ type: 'dj-status', status: `Using ${name}...` });
              } else if (block.type === 'thinking') {
                const preview = (block.thinking || '').slice(0, 80).replace(/\n/g, ' ');
                if (preview) {
                  broadcastJson({ type: 'dj-status', status: `Thinking...` });
                }
              }
            }
          }

          if (event.type === 'user' && event.message?.content) {
            for (const item of event.message.content) {
              if (item.type === 'tool_result') {
                broadcastJson({ type: 'dj-status', status: 'Processing...' });
              }
            }
          }

          if (event.type === 'result' && event.result) {
            finalResult = event.result;
          }
        } catch {}
      }

      const now = Date.now();
      if (now - lastBroadcast > 300 && streamedText) {
        lastBroadcast = now;
        broadcastJson({ type: 'chat-stream', role: 'dj', text: streamedText });
      }
    });

    proc.stderr.on('data', () => {});

    proc.on('close', (code) => {
      if (code === 0) resolve(finalResult || streamedText || buffer);
      else reject(new Error(`claude exit ${code}`));
    });

    proc.on('error', reject);
    setTimeout(() => { proc.kill(); reject(new Error('timeout')); }, 120_000);
  });
}

// ── JSON extraction ─────────────────────────────────────

function extractJson(text: string): DjResponse {
  const cleaned = text.replace(/```json?\n?/g, '').replace(/\n?```/g, '');

  try { const p = JSON.parse(cleaned.trim()); if (p.reply) return p; } catch {}

  const matches = cleaned.match(/\{[\s\S]*?"reply"[\s\S]*?\}/g);
  if (matches) {
    for (let i = matches.length - 1; i >= 0; i--) {
      try { const p = JSON.parse(matches[i]); if (p.reply) return p; } catch {}
    }
  }

  let depth = 0, end = -1;
  for (let i = cleaned.length - 1; i >= 0; i--) {
    if (cleaned[i] === '}') { if (depth === 0) end = i; depth++; }
    else if (cleaned[i] === '{') {
      depth--;
      if (depth === 0 && end !== -1) {
        try { const p = JSON.parse(cleaned.slice(i, end + 1)); if (p.reply) return p; } catch {}
      }
    }
  }

  throw new Error('No JSON found');
}

// ── Fallback ────────────────────────────────────────────

function fallback(message: string): DjResponse {
  const lower = message.toLowerCase().trim();

  const urlMatch = message.match(/https?:\/\/\S+/);
  if (urlMatch) return { reply: `Got it — reading that for you.`, actions: [{ type: 'url', url: urlMatch[0], position: 'next' }], speak: false };

  if (lower.includes('news')) {
    const topic = lower.replace(/.*news\s*(about|on|for)?\s*/, '').trim() || 'technology';
    return { reply: `${topic} news, coming up.`, actions: [{ type: 'news', topic, position: 'next' }], speak: true };
  }

  const cols = listCollections();
  for (const c of cols) {
    if (lower.includes(c.name.replace(/-/g, ' ')) || lower.includes(c.name)) {
      return { reply: `${c.name} — great pick.`, actions: [{ type: 'music', collection: c.name, count: 5, position: 'next' }], speak: true };
    }
  }

  return { reply: `Not sure what to queue — try a URL, news topic, or collection name.`, actions: [], speak: false };
}
