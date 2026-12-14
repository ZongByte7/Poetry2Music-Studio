# 模型、代码和发布边界

| 组件 | 本项目的使用及上游许可依据 |
| --- | --- |
| ACE-Step 1.5 服务代码 | 固定官方 v0.1.8，提交 dce621408bee8c31b4fcf4811682eb9359e1bc94。代码仓库列为 MIT。[代码许可](https://github.com/ACE-Music/ACE-Step-1.5/blob/v0.1.8/LICENSE) |
| acestep-v15-turbo | 使用官方 Ace-Step1.5 集合内的默认 Turbo 扩散权重。集合模型卡标注 MIT。[模型卡](https://huggingface.co/ACE-Music/Ace-Step1.5) |
| vae | 本地配置加载同一官方集合内的 vae 子目录，集合卡标注 MIT。官方另行发布的相应格式音频自编码器也标注 MIT。实际发布以所用集合及子目录为准。[实际集合](https://huggingface.co/ACE-Music/Ace-Step1.5/tree/main/vae) · [单独模型卡](https://huggingface.co/ACE-Music/ace-step-v1.5-1d-vae-stable-audio-format) |
| Qwen3-Embedding-0.6B | 文本编码器使用上游 Qwen，原始模型卡标注 Apache-2.0，保留原作者的条款及声明。[模型卡](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B) |
| 5Hz 音乐 LM | 随主权重发布的 1.7B 用于上游磁盘完整性检查，默认不会初始化。显式启用低显存音乐 LM 时使用另行发布的 0.6B 版。官方集合及 0.6B 模型卡标注 MIT，衍生组件同时核对各自基础模型条款。[主集合](https://huggingface.co/ACE-Music/Ace-Step1.5/tree/main/acestep-5Hz-lm-1.7B) · [0.6B 模型卡](https://huggingface.co/ACE-Music/acestep-5Hz-lm-0.6B) |
| 外部文学规划模型 | 由用户配置模型 ID、服务根地址和凭据。没有统一的服务许可。启用前核对所选服务的传输、留存、计费及输出使用条款。 |

模型权重、GPU 运行包与下载缓存均在被忽略的独立目录中。项目原创代码的 MIT 许可范围只涵盖原创文件。发布前重新核查所选权重版本、来源、依赖及适用条款。用户录音和研究样本需要分别确认发布权限。

