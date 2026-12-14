import re
from copy import deepcopy

from .schemas import GenerationSpec, Literature, Lyrics, LyricsChoices, Music, Plan

EDITABLE = ({f"literary_analysis.{key}" for key in Literature.model_fields}
            | {f"music_plan.{key}" for key in Music.model_fields}
            | {"lyrics_plan.lyrics_mode", "lyrics_plan.additions",
               "generation_spec.audio_duration", "generation_spec.vocal_language"})

REFRAIN_FROM_SECONDS = 120
REFRAIN_DIRECTION = "人声清晰靠前，按词稿逐句演唱，在副歌和尾段复唱标出的歌词。"
_SECTION = re.compile(r"(?im)^\s*(?:\[[^\]\n]+\]|【[^】\n]+】|(?:主歌|副歌|尾声|桥段|verse|chorus|bridge|outro)\s*\d*\s*[:：])")
SING_ONCE = re.compile(r"只(?:演唱|唱)[一1](?:遍|次)|(?:不再|不要|不用|不必|不)(?:复唱|重唱|重复(?:演唱|唱|歌词|副歌|(?=[\s，。；,;]|$)))"
                       r"|按原词唱一遍|sing (?:it )?(?:only )?once|no repeats?", re.I)


def refrain_lyrics(lyrics, vocal_style, direction):
    """Arrange the approved words, retaining their first occurrence in manuscript order."""
    if (_SECTION.search(lyrics) or SING_ONCE.search(vocal_style + "\n" + direction)
            or re.search(r"纯(?:器乐|音乐|伴奏)|无人声|无主唱|\binstrumental\b", vocal_style, re.I)):
        return None
    # Split at natural phrase endings. Keep punctuation with the words it belongs to.
    lines = [line.strip() for line in re.split(r"\n+|(?<=[，。！？；])[ \t]*(?=[^\s，。！？；”’」』])|(?<=[.!?;])\s+", lyrics)
             if line.strip()]
    if not lines:
        return None
    pairs = list(zip(lines, lines[1:]))
    if len(set(pairs)) != len(pairs):
        return None  # The writer already repeated a passage.
    if len(lines) <= 4:
        verse = "\n".join(lines)
        score = f"[Verse]\n{verse}\n\n[Chorus]\n{verse}\n\n[Final Chorus]\n{verse}"
    else:
        middle = (len(lines) + 1) // 2
        first, second, hook = "\n".join(lines[:middle]), "\n".join(lines[middle:]), "\n".join(lines[:2])
        score = f"[Verse 1]\n{first}\n\n[Chorus]\n{hook}\n\n[Verse 2]\n{second}\n\n[Final Chorus]\n{hook}"
    return score if len(score) <= 6000 else None


def value_at(plan, path):
    section, field = path.split(".")
    return plan[section][field]


_TRACK_DURATION = re.compile(
    r"(?P<label>(?:(?:音轨|音频|歌曲|乐曲|全曲|整曲)(?:的)?(?:总)?(?:时长|长度)|全曲|整曲|整首歌曲?|(?<!\w)总时长)"
    r"\s*(?:控制在|限制在|保持在|设定为|设为|约为|为|长|[:：])?\s*(?:约)?\s*"
    r"|\b(?:(?:track|song|audio|overall|total)\s+(?:length|duration))\s*(?:is\s+|of\s+|[:=]\s*)?(?:about\s+)?)"
    r"(?P<number>[0-9]+(?:\.[0-9]+)?)\s*(?P<unit>分钟|秒钟?|minutes?\b|mins?\b|seconds?\b|secs?\b|s\b)", re.I
)


def align_track_duration(text, seconds):
    """Align explicit whole-track timing with the duration control. Keep section timings intact."""
    def aligned(match):
        unit = match["unit"].lower()
        multiplier = 60 if unit == "分钟" or unit.startswith("min") else 1
        if float(match["number"]) * multiplier == seconds:
            return match[0]
        replacement = f"{seconds}秒" if unit in ("秒", "秒钟", "分钟") else f"{seconds} seconds"
        return match["label"] + replacement

    return _TRACK_DURATION.sub(aligned, text)


def caption(music, requirements, duration):
    parts = [music.genre, music.style_description, music.mood, "、".join(music.instruments),
             music.vocal_style, music.melody_direction, music.rhythm_description, music.dynamics,
             " → ".join(music.song_structure), "；".join(music.emotion_mapping), music.production_notes]
    if requirements.must_keep:
        parts.append("保留 " + "、".join(requirements.must_keep))
    if requirements.must_avoid:
        parts.append("避免 " + "、".join(requirements.must_avoid))
    text = "。".join(dict.fromkeys(x.strip(" 。") for x in parts if x.strip(" 。")))
    result = align_track_duration(text, duration)
    if len(result) > 2400:
        raise ValueError("音乐描述超过 2400 字，请精简风格、段落或编曲说明")
    return result


def compile_plan(plan):
    """Convert a validated, confirmed snapshot into the official release_task contract."""
    spec, music = plan.generation_spec, plan.music_plan
    payload = {**spec.provider_parameters, "prompt": spec.caption, "lyrics": spec.lyrics,
               "vocal_language": spec.vocal_language, "audio_duration": spec.audio_duration}
    for key, value in (("bpm", music.bpm), ("key_scale", music.key_scale),
                       ("time_signature", music.time_signature and music.time_signature.split("/")[0])):
        if value is not None:
            payload[key] = value
    return payload


def generation_options(settings):
    return {"model": settings.ace_step_model, "thinking": settings.ace_step_creative,
            "use_cot_caption": False, "use_cot_language": False, "use_format": False,
            "sample_mode": False, "batch_size": 1, "inference_steps": 8, "audio_format": "wav"}


def assemble(source, analysis, music, mode, additions, language, duration, options, locks, origins,
             *, singing_lyrics=None, performance_caption=None, refrain_context=None):
    original = source.poem.original_text
    choices = LyricsChoices(lyrics_mode=mode, additions=additions)
    additions = choices.additions if choices.lyrics_mode == "expand" else []
    singing = singing_lyrics if singing_lyrics is not None else original + ("\n\n" + "\n".join(additions) if additions else "")
    lyrics = Lyrics(lyrics_mode="edited" if singing_lyrics is not None and singing != original else mode,
                    original_text=original, singing_lyrics=singing, additions=additions)
    description = performance_caption if performance_caption is not None else caption(music, source.user_requirements, duration)
    score = None
    if source.user_requirements.auto_refrain and duration >= REFRAIN_FROM_SECONDS:
        style, direction = refrain_context or (music.vocal_style, description)
        score = refrain_lyrics(singing, style, direction)
    if score:
        description = REFRAIN_DIRECTION + "\n" + description.removeprefix(REFRAIN_DIRECTION + "\n")
    spec = GenerationSpec(caption=description, lyrics=score or singing,
                          vocal_language=language, audio_duration=duration, provider_parameters=options)
    return Plan(**source.model_dump(), literary_analysis=analysis, music_plan=music, lyrics_plan=lyrics,
                generation_spec=spec, locked_fields=sorted(set(locks)), field_provenance=origins)


def initial_plan(source, analysis, composition, settings, provider, *, singing_lyrics=None, performance_caption=None):
    req = source.user_requirements
    origins = {path: provider for path in EDITABLE}
    for path in ("lyrics_plan.lyrics_mode", "generation_spec.audio_duration", "generation_spec.vocal_language"):
        origins[path] = "user"
    return assemble(source, analysis, composition.music_plan, req.lyrics_mode, composition.additions,
                    req.vocal_language, req.audio_duration, generation_options(settings), [], origins,
                    singing_lyrics=singing_lyrics, performance_caption=performance_caption)


def change_plan(source, previous, changes, locks, author):
    if set(locks) - EDITABLE:
        raise ValueError("存在无法锁定的字段")
    data = deepcopy(previous)
    skipped = []
    for change in changes:
        if change.path not in EDITABLE:
            raise ValueError("规划包含不可编辑的字段")
        if author != "user" and (change.path in previous["locked_fields"] or change.path == "lyrics_plan.lyrics_mode"):
            skipped.append(change.path)
            continue
        group, field = change.path.split(".")
        if data[group][field] != change.value:
            data[group][field] = change.value
            data["field_provenance"][change.path] = author
    lyric = data["lyrics_plan"]
    if lyric["lyrics_mode"] == "verbatim" and lyric["additions"]:
        if author != "user" or not any(c.path == "lyrics_plan.lyrics_mode" and c.value == "verbatim" for c in changes):
            raise ValueError("原文保留模式不能添加新歌词")
        lyric["additions"] = []
        data["field_provenance"]["lyrics_plan.additions"] = "user"
    spec = data["generation_spec"]
    edited = lyric["lyrics_mode"] == "edited"
    plan = assemble(source, Literature.model_validate(data["literary_analysis"]), Music.model_validate(data["music_plan"]),
                    "verbatim" if edited else lyric["lyrics_mode"], lyric["additions"], spec["vocal_language"], spec["audio_duration"],
                    spec["provider_parameters"], locks, data["field_provenance"],
                    singing_lyrics=lyric["singing_lyrics"] if edited else None)
    return plan, skipped


def differences(before, after):
    return [{"path": path, "before": value_at(before, path), "after": value_at(after, path)}
            for path in sorted(EDITABLE) if value_at(before, path) != value_at(after, path)]

