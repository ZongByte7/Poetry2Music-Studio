import re
from typing import Annotated, Literal

from pydantic import Field, StringConstraints, field_validator

from .schemas import Language, Lines, Poem, Schema, Short, Text

Manuscript = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=6000)]


class Inspiration(Schema):
    text: Manuscript
    poem_id: str | None = None


class ProducerReply(Schema):
    reply: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2500)]
    readyToPlan: bool

    @field_validator("reply")
    @classmethod
    def prose_only(cls, value):
        fields = re.findall(r"^\s*(?:[-*]\s*)?(?:seed|steps|bpm|风格|配器|时长|情绪|演唱方式|随机种子|推理步数)\s*[:：]",
                            value, re.I | re.M)
        if len(fields) > 1 or re.search(r'```|[{}]|^\s*\[|^\s*\|.+\|', value, re.M):
            raise ValueError("制作人回复应使用自然语言")
        return value


class PlanParams(Schema):
    poem: Poem
    lyrics: Manuscript
    auto_refrain: bool = True
    music_style: Short
    vocal_style: Short
    mood: Short
    instruments: Lines
    bpm: int | None = Field(default=None, ge=30, le=300)
    vocal_language: Language
    audio_duration: int = Field(ge=10, le=240)
    seed: int | None = Field(ge=0, le=2147483647)
    steps: int = Field(ge=1, le=100)


class Arrangement(PlanParams):
    notes: Text


class PlanCardData(Schema):
    params: PlanParams
    prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]

    def arrangement(self):
        return Arrangement(**self.params.model_dump(), notes=self.prompt)


class RecordedParams(Schema):
    instruments: Lines | None = None
    bpm: int | None = Field(default=None, ge=30, le=300)
    audio_duration: int | None = Field(default=None, ge=10, le=240)
    vocal_style: Short | None = None
    music_style: Short | None = None
    mood: Short | None = None
    vocal_language: Language | None = None


class DiscussionReply(ProducerReply):
    params: RecordedParams
    prompt: Text


class DeliveryCard(Schema):
    type: Literal["result_card"]
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=240)]


class NewSession(Inspiration):
    mode: Literal["live", "demo"]


class SessionCommand(Schema):
    session_id: str
    revision: int = Field(ge=0)


class ChatCommand(SessionCommand):
    action: Literal["reply", "preview", "adjust"] = "reply"
    message: Manuscript | None = None
    from_job: str | None = None
    plan: PlanCardData | None = None


class EditCard(SessionCommand):
    card_id: str
    plan: PlanCardData


class GenerateCommand(SessionCommand):
    plan: PlanCardData | None = None
    from_job: str | None = None


class DraftChange(Schema):
    revision: int = Field(ge=0)
    arrangement: Arrangement | None = None


class Turn(DraftChange):
    message: Manuscript | None = None


class MakeTake(DraftChange):
    arrangement: Arrangement
    reroll_from: str | None = None
