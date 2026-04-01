# Musicbox Clash Pack Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create 5 new music box station prompts that pair delicate music box melodies with aggressively contrasting genres and intelligible English vocals.

**Architecture:** Each station is a single markdown file in `prompts/` containing a descriptive paragraph prompt (matching the style of `prompts/musicbox-blaster.md`) plus a track duration footer. No code changes needed — just prompt files.

**Tech Stack:** Markdown prompt files for music generation

**Spec:** `docs/superpowers/specs/2026-04-01-musicbox-clash-pack-design.md`

---

### Task 1: Create `musicbox-trap` prompt

**Files:**
- Create: `prompts/musicbox-trap.md`

**Style reference:** `prompts/musicbox-blaster.md` — single dense paragraph of production direction, specific BPMs, clear transition mechanics, track duration at the end.

- [ ] **Step 1: Write the prompt file**

Write `prompts/musicbox-trap.md` with the following content — a single dense paragraph followed by a track duration line:

The prompt must cover:
- **Opening:** Music box alone, playing a catchy melodic hook in a minor key, high register, crystalline single notes with natural decay and gentle reverb. ~70 BPM. Intimate, hypnotic.
- **Transition:** After ~30 seconds, an 808 kick drops in with massive sub-bass that rattles underneath the music box. The music box does not stop — it keeps tinkling as if nothing happened.
- **Full drop:** Triplet hi-hats layer in, snare rolls punctuate, tempo locks at 140 BPM. A rapper delivers confident verses over the music box melody as if it's the most natural beat in the world. Lyrics in clear English — cocky, playful, braggadocious. Ad-libs ("yeah," "uh," "let's go") land between music box notes. The music box melody IS the hook.
- **Breakdown:** Strip back to solo music box with light 808 pulse before the next verse drops harder.
- **Cycle:** Repeats with variations — different flow patterns, occasional double-time bars, the music box shifts octaves.
- **Vocals:** Rapped verses with ad-libs, intelligible English, no mumble rap — every word lands.
- **Footer:** `5 minute track`

- [ ] **Step 2: Commit**

```bash
git add prompts/musicbox-trap.md
git commit -m "feat: add musicbox-trap station prompt"
```

---

### Task 2: Create `musicbox-rave` prompt

**Files:**
- Create: `prompts/musicbox-rave.md`

- [ ] **Step 1: Write the prompt file**

Write `prompts/musicbox-rave.md` — single dense paragraph plus duration footer.

The prompt must cover:
- **Opening:** Music box plays a delicate ascending melody in a major key, ~75 BPM, ethereal and shimmering. Sounds like a fairy is about to appear. Soft reverb, wide stereo, each note sparkling.
- **Buildup:** Music box notes increase in density and tempo over 30 seconds. A rising white noise sweep and snare roll build tension. The music box melody accelerates, notes stacking closer together.
- **Drop:** Massive hardstyle kick drops at 160 BPM. The music box melody gets pitch-shifted and distorted into the lead synth of the drop. Gabber-style bass drum pounds relentlessly. Distorted synth stabs hit on the offbeat. A rave MC shouts hype phrases in English — "let's go," "hands up," "are you ready" — with heavy reverb and delay. The original clean music box is still audible underneath, patiently plinking its melody through the wall of sound.
- **Breakdown:** Everything cuts except the music box, which continues its fairy-like melody as if nothing happened. Light pads swell underneath. Then the buildup begins again.
- **Cycle:** Each drop variation gets more intense — harder kicks, more distorted synths, the MC gets more hyped. The music box never changes — it stays innocent throughout.
- **Footer:** `5 minute track`

- [ ] **Step 2: Commit**

```bash
git add prompts/musicbox-rave.md
git commit -m "feat: add musicbox-rave station prompt"
```

---

### Task 3: Create `musicbox-grunge` prompt

**Files:**
- Create: `prompts/musicbox-grunge.md`

- [ ] **Step 1: Write the prompt file**

Write `prompts/musicbox-grunge.md` — single dense paragraph plus duration footer.

The prompt must cover:
- **Opening:** Lonely music box playing in what sounds like an empty room. Simple minor key melody, ~80 BPM, slight room reverb as if recorded on a handheld mic. Melancholic, sparse, each note decaying into silence.
- **Verse entry:** A fuzzy, detuned electric guitar fades in underneath — barely there at first, just warm hum and feedback. Vocals enter raw and mumbled, singing in English with a low-energy, apathetic delivery. Lyrics are angsty and introspective. The music box continues its melody as the rhythmic anchor.
- **Chorus eruption:** Distorted power chords slam in, drums crash, vocals shift to a screamed/belted delivery — passionate, desperate. The music box keeps winding through the wall of fuzz, its delicate notes somehow cutting through the distortion. Quiet-loud-quiet dynamics like Pixies/Nirvana.
- **Breakdown:** Guitars cut abruptly. Solo music box returns, maybe with a single clean guitar note ringing out. The singer mumbles the next verse almost spoken-word quiet.
- **Cycle:** Each chorus hits harder, each verse gets quieter. The contrast widens. The music box is the only constant — never changing volume, never changing tempo, stubbornly gentle.
- **Footer:** `5 minute track`

- [ ] **Step 2: Commit**

```bash
git add prompts/musicbox-grunge.md
git commit -m "feat: add musicbox-grunge station prompt"
```

---

### Task 4: Create `musicbox-opera` prompt

**Files:**
- Create: `prompts/musicbox-opera.md`

- [ ] **Step 1: Write the prompt file**

Write `prompts/musicbox-opera.md` — single dense paragraph plus duration footer.

The prompt must cover:
- **Opening:** Music box plays a simple nursery-style melody alone, ~60 BPM, high register, gentle and unassuming. The kind of tune a child's jewelry box plays. Clean, dry, intimate.
- **Vocal entry:** An operatic voice enters — soprano or baritone, powerful vibrato — and sings THE SAME melody the music box is playing, but reimagined as grand tragedy. In English. Every note drips with dramatic emotion as if this nursery tune is the most devastating aria ever composed. The music box keeps plinking its simple version alongside.
- **Orchestral swell:** Timpani rolls build underneath. Brass fanfares punctuate dramatic pauses. Sweeping strings add lush countermelody. The full orchestral bombast swells around the tiny music box, which stubbornly continues at its original volume and tempo, completely unfazed.
- **Climax:** The operatic voice hits a sustained high note with full orchestra — cymbals crash, horns blare, strings tremble. The music box plinks through it all like a music box sitting on the conductor's podium during the finale of a Wagner opera.
- **Resolution:** Orchestra and voice pull back. The music box is left alone again, playing its simple tune as if the entire dramatic episode never happened. Then the voice re-enters for the next cycle, finding new emotional depths in the same nursery melody.
- **Footer:** `5 minute track`

- [ ] **Step 2: Commit**

```bash
git add prompts/musicbox-opera.md
git commit -m "feat: add musicbox-opera station prompt"
```

---

### Task 5: Create `musicbox-reggaeton` prompt

**Files:**
- Create: `prompts/musicbox-reggaeton.md`

- [ ] **Step 1: Write the prompt file**

Write `prompts/musicbox-reggaeton.md` — single dense paragraph plus duration footer.

The prompt must cover:
- **Opening:** Music box plays a delicate, slightly syncopated melody, ~95 BPM, sweet and innocent. High register, gentle decay, light reverb.
- **Dembow entry:** The classic dembow rhythm drops in — boom-ch-boom-chick pattern with deep bass. The music box melody becomes the main melodic hook of what is now unmistakably a reggaeton track. The daintiest instrument in the world is driving a club banger.
- **Vocals:** A smooth vocalist enters singing in English — confident, melodic, with the rhythmic flow of reggaeton. Verses ride the dembow rhythm with the music box tinkling the hook between vocal phrases. Bilingual ad-libs ("dale," "mami," "fuego") punctuate naturally but all verses are in clear English.
- **Buildup:** Latin percussion layers in — congas, timbales, shakers. The beat intensifies but the music box stays delicate and crystalline, the eye of the storm.
- **Breakdown:** Everything drops except the music box and a light percussion loop. The vocalist ad-libs softly over the music box before the dembow kicks back in for the next chorus.
- **Cycle:** Each cycle adds more percussion layers and vocal energy while the music box remains unchanged — sweet, simple, oblivious to the party it started.
- **Footer:** `5 minute track`

- [ ] **Step 2: Commit**

```bash
git add prompts/musicbox-reggaeton.md
git commit -m "feat: add musicbox-reggaeton station prompt"
```
