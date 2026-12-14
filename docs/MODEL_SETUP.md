# 接入文学模型和本地音乐模型

## 文学模型

工作室根目录的 `.env` 只由后端读取。填写接口地址、模型和密钥来源后重启。以下是 OpenAI 的配置示例。[配置模板](../.env.example)

```dotenv
LLM_PROVIDER=openai_compatible
LLM_BASE_URL=https://api.openai.com/v1
LLM_MODEL=gpt-4o
LLM_API_KEY_FILE=
LLM_API_KEY=
LLM_TIMEOUT=120
LLM_MAX_RETRIES=2
LLM_JSON_MODE=prompt
```

如已有本机密钥文件，把它的路径填入 `LLM_API_KEY_FILE`，例如 `D:/Zet/KEY/gpt.txt`。文件使用 UTF-8，仅含一行密钥；配置了文件就优先读取它。也可以留空文件路径，仅设置后端的 `LLM_API_KEY`。工作室启动时载入配置，浏览器只显示模型名称。

根地址保留服务商要求的版本路径，不需要追加 chat/completions。prompt 模式仅传 model 和 messages，在后端按 Pydantic 结构校验 JSON。支持相应格式的服务可选 json_object 或 json_schema。若接口明确拒绝结构化输出参数，会移除该参数后使用提示词和后端校验。鉴权错误直接显示，连接中断、限流与临时服务错误有限重试。空密钥或 LLM_PROVIDER=mock 启用标记清楚的本地演示。启用计费服务前请自行确认供应商和账户额度。

## Windows 与 RTX 4060 Laptop

工作室启动器通过 `scripts/ace_studio_api.py` 启动本地音乐服务。它在保留 ACE-Step 既有接口的基础上增加按任务取消：排队任务跳过制作，执行中的任务在下一个推理步或制作阶段停下。升级后重启一次已运行的音乐服务即可加载此入口。

代码适配官方 ACE-Step 1.5，固定服务发行版 v0.1.8。官方 6–8 GB 档使用 Turbo、CPU 与 DiT 卸载，可选 0.6B 内部音乐 LM 与 PyTorch 后端。Studio 的短任务配置采用单样本、8 次推理、显式关闭服务启动时加载内部 LM；官方 GPU 指南还描述了各档的量化策略。Windows REST 启动路径传入卸载参数，模型实际使用的数据类型与量化应以运行版本为准。[官方低显存表](https://github.com/ACE-Music/ACE-Step-1.5/blob/v0.1.8/docs/en/GPU_COMPATIBILITY.md) · [安装指南](https://github.com/ACE-Music/ACE-Step-1.5/blob/v0.1.8/docs/en/INSTALL.md)

在 Studio 根目录运行下列两条命令。第一条只在安装或更新时需要。安装占用数 GB 下载与更多解压空间。音乐模型拥有独立的 Python 环境，后端不安装 PyTorch。

```powershell
.\scripts\setup_ace_step.ps1
.\scripts\start_ace_step.ps1
```

若 Windows CUDA 依赖站不可达，使用官方整合包通道：

```powershell
.\scripts\setup_ace_step.ps1 -Portable
.\scripts\start_ace_step.ps1
```

便携安装仅提取官方运行包的 python_embeded 目录，校验归档并将五项依赖对齐代码发行版。权重脚本从官方支持的 ModelScope 镜像固定修订获取 Turbo、VAE、Qwen 文本编码器和随包的 1.7B 音乐 LM，每个下载文件均核对 SHA-256。v0.1.8 的完整性检查要求第四个组件在磁盘上。默认低显存配置仅运行前三个组件。可选 0.6B 音乐 LM 需单独准备。[官方 Windows 运行包](https://files.acemusic.ai/acemusic/win/ACE-Step-1.5.7z) · [权重仓库](https://www.modelscope.cn/models/ACE-Step/Ace-Step1.5) · [官方组件检查](https://github.com/ACE-Music/ACE-Step-1.5/blob/v0.1.8/acestep/model_downloader.py)

打开 [音乐服务健康页](http://127.0.0.1:8001/health)。在 Studio 的 .env 设置：

```dotenv
ACE_STEP_ENABLED=true
ACE_STEP_MODE=local
ACE_STEP_BASE_URL=http://127.0.0.1:8001
ACE_STEP_MODEL=acestep-v15-turbo
ACE_STEP_CREATIVE=false
ACE_STEP_TIMEOUT=900
```

如使用本项目下载的权重，可设 `ACE_STEP_MODEL_REVISION=dd20ee00556360ae895e308efe9d11daf08fe9d2`，方便在生成记录中导出。采用其他音乐服务版本时填写该服务的实际修订。若为上游启用了鉴权，Studio 的 ACE_STEP_API_KEY 对应 ACE-Step 服务端的 ACESTEP_API_KEY。

修改工作室配置后运行 `.\scripts\stop.ps1` 和 `.\scripts\start.ps1`。音乐启动器会提前载入配置的权重。首页分别探测文学接口与音乐模型，均就绪后即可发起真实创作。也可以在右上角模型面板为新对话选择演示模式，直接体验全部五步。要释放模型资源，运行 `.\scripts\stop_ace_step.ps1`。前台排查可以使用 `start_ace_step.ps1 -Foreground`，用 Ctrl+C 退出。

## 实际提交的字段

适配器先读 /health 和 /openapi.json 确认所需方法存在，随后 POST /release_task、POST /query_result，最后按返回的 /v1/audio?path= 地址取回 WAV。任务状态 0 表示等待或执行，1 表示完成，2 表示失败。仅在文件成功取回并能校验 WAV 头时归档成功。该固定版本的公开生成契约未提供取消已提交任务的端点。工作室超时后提示核对远端记录。[官方协议](https://github.com/ACE-Music/ACE-Step-1.5/blob/v0.1.8/docs/en/API.md) · [上游请求模型](https://github.com/ACE-Music/ACE-Step-1.5/blob/v0.1.8/acestep/api/http/release_task_models.py)

音乐描述进入 prompt，原稿或授权续写进入 lyrics。拍号映射为 2、3、4 或 6；调式采用模型支持的 Major/Minor 格式；空元数据不强行补值。文学解析全文、版本历史和来源标签仅用于作品追溯。默认关闭 sample_mode、use_format、use_cot_caption 与 use_cot_language，以确认内容为主。

thinking=false 控制内部 5Hz LM 是否生成音频语义码。元数据缺失等路径仍可能调用已加载的内部 LM。启动器另设 ACESTEP_INIT_LLM=false，默认使用纯 DiT 模式。要启用内部语义码，准备官方 0.6B 权重，用 `start_ace_step.ps1 -WithMusicLM` 启动，设置 Studio 的 ACE_STEP_CREATIVE=true 后重启，并为新作品重新确认规划。既有冻结参数继续可追溯。该可选模式的显存和音色需要单独评估。

