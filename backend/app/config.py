from pathlib import Path
from typing import Literal

from pydantic import Field, PrivateAttr, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", env_file_encoding="utf-8", extra="ignore")
    llm_provider: Literal["openai_compatible", "mock"] = "openai_compatible"
    llm_base_url: str = ""
    llm_api_key: SecretStr = SecretStr("")
    llm_api_key_file: str = ""
    llm_model: str = ""
    llm_timeout: int = Field(120, ge=1, le=600)
    llm_max_retries: int = Field(2, ge=0, le=3)
    llm_json_mode: Literal["prompt", "json_object", "json_schema"] = "prompt"
    ace_step_base_url: str = "http://127.0.0.1:8001"
    ace_step_enabled: bool = True
    ace_step_mode: Literal["local", "mock"] = "mock"
    ace_step_api_key: SecretStr = SecretStr("")
    ace_step_model: str = "acestep-v15-turbo"
    ace_step_model_revision: str = ""
    ace_step_timeout: int = Field(900, ge=1, le=7200)
    ace_step_creative: bool = False
    studio_data_dir: Path = ROOT / "data" / "local"
    _key_notice: str = PrivateAttr(default="")

    @model_validator(mode="after")
    def load_planner_key(self):
        if self.llm_provider != "mock" and self.llm_api_key_file:
            try:
                key = (ROOT / self.llm_api_key_file).read_text(encoding="utf-8-sig").strip()
            except (OSError, UnicodeError):
                key = ""
                self._key_notice = "后端无法读取 LLM_API_KEY_FILE，请检查文件路径和 UTF-8 编码，然后重启工作室。"
            if not self._key_notice and (not key or any(char.isspace() for char in key)):
                self._key_notice = "LLM_API_KEY_FILE 应只包含一行 API 密钥。更新后请重启工作室。"
            self.llm_api_key = SecretStr("" if self._key_notice else key)
        return self

    @property
    def key_notice(self):
        return self._key_notice

    @property
    def mock_llm(self):
        return self.llm_provider == "mock" or not self.llm_api_key.get_secret_value()

    @property
    def directory(self):
        return (ROOT / self.studio_data_dir).resolve()

    @property
    def default_studio_mode(self):
        return "demo" if self.llm_provider == "mock" and self.ace_step_mode == "mock" else "live"

    def for_demo(self):
        return self.model_copy(update={"llm_provider": "mock", "ace_step_mode": "mock", "ace_step_enabled": True})

