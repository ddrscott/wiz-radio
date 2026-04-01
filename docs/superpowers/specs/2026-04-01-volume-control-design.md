# Volume Control Design

**Date:** 2026-04-01
**Status:** Draft

## Concept

Add real-time volume control to `wiz-radio` via arrow keys during playback. Up arrow increases volume by 5%, down arrow decreases by 5%, clamped to 0-100%.

## Current Architecture

`cli.py` pipes MP3 chunks from the MiniMax API to `ffplay`/`mpv` via subprocess stdin. There is no Python-level audio playback — the player is a black box. A `rich.Live` display updates every 0.5s showing download/playback status. A background thread drives the display loop.

## Change: Replace subprocess player with `pygame.mixer`

**Why:** `pygame.mixer` provides `set_volume(0.0-1.0)` for instant volume changes and handles MP3 playback natively. This eliminates the need for `ffplay`/`mpv` as a dependency.

**How:** Instead of piping audio chunks to a subprocess, write MP3 data to a temp file and play it through `pygame.mixer.music`. Volume is controlled via `pygame.mixer.music.set_volume()`.

### Playback approach

The current design streams MP3 chunks as they arrive from the API. `pygame.mixer.music` can play from files but not from arbitrary streaming pipes. The approach:

1. Continue buffering/writing MP3 chunks to disk files (this already happens)
2. Once a track file is complete (or has enough data), queue it with `pygame.mixer.music.queue()` or `play()`
3. Use `pygame.mixer.music.set_endevent()` to detect when a track finishes and start the next
4. Volume is adjusted in real-time via `pygame.mixer.music.set_volume()`

**Trade-off:** This means playback starts after a track finishes downloading rather than streaming mid-download. The existing design already buffers 64KB before starting, and tracks are ~2-5 minutes each, so there will be a delay before the first track plays. This is acceptable — the download pipeline stays ahead of playback.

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

- **Modify:** `src/wiz_radio/cli.py` — replace subprocess player with pygame.mixer, add key input thread, add volume display
- **Modify:** `pyproject.toml` — add `pygame` dependency

## Scope

- `wiz-radio` CLI only (not `wiz-dj` or `wiz-podcast`)
- Default volume: 100%
- No persistence between runs
- No other key bindings (just up/down arrows)

## Out of Scope

- Volume persistence across runs
- Other keybindings (skip, pause, etc.)
- Changes to `wiz-dj` or `wiz-podcast`
