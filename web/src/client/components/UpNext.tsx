/**
 * UpNext — Horizontal scrollable strip of upcoming tracks/voice items.
 * View-only, shows 2-4 items as chips.
 */

import type { PlaylistTrack } from './Playlist';

interface UpNextProps {
  tracks: PlaylistTrack[];
}

export function UpNext({ tracks }: UpNextProps) {
  // Skip the currently playing track (index 0), show next few
  const upcoming = tracks.slice(1, 8);

  if (upcoming.length === 0) return null;

  return (
    <div class="up-next">
      <span class="up-next-label">Up Next</span>
      <div class="up-next-chips">
        {upcoming.map((t, i) => {
          const isVoice = (t as any).kind === 'voice';
          return (
            <span key={i} class={`up-next-chip ${isVoice ? 'up-next-chip-voice' : ''}`}>
              {isVoice && <span class="up-next-chip-icon">&#9835;</span>}
              {isVoice ? (t as any).label || t.name : t.name}
            </span>
          );
        })}
      </div>
    </div>
  );
}
