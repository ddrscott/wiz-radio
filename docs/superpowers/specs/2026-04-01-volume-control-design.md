# Volume Control Design

**Date:** 2026-04-01
**Status:** Draft

## Concept

Add real-time volume control to `wiz-radio` via arrow keys during playback. Up arrow increases volume by 5%, down arrow decreases by 5%, clamped to 0-100%.

## Current Architecture

`cli.py` pipes MP3 chunks from the MiniMax API to `ffplay`/`mpv` via subprocess stdin. There is no Python-level audio playback — the player is a black box. A `rich.Live` display updates every 0.5s showing download/playback status. A background thread drives the display loop.

## Change: PCM pipeline with `sounddevice` and `ffmpeg` decoder

**Why:** Preserves the existing streaming architecture. MP3 chunks are decoded to PCM via `ffmpeg` subprocess, volume-adjusted in Python, and played through `sounddevice` (PortAudio bindings). Playback starts as soon as enough data arrives — no waiting for full track downloads.

**How:** Replace the current `ffplay`/`mpv` subprocess player with a three-stage pipeline:

1. **Decode:** Pipe MP3 chunks to `ffmpeg -f mp3 -i pipe:0 -f s16le -ar 44100 -ac 2 pipe:1` — this decodes MP3 to raw 16-bit signed PCM, stereo, 44.1kHz
2. **Volume adjust:** Read decoded PCM from ffmpeg stdout, multiply int16 samples by volume gain (0.0-1.0), clamp to int16 range
3. **Play:** Write adjusted PCM to a `sounddevice.RawOutputStream` (44100 Hz, 2 channels, int16)

### Streaming pipeline

```
API (MP3 hex chunks) → decode hex to bytes → pipe to ffmpeg stdin
                                                    ↓
sounddevice output ← volume multiply ← read PCM from ffmpeg stdout
```

The existing 64KB initial buffer is preserved — `ffmpeg` is started and `sounddevice` output stream opened once the buffer threshold is reached. MP3 chunks continue to flow through the pipeline as they arrive from the API. The `pipe_to_player` function is replaced with a function that writes MP3 bytes to the ffmpeg stdin pipe.

A background thread reads decoded PCM from ffmpeg stdout, applies volume gain, and writes to the sounddevice stream. This keeps the main download loop non-blocking.

### Dependencies

- `sounddevice` — Python bindings for PortAudio, handles audio output
- `numpy` — efficient PCM sample multiplication for volume (sounddevice already depends on numpy)
- `ffmpeg` — already required (ffplay is the current player), used as decoder only

### Key input

- Put terminal in cbreak mode using `tty.setcbreak()` during playback
- A background thread reads stdin non-blocking for arrow key escape sequences
- Up arrow (`\x1b[A`): volume += 5%
- Down arrow (`\x1b[B`): volume -= 5%
- Volume clamped to 0-100%, default 100%
- Restore terminal on exit (in `finally` block via `termios.tcsetattr`)

### Volume display

- Add volume percentage to the existing `rich.Live` status display
- Format: `Vol: 75%` appended to the playback line
- No separate visual indicator needed — the status panel already updates every 0.5s

## Files Changed

- **Modify:** `src/wiz_radio/cli.py` — replace subprocess player with ffmpeg+sounddevice pipeline, add key input thread, add volume display
- **Modify:** `pyproject.toml` — add `sounddevice` and `numpy` dependencies

## Scope

- `wiz-radio` CLI only (not `wiz-dj` or `wiz-podcast`)
- Default volume: 100%
- No persistence between runs
- No other key bindings (just up/down arrows)

## Out of Scope

- Volume persistence across runs
- Other keybindings (skip, pause, etc.)
- Changes to `wiz-dj` or `wiz-podcast`
