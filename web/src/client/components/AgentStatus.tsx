// web/src/client/components/AgentStatus.tsx
/**
 * Small status badges showing each agent's current state.
 * Derived from most recent activity event per agent.
 */

interface ActivityEvent {
  agent: string;
  status: string;
  detail: string;
  ts: string;
}

interface AgentStatusProps {
  events: ActivityEvent[];
}

const AGENT_COLORS: Record<string, string> = {
  'news-producer': '#ff6b00',
  'show-writer': '#00ff88',
  'station-manager': '#6b8aff',
};

const AGENTS = ['news-producer', 'show-writer', 'station-manager'];

function latestPerAgent(events: ActivityEvent[]): Record<string, ActivityEvent> {
  const latest: Record<string, ActivityEvent> = {};
  for (const evt of events) {
    if (!latest[evt.agent]) {
      latest[evt.agent] = evt;
    }
  }
  return latest;
}

export function AgentStatus({ events }: AgentStatusProps) {
  const latest = latestPerAgent(events);

  return (
    <div class="agent-status-bar">
      {AGENTS.map(name => {
        const evt = latest[name];
        const status = evt?.status || 'offline';
        const isActive = evt && status !== 'idle' && status !== 'complete' && status !== 'error';

        return (
          <div class="agent-badge" key={name}>
            <span
              class={`agent-dot ${isActive ? 'agent-dot-active' : ''}`}
              style={{ background: AGENT_COLORS[name] || '#555' }}
            />
            <span class="agent-badge-name">{name.split('-').pop()}</span>
          </div>
        );
      })}
    </div>
  );
}
