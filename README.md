# Poetry2Music Studio · 诗乐工坊

从诗名、诗稿或一段意境开始，与音乐制作人讨论，再确认编曲、交给本机模型制作和试听。海报与专辑封面沿用实时绘制的山水版画，内置选集收录 50 首诗词。

## 在 Windows 打开

在本目录打开 PowerShell，执行以下命令。首次运行会补齐工作室依赖、建立配置文件和本地数据库。需要 Python 3.11/3.12 与 Node.js 22.12+，支持本机 Codex 捆绑运行环境。

```powershell
.\scripts\start.ps1
```

浏览器打开 [创作台](http://127.0.0.1:5173)。停止工作室用 `.\scripts\stop.ps1`。音乐模型独立运行。端口有冲突时可使用 `.\scripts\start.ps1 -ApiPort 8010 -WebPort 5180`。

## 接入模型

编辑工作室根目录的本地 `.env`。文学服务填写 `LLM_BASE_URL`、`LLM_MODEL`，可以用 `LLM_API_KEY_FILE` 指向只含密钥的文本文件，也可以设置 `LLM_API_KEY`。OpenAI 的接口根地址为 `https://api.openai.com/v1`，示例模型为 `gpt-4o`。密钥只由后端读取。修改后先停止再启动工作室。[配置模板](.env.example)

使用真实音乐生成时，先按下方部署说明安装 ACE-Step 1.5，再运行 `.\scripts\start_ace_step.ps1`，再启动工作室。真实模式下使用已配置的文学模型和本地音乐模型。首页右上角可为新会话选择演示模式，用本地规则规划并试听所选时长的合成旋律。听评实验的演示样本使用相同的 2 秒校音文件。[模型连接与低显存部署](docs/MODEL_SETUP.md)

## 从诗稿到作品

1. 在海报填入诗名或全文，等待两个模型就绪后发送。右上角模型灯可以为新对话启用演示模式。
2. 在同一条对话里讨论人声、情绪与配器。制作人会自动整理方案，也可以直接预览。
3. 在消息中的方案卡修改歌词、速度、配器、提示词与推理参数，确认后开始制作。
4. 查看实时进度，赏诗、接飞花令或玩诗韵填词。出曲时会在下方追加录音。
5. 拖动波形试听，下载 WAV，或用这版参数重做。首页「我的制作」可恢复全部会话，「管理收藏」可打开作品库。

[使用说明](docs/USER_GUIDE.md) · [研究实验](docs/EXPERIMENT_GUIDE.md) · [系统结构](docs/ARCHITECTURE.md) · [接口](docs/API.md)

## 运行检查

在项目根目录执行后端检查，然后在前端目录执行浏览器检查。浏览器测试使用独立的临时数据库与 Mock 模型。Windows 优先使用已安装的 Chrome 或 Edge，其他系统可设置 `STUDIO_CHROME` 或安装 Playwright 的 Chromium。

```powershell
Push-Location backend
..\.venv\Scripts\python.exe -m pytest -q -p no:cacheprovider
Pop-Location
Push-Location frontend
node tests/run.mjs
.\node_modules\.bin\tsc.cmd --noEmit
node node_modules/vite/bin/vite.js build
Pop-Location
```

本项目为独立开发的开源研究与创作工具，与任何第三方音乐生成平台不存在官方合作或隶属关系。原创代码使用 [MIT](LICENSE)。第三方代码、权重和诗词来源分别见[组件声明](THIRD_PARTY_NOTICES.md)、[模型许可](MODEL_LICENSES.md)及[数据来源](DATA_SOURCES.md)。本地与外部数据处理见[隐私说明](PRIVACY.md)。

