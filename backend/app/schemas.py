from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

Short = Annotated[str, StringConstraints(max_length=480)]
Text = Annotated[str, StringConstraints(max_length=4000)]
Lines = Annotated[list[Short], Field(max_length=32)]
Mode = Literal["verbatim", "expand"]
Language = Literal["zh", "en", "ja", "ko", "yue"]
Value = str | int | list[str] | None


class Schema(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Poem(Schema):
    title: Annotated[str, StringConstraints(min_length=1, max_length=160)]
    original_text: Annotated[str, StringConstraints(min_length=1, max_length=6000)]
    author: Short = ""
    dynasty: Short = ""
    genre: Short = ""

    @field_validator("title", "original_text")
    @classmethod
    def has_text(cls, value):
        if not value.strip():
            raise ValueError("请填写标题和诗词原文")
        return value


class Requirements(Schema):
    music_style: Short = ""
    mood: Short = ""
    vocal_preference: Short = ""
    instruments: Lines = []
    other_requirements: Text = ""
    must_keep: Lines = []
    must_avoid: Lines = []
    lyrics_mode: Mode = "verbatim"
    vocal_language: Language = "zh"
    audio_duration: int = Field(30, ge=10, le=240)
    auto_refrain: bool = True


class ProjectInput(Schema):
    poem: Poem
    user_requirements: Requirements = Field(default_factory=Requirements)


class Literature(Schema):
    summary: Text
    themes: Lines
    imagery: Lines
    emotion_primary: Short
    emotion_secondary: Lines
    emotion_arc: Lines
    rhetorical_features: Lines
    cultural_context: Lines
    uncertainties: Lines


class Music(Schema):
    genre: Short
    style_description: Text
    mood: Short
    bpm: int | None = Field(ge=30, le=300)
    key_scale: Annotated[str, StringConstraints(pattern=r"^[A-G](#|b)? (Major|Minor)$")] | None
    time_signature: Literal["2/4", "3/4", "4/4", "6/8"] | None
    instruments: Lines
    vocal_style: Short
    melody_direction: Text
    rhythm_description: Short
    dynamics: Short
    song_structure: Lines
    emotion_mapping: Lines
    production_notes: Text


class Composition(Schema):
    music_plan: Music
    additions: Lines


class LyricsChoices(Schema):
    lyrics_mode: Mode
    additions: Lines


class Lyrics(LyricsChoices):
    lyrics_mode: Literal["verbatim", "expand", "edited"]
    original_text: str
    singing_lyrics: str


class GenerationSpec(Schema):
    caption: str
    lyrics: str
    vocal_language: Language
    audio_duration: int = Field(ge=10, le=240)
    provider_parameters: dict


class Plan(ProjectInput):
    schema_version: Literal["1.0"] = "1.0"
    literary_analysis: Literature
    music_plan: Music
    lyrics_plan: Lyrics
    generation_spec: GenerationSpec
    locked_fields: list[str]
    field_provenance: dict[str, str]


class FieldChange(Schema):
    path: Short
    value: Value


class Revision(Schema):
    changes: list[FieldChange] = Field(max_length=40)
    summary: Short
    reason: Text
    unmet: Lines
    conflicts: Lines


class BaseVersion(Schema):
    version_id: str


class Edit(BaseVersion):
    changes: list[FieldChange] = Field(max_length=45)
    locked_fields: list[str] = Field(max_length=45)


class Revise(BaseVersion):
    instruction: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class Restore(BaseVersion):
    target_id: str


class Rating(Schema):
    scores: Annotated[list[Annotated[int, Field(ge=1, le=5)]], Field(min_length=5, max_length=5)]

