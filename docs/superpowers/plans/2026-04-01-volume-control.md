# Volume Control Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add real-time arrow-key volume control to `wiz-radio` by replacing the subprocess player with an ffmpeg→sounddevice PCM pipeline.

**Architecture:** MP3 chunks from the API are piped to an `ffmpeg` subprocess that decodes to raw PCM. A background thread reads decoded PCM from ffmpeg stdout, multiplies samples by a volume gain using numpy, and writes to a `sounddevice.RawOutputStream`. A separate background thread reads arrow key input in cbreak mode to adjust volume. The existing `rich.Live` display shows current volume.

**Tech Stack:** `sounddevice` (PortAudio bindings), `numpy` (PCM math), `ffmpeg` (decoder subprocess), stdlib `tty`/`termios` (key input)

**Spec:** `docs/superpowers/specs/2026-04-01-volume-control-design.md`

---

## File Structure

- **Modify:** `pyproject.toml` — add `sounddevice` and `numpy` dependencies
- **Create:** `src/wiz_radio/player.py` — new module encapsulating the ffmpeg+sounddevice pipeline, volume state, and key input. Keeps `cli.py` focused on API/download logic.
- **Modify:** `src/wiz_radio/cli.py` — replace subprocess player calls with `player.py` interface

---

### Task 1: Add dependencies

**Files:**
- Modify: `pyproject.toml:7-15`

- [ ] **Step 1: Add sounddevice and numpy to dependencies**

In `pyproject.toml`, add `sounddevice` and `numpy` to the `dependencies` list:

```toml
dependencies = [
    "requests",
    "rich",
    "click",
    "uuid7",
    "fal-client",
    "httpx",
    "mistralai>=2.1.3",
    "sounddevice",
    "numpy",
]
```

- [ ] **Step 2: Install dependencies**

Run: `cd /Users/spierce/code/wiz-radio && uv sync`
Expected: Dependencies resolve and install successfully.

- [ ] **Step 3: Verify imports work**

Run: `cd /Users/spierce/code/wiz-radio && uv run python -c "import sounddevice; import numpy; print('OK')"`
Expected: `OK`

- [ ] **Step 4: Commit**

```bash
git add pyproject.toml uv.lock
git commit -m "feat: add sounddevice and numpy dependencies for volume control"
```

---

### Task 2: Create the player module

**Files:**
- Create: `src/wiz_radio/player.py`

This module encapsulates the streaming audio pipeline and volume control. It exposes a simple interface that `cli.py` will call:

- `StreamingPlayer(sample_rate, channels, no_play)` — constructor
- `player.start()` — starts ffmpeg decoder and sounddevice output
- `player.feed(mp3_bytes)` — feeds MP3 data into the pipeline
- `player.volume` — property, float 0.0-1.0
- `player.volume_up()` / `player.volume_down()` — adjust by 5%
- `player.volume_percent` — property, returns int 0-100
- `player.close()` — closes ffmpeg stdin, waits for pipeline to drain
- `player.terminate()` — kills everything immediately
- `player.is_playing` — property, True if sounddevice stream is active
- `player.started` — bool, True after first `start()` call

- [ ] **Step 1: Create `src/wiz_radio/player.py`**

```python
"""
Streaming audio player with real-time volume control.

Pipeline: MP3 bytes → ffmpeg (decode) → volume adjust → sounddevice output
"""
import shutil
import subprocess
import threading

import numpy as np
import sounddevice as sd


class StreamingPlayer:
    """Streams MP3 audio through ffmpeg decoder with real-time volume control."""

    VOLUME_STEP = 0.05  # 5% per keypress
    PCM_CHUNK = 4096  # bytes per read from ffmpeg stdout

    def __init__(self, sample_rate: int = 44100, channels: int = 2, no_play: bool = False):
        self._sample_rate = sample_rate
        self._channels = channels
        self._no_play = no_play
        self._volume = 1.0
        self._lock = threading.Lock()

        self._ffmpeg: subprocess.Popen | None = None
        self._stream: sd.RawOutputStream | None = None
        self._reader_thread: threading.Thread | None = None
        self._started = False
        self._closed = False
        self._failed = False

    @property
    def volume(self) -> float:
        return self._volume

    @volume.setter
    def volume(self, val: float):
        self._volume = max(0.0, min(1.0, val))

    @property
    def volume_percent(self) -> int:
        return round(self._volume * 100)

    def volume_up(self):
        self.volume = self._volume + self.VOLUME_STEP

    def volume_down(self):
        self.volume = self._volume - self.VOLUME_STEP

    @property
    def started(self) -> bool:
        return self._started

    @property
    def is_playing(self) -> bool:
        if self._stream is None:
            return False
        return self._stream.active

    def start(self):
        """Start the ffmpeg decoder and sounddevice output stream."""
        if self._no_play or self._started:
            return

        ffmpeg_path = shutil.which("ffmpeg")
        if not ffmpeg_path:
            self._failed = True
            return

        self._ffmpeg = subprocess.Popen(
            [
                ffmpeg_path,
                "-hide_banner",
                "-loglevel", "error",
                "-f", "mp3",
                "-i", "pipe:0",
                "-f", "s16le",
                "-acodec", "pcm_s16le",
                "-ar", str(self._sample_rate),
                "-ac", str(self._channels),
                "pipe:1",
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        )

        self._stream = sd.RawOutputStream(
            samplerate=self._sample_rate,
            channels=self._channels,
            dtype="int16",
        )
        self._stream.start()

        self._reader_thread = threading.Thread(target=self._read_loop, daemon=True)
        self._reader_thread.start()
        self._started = True

    def _read_loop(self):
        """Background thread: read PCM from ffmpeg, apply volume, write to sounddevice."""
        try:
            while True:
                data = self._ffmpeg.stdout.read(self.PCM_CHUNK)
                if not data:
                    break

                samples = np.frombuffer(data, dtype=np.int16).copy()
                vol = self._volume
                if vol < 1.0:
                    samples = (samples * vol).clip(-32768, 32767).astype(np.int16)

                self._stream.write(samples.tobytes())
        except Exception:
            self._failed = True
        finally:
            if self._stream and self._stream.active:
                self._stream.stop()

    def feed(self, mp3_bytes: bytes):
        """Feed MP3 data into the ffmpeg decoder."""
        if self._no_play or self._failed or self._ffmpeg is None:
            return
        try:
            self._ffmpeg.stdin.write(mp3_bytes)
            self._ffmpeg.stdin.flush()
        except BrokenPipeError:
            self._ffmpeg = None

    def close(self):
        """Close ffmpeg stdin and wait for playback to finish."""
        if self._closed:
            return
        self._closed = True
        if self._ffmpeg and self._ffmpeg.stdin:
            try:
                self._ffmpeg.stdin.close()
            except Exception:
                pass
        if self._reader_thread:
            self._reader_thread.join()
        if self._stream:
            self._stream.stop()
            self._stream.close()

    def terminate(self):
        """Kill everything immediately."""
        if self._ffmpeg:
            try:
                self._ffmpeg.stdin.close()
            except Exception:
                pass
            self._ffmpeg.terminate()
        if self._stream:
            try:
                self._stream.abort()
                self._stream.close()
            except Exception:
                pass
```

- [ ] **Step 2: Verify module imports**

Run: `cd /Users/spierce/code/wiz-radio && uv run python -c "from wiz_radio.player import StreamingPlayer; print('OK')"`
Expected: `OK`

- [ ] **Step 3: Commit**

```bash
git add src/wiz_radio/player.py
git commit -m "feat: add streaming player module with volume control"
```

---

### Task 3: Create the key input module

**Files:**
- Create: `src/wiz_radio/keys.py`

This module handles non-blocking arrow key reading in cbreak mode. Separated from the player because terminal state management is its own concern.

- `KeyListener(on_up, on_down)` — constructor, takes callbacks
- `listener.start()` — enters cbreak mode, starts reading thread
- `listener.stop()` — restores terminal, stops thread

- [ ] **Step 1: Create `src/wiz_radio/keys.py`**

```python
"""
Non-blocking arrow key listener for terminal cbreak mode.

Reads arrow key escape sequences and fires callbacks.
Restores terminal state on stop.
"""
import sys
import threading

try:
    import termios
    import tty
    HAS_TERMIOS = True
except ImportError:
    HAS_TERMIOS = False


class KeyListener:
    """Listens for arrow key presses in cbreak mode."""

    def __init__(self, on_up=None, on_down=None):
        self._on_up = on_up
        self._on_down = on_down
        self._thread: threading.Thread | None = None
        self._stop_event = threading.Event()
        self._old_settings = None

    def start(self):
        """Enter cbreak mode and start listening for keys."""
        if not HAS_TERMIOS or not sys.stdin.isatty():
            return

        self._old_settings = termios.tcgetattr(sys.stdin.fileno())
        tty.setcbreak(sys.stdin.fileno())

        self._thread = threading.Thread(target=self._read_loop, daemon=True)
        self._thread.start()

    def _read_loop(self):
        """Read arrow key escape sequences: ESC [ A (up) / ESC [ B (down)."""
        try:
            while not self._stop_event.is_set():
                ch = sys.stdin.read(1)
                if ch == "\x1b":
                    ch2 = sys.stdin.read(1)
                    if ch2 == "[":
                        ch3 = sys.stdin.read(1)
                        if ch3 == "A" and self._on_up:
                            self._on_up()
                        elif ch3 == "B" and self._on_down:
                            self._on_down()
        except Exception:
            pass

    def stop(self):
        """Restore terminal and stop listener."""
        self._stop_event.set()
        if self._old_settings is not None:
            try:
                termios.tcsetattr(sys.stdin.fileno(), termios.TCSADRAIN, self._old_settings)
            except Exception:
                pass
```

- [ ] **Step 2: Verify module imports**

Run: `cd /Users/spierce/code/wiz-radio && uv run python -c "from wiz_radio.keys import KeyListener; print('OK')"`
Expected: `OK`

- [ ] **Step 3: Commit**

```bash
git add src/wiz_radio/keys.py
git commit -m "feat: add arrow key listener for volume control"
```

---

### Task 4: Integrate player and key listener into cli.py

**Files:**
- Modify: `src/wiz_radio/cli.py`

Replace all subprocess player logic with `StreamingPlayer` and `KeyListener`. The changes are:

1. Replace imports and player setup
2. Replace `start_player_if_ready()` and `pipe_to_player()` with `StreamingPlayer` methods
3. Add `KeyListener` for volume control
4. Add volume display to status
5. Update cleanup in `finally` block

- [ ] **Step 1: Update imports**

In `cli.py`, replace the imports section (lines 1-21). Remove `subprocess` and `shutil` imports, add player and keys imports:

Replace:
```python
"""
Streaming audio generation from MiniMax API.

Generates music, saves parameters and audio to disk, and plays via ffplay/mpv.
"""
import requests
import os
import sys
import json
import signal
import subprocess
import shutil
import time
import threading
from pathlib import Path

from uuid_extensions import uuid7str

import click
from rich.console import Console
from rich.live import Live
```

With:
```python
"""
Streaming audio generation from MiniMax API.

Generates music, saves parameters and audio to disk, and plays with volume control.
"""
import requests
import os
import sys
import json
import signal
import time
import threading
from pathlib import Path

from uuid_extensions import uuid7str

import click
from rich.console import Console
from rich.live import Live

from wiz_radio.player import StreamingPlayer
from wiz_radio.keys import KeyListener
```

- [ ] **Step 2: Replace player detection and setup**

Replace the player detection block (lines 186-194):

```python
    # Find a player (will pipe via stdin)
    # Note: NO -autoexit for ffplay - we want it to wait for more data, not exit
    player_cmd = None
    if not no_play:
        if shutil.which("ffplay"):
            player_cmd = ["ffplay", "-nodisp", "-infbuf", "-"]
        elif shutil.which("mpv"):
            player_cmd = ["mpv", "--no-video", "--no-terminal", "--cache=yes", "-"]
        else:
            console.print("[yellow]Warning:[/yellow] No audio player found (ffplay/mpv). Saving only.")
            no_play = True
```

With:
```python
    # Streaming player with volume control
    player = StreamingPlayer(no_play=no_play)
    key_listener = KeyListener(on_up=player.volume_up, on_down=player.volume_down)
```

- [ ] **Step 3: Remove old player state variables and helper functions**

Delete the following blocks from cli.py:

The old player state variables (lines 239-241):
```python
    # Single persistent player for continuous playback
    player = None
    player_failed = False
```

The `start_player_if_ready()` function (lines 243-270):
```python
    def start_player_if_ready():
        ...
```

The `pipe_to_player()` function (lines 272-291):
```python
    def pipe_to_player(audio_bytes: bytes):
        ...
```

- [ ] **Step 4: Replace buffer logic with StreamingPlayer start**

Replace the buffer state variables (lines 231-233):

```python
    # Buffer state - accumulate data before starting player
    INITIAL_BUFFER_SIZE = 64 * 1024  # 64KB = ~2 seconds at 256kbps
    audio_buffer = bytearray()  # Buffer for initial data
    player_started = False
```

With:
```python
    # Buffer state - accumulate data before starting player
    INITIAL_BUFFER_SIZE = 64 * 1024  # 64KB = ~2 seconds at 256kbps
    audio_buffer = bytearray()
    player_started = False
```

(Keep the same variables — they're still used for the buffering logic, but the "start" action changes.)

Now update the audio chunk handling in the main loop. Find the block where `pipe_to_player(audio_bytes)` is called (around line 493) and the buffer check. Replace the streaming section inside the chunk handler.

Find this block:
```python
                                        # Check for interrupt - stop player but continue download
                                        if interrupted and download_status == "streaming":
                                            download_status = "finishing"
                                            if player and player.stdin:
                                                player.stdin.close()
                                                player = None

                                        # Write to file
                                        mp3_file.write(audio_bytes)
                                        mp3_file.flush()

                                        # Pipe to player (continuous stream)
                                        if not interrupted:
                                            pipe_to_player(audio_bytes)
```

Replace with:
```python
                                        # Check for interrupt - stop player but continue download
                                        if interrupted and download_status == "streaming":
                                            download_status = "finishing"
                                            player.close()

                                        # Write to file
                                        mp3_file.write(audio_bytes)
                                        mp3_file.flush()

                                        # Feed to streaming player
                                        if not interrupted:
                                            if not player_started:
                                                audio_buffer.extend(audio_bytes)
                                                if len(audio_buffer) >= INITIAL_BUFFER_SIZE:
                                                    player.start()
                                                    key_listener.start()
                                                    player.feed(bytes(audio_buffer))
                                                    audio_buffer = bytearray()
                                                    player_started = True
                                            else:
                                                player.feed(audio_bytes)
```

- [ ] **Step 5: Add volume to the status display**

In the `make_status_display()` function, update the playback status lines to include volume. Find (around line 383):

```python
            line1 = f"[cyan]PLAYING[/cyan] {play_file} ({play_track}/{limit_str}) [{pos_mins}:{pos_secs:02d}/{dur_mins}:{dur_secs:02d}]"
```

Replace with:
```python
            vol = player.volume_percent
            line1 = f"[cyan]PLAYING[/cyan] {play_file} ({play_track}/{limit_str}) [{pos_mins}:{pos_secs:02d}/{dur_mins}:{dur_secs:02d}] Vol: {vol}%"
```

Also find (around line 385):
```python
        elif player_started:
            line1 = "[cyan]PLAYING[/cyan]"
```

Replace with:
```python
        elif player_started:
            vol = player.volume_percent
            line1 = f"[cyan]PLAYING[/cyan] Vol: {vol}%"
```

And find the buffering line (around line 377):
```python
        elif not player_started and len(audio_buffer) > 0:
            buf_pct = min(100, int(100 * len(audio_buffer) / INITIAL_BUFFER_SIZE))
            line1 = f"[yellow]BUFFERING[/yellow] {buf_pct}%"
```

This stays as-is (no volume display during buffering since player hasn't started).

- [ ] **Step 6: Replace the end-of-generation player cleanup**

Find the block after the main loop that flushes remaining buffer and waits for player (lines 541-574):

```python
            # Flush any remaining buffer to player
            if audio_buffer and player_started and player and player.stdin:
                try:
                    player.stdin.write(bytes(audio_buffer))
                    player.stdin.flush()
                except BrokenPipeError:
                    pass
            elif audio_buffer and not player_started and not no_play:
                # Never reached buffer threshold, start player with what we have
                try:
                    player = subprocess.Popen(
                        player_cmd,
                        stdin=subprocess.PIPE,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                    )
                    player_start_time = time.time()
                    player_started = True
                    player.stdin.write(bytes(audio_buffer))
                    player.stdin.flush()
                except Exception:
                    pass

            # Close stdin to signal EOF to player
            if player and player.stdin:
                player.stdin.close()
            if player:
                try:
                    # Keep updating display while waiting for playback
                    while player.poll() is None:
                        live.update(make_status_display())
                        time.sleep(0.25)
                except KeyboardInterrupt:
                    player.terminate()
```

Replace with:
```python
            # Flush any remaining buffer to player
            if audio_buffer and not player_started and not no_play:
                player.start()
                key_listener.start()
                player.feed(bytes(audio_buffer))
                player_started = True
            elif audio_buffer and player_started:
                player.feed(bytes(audio_buffer))

            # Close input and wait for playback to finish
            player.close()
            try:
                while player.is_playing:
                    live.update(make_status_display())
                    time.sleep(0.25)
            except KeyboardInterrupt:
                player.terminate()
```

- [ ] **Step 7: Replace the finally block cleanup**

Find the finally block (lines 576-585):

```python
    finally:
        stop_display.set()
        if player:
            if player.stdin:
                try:
                    player.stdin.close()
                except:
                    pass
            player.terminate()
        signal.signal(signal.SIGINT, original_handler)
```

Replace with:
```python
    finally:
        stop_display.set()
        key_listener.stop()
        player.terminate()
        signal.signal(signal.SIGINT, original_handler)
```

- [ ] **Step 8: Test manually**

Run: `cd /Users/spierce/code/wiz-radio && uv run wiz-radio --src prompts/musicbox-piano.md --limit 1`

Verify:
- Audio plays through system speakers (not ffplay/mpv)
- Press up/down arrow keys during playback — volume changes
- Volume percentage shows in the status display
- Ctrl-C gracefully stops playback
- Terminal is restored to normal after exit

- [ ] **Step 9: Commit**

```bash
git add src/wiz_radio/cli.py
git commit -m "feat: integrate streaming player with arrow-key volume control"
```
