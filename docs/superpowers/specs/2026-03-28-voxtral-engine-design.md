# Voxtral TTS Engine Integration

## Summary

Add a `VoxtralEngine` to wiz-radio's TTS abstraction layer. This engine connects to a self-hosted Voxtral TTS server (OpenAI-compatible `/v1/audio/speech` endpoint) that streams raw PCM audio, unlike the existing fal.ai-based engines which return WAV file URLs.

## Configuration

- **Base URL**: `VOXTRAL_BASE_URL` environment variable
- **Default**: `http://localhost:8000/v1`
- No API key required (self-hosted)

## Engine Details

- **Name**: `voxtral`
- **Default voice**: `casual_male`
- **Voice resolution**: pass-through (any string accepted)
- **Voice listing**: dynamic query to the server endpoint
- **Audio format**: s16le PCM at 24kHz mono (written as WAV to output path)

## synthesize() Flow

1. POST `{base_url}/audio/speech` with payload:
   - `model`: `mistralai/Voxtral-4B-TTS-2603`
   - `input`: the text
   - `voice`: resolved voice name
   - `response_format`: `pcm`
   - `stream`: `true`
2. Stream response via httpx, collect all PCM chunks
3. Write WAV header (s16le, 24kHz, mono) + PCM data to `output_path`
4. Return the path

## list_voices() Flow

1. GET `{base_url}/audio/voices` (or equivalent discovery endpoint)
2. Parse response and return voice names
3. On connection failure, return empty list (server may be offline)

## Integration with podcast.py

No changes required. The existing `read_audio_pcm()` function reads the WAV file produced by `synthesize()`. If the podcast needs 48kHz (matching other engines), the ffmpeg normalization path in `read_audio_pcm()` handles upsampling automatically.

## Files Changed

- `src/wiz_radio/tts.py`: Add `VoxtralEngine` class, register in `_ENGINES`
- No changes to `pyproject.toml` (httpx already a dependency)
- No changes to `podcast.py`

## What Stays the Same

- All existing engines untouched
- Podcast pipeline unchanged
- CLI interface unchanged (just `--engine voxtral` becomes available)
