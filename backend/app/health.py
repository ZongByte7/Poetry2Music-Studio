from concurrent.futures import ThreadPoolExecutor
from threading import Lock
from time import monotonic

import httpx

from .providers import ServiceError


class ModelHealth:
    """Keep the readiness endpoint fast while checking the two upstreams independently."""

    def __init__(self, config, planner, music):
        self.config, self.planner, self.music = config, planner, music
        self.pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="model-check")
        self.lock = Lock()
        self.pending, self.checked = {}, {}
        self.results = {key: (False, "正在检查连接") for key in ("llm1", "llm2")}

    def probe(self, key):
        c = self.config
        try:
            if key == "llm1":
                if c.mock_llm:
                    return False, "尚未配置线上文学模型"
                if self.planner.available():
                    return True, "文学模型可用"
                return False, "服务未列出配置的文学模型"
            if not c.ace_step_enabled or c.ace_step_mode != "local":
                return False, "尚未启用本地音乐模型"
            data = self.music.api("GET", self.music.health_path, timeout=3)
            if (data.get("status") in ("healthy", "ok") and data.get("models_initialized") is True
                    and data.get("loaded_model") == c.ace_step_model
                    and (not c.ace_step_creative or data.get("llm_initialized") is True)):
                return True, "音乐模型已载入"
            return False, "正在等待音乐模型载入"
        except (ServiceError, httpx.HTTPError, ValueError, AttributeError, TypeError):
            return False, "暂时无法连接，请检查服务与配置"

    def snapshot(self):
        with self.lock:
            for key in self.results:
                task = self.pending.get(key)
                if task and task.done():
                    self.results[key] = task.result()
                    self.checked[key] = monotonic()
                    del self.pending[key]
                if key not in self.pending and monotonic() - self.checked.get(key, -60) >= 6:
                    if monotonic() - self.checked.get(key, -60) > 18:
                        self.results[key] = False, "正在检查连接"
                    self.pending[key] = self.pool.submit(self.probe, key)
            return {"studio": "Poetry2Music", "status": "ok", "defaultMode": self.config.default_studio_mode,
                    "ready": all(ready for ready, _ in self.results.values()),
                    **{key: {"ready": ready, "detail": detail, "model": model}
                       for key, model in (("llm1", self.config.llm_model), ("llm2", self.config.ace_step_model))
                       for ready, detail in [self.results[key]]}}

    def close(self):
        self.pool.shutdown(wait=True, cancel_futures=True)
