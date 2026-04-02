/**
 * DJ Loop — Background queue consumer.
 *
 * TWO INDEPENDENT CONCERNS:
 *
 * 1. PLAYLIST — Derived from the event-sourced timeline. A seeded PRNG
 *    produces a deterministic base sequence per day. Events record what
 *    actually played. The playlist UI shows upcoming tracks from the
 *    base sequence.
 *
 * 2. VOICE — The server pre-processes queue items (fetch URL, summarize,
 *    etc.) and streams TTS over the music. The client ducks the music
 *    volume while voice plays, then restores it.
 *
 * The voice pipeline pre-fetches: while TTS is streaming for item N,
 * item N+1 is already being summarized/fetched in the background.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as queue from '../lib/queue';
import * as timeline from '../lib/timeline';
import { broadcastJson } from '../lib/ws-manager';
import { loadPreferences } from '../lib/preferences';
import { streamTTS } from './tts-stream';
import { synthesizeToFile, isFileBasedEngine } from './tts-file';
import { summarizeText, fetchArticle, generateNews } from './summarize';

const RADIO_DIR = join(process.cwd(), '..', '.radio');

let running = false;
let skipRequested = false;
let paused = false;

// ── Timeline state ────────────────────────────────────

let daySeed = 0;
let currentBaseIndex = 0;
let currentEventId: string | null = null; // ID of the currently playing event

export function isRunning(): boolean { return running; }
export function isPaused(): boolean { return paused; }

export function requestSkip(): void {
  skipRequested = true;
  // Record skip event
  if (currentEventId) {
    const evt: timeline.SkipEvent = {
      ts: Date.now(),
      id: timeline.makeEventId(),
      type: 'skip',
      skippedId: currentEventId,
    };
    timeline.appendEvent(evt);
  }
}

export function togglePause(): void {
  paused = !paused;
  const now = Date.now();
  if (paused) {
    const evt: timeline.PauseEvent = { ts: now, id: timeline.makeEventId(), type: 'pause' };
    timeline.appendEvent(evt);
  } else {
    const evt: timeline.ResumeEvent = { ts: now, id: timeline.makeEventId(), type: 'resume' };
    timeline.appendEvent(evt);
  }
}

export function setPaused(v: boolean): void {
  if (v !== paused) togglePause();
}

// ── Music catalog (for collections) ───────────────────

function refreshMusicCatalog(): void {
  timeline.refreshCatalog();
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ── Playlist (derived from timeline) ──────────────────

export interface PlaylistTrack {
  path: string;        // relative to RADIO_DIR
  name: string;        // display name
  collection: string;  // parent directory name
}

function pathToTrack(fullPath: string): PlaylistTrack {
  const relative = fullPath.replace(RADIO_DIR + '/', '');
  const parts = relative.split('/');
  return {
    path: relative,
    name: parts[parts.length - 1].replace(/\.mp3$/i, '').replace(/_/g, ' '),
    collection: parts[0] || 'unknown',
  };
}

/** Get the current playlist state — music tracks with voice queue and scheduled items interleaved. */
export function getPlaylistState() {
  const upcoming = timeline.getUpcomingTracks(daySeed, currentBaseIndex, 20);
  const musicTracks = upcoming.map(t => {
    const pt = pathToTrack(t.path);
    return { ...pt, kind: 'music' as const, label: '' };
  });

  // Voice queue items (actively queued)
  const voiceQueue = queue.load();
  const voiceItems = voiceQueue.map(item => ({
    path: '',
    name: itemSummary(item),
    collection: '',
    kind: 'voice' as const,
    label: item.type.toUpperCase(),
  }));

  // Scheduled items (upcoming auto-generated content)
  const scheduled = getScheduledItems();

  // Current track first, then voice items, then some music, then scheduled, then rest
  const tracks = musicTracks.length > 0
    ? [
        musicTracks[0],
        ...voiceItems,
        ...musicTracks.slice(1, 4),
        ...scheduled,
        ...musicTracks.slice(4),
      ]
    : [...voiceItems, ...scheduled, ...musicTracks];

  return {
    type: 'playlist' as const,
    tracks,
    currentIndex: 0,
  };
}

/** Get scheduled upcoming items (auto-news, etc.) that aren't queued yet. */
function getScheduledItems(): Array<{ path: string; name: string; collection: string; kind: 'voice'; label: string }> {
  const items: Array<{ path: string; name: string; collection: string; kind: 'voice'; label: string }> = [];
  const prefs = loadPreferences();
  const now = Date.now();

  // Next scheduled news
  const newsIntervalMs = (prefs.newsIntervalMinutes || 60) * 60 * 1000;
  const topics = prefs.newsTopics || ['technology'];
  const timeUntilNews = Math.max(0, newsIntervalMs - (now - lastNewsTs));
  const minutesUntil = Math.round(timeUntilNews / 60000);

  // Don't show if already queued
  const q = queue.load();
  const hasNewsPending = q.some(i => i.type === 'news');

  if (!hasNewsPending && minutesUntil > 0) {
    const topic = topics[0] || 'news';
    items.push({
      path: '',
      name: `${topic} update (~${minutesUntil}m)`,
      collection: '',
      kind: 'voice',
      label: 'SCHEDULED',
    });
  }

  return items;
}

function itemSummary(item: queue.QueueItem): string {
  switch (item.type) {
    case 'text': return (item.text || '').slice(0, 50) || 'Text segment';
    case 'url': return item.url || 'Article';
    case 'news': return `${item.topic || 'general'} news`;
    case 'script': return (item.path || '').split('/').pop() || 'Script';
    case 'mp3': return (item.path || '').split('/').pop() || 'Audio';
    case 'music': return `${item.collection} (${item.count || 5} tracks)`;
    default: return item.type;
  }
}

/** Broadcast the current playlist to all clients. */
function broadcastPlaylist(): void {
  broadcastJson(getPlaylistState());
}

/**
 * Broadcast the current track to clients WITHOUT recording an event.
 * Used when a new client connects and needs the current state.
 * Includes seek offset so the client resumes at the right position.
 */
export function sendCurrentTrack(): void {
  const fullPath = timeline.baseTrack(daySeed, currentBaseIndex);
  if (!fullPath) {
    broadcastJson({ type: 'no-filler', message: 'No MP3 files found in .radio/' });
    return;
  }
  const track = pathToTrack(fullPath);

  // Calculate how far into this track we are
  const events = timeline.loadDay(new Date());
  const state = timeline.getStateAt(events, Date.now());
  const seekOffset = state.seekOffset || 0;

  broadcastJson({
    type: 'filler',
    name: track.name,
    path: `/audio/${track.path}`,
    collection: track.collection,
    format: 'mp3',
    seekOffset,
  });
  broadcastPlaylist();
}

/**
 * Start playing a new track: record the event AND broadcast to clients.
 */
function playNewTrack(): void {
  const fullPath = timeline.baseTrack(daySeed, currentBaseIndex);

  if (!fullPath) {
    broadcastJson({ type: 'no-filler', message: 'No MP3 files found in .radio/' });
    return;
  }

  const track = pathToTrack(fullPath);
  const duration = timeline.probeDuration(fullPath);
  const eventId = timeline.makeEventId();
  currentEventId = eventId;

  // Record the track event
  const evt: timeline.TrackEvent = {
    ts: Date.now(),
    id: eventId,
    type: 'track',
    baseIndex: currentBaseIndex,
    path: track.path,
    duration,
  };
  timeline.appendEvent(evt);

  broadcastJson({
    type: 'filler',
    name: track.name,
    path: `/audio/${track.path}`,
    collection: track.collection,
    format: 'mp3',
  });
  broadcastPlaylist();
}

/** Advance to the next track in the base sequence. */
export function advancePlaylist(): void {
  currentBaseIndex++;
  playNewTrack();
}

/** Skip current track — advance and notify. */
export function skipCurrentTrack(): void {
  advancePlaylist();
}

// ── Voice pipeline ──────────────────────────────────────

/**
 * Resolve a queue item to plain text ready for TTS.
 */
async function resolveItemText(item: queue.QueueItem): Promise<string | null> {
  switch (item.type) {
    case 'text':
      return item.text || null;

    case 'url': {
      broadcastJson({ type: 'generating', status: `Fetching ${item.url}...` });
      const article = await fetchArticle(item.url!);
      broadcastJson({ type: 'generating', status: 'Summarizing...' });
      return await summarizeText(article);
    }

    case 'news': {
      broadcastJson({ type: 'generating', status: `Generating ${item.topic || 'general'} news...` });
      return await generateNews(item.topic || 'technology');
    }

    case 'script': {
      return null;
    }

    case 'mp3': {
      // MP3 items — insert as a track event
      const relativePath = item.path!.replace(RADIO_DIR, '').replace(/^\//, '');
      const fullPath = join(RADIO_DIR, relativePath);
      const track = pathToTrack(fullPath);
      const duration = timeline.probeDuration(fullPath);

      const eventId = timeline.makeEventId();
      currentEventId = eventId;

      // Record as a track event (inserted, not from base sequence)
      const evt: timeline.TrackEvent = {
        ts: Date.now(),
        id: eventId,
        type: 'track',
        baseIndex: -1, // -1 indicates manual insert
        path: track.path,
        duration,
      };
      timeline.appendEvent(evt);

      broadcastJson({
        type: 'filler',
        name: track.name,
        path: `/audio/${track.path}`,
        collection: track.collection,
        format: 'mp3',
      });
      broadcastPlaylist();
      return null;
    }

    default:
      return null;
  }
}

/**
 * Speak text using the preferred TTS engine.
 */
async function speakText(text: string, voice?: string, engine?: string): Promise<void> {
  const prefs = loadPreferences();
  const resolvedEngine = engine || prefs.engine || 'voxtral';
  const resolvedVoice = voice || prefs.voice || undefined;

  console.log(`[dj] speakText: engine=${resolvedEngine}, voice=${resolvedVoice}, text="${text.slice(0, 60)}"`);

  if (!isFileBasedEngine(resolvedEngine)) {
    // Voxtral: stream PCM directly — tts-stream now returns audioPath for cache
    const result = await streamTTS(text, resolvedVoice);
    if (!result.success) {
      console.error(`[dj] Voxtral TTS failed: ${result.error}`);
      broadcastJson({ type: 'error', message: `TTS failed: ${result.error}` });
      broadcastJson({ type: 'track-done' });
    }

    // Record voice event
    const eventId = timeline.makeEventId();
    const evt: timeline.VoiceEvent = {
      ts: Date.now(),
      id: eventId,
      type: 'voice',
      audioPath: result.audioPath || '',
      text,
      engine: resolvedEngine,
      voice: resolvedVoice || '',
      duration: result.duration || 0,
    };
    timeline.appendEvent(evt);
    return;
  }

  // File-based engine: synthesize to file, then play via audio element
  broadcastJson({ type: 'generating', status: `Speaking (${resolvedEngine}/${resolvedVoice || 'default'})...` });

  try {
    const filePath = await synthesizeToFile(text, resolvedEngine, resolvedVoice);
    const relativePath = filePath.replace(RADIO_DIR + '/', '');
    const duration = timeline.probeDuration(filePath);

    const eventId = timeline.makeEventId();
    currentEventId = eventId;

    // Record voice event
    const evt: timeline.VoiceEvent = {
      ts: Date.now(),
      id: eventId,
      type: 'voice',
      audioPath: relativePath,
      text,
      engine: resolvedEngine,
      voice: resolvedVoice || '',
      duration,
    };
    timeline.appendEvent(evt);

    // Send as filler so the audio element plays it
    broadcastJson({
      type: 'filler',
      name: `[voice] ${text.slice(0, 40)}...`,
      path: `/audio/${relativePath}`,
      collection: resolvedEngine,
      format: 'mp3',
    });
    broadcastPlaylist();

    // Wait for client to finish playing
    await waitForTrackEnd(300_000);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[dj] TTS file generation failed: ${msg}`);
    broadcastJson({ type: 'error', message: `TTS failed (${resolvedEngine}): ${msg}` });
  }
}

/** Broadcast a DJ activity message to the chat log. */
function djChat(summary: string, transcript?: string): void {
  broadcastJson({
    type: 'chat',
    role: 'dj',
    text: summary,
    transcript,
    timestamp: new Date().toISOString(),
  });
}

/**
 * Stream a queue item's audio to connected clients.
 */
async function streamItem(item: queue.QueueItem): Promise<void> {
  // Record the insert event
  const insertEvt: timeline.InsertEvent = {
    ts: Date.now(),
    id: timeline.makeEventId(),
    type: 'insert',
    queueItem: { type: item.type, text: item.text, url: item.url, topic: item.topic },
  };
  timeline.appendEvent(insertEvt);

  // Music collection -> expand into playlist tracks
  if (item.type === 'music') {
    djChat(`Queuing up ${item.count || 5} tracks from ${item.collection}`);
    expandMusicItem(item);
    return;
  }

  // MP3 -> play directly
  if (item.type === 'mp3') {
    const relativePath = (item.path || '').replace(/^\//, '');
    djChat(`Playing ${relativePath}`);
    await resolveItemText(item); // handles the track event + broadcast
    await waitForTrackEnd(300_000);
    return;
  }

  if (item.type === 'script') {
    const scriptPath = item.path || 'unknown';
    djChat(`Reading script: ${scriptPath.split('/').pop()}`);
    try {
      const scriptData = JSON.parse(readFileSync(item.path!, 'utf-8'));
      const segments = scriptData.segments || [];
      const fullText = segments.map((s: any) => s.text).join('\n\n');
      djChat(`Speaking ${segments.length} segments`, fullText);
      for (let i = 0; i < segments.length; i++) {
        if (skipRequested) break;
        const seg = segments[i];
        await speakText(seg.text, item.voice || seg.voice, item.engine);
        await sleep(300);
      }
    } catch (e) {
      console.error(`[dj] Script error:`, e);
    }
    return;
  }

  // For all other types, resolve text first then speak
  const label = item.type === 'text' ? `Speaking: "${(item.text || '').slice(0, 60)}${(item.text || '').length > 60 ? '...' : ''}"`
    : item.type === 'url' ? `Summarizing: ${item.url}`
    : item.type === 'news' ? `News update: ${item.topic || 'general'}`
    : `Processing: ${item.type}`;
  djChat(label);

  const text = await resolveItemText(item);
  if (text && !skipRequested) {
    djChat(`Queuing up voice segment`, text);
    await speakText(text, item.voice, item.engine);
  }
}

// ── Music collections ───────────────────────────────────

/** List available music collections (directories with MP3s). */
export function listCollections(): { name: string; tracks: number }[] {
  try {
    const entries = readdirSync(RADIO_DIR, { withFileTypes: true });
    const collections: { name: string; tracks: number }[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === 'dj' || entry.name === 'podcast') continue;
      const dir = join(RADIO_DIR, entry.name);
      try {
        const mp3s = readdirSync(dir).filter(f => f.toLowerCase().endsWith('.mp3'));
        if (mp3s.length > 0) {
          collections.push({ name: entry.name, tracks: mp3s.length });
        }
      } catch {}
    }
    return collections.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

/** Get MP3 paths from a collection, shuffled. */
function getCollectionTracks(collection: string, count?: number): string[] {
  const dir = join(RADIO_DIR, collection);
  try {
    const mp3s = readdirSync(dir)
      .filter(f => f.toLowerCase().endsWith('.mp3'))
      .map(f => join(RADIO_DIR, collection, f));
    const shuffled = shuffle(mp3s);
    return count ? shuffled.slice(0, count) : shuffled;
  } catch {
    return [];
  }
}

/**
 * Handle a "music" queue item — insert tracks from a collection.
 * These are manual inserts, so they don't advance the base sequence.
 */
function expandMusicItem(item: queue.QueueItem): void {
  const collection = item.collection;
  if (!collection) return;

  const count = item.count || 5;
  const tracks = getCollectionTracks(collection, count);

  if (tracks.length === 0) {
    console.log(`[dj] No tracks found in collection: ${collection}`);
    return;
  }

  console.log(`[dj] Inserting ${tracks.length} tracks from ${collection}`);

  // Queue each track as an MP3 item so they play in sequence
  for (const track of tracks) {
    const relativePath = track.replace(RADIO_DIR + '/', '');
    queue.pushLater(queue.makeItem('mp3', { path: relativePath }));
  }

  broadcastJson({ type: 'queue-updated', queue: queue.load() });
}

// ── Signaling ───────────────────────────────────────────

/** Called by client when their current track ends — advance playlist or drain queue. */
export function signalTrackEnded(): void {
  if (trackEndResolve) {
    // A voice/mp3 item was waiting for playback to finish — just resolve it.
    // The main loop will handle what plays next (more queue items or advance).
    trackEndResolve();
    trackEndResolve = null;
    return;
  }

  // No voice item waiting — check queue before blindly advancing.
  // If there are queued items, wake the main loop to process them.
  const pending = queue.load();
  if (pending.length > 0) {
    // Don't advance — the main loop will pop the queue item and handle it.
    // Just signal that we're ready (the loop is already polling).
    return;
  }

  // Queue is empty — advance to next music track.
  advancePlaylist();
}

let trackEndResolve: (() => void) | null = null;

async function waitForTrackEnd(timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const cleanup = () => {
      clearTimeout(timer);
      clearInterval(check);
      trackEndResolve = null;
    };

    trackEndResolve = () => { cleanup(); resolve(); };

    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, timeoutMs);

    const check = setInterval(() => {
      if (skipRequested) {
        cleanup();
        resolve();
      }
    }, 250);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

// ── Autonomous scheduler ────────────────────────────────

let lastNewsTs = 0;
let lastSchedulerCheck = 0;
const SCHEDULER_INTERVAL = 30_000; // check every 30 seconds

/**
 * Autonomous content scheduler — the DJ runs the station.
 *
 * Checks preferences and timeline to decide if it's time to
 * generate news, bumpers, or other content. Queues items
 * automatically so the listener always has fresh content.
 */
function checkScheduler(): void {
  const now = Date.now();
  if (now - lastSchedulerCheck < SCHEDULER_INTERVAL) return;
  lastSchedulerCheck = now;

  const prefs = loadPreferences();

  // ── News scheduling ──────────────────────────────────
  const newsIntervalMs = (prefs.newsIntervalMinutes || 60) * 60 * 1000;
  const topics = prefs.newsTopics || ['technology'];

  // Find the last news event in today's timeline
  if (lastNewsTs === 0) {
    const events = timeline.loadDay(new Date());
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      if (e.type === 'insert' && (e as any).queueItem?.type === 'news') {
        lastNewsTs = e.ts;
        break;
      }
      if (e.type === 'voice' && ((e as any).text || '').length > 100) {
        // Voice events that look like news digests
        lastNewsTs = e.ts;
        break;
      }
    }
    // If no news found today, set to startup time minus half interval
    // so first news comes after half the interval
    if (lastNewsTs === 0) {
      lastNewsTs = now - newsIntervalMs / 2;
    }
  }

  const timeSinceLastNews = now - lastNewsTs;
  if (timeSinceLastNews >= newsIntervalMs) {
    // Pick a random topic from preferences
    const topic = topics[Math.floor(Math.random() * topics.length)];
    const q = queue.load();

    // Don't pile up — only queue if no news already pending
    const hasNewsPending = q.some(i => i.type === 'news');
    if (!hasNewsPending) {
      console.log(`[dj] Auto-scheduling news: ${topic} (${Math.round(timeSinceLastNews / 60000)}m since last)`);
      djChat(`Coming up: ${topic} news update`);
      queue.pushLater(queue.makeItem('news', { topic }));
      broadcastJson({ type: 'queue-updated', queue: queue.load() });
      broadcastPlaylist();
      lastNewsTs = now;
    }
  }
}

// ── Main loop ───────────────────────────────────────────

export async function startDjLoop(): Promise<void> {
  if (running) return;
  running = true;

  console.log('[dj] Loop started');

  // Build music catalog
  refreshMusicCatalog();

  // Initialize timeline for today
  const today = new Date();
  daySeed = timeline.getDaySeed(today);
  timeline.ensureDirs(today);

  console.log(`[dj] Day seed: ${daySeed}`);

  // Recover state from today's events
  const events = timeline.loadDay(today);
  if (events.length > 0) {
    console.log(`[dj] Recovering from ${events.length} events`);
    const recovery = timeline.recoverFromEvents(events, daySeed);
    currentBaseIndex = recovery.nextIndex;
    console.log(`[dj] Recovered: resuming at base index ${currentBaseIndex}`);
  } else {
    currentBaseIndex = 0;
    console.log(`[dj] Fresh day — starting from index 0`);
  }

  // Start playing the first track (records event + broadcasts)
  playNewTrack();

  while (running) {
    while (paused && running) {
      await sleep(500);
    }
    if (!running) break;

    skipRequested = false;

    const item = queue.pop();
    if (item) {
      console.log(`[dj] Processing: ${item.type} — ${itemLabel(item)}`);
      broadcastJson({ type: 'queue-updated', queue: queue.load() });

      try {
        await streamItem(item);
      } catch (e) {
        console.error(`[dj] Error:`, e);
        broadcastJson({ type: 'error', message: String(e) });
      }

      // Brief breath between voice segments
      if (!skipRequested) await sleep(500);

      // Resume music if no more queue items
      const remaining = queue.load();
      if (remaining.length === 0) {
        advancePlaylist();
      }
    } else {
      // No queue items — music keeps playing via playlist
      // Check if we should autonomously generate content
      checkScheduler();
      await sleep(2000);
    }
  }

  console.log('[dj] Loop stopped');
}

export function stopDjLoop(): void {
  running = false;
}

function itemLabel(item: queue.QueueItem): string {
  switch (item.type) {
    case 'text': return (item.text || '').slice(0, 60);
    case 'url': return item.url || '?';
    case 'news': return item.topic || 'general';
    case 'script': return item.path || '?';
    case 'mp3': return item.path || '?';
    case 'music': return `${item.collection} (${item.count || 5} tracks)`;
    default: return '?';
  }
}
