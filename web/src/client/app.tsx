/**
 * wiz-dj SPA — Mobile-first single-column layout.
 *
 * Player header (visualizer + controls) at top.
 * Up Next chip strip below.
 * Chat fills the rest.
 * Settings behind gear icon.
 */

import { render, useState, useEffect, useRef } from 'hono/jsx/dom';
import { Chat } from './components/Chat';
import { ChatInput } from './components/ChatInput';
import { Visualizer } from './components/Visualizer';
import { UpNext } from './components/UpNext';
import { type PlaylistTrack } from './components/Playlist';
import { Preferences, type PreferencesData } from './components/Preferences';
import { connect, onMessage, onBinary } from './lib/ws';
import {
  initAudio, resetPlayback, handleAudioMessage,
  playFillerMp3, voiceDone,
  setVolume, getVolume,
  setVoiceBoost, getVoiceBoost,
  pauseAll, resumeAll,
  playDvrAudio, stopDvrAudio,
} from './lib/audio';

interface ChatMessage {
  role: 'caller' | 'dj';
  text: string;
  timestamp: string;
  speak?: boolean;
  transcript?: string;
}

type PlaybackMode = 'live' | 'dvr' | 'paused';

function App() {
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState('Connecting...');
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);
  const [volume, setVolumeState] = useState(() => {
    try {
      const saved = localStorage.getItem('wiz-dj-volume');
      if (saved) { const v = parseFloat(saved); setVolume(v); return v; }
    } catch {}
    return getVolume();
  });
  const [speechVol, setSpeechVol] = useState(() => {
    try {
      const saved = localStorage.getItem('wiz-dj-speech-vol');
      if (saved) { const v = parseFloat(saved); setVoiceBoost(v); return v; }
    } catch {}
    return getVoiceBoost();
  });
  const [paused, setPaused] = useState(false);
  const [audioInited, setAudioInited] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);
  const [djStatus, setDjStatus] = useState<string | null>(null);
  const [playlistTracks, setPlaylistTracks] = useState<PlaylistTrack[]>([]);
  const [playlistIndex, setPlaylistIndex] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [preferences, setPreferences] = useState<PreferencesData>(() => {
    try {
      const saved = localStorage.getItem('wiz-dj-prefs');
      if (saved) return JSON.parse(saved);
    } catch {}
    return {
      musicCollection: 'shuffle',
      newsTopics: ['ai', 'tech'],
      newsIntervalMinutes: 60,
      voice: 'Paul - Frustrated',
      engine: 'voxtral',
      bumpersEnabled: true,
    };
  });
  const [collections, setCollections] = useState<{ name: string; tracks: number }[]>([]);

  // ── DVR state ──────────────────────────────────────
  const [playbackMode, setPlaybackMode] = useState<PlaybackMode>('live');
  const [dvrChat, setDvrChat] = useState<ChatMessage[]>([]);
  const liveChatRef = useRef<ChatMessage[]>([]);
  const currentTrackRef = useRef('');

  useEffect(() => {
    if (playbackMode === 'live') {
      liveChatRef.current = chatMessages;
    }
  }, [chatMessages, playbackMode]);

  useEffect(() => {
    connect();

    const unsub1 = onMessage((msg: any) => {
      switch (msg.type) {
        case 'queue-updated':
          if (status === 'Connecting...') setStatus('Ready');
          break;

        case 'playlist':
          setPlaylistTracks(msg.tracks || []);
          setPlaylistIndex(msg.currentIndex || 0);
          break;

        case 'now-playing':
          setVoiceStatus(msg.item?.text ? `Speaking: ${msg.item.text}` : 'Speaking...');
          resetPlayback();
          break;

        case 'track-done':
          voiceDone();
          setVoiceStatus(null);
          break;

        case 'filler':
          currentTrackRef.current = msg.name;
          setStatus(`${msg.name}`);
          if (playbackMode === 'live') {
            playFillerMp3(msg.path, () => {
              fetch('/api/playback/track-ended', { method: 'POST' });
            }, msg.seekOffset);
          }
          break;

        case 'no-filler':
          setStatus('No music found');
          break;

        case 'generating':
          setVoiceStatus(msg.status || 'Preparing...');
          break;

        case 'chat-thinking':
          setDjStatus('DJ is thinking...');
          setChatMessages(prev => {
            const last = prev[prev.length - 1];
            if (last?.role === 'dj' && last?.text === '...') return prev;
            return [...prev, { role: 'dj', text: '...', timestamp: new Date().toISOString() }];
          });
          break;

        case 'dj-status':
          setDjStatus(msg.status || 'Working...');
          break;

        case 'chat-stream':
          setChatMessages(prev => {
            const copy = [...prev];
            const lastIdx = copy.length - 1;
            if (lastIdx >= 0 && copy[lastIdx].role === 'dj') {
              copy[lastIdx] = { ...copy[lastIdx], text: msg.text };
            }
            return copy;
          });
          break;

        case 'chat':
          setDjStatus(null);
          setChatMessages(prev => {
            const copy = [...prev];
            const lastIdx = copy.length - 1;
            const entry: ChatMessage = {
              role: msg.role,
              text: msg.text,
              timestamp: msg.timestamp,
              speak: msg.speak,
              transcript: msg.transcript,
            };
            if (lastIdx >= 0 && copy[lastIdx].role === 'dj' && copy[lastIdx].text === '...') {
              copy[lastIdx] = entry;
            } else if (lastIdx >= 0 && copy[lastIdx].role === 'dj' && !msg.transcript && !copy[lastIdx].transcript) {
              copy[lastIdx] = entry;
            } else {
              copy.push(entry);
            }
            return copy;
          });
          break;

        case 'paused':
          setPaused(msg.paused);
          if (msg.paused) pauseAll();
          else resumeAll();
          break;

        case 'preferences-updated':
          setPreferences(msg.preferences);
          try { localStorage.setItem('wiz-dj-prefs', JSON.stringify(msg.preferences)); } catch {}
          break;

        case 'error':
          setStatus(`Error: ${msg.message}`);
          break;
      }
    });

    const unsub2 = onBinary((data: ArrayBuffer) => {
      if (playbackMode === 'live') {
        handleAudioMessage(data);
      }
    });

    // Load initial data
    fetch('/api/chat').then(r => r.json()).then(history => {
      if (Array.isArray(history) && history.length) setChatMessages(history);
    }).catch(() => {});

    fetch('/api/preferences').then(r => r.json()).then(prefs => {
      setPreferences(prefs);
    }).catch(() => {});

    fetch('/api/collections').then(r => r.json()).then(cols => {
      if (Array.isArray(cols)) setCollections(cols);
    }).catch(() => {});

    return () => { unsub1(); unsub2(); };
  }, []);

  // ── DVR handlers ────────────────────────────────────
  const handleGoLive = () => {
    stopDvrAudio();
    setPlaybackMode('live');
    setChatMessages(liveChatRef.current || []);
    setDvrChat([]);
    fetch('/api/playback/current', { method: 'POST' });
  };

  // ── Actions ──────────────────────────────────────────
  const handleInit = () => {
    initAudio();
    setAudioInited(true);
    fetch('/api/playback/current', { method: 'POST' });
  };

  const handleChat = async (message: string) => {
    setChatMessages(prev => [...prev, {
      role: 'caller',
      text: message,
      timestamp: new Date().toISOString(),
    }]);
    setChatBusy(true);

    try {
      await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message }),
      });
    } catch {
      setChatMessages(prev => [...prev, {
        role: 'dj',
        text: "Sorry, the phone line's a bit fuzzy. Try again?",
        timestamp: new Date().toISOString(),
      }]);
    }
    setChatBusy(false);
  };

  const handleSkip = () => {
    if (playbackMode === 'dvr') {
      handleGoLive();
      return;
    }
    fetch('/api/playback/skip', { method: 'POST' });
  };

  const handlePause = () => {
    fetch('/api/playback/pause', { method: 'POST' });
  };

  const handleVolume = (v: number) => {
    setVolumeState(v);
    setVolume(v);
    try { localStorage.setItem('wiz-dj-volume', String(v)); } catch {}
  };

  const handleSpeechVolume = (v: number) => {
    setSpeechVol(v);
    setVoiceBoost(v);
    try { localStorage.setItem('wiz-dj-speech-vol', String(v)); } catch {}
  };

  const handleSavePrefs = async (partial: Partial<PreferencesData>) => {
    const updated = { ...preferences, ...partial };
    setPreferences(updated);
    try { localStorage.setItem('wiz-dj-prefs', JSON.stringify(updated)); } catch {}
    await fetch('/api/preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(partial),
    });
  };

  const displayChat = playbackMode === 'dvr' && dvrChat.length > 0 ? dvrChat : chatMessages;

  // ── Render ───────────────────────────────────────────

  if (!audioInited) {
    return (
      <div class="app">
        <div class="init-screen">
          <h1>wiz-dj</h1>
          <p>Your personal radio station</p>
          <button class="btn btn-primary btn-large" onClick={handleInit}>
            Tune In
          </button>
        </div>
      </div>
    );
  }

  return (
    <div class="app">
      {/* ── Player Header ── */}
      <header class="player-header">
        <div class="player-viz-row">
          <Visualizer />
        </div>
        <div class="player-info-row">
          <div class="player-info">
            <div class="player-track-name">{status}</div>
            {voiceStatus && <div class="player-voice-status">{voiceStatus}</div>}
          </div>
          <div class="player-controls">
            <button class="btn-control-sm" onClick={handlePause}>
              {paused ? '\u25B6' : '\u275A\u275A'}
            </button>
            <button class="btn-control-sm" onClick={handleSkip}>
              {'\u23ED'}
            </button>
            <button
              class={`btn-gear ${settingsOpen ? 'btn-gear-active' : ''}`}
              onClick={() => setSettingsOpen(!settingsOpen)}
            >
              {'\u2699'}
            </button>
          </div>
        </div>
      </header>

      {/* ── Up Next Strip ── */}
      <UpNext tracks={playlistTracks} />

      {/* ── DVR Banner ── */}
      {playbackMode === 'dvr' && (
        <div class="dvr-banner">
          Viewing timeline history
          <button class="btn-go-live" onClick={handleGoLive}>Return to LIVE</button>
        </div>
      )}

      {/* ── Settings Drawer (floats over chat) ── */}
      {settingsOpen && (
        <div class="settings-overlay">
          <div class="settings-drawer">
            <div class="settings-drawer-inner">
              <div class="prefs-row">
                <label class="prefs-label">Volume</label>
                <input
                  type="range"
                  class="volume-slider-full"
                  min="0"
                  max="1"
                  step="0.05"
                  value={volume}
                  onInput={(e) => handleVolume(parseFloat((e.target as HTMLInputElement).value))}
                />
                <span class="volume-val">{Math.round(volume * 100)}%</span>
              </div>
              <div class="prefs-row">
                <label class="prefs-label">Speech</label>
                <input
                  type="range"
                  class="volume-slider-full"
                  min="0.5"
                  max="10"
                  step="0.5"
                  value={speechVol}
                  onInput={(e) => handleSpeechVolume(parseFloat((e.target as HTMLInputElement).value))}
                />
                <span class="volume-val">{speechVol.toFixed(1)}x</span>
              </div>
              <Preferences
                preferences={preferences}
                collections={collections}
                onSave={handleSavePrefs}
              />
            </div>
          </div>
        </div>
      )}

      {/* ── Chat ── */}
      <div class="chat-area">
        <Chat messages={displayChat} />
      </div>
      <div class="chat-input-bar">
        <ChatInput onSend={handleChat} disabled={chatBusy} busy={chatBusy} placeholder={djStatus} />
      </div>
    </div>
  );
}

const root = document.getElementById('app');
if (root) {
  render(<App />, root);
}
