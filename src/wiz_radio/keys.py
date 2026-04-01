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
