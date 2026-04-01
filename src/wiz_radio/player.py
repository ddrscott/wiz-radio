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
        ffmpeg = self._ffmpeg
        stream = self._stream
        if ffmpeg is None or ffmpeg.stdout is None or stream is None:
            return
        try:
            while True:
                data = ffmpeg.stdout.read(self.PCM_CHUNK)
                if not data:
                    break

                samples = np.frombuffer(data, dtype=np.int16).copy()
                vol = self._volume
                if vol < 1.0:
                    samples = (samples * vol).clip(-32768, 32767).astype(np.int16)

                stream.write(samples.tobytes())
        except Exception:
            self._failed = True
        finally:
            if self._stream and self._stream.active:
                self._stream.stop()

    def feed(self, mp3_bytes: bytes):
        """Feed MP3 data into the ffmpeg decoder."""
        ffmpeg = self._ffmpeg
        if self._no_play or self._failed or ffmpeg is None or ffmpeg.stdin is None:
            return
        try:
            ffmpeg.stdin.write(mp3_bytes)
            ffmpeg.stdin.flush()
        except BrokenPipeError:
            self._ffmpeg = None

    def close(self):
        """Close ffmpeg stdin and wait for playback to finish."""
        if self._closed:
            return
        self._closed = True
        ffmpeg = self._ffmpeg
        if ffmpeg and ffmpeg.stdin:
            try:
                ffmpeg.stdin.close()
            except Exception:
                pass
        if self._reader_thread:
            self._reader_thread.join()
        if self._stream:
            self._stream.stop()
            self._stream.close()

    def terminate(self):
        """Kill everything immediately."""
        ffmpeg = self._ffmpeg
        if ffmpeg:
            if ffmpeg.stdin:
                try:
                    ffmpeg.stdin.close()
                except Exception:
                    pass
            ffmpeg.terminate()
        if self._stream:
            try:
                self._stream.abort()
                self._stream.close()
            except Exception:
                pass
