/**
 * wiz-dj SPA
 *
 * Two-channel audio + chat interface.
 * Talk to the DJ like calling into a radio station.
 * Filler music always plays. Voice segments duck the filler.
 */

import { render, useState, useEffect } from 'hono/jsx/dom';
import { Queue } from './components/Queue';
import { Chat } from './components/Chat';
import { ChatInput } from './components/ChatInput';
import { Controls } from './components/Controls';
import { ActivityFeed } from './components/ActivityFeed';
import { AgentStatus } from './components/AgentStatus';
import { Preferences, type PreferencesData } from './components/Preferences';
import { connect, onMessage, onBinary } from './lib/ws';
import {
  initAudio, resetPlayback, handleAudioMessage,
  playFillerMp3, voiceDone,
  setVolume, getVolume,
} from './lib/audio';

interface ChatMessage {
  role: 'caller' | 'dj';
  text: string;
  timestamp: string;
  speak?: boolean;
}

function App() {
  const [queue, setQueue] = useState<any[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [fillerTrack, setFillerTrack] = useState('');
  const [status, setStatus] = useState('Connecting...');
  const [volume, setVolumeState] = useState(getVolume());
  const [paused, setPaused] = useState(false);
  const [audioInited, setAudioInited] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);
  const [activityEvents, setActivityEvents] = useState<any[]>([]);
  const [preferences, setPreferences] = useState<PreferencesData>({
    musicCollection: 'shuffle',
    newsTopics: ['ai', 'tech'],
    newsIntervalMinutes: 60,
    voice: 'Paul - Frustrated',
    engine: 'voxtral',
    bumpersEnabled: true,
  });
  const [collections, setCollections] = useState<{ name: string; tracks: number }[]>([]);

  useEffect(() => {
    connect();

    const unsub1 = onMessage((msg: any) => {
      switch (msg.type) {
        case 'queue-updated':
          setQueue(msg.queue || []);
          if (status === 'Connecting...') setStatus('Ready');
          break;

        case 'now-playing':
          setStatus('Speaking');
          resetPlayback();
          break;

        case 'track-done':
          voiceDone();
          setStatus(fillerTrack ? `Playing: ${fillerTrack}` : 'Ready');
          break;

        case 'filler':
          setFillerTrack(msg.name);
          setStatus(`Playing: ${msg.name}`);
          playFillerMp3(msg.path, () => {
            fetch('/api/playback/track-ended', { method: 'POST' });
          });
          break;

        case 'no-filler':
          setStatus('No filler music found');
          break;

        case 'generating':
          setStatus(msg.status || 'Preparing...');
          break;

        case 'chat-thinking':
          // DJ is thinking — show typing indicator
          setChatMessages(prev => {
            const last = prev[prev.length - 1];
            if (last?.role === 'dj' && last?.text === '...') return prev;
            return [...prev, { role: 'dj', text: '...', timestamp: new Date().toISOString() }];
          });
          break;

        case 'chat-stream':
          // Streaming DJ text — update the last DJ message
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
          // Final DJ response — replace the streaming message
          setChatMessages(prev => {
            const copy = [...prev];
            const lastIdx = copy.length - 1;
            if (lastIdx >= 0 && copy[lastIdx].role === 'dj') {
              copy[lastIdx] = { role: 'dj', text: msg.text, timestamp: msg.timestamp, speak: msg.speak };
            } else {
              copy.push({ role: msg.role, text: msg.text, timestamp: msg.timestamp, speak: msg.speak });
            }
            return copy;
          });
          break;

        case 'paused':
          setPaused(msg.paused);
          break;

        case 'agent-activity':
          setActivityEvents(prev => {
            const updated = [msg, ...prev].slice(0, 50);
            return updated;
          });
          break;

        case 'preferences-updated':
          setPreferences(msg.preferences);
          break;

        case 'error':
          setStatus(`Error: ${msg.message}`);
          break;
      }
    });

    const unsub2 = onBinary((data: ArrayBuffer) => {
      handleAudioMessage(data);
    });

    // Load chat history
    fetch('/api/chat').then(r => r.json()).then(history => {
      if (Array.isArray(history) && history.length) {
        setChatMessages(history);
      }
    }).catch(() => {});

    // Load initial activity
    fetch('/api/activity').then(r => r.json()).then(events => {
      if (Array.isArray(events)) setActivityEvents(events);
    }).catch(() => {});

    // Load preferences
    fetch('/api/preferences').then(r => r.json()).then(prefs => {
      setPreferences(prefs);
    }).catch(() => {});

    // Load collections
    fetch('/api/collections').then(r => r.json()).then(cols => {
      if (Array.isArray(cols)) setCollections(cols);
    }).catch(() => {});

    return () => { unsub1(); unsub2(); };
  }, []);

  // ── Actions ──────────────────────────────────────────

  const handleInit = () => {
    initAudio();
    setAudioInited(true);
  };

  const handleChat = async (message: string) => {
    // Optimistically add caller message
    setChatMessages(prev => [...prev, {
      role: 'caller',
      text: message,
      timestamp: new Date().toISOString(),
    }]);
    setChatBusy(true);

    try {
      // Response comes via WebSocket (streaming + final).
      // Just fire the request — no need to process the HTTP response.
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

  const handleRemove = async (index: number) => {
    await fetch(`/api/queue/${index}`, { method: 'DELETE' });
  };

  const handleSkip = () => {
    fetch('/api/playback/skip', { method: 'POST' });
  };

  const handlePause = () => {
    fetch('/api/playback/pause', { method: 'POST' });
  };

  const handleVolume = (v: number) => {
    setVolumeState(v);
    setVolume(v);
  };

  const handleSavePrefs = async (partial: Partial<PreferencesData>) => {
    const updated = { ...preferences, ...partial };
    setPreferences(updated);
    await fetch('/api/preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(partial),
    });
  };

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
      {/* Fixed top — logo + agent status + settings */}
      <header class="header">
        <h1>wiz-dj</h1>
        <AgentStatus events={activityEvents} />
        <Preferences
          preferences={preferences}
          collections={collections}
          onSave={handleSavePrefs}
        />
      </header>

      {/* Scrollable middle: activity + chat + queue */}
      <div class="scroll-area">
        {activityEvents.length > 0 && (
          <div class="activity-section">
            <div class="section-header">Station Activity</div>
            <ActivityFeed events={activityEvents} />
          </div>
        )}
        <Chat messages={chatMessages} />
        {queue.length > 0 && (
          <div class="queue-section">
            <div class="queue-panel-header">Up Next</div>
            <Queue items={queue} onRemove={handleRemove} />
          </div>
        )}
      </div>

      {/* Fixed bottom: input + player + controls */}
      <div class="bottom-bar">
        <ChatInput onSend={handleChat} disabled={chatBusy} />
        <div class="player-bar">
          <span class="now-playing-text">{status}</span>
          <Controls
            volume={volume}
            paused={paused}
            onVolumeChange={handleVolume}
            onSkip={handleSkip}
            onPause={handlePause}
          />
        </div>
      </div>
    </div>
  );
}

const root = document.getElementById('app');
if (root) {
  render(<App />, root);
}
