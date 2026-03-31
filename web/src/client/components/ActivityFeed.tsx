// web/src/client/components/ActivityFeed.tsx
/**
 * Live scrolling log of agent activity.
 * Newest at top. Auto-scrolls unless user has scrolled up.
 */

interface ActivityEvent {
  agent: string;
  status: string;
  detail: string;
  ts: string;
}

interface ActivityFeedProps {
  events: ActivityEvent[];
}

const AGENT_COLORS: Record<string, string> = {
  'news-producer': '#ff6b00',
  'show-writer': '#00ff88',
  'station-manager': '#6b8aff',
  'user': '#888',
};

const STATUS_ICONS: Record<string, string> = {
  searching: '...',
  writing: '...',
  complete: 'ok',
  monitoring: '--',
  command: '>>',
  idle: 'zz',
  error: '!!',
};

function timeAgo(ts: string): string {
  const diff = Date.now() - new Date(ts).getTime();
  if (diff < 60000) return 'now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m`;
  return `${Math.floor(diff / 3600000)}h`;
}

export function ActivityFeed({ events }: ActivityFeedProps) {
  if (events.length === 0) {
    return (
      <div class="activity-feed">
        <div class="activity-empty">No agent activity yet</div>
      </div>
    );
  }

  return (
    <div class="activity-feed">
      {events.map((evt, i) => (
        <div class="activity-event" key={i}>
          <span
            class="activity-agent"
            style={{ color: AGENT_COLORS[evt.agent] || '#888' }}
          >
            {evt.agent}
          </span>
          <span class="activity-status">
            {STATUS_ICONS[evt.status] || evt.status}
          </span>
          <span class="activity-detail">{evt.detail}</span>
          <span class="activity-time">{timeAgo(evt.ts)}</span>
        </div>
      ))}
    </div>
  );
}
