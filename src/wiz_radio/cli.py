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

console = Console(stderr=True)

# Global flag for interrupt handling
interrupted = False

API_URL = "https://api.minimax.io/v1/music_generation"

DEFAULT_PROMPT = """\
[Instrumental Only. No Vocals]
A calming soundscape designed to help you drift into deep sleep.
Near silence with minimal sounds, white noise, and subtle textures.
[/Instrumental only. No vocals]
Duration: 4:00
"""

DEFAULT_LYRICS = """[Intro]
... ... ... ...
... ... ... ...

[Verse]
... ... ... ...
... ... ... ...
... ... ... ...
... ... ... ...

[Chorus]
... ... ... ...
... ... ... ...
... ... ... ...
... ... ... ...

[Verse]
... ... ... ...
... ... ... ...
... ... ... ...
... ... ... ...

[Chorus]
... ... ... ...
... ... ... ...
... ... ... ...
... ... ... ...

[Verse]
... ... ... ...
... ... ... ...
... ... ... ...
... ... ... ...

[Chorus]
... ... ... ...
... ... ... ...
... ... ... ...
... ... ... ...

[Verse]
... ... ... ...
... ... ... ...
... ... ... ...
... ... ... ...

[Chorus]
... ... ... ...
... ... ... ...
... ... ... ...
... ... ... ...

[Verse]
... ... ... ...
... ... ... ...
... ... ... ...
... ... ... ...

[Chorus]
... ... ... ...
... ... ... ...
... ... ... ...
... ... ... ...

[Bridge]
... ... ... ...
... ... ... ...
... ... ... ...
... ... ... ...

[Chorus]
... ... ... ...
... ... ... ...
... ... ... ...
... ... ... ...

[Outro]
... ... ... ...
... ... ... ...
"""


def estimate_duration(size_bytes: int, bitrate: int = 256000) -> float:
    """Estimate audio duration from file size and bitrate."""
    return (size_bytes * 8) / bitrate


@click.command()
@click.option('--src', '-s', type=click.Path(exists=True), help='Source file with music prompt and lyrics separated by ---')
@click.option('--music', '-m', default=None, help='Music style/mood description')
@click.option('--lyrics', '-l', default=None, help='Lyrics with section tags')
@click.option('--dst', '-d', default='.radio', type=click.Path(), help='Output directory')
@click.option('--no-play', is_flag=True, help='Save only, do not play')
@click.option('--limit', '-n', type=int, default=None, help='Number of tracks to generate (omit for infinite)')
def main(src: str | None, music: str | None, lyrics: str | None, dst: str, no_play: bool, limit: int | None):
    """Generate and stream music from MiniMax API.

    Use --src to provide a markdown file with music prompt and lyrics:

    \b
        # Music description here
        Upbeat electronic dance music...

        ---

        [Verse 1]
        Lyrics go here...

    Use --limit to generate a specific number of tracks, or omit for infinite loop.
    """
    global interrupted

    # Parse source file if provided
    src_name = None
    if src:
        src_path = Path(src)
        src_name = src_path.stem  # filename without extension

        with open(src, 'r') as f:
            content = f.read()

        if '---' in content:
            parts = content.split('---', 1)
            music = parts[0].strip()
            lyrics = parts[1].strip()
        else:
            # No separator, treat entire file as music prompt
            music = content.strip()
            lyrics = DEFAULT_LYRICS

    # Fall back to defaults
    if music is None:
        music = DEFAULT_PROMPT
    if lyrics is None:
        lyrics = DEFAULT_LYRICS

    api_key = os.environ.get("MINIMAX_API_KEY")
    if not api_key:
        console.print("[red]Error:[/red] MINIMAX_API_KEY environment variable not set")
        sys.exit(1)

    # Setup base output directory
    dst_path = Path(dst)
    if src_name:
        dst_path = dst_path / src_name

    # Streaming player with volume control
    player = StreamingPlayer(no_play=no_play)
    key_listener = KeyListener(on_up=player.volume_up, on_down=player.volume_down)

    headers = {"Authorization": f"Bearer {api_key}"}

    # Build payload (same for all tracks)
    payload = {
        "model": "music-2.0",
        "prompt": music,
        "lyrics": lyrics,
        "stream": True,
        "output_format": "hex",
        "audio_setting": {
            "sample_rate": 44100,
            "bitrate": 256000,
            "format": "mp3"
        },
    }

    # Handle Ctrl-C gracefully
    def handle_interrupt(signum, frame):
        global interrupted
        interrupted = True

    original_handler = signal.signal(signal.SIGINT, handle_interrupt)

    # Download state
    download_track_num = 0  # Current track being downloaded (1-indexed when active)
    download_bytes = 0  # Bytes downloaded for current track
    download_status = "waiting"  # waiting, streaming, complete, interrupted
    track_start_time = None  # When current track download started

    # Playback state
    completed_tracks = []  # List of (track_num, size_bytes, duration_secs)
    player_start_time = None  # When player started
    total_bytes_piped = 0  # Total bytes sent to player

    # Buffer state - accumulate data before starting player
    INITIAL_BUFFER_SIZE = 64 * 1024  # 64KB = ~2 seconds at 256kbps
    audio_buffer = bytearray()  # Buffer for initial data
    player_started = False

    # File state
    mp3_file = None
    mp3_path = None

    def create_output_files():
        """Create output files on first successful chunk."""
        nonlocal mp3_path, mp3_file

        dst_path.mkdir(parents=True, exist_ok=True)

        if src_name:
            # Find next track number
            existing = list(dst_path.glob("track_*.mp3"))
            next_num = len(existing) + 1
            track_name = f"track_{next_num:03d}"
            json_path = dst_path / f"{track_name}.json"
            mp3_path = dst_path / f"{track_name}.mp3"
            file_id = track_name
        else:
            # Use UUID7 naming
            gen_id = uuid7str()
            json_path = dst_path / f"{gen_id}.json"
            mp3_path = dst_path / f"{gen_id}.mp3"
            file_id = gen_id

        # Save parameters
        params = {
            "id": file_id,
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "prompt": music,
            "lyrics": lyrics,
            "model": payload["model"],
            "audio_setting": payload["audio_setting"],
        }
        with open(json_path, "w") as f:
            json.dump(params, f, indent=2)

        # Open MP3 file for writing
        mp3_file = open(mp3_path, "wb")
        return mp3_file

    def get_playback_info():
        """Determine which track is playing and position within it."""
        if player_start_time is None or not completed_tracks:
            return None, 0, 0

        elapsed = time.time() - player_start_time
        cumulative = 0

        for track_num, size_bytes, duration in completed_tracks:
            if elapsed < cumulative + duration:
                # Currently playing this track
                position = elapsed - cumulative
                return track_num, position, duration
            cumulative += duration

        # Past all completed tracks - either playing current download or finished
        if download_status == "streaming" and download_bytes > 0:
            # Might be playing the currently downloading track
            position = elapsed - cumulative
            est_duration = estimate_duration(download_bytes)
            if position < est_duration:
                return download_track_num, position, est_duration

        # Playback caught up or finished
        return None, 0, 0

    def get_track_filename(track_num: int) -> str:
        """Get the filename for a given track number."""
        if src_name:
            return f"track_{track_num:03d}.mp3"
        # For UUID-based, we'd need to track them - just use track number
        return f"track_{track_num}.mp3"

    def make_status_display() -> str:
        """Create a compact 2-line radio display."""
        # Get playback info
        play_track, play_pos, play_dur = get_playback_info()

        # Track limit string
        limit_str = str(limit) if limit is not None else "∞"

        # Line 1: Playback status
        if no_play:
            line1 = "[dim]PLAYBACK DISABLED[/dim]"
        elif not player_started and len(audio_buffer) > 0:
            buf_pct = min(100, int(100 * len(audio_buffer) / INITIAL_BUFFER_SIZE))
            line1 = f"[yellow]BUFFERING[/yellow] {buf_pct}%"
        elif play_track is not None:
            pos_mins, pos_secs = divmod(int(play_pos), 60)
            dur_mins, dur_secs = divmod(int(play_dur), 60)
            play_file = get_track_filename(play_track)
            vol = player.volume_percent
            line1 = f"[cyan]PLAYING[/cyan] {play_file} ({play_track}/{limit_str}) [{pos_mins}:{pos_secs:02d}/{dur_mins}:{dur_secs:02d}] Vol: {vol}%"
        elif player_started:
            vol = player.volume_percent
            line1 = f"[cyan]PLAYING[/cyan] Vol: {vol}%"
        else:
            line1 = "[dim]WAITING[/dim]"

        # Line 2: Download status
        if download_status == "waiting":
            next_track = download_track_num + 1
            next_file = get_track_filename(next_track)
            line2 = f"[yellow]WAITING[/yellow] {next_file} ({next_track}/{limit_str})"
        elif download_status == "streaming":
            dl_file = get_track_filename(download_track_num)
            # Calculate speed
            elapsed = time.time() - track_start_time if track_start_time else 0
            if elapsed > 0:
                speed_kbps = (download_bytes / 1024) / elapsed
                speed_str = f"{speed_kbps:.0f} KB/s"
            else:
                speed_str = "-- KB/s"
            size_str = f"{download_bytes / (1024 * 1024):.1f} MB" if download_bytes >= 1024 * 1024 else f"{download_bytes / 1024:.0f} KB"
            line2 = f"[green]DOWNLOADING[/green] {dl_file} ({download_track_num}/{limit_str}) {speed_str} ({size_str})"
        elif download_status == "complete":
            line2 = f"[green]COMPLETE[/green] {len(completed_tracks)}/{limit_str} tracks"
        elif download_status == "interrupted":
            line2 = f"[yellow]INTERRUPTED[/yellow] {len(completed_tracks)} tracks saved"
        else:
            line2 = "..."

        return f"{line1}\n{line2}"

    # Background thread to update display
    stop_display = threading.Event()
    live_display = None

    def update_display_loop():
        while not stop_display.is_set():
            if live_display:
                live_display.update(make_status_display())
            stop_display.wait(0.5)

    display_thread = threading.Thread(target=update_display_loop, daemon=True)
    display_thread.start()

    try:
        with Live(make_status_display(), console=console, refresh_per_second=4) as live:
            live_display = live

            # Main generation loop - no waiting between tracks!
            while not interrupted and (limit is None or download_track_num < limit):
                # Reset per-track state
                download_track_num += 1
                download_bytes = 0
                download_status = "waiting"
                track_start_time = time.time()
                mp3_file = None
                mp3_path = None

                live.update(make_status_display())

                try:
                    with requests.post(API_URL, headers=headers, json=payload, stream=True) as response:
                        response.raise_for_status()

                        for line in response.iter_lines():
                            if not line:
                                continue

                            line_text = line.decode("utf-8")

                            # Handle SSE format (data: prefix)
                            if line_text.startswith("data:"):
                                line_text = line_text[5:].strip()

                            if not line_text or line_text == "[DONE]":
                                continue

                            try:
                                chunk_data = json.loads(line_text)

                                # Check for API errors
                                if "base_resp" in chunk_data:
                                    resp = chunk_data["base_resp"]
                                    if resp.get("status_code") != 0 and resp.get("status_msg"):
                                        raise Exception(f"API error: {resp['status_msg']}")

                                if "data" in chunk_data and chunk_data["data"] and "audio" in chunk_data["data"]:
                                    audio_hex = chunk_data["data"]["audio"]
                                    if audio_hex:
                                        audio_bytes = bytes.fromhex(audio_hex)
                                        download_bytes += len(audio_bytes)

                                        # First chunk - create output files
                                        if download_status == "waiting":
                                            download_status = "streaming"
                                            mp3_file = create_output_files()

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

                                        # Update live display
                                        live.update(make_status_display())

                            except json.JSONDecodeError:
                                continue

                    # Close the MP3 file
                    if mp3_file:
                        mp3_file.close()

                    # Track complete
                    if not interrupted:
                        duration = estimate_duration(download_bytes)
                        completed_tracks.append((download_track_num, download_bytes, duration))

                    live.update(make_status_display())

                    # Wait if we're more than 1 track ahead of playback
                    if not interrupted and not no_play and player_started:
                        while not interrupted:
                            play_track, _, _ = get_playback_info()
                            if play_track is None:
                                # Playback finished or not tracking
                                break
                            if download_track_num <= play_track + 1:
                                # We're at most 1 ahead, continue downloading
                                break
                            # We're too far ahead, wait
                            download_status = "waiting"
                            live.update(make_status_display())
                            time.sleep(0.5)

                except Exception as e:
                    console.print(f"\n[red]Error:[/red] {e}")
                    if mp3_file:
                        mp3_file.close()
                    # Continue to next track unless interrupted
                    if interrupted:
                        break
                    # Brief pause before retry
                    time.sleep(2)

            # All tracks generated
            download_status = "interrupted" if interrupted else "complete"
            live.update(make_status_display())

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

    finally:
        stop_display.set()
        key_listener.stop()
        player.terminate()
        signal.signal(signal.SIGINT, original_handler)


if __name__ == "__main__":
    main()
