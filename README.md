# PageLens 同传（PageLens Interpret）

看没有中文字幕的英文技术讲座时，听中文配音，把视线留在代码和幻灯片上。PageLens 同传在 Chrome 里按句把中文配音对齐原视频时间轴，关闭侧栏后也能继续听。

## 90 秒快速体验

**桥接尖刀：`pagelens-interpret`。先试听句子级播放，无需安装扩展或配置模型。**

准备好 Git、Python 3 和 Chrome，在终端复制运行：

```bash
git clone --depth 1 https://github.com/magele758/pagelens-interpret.git &&
cd pagelens-interpret &&
python3 -m http.server 8765 --bind 127.0.0.1 --directory extension
```

保持终端运行，在 Chrome 打开 [本地播放预览](http://127.0.0.1:8765/tools/interpret_playback_browser.html)，点「测试冷启动」。一次本机 Chrome 实测，点击后 310 毫秒进入首段播放，约 10 秒内三段测试音播完，页面显示 `PASS：播放 3/3，结束 3/3`。听完按 `Ctrl+C` 停止本地服务。

预览走真实的浏览器播放器和同传播放调度，使用合成测试音和模拟服务。所示时间仅适用于本地播放预览。

## 和原来的做法比

| 场景 | PageLens 同传 | 替代方案仍然更好的地方 |
| --- | --- | --- |
| 看英文讲座和代码幻灯片 | 听按句对齐的中文配音，视线留在画面上 | 有现成双语字幕时，直接打开就能看，也方便核对术语和拼写 |
| 复习本地视频 | 适用于扩展能取得音轨的网页视频 | 桌面播放器更适合本地文件和离线播放 |
| 制作可发布的译制片 | 边看边听，无需先做完整后期 | 人工翻译、配音和剪辑更适合校对台词和精修口型 |

## 不适合谁 / Limitations

- 如果只想看现成字幕，优先用播放器的字幕功能。扩展不内置转写、翻译或配音模型。
- 不适用于直播、DRM 保护或无法取得音轨的媒体，也不处理桌面播放器中的视频。
- 配音以句子为单位对齐，无法逐帧同步唇形。真实首句耗时取决于音轨获取、网络和服务速度。关闭侧栏可继续播放，系统休眠不在支持范围内。

## 加载扩展并用自己的视频

1. 在 Chrome 116+ 打开 `chrome://extensions`，开启「开发者模式」，选择「加载已解压的扩展程序」，指向仓库里的 `extension/`。
2. 在设置中配置用于翻译的文本模型、用于无字幕视频的语音转写（ASR），以及用于中文配音的 TTS（例如 Index-TTS 或 CosyVoice）。转写与配音的配置步骤见[服务说明](docs/advanced-asr-tts.md)。从视频站点获取音轨还需要本机媒体助手。
3. 打开一条可获取音轨的英文点播视频，按 `Alt+I` 打开 PageLens 同传，然后点「同声传译」。

### 本机媒体助手（Media Helper）与 Native Host

媒体助手默认监听 `127.0.0.1:18789`，与原 PageLens 共用 `com.pagelens.host`。准备好[媒体助手环境](docs/advanced-asr-tts.md#语音转写asr)后，可在仓库根目录注册 Native Host，使扩展能够自动启动助手。安装脚本会合并 `allowed_origins`，保留已有扩展 ID。

```bash
node native/install-native-host.mjs
```

也可手动启动媒体助手：

```bash
conda run -n pagelens-media python tools/media_helper.py --ensure
```

## 核心功能

- 实时同传：识别原声、结合上下文翻译，再合成与画面时间轴对齐的中文配音。
- 纯享中文音频：连续播放、倍速、进度跳转和双语字幕。
- 后台预处理：把多个视频加入队列，完成后试听或导出 WAV。支持单句重配和清理缓存。
- 参考音色：支持上传 WAV 或从视频截取参考音色。

## 运行测试

```bash
npm test
npm run test:quick
npm run test:interpret
npm run eval:interpret
```
