import json
import math
import struct
import wave
from array import array
from dataclasses import dataclass
from pathlib import Path
from random import Random
from urllib.parse import parse_qs, urlsplit

import httpx

from .providers import ServiceError
from .wavfile import inspect_wave


class TemporaryServiceError(ServiceError):
    """A retryable read after the remote job ID has already been saved."""


@dataclass(frozen=True)
class Progress:
    value: float
    stage: str


class AceStep:
    health_path = "/health"
    submit_path = "/release_task"
    query_path = "/query_result"
    audio_path = "/v1/audio"

    def __init__(self, settings, transport=None):
        self.config = settings
        key = settings.ace_step_api_key.get_secret_value()
        self.client = httpx.Client(base_url=settings.ace_step_base_url.rstrip("/"),
                                   headers={"Authorization": f"Bearer {key}"} if key else {},
                                   timeout=12, transport=transport, trust_env=False)

    def api(self, method, path, **kwargs):
        try:
            response = self.client.request(method, path, **kwargs)
            response.raise_for_status()
            body = response.json()
            if body["code"] != 200:
                raise ServiceError(f"ACE-Step 拒绝了请求（{body['code']}）。")
            return body["data"]
        except httpx.HTTPStatusError as error:
            if error.response.status_code in (408, 429, 502, 503, 504):
                raise TemporaryServiceError("ACE-Step 暂时无法响应。") from None
            raise ServiceError(f"ACE-Step 返回 HTTP {error.response.status_code}，请检查服务及访问配置。") from None
        except httpx.RequestError:
            raise TemporaryServiceError("ACE-Step 连接失败或超时，请检查本机服务。") from None
        except (ValueError, KeyError, TypeError):
            raise ServiceError("无法读取 ACE-Step 服务，请检查服务地址和运行状态。") from None

    def health(self):
        data = self.api("GET", self.health_path, timeout=2)
        if not isinstance(data, dict) or data.get("status") not in ("ok", "healthy"):
            raise ServiceError("ACE-Step 尚未就绪。")
        return str(data.get("version", ""))

    def contract(self):
        version = self.health()
        try:
            response = self.client.get("/openapi.json", timeout=4)
            response.raise_for_status()
            paths = response.json()["paths"]
            for path, method in ((self.submit_path, "post"), (self.query_path, "post"), (self.audio_path, "get")):
                if method not in paths.get(path, {}):
                    raise ValueError(path)
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            raise ServiceError("当前地址未提供兼容的 ACE-Step 1.5 REST 接口，请启动独立 API 服务。") from None
        return version

    def submit(self, payload):
        api_version = self.contract()
        data = self.api("POST", self.submit_path, json=payload, timeout=60)
        if not isinstance(data, dict) or not isinstance(data.get("task_id"), str) or not data["task_id"]:
            raise ServiceError("ACE-Step 未返回有效任务编号。")
        return data["task_id"], api_version

    def result(self, remote_id):
        rows = self.api("POST", self.query_path, json={"task_id_list": [remote_id]})
        try:
            row = next(r for r in rows if r["task_id"] == remote_id)
            if row["status"] == 0:
                raw = row.get("result")
                if raw:
                    try:
                        entries = json.loads(raw) if isinstance(raw, str) else raw
                        sample = entries[0]
                        value = sample.get("progress")
                        if type(value) in (int, float) and 0 <= value <= 1:
                            return Progress(value, str(sample.get("stage") or "")[:120])
                    except (TypeError, ValueError, KeyError, IndexError, AttributeError):
                        pass
                return None
            if row["status"] == 2:
                message = row.get("error")
                raw = row.get("result")
                if not message and raw:
                    try:
                        items = json.loads(raw) if isinstance(raw, str) else raw
                        message = items[0].get("error")
                    except (TypeError, ValueError, IndexError, AttributeError, KeyError):
                        message = raw if isinstance(raw, str) else None
                message = message or "请检查模型是否已加载、显存是否充足"
                key = self.config.ace_step_api_key.get_secret_value()
                message = str(message) if not key else str(message).replace(key, "[隐藏]")
                raise ServiceError("ACE-Step 生成失败：" + message[:250])
            if row["status"] != 1:
                raise ValueError("status")
            items = json.loads(row["result"]) if isinstance(row["result"], str) else row["result"]
            item = items[0]
            if not item["file"]:
                raise ValueError("file")
            return item
        except (StopIteration, KeyError, IndexError, TypeError, ValueError):
            raise ServiceError("ACE-Step 的结果缺少任务状态或音频地址。") from None

    def cancel(self, remote_id):
        try:
            self.api("POST", "/studio/cancel/" + remote_id)
        except ServiceError as error:
            raise ServiceError("模型尚未确认取消。请使用工作室的 start_ace_step.ps1 启动支持取消的服务。"
                               + str(error)) from None

    def download(self, location, destination):
        uri = urlsplit(location)
        base = urlsplit(self.config.ace_step_base_url)
        if uri.path != self.audio_path or (uri.netloc and (uri.scheme, uri.netloc) != (base.scheme, base.netloc)):
            raise ServiceError("ACE-Step 返回了无法使用的音频地址。")
        path = parse_qs(uri.query).get("path", [])
        if len(path) != 1:
            raise ServiceError("ACE-Step 音频地址缺少文件参数。")
        try:
            with self.client.stream("GET", self.audio_path, params={"path": path[0]}, timeout=60) as response:
                response.raise_for_status()
                with destination.open("wb") as out:
                    for block in response.iter_bytes(65536):
                        out.write(block)
                        if out.tell() > 256 * 1024 * 1024:
                            raise ServiceError("音频超出单次生成的文件大小上限。")
            with destination.open("rb") as src:
                try:
                    inspect_wave(src)
                except ValueError:
                    raise ServiceError("ACE-Step 返回的 WAV 音频缺失或不完整。") from None
        except httpx.HTTPError:
            raise ServiceError("生成结果的音频下载失败，请检查 ACE-Step。") from None


def playback_fixture(path: Path):
    """A short calibration tone, never a generated song or research observation."""
    rate = 16000
    with wave.open(str(path), "wb") as output:
        output.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        frames = bytearray()
        for i in range(rate * 2):
            t = i / rate
            envelope = min(1, t * 20, (2 - t) * 6)
            frames.extend(struct.pack("<h", int(2800 * envelope * math.sin(2 * math.pi * 330 * t))))
        output.writeframes(frames)


def demo_melody(path, payload, seed):
    """A small pentatonic plucked-string sketch, synthesised locally without model inference."""
    rng = Random(seed)
    rate = 12000
    beat = 60 / (payload.get("bpm") or 72)
    remaining = round(payload["audio_duration"] * rate)
    pitches = [196, 220, 261.63, 293.66, 329.63, 392, 440]
    motif = [rng.choice(pitches) for _ in range(7)] + [pitches[0]]
    cache = {}
    with wave.open(str(path), "wb") as output:
        output.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        index = 0
        while remaining:
            pitch = motif[index % len(motif)]
            frames = min(remaining, round(beat * rate * (1.5 if index % 4 == 3 else 1)))
            if (pitch, frames) not in cache:
                samples = array("h")
                for i in range(frames):
                    t = i / rate
                    phase = math.tau * pitch * t
                    envelope = min(1, t * 85, (frames - i) / (rate * .08)) * math.exp(-3.2 * t)
                    samples.append(round(6500 * envelope * (math.sin(phase) + .26 * math.sin(2 * phase))))
                cache[pitch, frames] = samples.tobytes()
            output.writeframes(cache[pitch, frames])
            remaining -= frames
            index += 1


def asset_path(directory, filename):
    base = (directory / "audio").resolve()
    target = (base / filename).resolve()
    if target.parent != base or target.suffix.lower() != ".wav":
        raise ServiceError("音频路径无效。")
    return target

