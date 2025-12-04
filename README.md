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
