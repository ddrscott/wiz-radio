# wiz-radio

Streaming audio generation CLI tool using the MiniMax Music API.

## Installation

```bash
# Install from local source
uv tool install .

# Or use directly with uvx
uvx --from . wiz-radio --help
```

## Usage

```bash
# Generate infinite stream with defaults
wiz-radio

# Generate 3 tracks with custom prompt
wiz-radio -n 3 -m "Upbeat electronic dance music with synth leads"

# Use a prompt file (with optional lyrics after ---)
wiz-radio -s prompts/lofi-dungeon.md

# Save only, don't play
wiz-radio -s prompts/lofi-boss.md --no-play -n 1
```

## Environment Variables

- `MINIMAX_API_KEY` - Required. Your MiniMax API key.

## Prompt File Format

```markdown
# Music prompt here
Instrumental chiptune adventure soundtrack...

---

[Verse]
... ... ... ...
```

If no `---` separator is present, the entire file is used as the music prompt with default instrumental lyrics.

## Requirements

- Python 3.11+
- `ffplay` or `mpv` for audio playback

## Output

Tracks are saved to `.radio/` by default (or `.radio/<prompt-name>/` when using `--src`).

Each track generates:
- `track_001.mp3` - Audio file
- `track_001.json` - Generation parameters

## Agent Team Radio Station

Run wiz-radio as a self-sustaining radio station powered by Claude Code agent teams.

### Prerequisites

- Claude Code v2.1.32+
- Agent teams enabled (already configured in `.claude/settings.json`)
- `MISTRAL_API_KEY` environment variable for Voxtral TTS
- Pre-generated MP3s in `.radio/` directories

### Launch

In a Claude Code session in the wiz-radio project:

```
Create an agent team to run the radio station:
- Station Manager: start the web server and monitor commands
- News Producer: search for AI and tech news, write scripts, queue them hourly
- Show Writer: write bumpers and intros for news segments

Use the subagent definitions in .claude/agents/.
```

Then open http://localhost:3737 in your browser.

### Web UI

- **Activity Feed** — live log of what agents are doing
- **Agent Status** — dot indicators for each agent (active/idle)
- **Preferences** — music collection, news topics, interval, voice
- **Chat** — talk to the DJ, request news, change music
- **News Now** button — trigger an immediate news cycle

### File-Based IPC

All agent communication flows through files in `.radio/dj/`:

| File | Purpose |
|------|---------|
| `activity.jsonl` | Agent activity log (append-only) |
| `commands.jsonl` | User commands to agents |
| `preferences.json` | User preferences |
