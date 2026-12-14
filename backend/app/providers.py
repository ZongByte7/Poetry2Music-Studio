import json
import re
import time
from pathlib import Path
from typing import Protocol

import httpx
from pydantic import ValidationError

from .plans import EDITABLE, SING_ONCE
from .readings import READINGS
from .schemas import Composition, FieldChange, Literature, Music, Revision
from .studio_schemas import Arrangement, DeliveryCard, DiscussionReply, ProducerReply, RecordedParams

PROMPTS = Path(__file__).parent / "prompts"


class ServiceError(Exception):
    pass


class Planner(Protocol):
    name: str

    def initial(self, source): ...
    def revise(self, source, current, instruction): ...
    def converse(self, context): ...
    def summarize(self, context): ...


class ChatPlanner:
    def __init__(self, settings, transport=None):
        self.config = settings
        self.transport = transport
        self.name = settings.llm_model or "未配置模型"

    def request(self, prompt, context, schema, *, timeout=None, max_retries=None):
        c = self.config
        if not c.llm_base_url or not c.llm_model:
            raise ServiceError("请在 .env 填写 LLM_BASE_URL 和 LLM_MODEL，然后重启工作室。")
        definition = schema.model_json_schema()
        system = "\n".join((PROMPTS / f"{f}.md").read_text("utf-8") for f in ("system_rules", prompt))
        body = {"model": c.llm_model, "messages": [
            {"role": "system", "content": system + "\nJSON Schema:\n" + json.dumps(definition, ensure_ascii=False)},
            {"role": "user", "content": json.dumps(context, ensure_ascii=False)}]}
        if c.llm_json_mode == "json_schema":
            body["response_format"] = {"type": "json_schema", "json_schema": {
                "name": schema.__name__, "strict": True, "schema": definition}}
        elif c.llm_json_mode == "json_object":
            body["response_format"] = {"type": "json_object"}
        url = c.llm_base_url.rstrip("/") + "/chat/completions"
        headers = {"Authorization": "Bearer " + c.llm_api_key.get_secret_value()}
        retries = 0
        limit = c.llm_max_retries if max_retries is None else max_retries
        with httpx.Client(timeout=timeout or c.llm_timeout, transport=self.transport, trust_env=False) as client:
            while True:
                try:
                    response = client.post(url, headers=headers, json=body)
                    if response.status_code in (400, 422) and "response_format" in body and any(
                        word in response.text.lower() for word in ("response_format", "json_schema", "json schema")
                    ):
                        del body["response_format"]
                        continue
                    response.raise_for_status()
                    content = response.json()["choices"][0]["message"]["content"].strip()
                    if content.startswith("```") and content.endswith("```"):
                        content = re.sub(r"^```(?:json)?\s*|\s*```$", "", content, flags=re.I)
                    return schema.model_validate_json(content)
                except httpx.HTTPStatusError as error:
                    code = error.response.status_code
                    if code not in (408, 429, 500, 502, 503, 504) or retries >= limit:
                        raise ServiceError(f"文学模型返回 HTTP {code}，请检查配置或稍后重试。") from None
                except httpx.RequestError:
                    if retries >= limit:
                        raise ServiceError("文学模型连接失败或超时，请检查后端服务地址。") from None
                except (ValueError, KeyError, IndexError, AttributeError, TypeError, ValidationError):
                    raise ServiceError("文学模型的输出不符合规划格式，已保留原有资料。") from None
                retries += 1
                time.sleep(min(2, retries * 0.4))

    def initial(self, source):
        context = source.model_dump()
        analysis = self.request("poetry_analysis", context, Literature)
        comp = self.request("music_planning", {**context, "literary_analysis": analysis.model_dump()}, Composition)
        return analysis, comp

    def revise(self, source, current, instruction):
        return self.request("plan_revision", {**source.model_dump(), "current": current,
                            "instruction": instruction, "editable": sorted(EDITABLE)}, Revision)

    def converse(self, context):
        return self.request("producer_chat", context, ProducerReply)

    def discuss(self, context):
        return self.request("discussion", context, DiscussionReply)

    def deliver(self, context):
        return self.request("delivery", context, DeliveryCard, timeout=min(8, self.config.llm_timeout), max_retries=0)

    def available(self):
        c = self.config
        if not c.llm_base_url or not c.llm_model or c.mock_llm:
            return False
        headers = {"Authorization": "Bearer " + c.llm_api_key.get_secret_value()}
        with httpx.Client(timeout=4, transport=self.transport, trust_env=False) as client:
            response = client.get(c.llm_base_url.rstrip("/") + "/models", headers=headers)
            response.raise_for_status()
            return any(row.get("id") == c.llm_model for row in response.json().get("data", []))

    def summarize(self, context):
        return self.request("arrangement", context, Arrangement)


class MockPlanner:
    name = "Mock · 本地规则"

    def deliver(self, context):
        return DeliveryCard(type="result_card", content=f"《{context['title']}》的演示旋律已录好，可以从波形的任意位置试听。")

    def discuss(self, context):
        prose = self.converse(context)
        sheet = self.summarize(context)
        requested = context["messages"][-1]["content"]
        params = RecordedParams(instruments=sheet.instruments, music_style=sheet.music_style, mood=sheet.mood)
        for key in ("audio_duration", "bpm", "vocal_style", "vocal_language"):
            value = getattr(sheet, key)
            if value is not None:
                setattr(params, key, value)
        prompt = context.get("prompt") or sheet.notes
        if len(context["messages"]) > 1:
            controls = [*sheet.instruments, sheet.vocal_style, sheet.music_style, sheet.mood]
            imagery = [part.strip() for part in re.split("[，。；、,;\n]+", requested) if part.strip()
                       and not re.search(r"\d|BPM|独唱|吟唱|女声|男声|合唱", part, re.I)
                       and not any(word and word in part for word in controls)]
            for idea in imagery:
                if idea not in prompt:
                    prompt = (prompt.rstrip("。") + "。" + idea + "。")[:4000]
        return DiscussionReply(**prose.model_dump(), params=params, prompt=prompt)

    def converse(self, context):
        from .schemas import ProjectInput
        source = ProjectInput.model_validate(context["source"])
        discussion = context["messages"]
        analysis, comp = self.initial(source)
        if len(discussion) == 1:
            motif = "、".join(analysis.imagery[:2]) or source.poem.original_text[:12]
            return ProducerReply(reply=f"读到「{motif}」，我想给第一句留一点安静。"
                                 f"{comp.music_plan.melody_direction}。你想让人声贴近耳边，还是让乐器先进入？",
                                 readyToPlan=False)
        revision = self.revise(source, {}, discussion[-1]["content"])
        choices = "、".join("、".join(c.value) if isinstance(c.value, list) else str(c.value)
                           for c in revision.changes)
        lead = f"我们可以把{choices}放进这一版。" if choices else "我把这次的想法记下了。"
        return ProducerReply(reply=lead + "前段给人声留出空间，让乐器在句末应答。最后一行收轻一些，让余音再停一会儿。",
                             readyToPlan=True)

    def summarize(self, context):
        from .schemas import ProjectInput
        source = ProjectInput.model_validate(context["source"])
        _, comp = self.initial(source)
        music = comp.music_plan
        sheet = (Arrangement.model_validate(context["arrangement"]) if context["arrangement"] else
                 Arrangement(poem=source.poem, lyrics=source.poem.original_text, music_style=music.genre,
                             vocal_style=music.vocal_style, mood=music.mood, instruments=music.instruments,
                             notes=music.melody_direction, bpm=music.bpm, vocal_language="zh", audio_duration=30, seed=None, steps=8))
        fields = {"music_plan.genre": "music_style", "music_plan.mood": "mood", "music_plan.instruments": "instruments"}
        for msg in context["messages"][context["planned_messages"]:]:
            if msg["role"] != "user":
                continue
            instruction = msg["content"]
            if SING_ONCE.search(instruction):
                sheet.auto_refrain = False
            elif re.search(r"复唱|重复(?:演唱|唱|歌词)|多唱几遍|唱多次", instruction):
                sheet.auto_refrain = True
            for change in self.revise(source, {}, instruction).changes:
                if change.path in fields:
                    setattr(sheet, fields[change.path], change.value)
                elif change.path == "music_plan.bpm":
                    if 30 <= change.value <= 300:
                        sheet.bpm = change.value
            for vocal in ("独唱", "合唱", "吟唱", "女声", "男声", "对唱"):
                if vocal in instruction:
                    sheet.vocal_style = vocal
            duration = re.search(r"(?<![\d.-])(?:(\d{1,3})\s*分(?:钟)?(?:\s*(\d{1,2})\s*秒)?"
                                 r"|(\d{1,3})\s*(?:秒|s\b))", instruction, re.I)
            if duration:
                seconds = int(duration[3]) if duration[3] else 60 * int(duration[1]) + int(duration[2] or 0)
                if 10 <= seconds <= 240:
                    sheet.audio_duration = seconds
        return sheet

    def initial(self, source):
        poem, req = source.poem, source.user_requirements
        lines = re.findall(r"[^，。！？、；\s]+", poem.original_text)
        motifs = [s for s in ("明月", "清泉", "竹", "松", "雪", "舟", "鳥", "鸟", "春", "江", "故鄉", "故乡", "雨")
                  if s in poem.original_text][:6]
        emotion = "思念" if any(c in poem.original_text for c in ("鄉", "乡", "思")) else "沉静"
        analysis = Literature(summary=f"从「{lines[0] if lines else poem.title}」的起句进入，沿原诗的次序展开。",
                              themes=[emotion], imagery=motifs, emotion_primary=emotion, emotion_secondary=[],
                              emotion_arc=["起句留白", "末句回响"], rhetorical_features=[], cultural_context=[],
                              uncertainties=["演示采用文本匹配；历史背景与典故待核实。"])
        music = Music(genre=req.music_style or "室内乐", style_description=req.music_style or "人声与器乐轮流应答",
                      mood=req.mood or emotion, bpm=72, key_scale="D Minor", time_signature="4/4",
                      instruments=req.instruments or ["钢琴"], vocal_style=req.vocal_preference or "轻声独唱",
                      melody_direction="起句以短音进入，末句延长收束", rhythm_description="随原诗句读换气",
                      dynamics="由轻至强，再缓缓收束", song_structure=["引子", "原诗演唱", "尾奏"],
                      emotion_mapping=[f"以较长的尾音承接{emotion}"], production_notes=req.other_requirements)
        for phrases, reading in READINGS:
            if any(phrase in poem.original_text for phrase in phrases):
                analysis = Literature(summary=reading["summary"], themes=reading["themes"], imagery=reading["images"],
                                      emotion_primary=reading["mood"], emotion_secondary=[], emotion_arc=reading["arc"],
                                      rhetorical_features=reading["devices"], cultural_context=[],
                                      uncertainties=["此演示读解仅依据诗句，未考证写作背景。"])
                music = music.model_copy(update={"bpm": reading["bpm"], "key_scale": reading["key"],
                                        "time_signature": reading["meter"], "instruments": req.instruments or reading["instruments"],
                                        "mood": req.mood or reading["mood"], "melody_direction": reading["melody"],
                                        "emotion_mapping": [reading["melody"]]})
                break
        return analysis, Composition(music_plan=music, additions=[])

    def revise(self, source, current, instruction):
        changes = {}
        bpm = re.search(r"(?:bpm|速度|节拍)\s*[:：为到改成设为]*\s*(\d{2,3})|(\d{2,3})\s*(?:bpm|拍/分)", instruction, re.I)
        if bpm:
            changes["music_plan.bpm"] = int(bpm[1] or bpm[2])
        instruments = [i for i in ("古筝", "钢琴", "古琴", "琵琶", "小提琴", "大提琴", "笛", "吉他", "鼓", "箫") if i in instruction]
        if instruments:
            changes["music_plan.instruments"] = instruments
        for mood in ("温柔", "欢快", "明亮", "苍凉", "庄重", "宁静", "悲伤"):
            if mood in instruction and not re.search(r"(不要|不太|不要太)" + mood, instruction):
                changes["music_plan.mood"] = mood + ("的思念" if "思念" in instruction else "")
                break
        for genre in ("民谣", "爵士", "摇滚", "国风", "室内乐", "电子"):
            if genre in instruction:
                changes["music_plan.genre"] = genre
                break
        unmet = [] if changes else ["演示规则未识别具体改动，可直接编辑字段或接入文学模型。"]
        req = source.user_requirements
        conflicts = []
        for path, original in (("music_plan.instruments", req.instruments), ("music_plan.mood", req.mood),
                               ("music_plan.genre", req.music_style)):
            if original and path in changes and original != changes[path]:
                conflicts.append("新要求更改了初始偏好：" + path)
        return Revision(changes=[FieldChange(path=k, value=v) for k, v in changes.items()],
                        summary="按文字要求调整规划" if changes else "保留当前规划",
                        reason="根据文字中的速度、情绪、风格或乐器名称进行本地匹配。",
                        unmet=unmet, conflicts=conflicts)

