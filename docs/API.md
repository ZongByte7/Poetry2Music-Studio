# 本机接口

启动后打开 [交互接口文档](http://127.0.0.1:8000/docs)。使用其他端口时替换 8000。请求使用 JSON，错误包含 detail。过时版本、业务操作冲突或盲评未完成返回 409，字段不符合格式返回 422，上游服务错误返回 502。后台生成失败会记录到任务。

## 连续对话接口

前端类型在 `frontend/src/flow/model.ts`。每份会话采用固定的 `live` 或 `demo` 模式，响应内的消息以稳定编号排序。

| 方法与路径 | 输入 | 返回与用途 |
| --- | --- | --- |
| GET /api/health | 无 | `{studio,status,defaultMode,ready,llm1,llm2}`。每个模型含 `ready,model,detail`。文学端只读查询配置的模型，音乐端检查实际载入的权重 |
| GET /api/sessions | 无 | 按更新时间倒序列出会话编号、诗名、作者、状态及模式 |
| POST /api/sessions | `{text,mode,poem_id?}` | 创建含首句的 SessionRecord。真实模式要求两端就绪 |
| GET /api/sessions/{id} | 无 | 返回完整会话、当前 params、prompt、revision、reply_pending 与四种消息 |
| POST /api/chat | `{session_id,revision,action,message?,plan?,from_job?}` | reply 讨论，preview 汇总或打开指定录音的方案，adjust 收起方案继续讨论。首次 reply 省略 message |
| PUT /api/sessions/{id}/plan | `{session_id,revision,card_id,plan}` | 持久化当前打开的方案，返回新版本 |
| POST /api/generate | `{session_id,revision,plan}` 或 `{session_id,revision,from_job}` | 冻结这一版并排队，返回带制作双卡的会话。from_job 引用已完成录音的完整参数和提示词 |
| GET /api/generate/{job} | 无 | 返回实际任务阶段、进度 0–1 或 null、时间、音频编号和波形。DELIVERING 表示音频已到，制作人正在收录 |
| POST /api/generate/{job}/cancel | 无 | 撤销任务，确认取消后返回带下一张方案卡的会话 |

讨论与汇总使用两次不同的模型调用。讨论结果中的 `reply` 用于气泡，`params` 是单独提取的参数，`prompt` 保存意境与编曲描述。前端按 `type` 渲染 `text`、`plan_card`、`generating_pair` 和 `result_card`。制作完成后，音乐文件留在本机，工作线程将标题、参数与提示词交还制作人写出成品卡的文字。即使交付文字暂时无法生成，音频仍可试听。

手动预览可发送以下请求。接口返回的方案位于 `messages` 末尾，其中 `params` 包含原稿、歌词、乐器、速度、人声、风格、情绪、语言、时长、种子和步数。确认时取出该卡的 `{params,prompt}` 作为 `plan`。ACE-Step 的速度、时长和推理参数使用独立字段，音色、配器和风格随用户提示词一起送入音乐描述。

`params.auto_refrain` 默认开启。可自动编排的方案卡附带 `refrain.from_seconds` 与 `refrain.lyrics`，供界面随时长预览。达到该时长后，后台将复唱词稿写入实际音乐请求。关闭开关或自行编写段落时使用确认的唱词。成品卡的 `performance_lyrics` 取自该录音的提交记录。

```json
{"session_id":"生成会话时返回的编号","revision":1,"action":"preview"}
```

## 早期工作室接口

下表路径相对于 `/api/studio`。草稿编号也是作品编号。每次对话、汇总或提交制作都带上最近一次响应的整数 `revision`，已过时的请求返回 409。

| 方法 | 路径 | 请求与结果 |
| --- | --- | --- |
| POST | 基础路径 | `{text, poem_id?}` 建立草稿，返回编号、原稿、首条用户消息和 revision 0 |
| GET | /{id} | 恢复原稿、对话 messages、策划单 arrangement、已汇总消息数和最近任务 |
| POST | /{id}/chat | `{revision, message?, arrangement?}` 返回 `{reply, readyToPlan, revision}`。首次省略 message 以回复入口灵感 |
| POST | /{id}/plan | `{revision, arrangement?}` 一次汇总对话，返回 `{arrangement, planned_messages, revision}`。对话未增加时沿用当前策划单 |
| POST | /{id}/takes | `{revision, arrangement, reroll_from?}` 冻结本次参数并提交制作，返回 202 以及 `{session, take}`。重抽从指定录音复制参数并更换种子 |
| GET | /{id}/takes/{job} | 该次制作的状态、时间、模型进度、参数快照、asset_id 与 saved |
| POST | /{id}/takes/{job}/cancel | 排队任务在工作室内撤销，已提交的本地任务向模型发送取消指令。返回任务最终或已撤销状态 |
| PUT | /{id}/takes/{job}/save | 将已完成的录音收藏到作品库，重复调用仍返回同一录音 |

对话回复示例仅含文字、就绪提示与版本号。

```json
{"reply":"让古琴在句末应答，最后一行把声音收轻。","readyToPlan":true,"revision":2}
```

策划单 `arrangement` 包含 `poem`（title、author、dynasty、genre、original_text）、`lyrics`、`music_style`、`vocal_style`、`mood`、`instruments` 数组、`notes`、`vocal_language`、`audio_duration`、`seed` 和 `steps`。时长支持 10 至 240 的任意整数秒，seed 可以为 null，steps 的范围为 1–100。生成使用确认过的 lyrics，独立保留原诗。

制作页约每秒读取当前任务。`result.progress` 为 0–1 的模型进度；缺少数值时显示等待状态。完成后 `result.waveform` 提供归一化的音频波形，播放器从 `/api/assets/{asset_id}` 读取 WAV。`GET /api/projects` 返回已收藏的新录音及原有作品，`?scope=research` 也包含可用于实验的创作。指定录音的听评预览使用 `POST /api/projects/{id}/study-preview`，提交 `{version_id}`，独立生成只读原诗的初始对照并复用。

## 作品归档与听评

| 方法 | 路径（前缀 /api） | 用途 |
| --- | --- | --- |
| GET | /health、/services、/poems | 工作室、模型连接状态与选集 |
| GET / POST | /projects | 查看作品或以 poem、user_requirements 建立独立原稿 |
| GET / DELETE | /projects/{id} | 详情或删除作品及所有关联数据 |
| POST | /projects/{id}/analyze | 首次解析与规划 |
| POST | /projects/{id}/edit | 提交 version_id、changes 及完整 locked_fields |
| POST | /projects/{id}/revise | 提交 version_id、instruction |
| GET | /projects/{id}/versions/{version_id} | 查看规划、来源及差异 |
| POST | /projects/{id}/restore | 以 version_id 为基础恢复 target_id |
| POST | /projects/{id}/confirm、/projects/{id}/generate | 先确认，再分别提交带 version_id 的生成请求 |
| GET | /recent-jobs、/projects/{id} | 最近任务及按作品归档的完整生成记录 |
| GET | /assets/{asset_id} | 音频流，支持范围读取；download=true 时下载 |
| GET | /projects/{id}/export | ZIP 内含 project.json，audio=true 时包含各次音频 |
| GET / POST | /projects/{id}/study-preview、/projects/{id}/studies | 预览三组方案，确认后以 version_id 开始 |
| GET | /studies、/studies/{id} | 实验清单与匿名样本 |
| PUT | /studies/{id}/ratings/{code} | scores 为五个 1–5 整数 |
| GET | /studies/{id}/export?format=csv 或 json | 全部评分后导出 |

编辑示例：

```json
{"version_id":"当前版本编号","changes":[{"path":"music_plan.bpm","value":84}],"locked_fields":["music_plan.bpm"]}
```

完整规划的机器可读结构可从工作室 Python 环境调用 `app.schemas.Plan.model_json_schema()`。音乐请求通过唯一的 AceStep 适配器传出。启动实机生成前会读取上游健康与 OpenAPI 路由，随后提交任务、轮询编号、核对并下载返回的音频。

