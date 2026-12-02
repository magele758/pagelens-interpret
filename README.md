# PageLens 同传 — 30 秒内听上跟口型的中文同传

打开没有字幕的两小时英文 YouTube 讲座、WWDC 或 Coursera 课程，30 秒内就能听到跟口型的中文同传，屏幕关掉也能继续听。不用每 20 秒暂停去读挡住代码幻灯片的机翻双语字幕。

## 90 秒快速体验

```bash
git clone https://github.com/magele758/pagelens-interpret.git
cd pagelens-interpret
```

1. 打开 `chrome://extensions`，打开开发者模式。
2. 选择「加载已解压的扩展程序」，指向仓库里的 `extension/`。名称显示为「PageLens 同传」，快捷键是 `Alt+I`。
3. 在设置里填好你自己的语音转写和配音服务，例如 Index-TTS 或 CosyVoice。
4. 打开一条无字幕英文视频，开始同传。

本地检查用仓库已有命令：`npm test`、`npm run test:quick`、`npm run test:interpret`。要让扩展自动拉起本机媒体助手时，再执行 `node native/install-native-host.mjs`，细节见下方原文。

## 唯一出口

桥接尖刀：`pagelens-interpret`

## 诚实对比（/vs）

| 维度 | 本项目 | 常见替代方案 / 旧工作流 |
| --- | --- | --- |
| 无字幕英文长课 | 30 秒内听到跟口型的中文同传，关屏继续听 | 每 20 秒暂停，读挡住代码幻灯片的机翻双语字幕 |
| 听了几分钟以后 | 按句子排队合成，并跟视频时间轴对齐 | 不少配音扩展大约 3 分钟后音画就越漂越远 |
| 影院级对口型 | 做到句子级跟口型，做不到帧级唇形同步 | 人工同传和专业配音棚在这一项仍然更好 |
| 视频不在浏览器里 | 只处理网页里的视频 | 桌面播放器或先下载再配音的工具更合适 |

## 不适用边界（When Not to Use）

- 不适合要求影院级口型同步的人。
- 不适合视频不在浏览器里的场景，例如本地播放器里的文件。
- 不适合只想看双语字幕、并不想听配音的人。
- 不适合没有自己的转写和配音服务、也不准备在本机跑媒体助手的人。
- Limitations: 扩展不内置语音模型。直播、加密或下载不到音轨的媒体无法完成同传。
- When not to use: 你要的是可发布的精修译制片时，请走人工后期，而不是这条实时同传路径。

## 实机演示与验证

仓库里没有产品 GIF。30 秒体验按上一节克隆并加载扩展：打开一条无字幕英文 YouTube，按 `Alt+I`，配好转写和配音后，应在 30 秒内听到第一句中文口播，关掉屏幕后声音仍继续。

可复现检查不依赖你手头的视频：

```bash
npm test
npm run eval:interpret
```

`npm run eval:interpret` 读取 `extension/tools/fixtures/interpret-quality/` 里的样例，用来确认同传质量脚本能跑通。

---

# PageLens 同传 (`chrome-plugin-interpret`)

从 PageLens 中独立抽出的 **视频同声传译、纯享中文音频与后台配音预处理队列** Chrome 扩展。

## 核心功能

- **实时同声传译**：按声音切句识别、结合上下文语义翻译并合成中文口播配音，与原视频画面时间轴同步播放（Offscreen 宿主保活，关闭侧栏不中断）。
- **纯享中文音频**：像听播客一样无缝连续播放中文配音，支持倍速调节（1.0x / 1.25x / 1.5x / 2.0x）、进度条精准跳转、实时双语字幕展示。
- **同传预处理队列**：支持把多个视频加入后台队列预先完成翻译与配音合成，完成后支持试听、与原视频时间轴对齐播放、导出/打开本地音频目录。
- **完整音频生成与缓存管理**：支持无需保持播放直接生成整段 WAV 音频并下载，支持单句口播稿实时修改重配、单视频配音缓存清理与重新生成。
- **多视频后台任务与多画面切换**：支持从当前窗口已打开的视频标签页添加后台同传任务，以及单页面多 `<video>` 画面切换。
- **音色克隆与声音参考**：支持 Index-TTS / CosyVoice 等配音服务，支持上传参考音色 WAV 或直接从当前视频录制截取参考音色。

## 快速加载与并存验证

1. 打开 Chrome `chrome://extensions`，开启右上角「开发者模式」。
2. 点击「加载已解压的扩展程序」，选择本仓库下的 `extension/` 目录（插件名称显示为 **PageLens 同传**，快捷键 `Alt+I`）。
3. **本机媒体服务（Media Helper）与 Native Host**：
   - 默认与原 `PageLens` 共用 `127.0.0.1:18789`（`tools/media_helper.py`）和 `com.pagelens.host`，两个扩展同时启用零冲突。
   - 如需让新扩展也能通过 Native Host 自动拉起 `media_helper.py`，可在仓库根目录执行（会自动合并 `allowed_origins`，不会覆盖原 `PageLens` 的扩展 ID）：
     ```bash
     node native/install-native-host.mjs
     ```
   - 也可手动确保媒体服务运行：
     ```bash
     conda run -n pagelens-media python tools/media_helper.py --ensure
     ```

## 运行测试

```bash
npm test
npm run test:quick
npm run test:interpret
```
