// web/src/client/components/Preferences.tsx
/**
 * Settings panel — music collection, news topics, interval, voice.
 */

import { useState } from 'hono/jsx/dom';

export interface PreferencesData {
  musicCollection: string;
  newsTopics: string[];
  newsIntervalMinutes: number;
  voice: string;
  engine: string;
  bumpersEnabled: boolean;
}

interface PreferencesProps {
  preferences: PreferencesData;
  collections: { name: string; tracks: number }[];
  onSave: (prefs: Partial<PreferencesData>) => void;
}

export function Preferences({ preferences, collections, onSave }: PreferencesProps) {
  const [topicsInput, setTopicsInput] = useState(preferences.newsTopics.join(', '));

  return (
    <div class="prefs-panel">

      <div class="prefs-row">
        <label class="prefs-label">Music</label>
        <select
          class="prefs-select"
          value={preferences.musicCollection}
          onChange={(e) => onSave({ musicCollection: (e.target as HTMLSelectElement).value })}
        >
          <option value="shuffle">Shuffle all</option>
          {collections.map(c => (
            <option value={c.name} key={c.name}>
              {c.name} ({c.tracks})
            </option>
          ))}
        </select>
      </div>

      <div class="prefs-row">
        <label class="prefs-label">News topics</label>
        <input
          class="prefs-input"
          type="text"
          value={topicsInput}
          onInput={(e) => setTopicsInput((e.target as HTMLInputElement).value)}
          onBlur={() => {
            const topics = topicsInput.split(',').map(t => t.trim()).filter(Boolean);
            onSave({ newsTopics: topics });
          }}
          placeholder="ai, tech, space"
        />
      </div>

      <div class="prefs-row">
        <label class="prefs-label">News every</label>
        <select
          class="prefs-select"
          value={String(preferences.newsIntervalMinutes)}
          onChange={(e) => onSave({ newsIntervalMinutes: parseInt((e.target as HTMLSelectElement).value) })}
        >
          <option value="30">30 min</option>
          <option value="45">45 min</option>
          <option value="60">1 hour</option>
          <option value="90">1.5 hours</option>
          <option value="120">2 hours</option>
        </select>
      </div>

      <div class="prefs-row">
        <label class="prefs-label">Engine</label>
        <select
          class="prefs-select"
          value={preferences.engine}
          onChange={(e) => onSave({ engine: (e.target as HTMLSelectElement).value })}
        >
          <option value="chatterbox">Chatterbox</option>
          <option value="voxtral">Voxtral</option>
          <option value="inworld">Inworld</option>
          <option value="kokoro">Kokoro</option>
          <option value="dia">Dia</option>
          <option value="qwen">Qwen</option>
        </select>
      </div>

      <div class="prefs-row">
        <label class="prefs-label">Voice</label>
        <input
          class="prefs-input"
          type="text"
          value={preferences.voice}
          onBlur={(e) => onSave({ voice: (e.target as HTMLInputElement).value })}
          placeholder="gordon"
        />
      </div>

      <div class="prefs-row">
        <label class="prefs-label">Bumpers</label>
        <button
          class={`btn-toggle ${preferences.bumpersEnabled ? 'btn-toggle-on' : ''}`}
          onClick={() => onSave({ bumpersEnabled: !preferences.bumpersEnabled })}
        >
          {preferences.bumpersEnabled ? 'on' : 'off'}
        </button>
      </div>

      <div class="prefs-row">
        <button
          class="btn btn-primary"
          style={{ width: '100%' }}
          onClick={() => {
            fetch('/api/commands', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ command: 'news-now', topic: topicsInput.split(',')[0]?.trim() || 'ai' }),
            });
          }}
        >
          News now
        </button>
      </div>
    </div>
  );
}
