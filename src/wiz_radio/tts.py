"""
Text-to-Speech engine abstraction for wiz-radio.

Supports multiple TTS backends via fal.ai. Each engine defines its own
voices, API parameters, and resolution logic.

Usage:
    from wiz_radio.tts import get_engine, list_engines

    engine = get_engine("inworld")
    engine.synthesize("Hello world", voice="Craig", output_path=Path("out.wav"))
"""
from __future__ import annotations

import os
import struct
from collections.abc import Callable
from pathlib import Path

import httpx
import fal_client


def _download(url: str, output_path: Path) -> Path:
    """Download a file from a URL."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with httpx.stream("GET", url, follow_redirects=True) as r:
        r.raise_for_status()
        with open(output_path, "wb") as f:
            for chunk in r.iter_bytes():
                f.write(chunk)
    return output_path


# ---------------------------------------------------------------------------
# Engine base
# ---------------------------------------------------------------------------

class TTSEngine:
    """Base class for TTS engines."""

    name: str = ""
    description: str = ""
    default_voice: str = ""

    def resolve_voice(self, name: str) -> str:
        """Resolve a shorthand voice name to the format the API expects."""
        return name

    def has_voice(self, name: str) -> bool:
        """Check if this engine recognizes a voice name (exact or shorthand)."""
        resolved = self.resolve_voice(name)
        voices_lower = [v.lower() for v in self.list_voices()]
        return resolved.lower() in voices_lower

    def list_voices(self) -> list[str]:
        """Return all available voices."""
        return []

    def synthesize(
        self,
        text: str,
        voice: str | None = None,
        prompt: str | None = None,
        output_path: Path | None = None,
    ) -> Path:
        """Synthesize text to speech, returning the path to the audio file."""
        raise NotImplementedError


# ---------------------------------------------------------------------------
# Inworld TTS (fal-ai/inworld-tts)
# ---------------------------------------------------------------------------

INWORLD_VOICES = {
    "en": [
        "Loretta", "Darlene", "Marlene", "Hank", "Evelyn", "Celeste", "Pippa",
        "Tessa", "Liam", "Callum", "Hamish", "Abby", "Graham", "Rupert",
        "Mortimer", "Snik", "Anjali", "Saanvi", "Arjun", "Claire", "Oliver",
        "Simon", "Elliot", "James", "Serena", "Gareth", "Vinny", "Lauren",
        "Jessica", "Ethan", "Tyler", "Jason", "Chloe", "Veronica", "Victoria",
        "Miranda", "Sebastian", "Victor", "Malcolm", "Kayla", "Nate", "Jake",
        "Brian", "Amina", "Kelsey", "Derek", "Grant", "Evan", "Alex", "Ashley",
        "Craig", "Deborah", "Dennis", "Edward", "Elizabeth", "Hades", "Julia",
        "Pixie", "Mark", "Olivia", "Priya", "Ronald", "Sarah", "Shaun",
        "Theodore", "Timothy", "Wendy", "Dominus", "Hana", "Clive", "Carter",
        "Blake", "Luna",
    ],
    "zh": ["Yichen", "Xiaoyin", "Xinyi", "Jing"],
    "nl": ["Erik", "Katrien", "Lennart", "Lore"],
    "fr": ["Alain", "Hélène", "Mathieu", "Étienne"],
    "de": ["Johanna", "Josef"],
    "it": ["Gianni", "Orietta"],
    "ja": ["Asuka", "Satoshi"],
    "ko": ["Hyunwoo", "Minji", "Seojun", "Yoona"],
    "pl": ["Szymon", "Wojciech"],
    "pt": ["Heitor", "Maitê"],
    "es": ["Diego", "Lupita", "Miguel", "Rafael"],
    "ru": ["Svetlana", "Elena", "Dmitry", "Nikolai"],
    "hi": ["Riya", "Manoj"],
    "he": ["Yael", "Oren"],
    "ar": ["Nour", "Omar"],
}


class InworldEngine(TTSEngine):
    name = "inworld"
    description = "Inworld TTS 1.5 Max — 121 voices, 15 languages, ~200ms latency"
    default_voice = "Craig (en)"

    def resolve_voice(self, name: str) -> str:
        # Already in "Name (lang)" format
        if "(" in name and ")" in name:
            return name
        # Search by name (case-insensitive)
        for lang, names in INWORLD_VOICES.items():
            for v in names:
                if v.lower() == name.lower():
                    return f"{v} ({lang})"
        # Pass through as-is
        return name

    def list_voices(self) -> list[str]:
        results = []
        for code, names in INWORLD_VOICES.items():
            for name in names:
                results.append(f"{name} ({code})")
        return sorted(results)

    def synthesize(
        self,
        text: str,
        voice: str | None = None,
        prompt: str | None = None,
        output_path: Path | None = None,
    ) -> Path:
        resolved = self.resolve_voice(voice or self.default_voice)
        result = fal_client.run(
            "fal-ai/inworld-tts",
            arguments={
                "text": text,
                "voice": resolved,
                "sample_rate_hertz": 48000,
            },
        )
        out = output_path or Path("/tmp/wiz-tts-output.wav")
        return _download(result["audio"]["url"], out)


# ---------------------------------------------------------------------------
# Qwen3 TTS (fal-ai/qwen-3-tts)
# ---------------------------------------------------------------------------

QWEN_VOICES = ["Vivian", "Serena", "Uncle_Fu", "Dylan", "Eric", "Ryan", "Aiden", "Ono_Anna", "Sohee"]


class QwenEngine(TTSEngine):
    name = "qwen"
    description = "Qwen3 TTS 1.7B — 9 voices, 10 languages, voice design via prompt"
    default_voice = "Vivian"

    def __init__(self, model_size: str = "1.7b"):
        self.model_size = model_size
        self.endpoint = f"fal-ai/qwen-3-tts/text-to-speech/{model_size}"

    def resolve_voice(self, name: str) -> str:
        # Case-insensitive match
        for v in QWEN_VOICES:
            if v.lower() == name.lower():
                return v
        return name

    def list_voices(self) -> list[str]:
        return sorted(QWEN_VOICES)

    def synthesize(
        self,
        text: str,
        voice: str | None = None,
        prompt: str | None = None,
        output_path: Path | None = None,
    ) -> Path:
        resolved = self.resolve_voice(voice or self.default_voice)
        args: dict = {
            "text": text,
            "voice": resolved,
            "language": "Auto",
        }
        if prompt:
            args["prompt"] = prompt
        result = fal_client.run(self.endpoint, arguments=args)
        out = output_path or Path("/tmp/wiz-tts-output.wav")
        return _download(result["audio"]["url"], out)


# ---------------------------------------------------------------------------
# Chatterbox TTS (fal-ai/chatterbox/text-to-speech/turbo)
# ---------------------------------------------------------------------------

CHATTERBOX_VOICES = [
    "aaron", "abigail", "anaya", "andy", "archer", "brian", "chloe",
    "dylan", "emmanuel", "ethan", "evelyn", "gavin", "gordon", "ivan",
    "laura", "lucy", "madison", "marisol", "meera", "walter",
]


class ChatterboxEngine(TTSEngine):
    name = "chatterbox"
    description = "Chatterbox Turbo — 20 voices, paralinguistic tags, $0.025/1K chars"
    default_voice = "gordon"

    def resolve_voice(self, name: str) -> str:
        for v in CHATTERBOX_VOICES:
            if v.lower() == name.lower():
                return v
        return name

    def list_voices(self) -> list[str]:
        return sorted(CHATTERBOX_VOICES)

    def synthesize(
        self,
        text: str,
        voice: str | None = None,
        prompt: str | None = None,
        output_path: Path | None = None,
    ) -> Path:
        resolved = self.resolve_voice(voice or self.default_voice)
        result = fal_client.run(
            "fal-ai/chatterbox/text-to-speech/turbo",
            arguments={
                "text": text,
                "voice": resolved,
            },
        )
        out = output_path or Path("/tmp/wiz-tts-output.wav")
        return _download(result["audio"]["url"], out)


# ---------------------------------------------------------------------------
# Dia TTS (fal-ai/dia-tts)
# ---------------------------------------------------------------------------

class DiaEngine(TTSEngine):
    name = "dia"
    description = "Dia TTS — multi-speaker [S1]/[S2], nonverbals, zero-shot voices, $0.04/1K chars"
    default_voice = "S1"

    def resolve_voice(self, name: str) -> str:
        # Normalize to S1/S2 format
        name_upper = name.upper().strip()
        if name_upper in ("S1", "S2"):
            return name_upper
        return "S1"

    def has_voice(self, name: str) -> bool:
        return name.upper().strip() in ("S1", "S2")

    def list_voices(self) -> list[str]:
        return ["S1", "S2"]

    def synthesize(
        self,
        text: str,
        voice: str | None = None,
        prompt: str | None = None,
        output_path: Path | None = None,
    ) -> Path:
        resolved = self.resolve_voice(voice or self.default_voice)
        # Wrap text in speaker tag if not already tagged
        if not text.strip().startswith("[S"):
            text = f"[{resolved}] {text}"
        result = fal_client.run(
            "fal-ai/dia-tts",
            arguments={"text": text},
        )
        out = output_path or Path("/tmp/wiz-tts-output.wav")
        return _download(result["audio"]["url"], out)


# ---------------------------------------------------------------------------
# Kokoro TTS (fal-ai/kokoro/american-english)
# ---------------------------------------------------------------------------

KOKORO_VOICES = [
    "af_heart", "af_alloy", "af_aoede", "af_bella", "af_jessica",
    "af_kore", "af_nicole", "af_nova", "af_river", "af_sarah", "af_sky",
    "am_adam", "am_echo", "am_eric", "am_fenrir", "am_liam",
    "am_michael", "am_onyx", "am_puck", "am_santa",
]


class KokoroEngine(TTSEngine):
    name = "kokoro"
    description = "Kokoro TTS — 20 voices, $0.02/1K chars, 0.1-5x speed"
    default_voice = "af_heart"

    def __init__(self, speed: float = 1.0):
        self.speed = speed

    def resolve_voice(self, name: str) -> str:
        for v in KOKORO_VOICES:
            if v.lower() == name.lower():
                return v
        return name

    def list_voices(self) -> list[str]:
        return sorted(KOKORO_VOICES)

    def synthesize(
        self,
        text: str,
        voice: str | None = None,
        prompt: str | None = None,
        output_path: Path | None = None,
    ) -> Path:
        resolved = self.resolve_voice(voice or self.default_voice)
        result = fal_client.run(
            "fal-ai/kokoro/american-english",
            arguments={
                "prompt": text,
                "voice": resolved,
                "speed": self.speed,
            },
        )
        out = output_path or Path("/tmp/wiz-tts-output.wav")
        return _download(result["audio"]["url"], out)


# ---------------------------------------------------------------------------
# OpenAI-compatible TTS (self-hosted vLLM, etc.)
# ---------------------------------------------------------------------------


def _build_wav(pcm: bytes, sample_rate: int, channels: int = 1, bits_per_sample: int = 16) -> bytes:
    """Build a complete WAV file from raw PCM data."""
    byte_rate = sample_rate * channels * bits_per_sample // 8
    block_align = channels * bits_per_sample // 8
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF", 36 + len(pcm), b"WAVE",
        b"fmt ", 16, 1, channels, sample_rate, byte_rate, block_align, bits_per_sample,
        b"data", len(pcm),
    )
    return header + pcm


class OpenAITTSEngine(TTSEngine):
    """TTS engine for any OpenAI-compatible /v1/audio/speech endpoint.

    Subclass or instantiate directly with different models, base URLs,
    and sample rates to support new self-hosted TTS servers.
    """

    def __init__(
        self,
        *,
        name: str,
        description: str,
        model: str,
        base_url_env: str,
        base_url_default: str = "http://localhost:8000/v1",
        default_voice: str = "default",
        sample_rate: int = 24000,
    ):
        self.name = name
        self.description = description
        self.model = model
        self.base_url = os.environ.get(base_url_env, base_url_default)
        self.default_voice = default_voice
        self.sample_rate = sample_rate

    def resolve_voice(self, name: str) -> str:
        return name

    def has_voice(self, name: str) -> bool:
        return name.lower() in [v.lower() for v in self.list_voices()]

    def list_voices(self) -> list[str]:
        try:
            resp = httpx.get(f"{self.base_url}/audio/voices", timeout=5.0)
            resp.raise_for_status()
            data = resp.json()
            return sorted(data.get("voices", []))
        except Exception:
            return []

    def synthesize(
        self,
        text: str,
        voice: str | None = None,
        prompt: str | None = None,
        output_path: Path | None = None,
    ) -> Path:
        resolved = voice or self.default_voice
        payload = {
            "input": text,
            "model": self.model,
            "response_format": "pcm",
            "voice": resolved,
            "stream": True,
        }
        pcm = bytearray()
        with httpx.stream("POST", f"{self.base_url}/audio/speech", json=payload, timeout=120.0) as resp:
            resp.raise_for_status()
            for chunk in resp.iter_bytes():
                pcm.extend(chunk)

        out = output_path or Path("/tmp/wiz-tts-output.wav")
        out.parent.mkdir(parents=True, exist_ok=True)
        with open(out, "wb") as f:
            f.write(_build_wav(bytes(pcm), self.sample_rate))
        return out


def _voxtral() -> OpenAITTSEngine:
    return OpenAITTSEngine(
        name="voxtral",
        description="Voxtral 4B — self-hosted, streaming PCM, OpenAI-compatible",
        model="mistralai/Voxtral-4B-TTS-2603",
        base_url_env="VOXTRAL_BASE_URL",
        base_url_default="http://localhost:8000/v1",
        default_voice="casual_male",
        sample_rate=24000,
    )


# ---------------------------------------------------------------------------
# Registry
# ---------------------------------------------------------------------------

_ENGINES: dict[str, Callable[[], TTSEngine]] = {
    "chatterbox": ChatterboxEngine,
    "dia": DiaEngine,
    "inworld": InworldEngine,
    "kokoro": KokoroEngine,
    "qwen": QwenEngine,
    "voxtral": _voxtral,
}


def get_engine(name: str = "inworld") -> TTSEngine:
    """Get a TTS engine by name."""
    factory = _ENGINES.get(name)
    if factory is None:
        available = ", ".join(_ENGINES.keys())
        raise ValueError(f"Unknown TTS engine: {name}. Available: {available}")
    return factory()


def list_engines() -> list[str]:
    """List available engine names."""
    return sorted(_ENGINES.keys())


# ---------------------------------------------------------------------------
# Convenience shims (backward-compatible)
# ---------------------------------------------------------------------------

_default_engine = InworldEngine()


def resolve_voice(name: str) -> str:
    return _default_engine.resolve_voice(name)


def list_voices(lang: str | None = None) -> list[str]:
    results = []
    for code, names in INWORLD_VOICES.items():
        if lang and code != lang:
            continue
        for name in names:
            results.append(f"{name} ({code})")
    return sorted(results)


def synthesize(
    text: str,
    voice: str = "Craig (en)",
    sample_rate: int = 48000,
    output_path: Path | None = None,
) -> Path:
    return _default_engine.synthesize(text=text, voice=voice, output_path=output_path)
