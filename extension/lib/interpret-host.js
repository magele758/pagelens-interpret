/**
 * Video interpretation host. Runs inside the offscreen audio document so the
 * scheduler, dub playback, pure-audio playback, and queue preview outlive
 * the side panel or popup.
 *
 * Offscreen documents only expose chrome.runtime, so page control and native
 * messaging are proxied through the service worker.
 */
import { loadFullMediaArchive } from "./audio-composer.js";
import { loadTimelineArchive, playTimelineArchive } from "./timeline-archive.js";
import { runPlannedInterpret } from "./planned-interpret.js";
import { dubArchiveVersion } from "./interpret-policy.js";
import { videoIdentity } from "./library.js";
import { DubQueue } from "./dub-queue.js";
import { preprocessAudio } from "./preprocess-audio.js";
import { InterpretController } from "./interpret-controller.js";
import { isModelReady, isTtsReady, resolveModel } from "./storage.js";
import { StreamingAudioPlayer } from "./streaming-audio-player.js";
import { INTERPRET_EVENT, INTERPRET_HOST, INTERPRET_NATIVE, INTERPRET_VIDEO, isActiveState, toMessage } from "./interpret-messages.js";

const errorText = err => err?.message || String(err || "未知错误");
const COMPACT_RATES = [1.0, 1.25, 1.5, 2.0];

async function rpc(runtime, message) {
  const res = await runtime.sendMessage(message);
  if (!res?.ok) throw new Error(res?.error || "后台服务未响应");
  return res.result;
}

function installNativeProxy(runtime) {
  if (typeof runtime.sendNativeMessage === "function") return;
  try {
    runtime.sendNativeMessage = (_host, message) => rpc(runtime, { type: INTERPRET_NATIVE, message });
  } catch {
    /* frozen runtime object: native helper start stays unavailable */
  }
}

export function createInterpretHost({ runtime = globalThis.chrome?.runtime, isBusy = () => false, engineOptions, preprocess = preprocessAudio } = {}) {
  installNativeProxy(runtime);
  const videoCall = (tabId, cmd, arg) => rpc(runtime, { type: INTERPRET_VIDEO, tabId, cmd, arg });
  const ctrl = new InterpretController({
    video: videoCall,
    engineOptions,
  });
  const broadcast = message => {
    try {
      Promise.resolve(runtime.sendMessage(message)).catch(() => {});
    } catch {
      /* no listener: the panel/popup is closed */
    }
  };
  const snapshot = () => toMessage(ctrl.listStates());
  const queue = new DubQueue({ process: async (row, progress, signal) =>
    preprocess(row, await rpc(runtime, { type: "pl.queue.settings" }), progress, signal) });

  const compact = new Map();
  async function stopListeners(id) {
    const listening = compact.get(id);
    if (listening) {
      broadcast({ type: "pl.compact.cancel", lease: listening.lease });
      await listening.released;
    }
    if (compactSession.videoId === id && compactSession.sessionOpen) {
      await stopCompactHost();
    }
    const matching = ctrl.listStates().filter(task => videoIdentity(task.url) === id);
    await Promise.all(matching.map(task => ctrl.stop(task.tabId)));
  }

  // --- Offscreen queue preview player ---
  let preview = null; // { id, audio, url, timer }
  function getPreviewState() {
    if (!preview?.audio) return { playing: false, id: "", currentTime: 0, duration: 0 };
    return {
      playing: !preview.audio.paused && !preview.audio.ended,
      id: preview.id,
      currentTime: Number(preview.audio.currentTime) || 0,
      duration: Number.isFinite(preview.audio.duration) ? preview.audio.duration : 0,
    };
  }
  function emitPreviewState() {
    broadcast({ type: "pl.preview.state", state: getPreviewState() });
  }
  function stopPreview() {
    if (!preview) return;
    if (preview.timer) clearInterval(preview.timer);
    try {
      preview.audio.onended = preview.audio.onerror = null;
      preview.audio.pause();
      preview.audio.src = "";
    } catch { /* ignore */ }
    if (preview.url) {
      const u = preview.url;
      setTimeout(() => { try { URL.revokeObjectURL(u); } catch {} }, 1500);
    }
    preview = null;
    emitPreviewState();
  }
  async function startPreview(id) {
    stopPreview();
    await stopCompactHost();
    const archive = await loadFullMediaArchive(id);
    const blob = archive?.compactAudioBlob || archive?.audioBlob;
    if (!blob) throw new Error("音频缓存已清除或过期，请重新处理");
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    preview = { id, audio, url, timer: null };
    audio.onended = () => stopPreview();
    audio.onerror = () => stopPreview();
    await audio.play();
    preview.timer = setInterval(emitPreviewState, 500);
    emitPreviewState();
    return getPreviewState();
  }

  // --- Offscreen pure-audio ("compact") host ---
  const compactCtrl = new InterpretController({
    audioOnly: true,
    video: videoCall,
    run: runPlannedInterpret,
    engineOptions,
  });
  let compactStream = null;
  let compactAudioEl = null;
  let compactAudioUrl = null;
  let compactTimer = null;
  const compactSession = {
    sessionOpen: false,
    playing: false,
    pendingAutoplay: false,
    fullGenerating: false,
    complete: false,
    rate: 1.0,
    message: "",
    caption: null,
    tabId: null,
    videoId: "",
    title: "",
    url: "",
    segments: [],
    archiveDuration: 0,
    archiveCues: [],
    revision: 0,
  };

  compactCtrl.setAudioProviders({
    getPlayhead: () => (compactStream ? compactStream.getCurrentSourceTime() : 0),
    getScheduledTime: () => {
      if (compactStream) return compactStream.getScheduledSourceTime();
      if (compactSession.segments.length > 0) {
        const last = compactSession.segments[compactSession.segments.length - 1];
        return Number.isFinite(last.end) ? last.end : 0;
      }
      return 0;
    },
    isActive: () => Boolean(
      compactSession.playing ||
      compactSession.pendingAutoplay ||
      (compactStream && !["stopped", "idle", "paused"].includes(compactStream.state))
    ),
  });

  function compactCurrentTime() {
    if (compactStream) return compactStream.getCurrentPlaybackTime();
    if (compactAudioEl) return Number(compactAudioEl.currentTime) || 0;
    return 0;
  }

  function compactDuration() {
    if (compactStream) return compactStream.getTotalDuration();
    if (compactAudioEl) {
      return Number.isFinite(compactAudioEl.duration) && compactAudioEl.duration > 0
        ? compactAudioEl.duration
        : compactSession.archiveDuration || 0;
    }
    if (compactSession.segments.length > 0) {
      return compactSession.segments.reduce((s, x) => s + (Number(x.duration) || 0), 0);
    }
    return compactSession.archiveDuration || 0;
  }

  function getCompactState() {
    return {
      sessionOpen: compactSession.sessionOpen,
      playing: compactSession.playing,
      pendingAutoplay: compactSession.pendingAutoplay,
      fullGenerating: compactSession.fullGenerating,
      complete: compactSession.complete,
      rate: compactSession.rate,
      currentTime: compactCurrentTime(),
      duration: compactDuration(),
      message: compactSession.message,
      caption: compactSession.caption,
      tabId: compactSession.tabId,
      videoId: compactSession.videoId,
      title: compactSession.title,
      url: compactSession.url,
      bufferedCount: compactSession.segments.length,
    };
  }

  function emitCompactState() {
    broadcast({ type: "pl.compact.state", state: getCompactState() });
  }

  function stopCompactTicker() {
    if (compactTimer) {
      clearInterval(compactTimer);
      compactTimer = null;
    }
  }

  function startCompactTicker() {
    stopCompactTicker();
    compactTimer = setInterval(() => {
      if (!compactSession.playing) {
        stopCompactTicker();
        return;
      }
      emitCompactState();
    }, 250);
  }

  function disposeCompactAudioEl() {
    if (compactAudioEl) {
      try {
        compactAudioEl.onended = compactAudioEl.onerror = compactAudioEl.ontimeupdate = null;
        compactAudioEl.pause();
        compactAudioEl.src = "";
      } catch { /* ignore */ }
      compactAudioEl = null;
    }
    if (compactAudioUrl) {
      const u = compactAudioUrl;
      setTimeout(() => { try { URL.revokeObjectURL(u); } catch {} }, 1500);
      compactAudioUrl = null;
    }
  }

  async function stopCompactHost() {
    compactSession.revision++;
    compactSession.sessionOpen = false;
    compactSession.playing = false;
    compactSession.pendingAutoplay = false;
    compactSession.fullGenerating = false;
    compactSession.message = "";
    compactSession.caption = null;
    if (!compactSession.complete) compactSession.segments = [];
    stopCompactTicker();
    if (compactSession.tabId) await compactCtrl.stop(compactSession.tabId).catch(() => {});
    if (compactStream) {
      try { compactStream.stop(); } catch {}
      compactStream = null;
    }
    disposeCompactAudioEl();
    emitCompactState();
  }

  async function startCompactStreamHost() {
    const rev = compactSession.revision;
    disposeCompactAudioEl();
    if (!compactStream) {
      compactStream = new StreamingAudioPlayer({
        gapMs: 0,
        initialBufferCount: 1,
        playbackRate: compactSession.rate,
        AudioContextClass: typeof AudioContext !== "undefined" ? AudioContext : null,
        onItemStart: (item) => {
          compactSession.caption = { zh: item.zh || "", src: item.src || "" };
          emitCompactState();
        },
        onQueueUpdate: () => emitCompactState(),
        onEnded: () => {
          compactSession.playing = false;
          stopCompactTicker();
          emitCompactState();
        },
        onError: () => {
          void stopCompactHost();
        },
      });
      const player = compactStream;
      for (const seg of [...compactSession.segments]) {
        await player.enqueue(seg);
        if (compactStream !== player) return;
      }
      if (compactSession.complete) player.closeStream();
    }
    if (compactSession.tabId) {
      await videoCall(compactSession.tabId, "control", { action: "pause", system: false }).catch(() => {});
    }
    if (rev !== compactSession.revision || !compactStream) return;
    compactSession.playing = true;
    await compactStream.play();
    startCompactTicker();
    emitCompactState();
  }

  async function startCompactArchiveHost(blob, archive) {
    const rev = compactSession.revision;
    if (compactStream) {
      try { compactStream.stop(); } catch {}
      compactStream = null;
    }
    disposeCompactAudioEl();
    compactAudioUrl = URL.createObjectURL(blob);
    compactAudioEl = new Audio(compactAudioUrl);
    compactAudioEl.playbackRate = compactSession.rate;
    compactAudioEl.preservesPitch = true;
    compactSession.archiveDuration = archive?.compactDuration || archive?.duration || 0;
    compactSession.archiveCues = archive?.compactCues?.length ? archive.compactCues : (archive?.cues || []);
    if (compactSession.tabId) {
      await videoCall(compactSession.tabId, "control", { action: "pause", system: false }).catch(() => {});
    }
    if (rev !== compactSession.revision || !compactAudioEl) return;
    compactSession.playing = true;
    compactSession.complete = true;
    compactAudioEl.onended = () => {
      compactSession.playing = false;
      stopCompactTicker();
      emitCompactState();
    };
    compactAudioEl.onerror = () => { void stopCompactHost(); };
    compactAudioEl.ontimeupdate = () => {
      if (!compactAudioEl) return;
      const cur = compactAudioEl.currentTime || 0;
      const cue = compactSession.archiveCues.find(c => {
        const s = Number.isFinite(c.compactStart) ? c.compactStart : c.start;
        const e = Number.isFinite(c.compactEnd) ? c.compactEnd : c.end;
        return s <= cur && e >= cur;
      });
      if (cue) compactSession.caption = { zh: cue.zh || "", src: cue.src || "" };
    };
    await compactAudioEl.play();
    startCompactTicker();
    emitCompactState();
  }

  compactCtrl.subscribe((event, taskState) => {
    if (!compactSession.sessionOpen) return;
    if (event?.type === "status") compactSession.message = event.status?.message || "";
    if (event?.type === "generation_progress") {
      compactSession.message = `已就绪 ${event.ready}/${event.total} 段 · 已复用 ${event.reused} 段 · 新生成 ${event.generated} 段`;
    }
    if (event?.type === "warn") compactSession.message = event.message;
    if (event?.type === "dub_segment" && event.segment) {
      compactSession.segments.push(event.segment);
      if (compactStream) void compactStream.enqueue(event.segment);
      if (compactSession.pendingAutoplay && compactSession.segments.length >= 1) {
        compactSession.pendingAutoplay = false;
        void startCompactStreamHost().catch(err => {
          compactSession.message = "纯享播放失败：" + err.message;
          void stopCompactHost();
        });
      }
    }
    if (event?.type === "dub_partial") {
      compactSession.complete = false;
      compactSession.fullGenerating = false;
      compactSession.message = "部分片段未能生成，可播放已完成内容；重试会复用已完成缓存。";
      compactStream?.closeStream();
    }
    if (event?.type === "dub_complete") {
      compactSession.complete = true;
      compactStream?.closeStream();
    }
    if (event?.type === "archive_saved" && event.archive) {
      compactSession.fullGenerating = false;
      compactSession.complete = true;
      compactSession.message = "完整音频已保存，可播放或下载（缓存保留 7 天）";
    }
    if (event?.type === "error" || event?.type === "stopped") {
      compactSession.pendingAutoplay = false;
      if (event?.type === "error") compactSession.message = "纯享音频：" + event.error;
      compactSession.fullGenerating = false;
      compactSession.complete = event?.type === "stopped" && event.result?.complete !== false;
      compactStream?.closeStream();
    }
    if (taskState?.tabId) compactSession.tabId = taskState.tabId;
    emitCompactState();
  });

  async function toggleCompactHost({ tab, settings }) {
    stopPreview();
    if (tab?.id && ctrl.isRunning(tab.id)) await ctrl.stop(tab.id);
    const targetVid = videoIdentity(tab?.url);
    if (compactSession.sessionOpen && targetVid && compactSession.videoId && targetVid !== compactSession.videoId) {
      await stopCompactHost();
    }
    compactSession.sessionOpen = true;
    if (tab?.id) compactSession.tabId = tab.id;
    if (tab?.url) {
      compactSession.url = tab.url;
      compactSession.videoId = targetVid;
    }
    if (tab?.title) compactSession.title = tab.title;

    if (compactSession.pendingAutoplay) {
      await stopCompactHost();
      return getCompactState();
    }
    if (compactSession.playing) {
      if (compactStream) await compactStream.pause();
      if (compactAudioEl) compactAudioEl.pause();
      compactSession.playing = false;
      stopCompactTicker();
      emitCompactState();
      return getCompactState();
    }
    if (compactStream && compactStream.state === "idle" && compactSession.complete) {
      compactStream.stop();
      compactStream = null;
    }
    if (compactStream && compactStream.state === "paused") {
      if (compactSession.tabId) await videoCall(compactSession.tabId, "control", { action: "pause", system: false }).catch(() => {});
      await compactStream.play();
      compactSession.playing = true;
      startCompactTicker();
      emitCompactState();
      return getCompactState();
    }
    if (compactAudioEl && compactAudioEl.paused) {
      if (compactSession.tabId) await videoCall(compactSession.tabId, "control", { action: "pause", system: false }).catch(() => {});
      await compactAudioEl.play();
      compactSession.playing = true;
      startCompactTicker();
      emitCompactState();
      return getCompactState();
    }
    if (compactSession.segments.length > 0) {
      await startCompactStreamHost();
      return getCompactState();
    }
    const vid = compactSession.videoId;
    const archive = vid ? await loadFullMediaArchive(vid) : null;
    const currentArchive = archive?.processingVersion === dubArchiveVersion(settings?.asr) ? archive : null;
    const blob = currentArchive?.compactAudioBlob || currentArchive?.audioBlob;
    if (blob) {
      await startCompactArchiveHost(blob, currentArchive);
      return getCompactState();
    }
    if (!tab?.id) throw new Error("请先打开要播放的视频标签页");
    if (!isModelReady(resolveModel(settings, "text"))) throw new Error("未配置翻译文本模型");
    if (!isTtsReady(settings?.tts)) throw new Error("纯享音频需要先配置语音合成（TTS）");
    compactSession.pendingAutoplay = true;
    compactSession.complete = false;
    compactSession.segments = [];
    compactSession.message = "正在准备纯享音频，首段就绪后自动开播…";
    emitCompactState();
    void compactCtrl.start({ tab, settings, generateFull: true }).catch(err => {
      compactSession.message = "纯享启动失败：" + (err?.message || err);
      void stopCompactHost();
    });
    return getCompactState();
  }

  async function generateFullCompactHost({ tab, settings }) {
    stopPreview();
    if (compactSession.fullGenerating) {
      await stopCompactHost();
      return getCompactState();
    }
    if (!tab?.id) throw new Error("请先打开视频标签页");
    await stopCompactHost();
    if (ctrl.isRunning(tab.id)) await ctrl.stop(tab.id);
    const vid = videoIdentity(tab.url);
    compactSession.sessionOpen = true;
    compactSession.tabId = tab.id;
    compactSession.url = tab.url || "";
    compactSession.title = tab.title || "";
    compactSession.videoId = vid;
    const archive = vid ? await loadFullMediaArchive(vid) : null;
    if (archive?.complete && archive.compactAudioBlob && archive.processingVersion === dubArchiveVersion(settings?.asr)) {
      compactSession.complete = true;
      compactSession.message = "已复用完整音频，无需重新翻译或合成；可直接播放或下载。";
      emitCompactState();
      return getCompactState();
    }
    if (!isModelReady(resolveModel(settings, "text"))) throw new Error("未配置翻译文本模型");
    if (!isTtsReady(settings?.tts)) throw new Error("请先配置语音合成（TTS）");
    compactSession.segments = [];
    compactSession.complete = false;
    compactSession.fullGenerating = true;
    compactSession.message = "正在后台生成整段纯享音频，关闭弹窗也会继续完成。";
    emitCompactState();
    void compactCtrl.start({ tab, settings, generateFull: true }).catch(err => {
      compactSession.fullGenerating = false;
      compactSession.message = "完整生成失败：" + (err?.message || err);
      emitCompactState();
    });
    return getCompactState();
  }

  function liveJobs() {
    return ctrl.getRunningTasks().sort((a, b) => Number(b.tabId === ctrl.currentTabId) - Number(a.tabId === ctrl.currentTabId))
      .map(task => ({ id: videoIdentity(task.url), url: task.url, title: task.title, status: "live", detail: task.message }))
      .concat([...compact.values()].map(({ job }) => ({ id: job.id, url: job.url, title: job.title, status: "live" })))
      .concat(compactSession.sessionOpen && compactSession.videoId
        ? [{ id: compactSession.videoId, url: compactSession.url, title: compactSession.title, status: "live", detail: compactSession.message }]
        : []);
  }

  // The controller drops a finished task right after its final notify; reading
  // the task list a microtask later keeps mirrors from holding stale tasks.
  ctrl.subscribe((event, state) => {
    const payload = { event: toMessage(event), state: toMessage(state) };
    queueMicrotask(() => broadcast({ type: INTERPRET_EVENT, ...payload, tasks: snapshot() }));
  });

  function resumeQueue() {
    void queue.drain().then(() => broadcast({ type: "pl.queue.idle" }))
      .catch(err => console.error("[dub-queue]", err));
  }

  async function handle(msg) {
    switch (msg?.op) {
      case "compactClaim": {
        if (!/^pagelens-compact:[a-f0-9-]{36}$/.test(msg.lease)) throw Error("无效的音频任务");
        const id = msg.job.id;
        await queue.claimLive(id);
        const released = navigator.locks.request(msg.lease, () => {
          compact.delete(id);
          queue.live.delete(id);
          resumeQueue();
        });
        compact.set(id, { lease: msg.lease, released, job: msg.job });
        await queue.enqueue(msg.job);
        await queue.setPaused(id, false);
        resumeQueue();
        return { ok: true };
      }
      case "compactToggle":
        return { ok: true, state: await toggleCompactHost(msg) };
      case "compactGenerateFull":
        return { ok: true, state: await generateFullCompactHost(msg) };
      case "compactSeek": {
        const r = Math.max(0, Math.min(1, Number(msg.ratio) || 0));
        if (compactStream) {
          const total = compactStream.getTotalDuration();
          if (total > 0) await compactStream.seekToTime(r * total);
        } else if (compactAudioEl) {
          const dur = compactDuration();
          if (dur > 0) compactAudioEl.currentTime = Math.max(0, Math.min(dur, r * dur));
        }
        emitCompactState();
        return { ok: true, state: getCompactState() };
      }
      case "compactRate": {
        const idx = COMPACT_RATES.indexOf(compactSession.rate);
        compactSession.rate = COMPACT_RATES[(idx + 1) % COMPACT_RATES.length];
        if (compactStream) compactStream.setPlaybackRate(compactSession.rate);
        if (compactAudioEl) compactAudioEl.playbackRate = compactSession.rate;
        emitCompactState();
        return { ok: true, state: getCompactState() };
      }
      case "compactStop":
        await stopCompactHost();
        return { ok: true, state: getCompactState() };
      case "compactState":
        return { ok: true, state: getCompactState() };
      case "queuePreviewPlay":
        return { ok: true, state: await startPreview(msg.id) };
      case "queuePreviewStop":
        stopPreview();
        return { ok: true, state: getPreviewState() };
      case "queuePreviewState":
        return { ok: true, state: getPreviewState() };
      case "queueAdd":
        await queue.enqueue(msg.job);
        resumeQueue();
        return { ok: true };
      case "queueResume":
        resumeQueue();
        return { ok: true };
      case "queuePause":
      case "queueContinue":
        await queue.setPaused(msg.id, msg.op === "queuePause");
        if (msg.op === "queuePause") await stopListeners(msg.id);
        resumeQueue();
        return { ok: true };
      case "queueMove":
        await queue.move(msg.id, msg.direction);
        resumeQueue();
        return { ok: true };
      case "queueList":
        return { ok: true, jobs: await queue.list(), live: liveJobs() };
      case "queueDelete": {
        if (preview?.id === msg.id) stopPreview();
        await queue.setPaused(msg.id, true);
        await stopListeners(msg.id);
        await queue.remove(msg.id);
        broadcast({ type: "pl.queue.idle" });
        return { ok: true };
      }
      case "start": {
        const tab = msg.tab;
        if (!tab?.id) throw new Error("没有可操作的标签页");
        stopPreview();
        if (compactSession.sessionOpen) await stopCompactHost();
        if (ctrl.isRunning(tab.id)) {
          await ctrl.stop(tab.id);
          return { ok: true };
        }
        if (msg.job) {
          await queue.claimLive(msg.job.id);
          resumeQueue();
        }
        ctrl.start({
          tab,
          settings: msg.settings,
          run: async opts => {
            const archive = await loadTimelineArchive(tab.url);
            opts.signal.throwIfAborted();
            if (archive) {
              const player = await opts.video("state");
              opts.signal.throwIfAborted();
              if (!(archive.duration > 0 && player?.duration > 0 && Math.abs(archive.duration - player.duration) > 3)) {
                return playTimelineArchive(archive, opts);
              }
            }
            if (msg.job) {
              await queue.enqueue(msg.job);
              await queue.setPaused(msg.job.id, false);
            }
            return runPlannedInterpret(opts);
          },
          generateFull: Boolean(msg.job || msg.generateFull),
          onCaptionsReady: captions => broadcast({
            type: INTERPRET_EVENT,
            event: { type: "captions_ready", captions: toMessage(captions), tabId: tab.id },
            tasks: snapshot(),
          }),
        }).catch(err => console.error("[interpret-host] start", err)).finally(() => {
          if (msg.job) { queue.live.delete(msg.job.id); resumeQueue(); }
        });
        return { ok: true };
      }
      case "stop":
        await ctrl.stop(msg.tabId);
        return { ok: true };
      case "list":
        return { ok: true, tasks: snapshot(), currentTabId: ctrl.currentTabId };
      case "busy":
        return {
          ok: true,
          busy:
            Boolean(queue.worker) ||
            queue.live.size > 0 ||
            Boolean(preview && !preview.audio?.paused) ||
            compactSession.sessionOpen ||
            compactSession.playing ||
            compactSession.fullGenerating ||
            compactCtrl.listStates().some(isActiveState) ||
            ctrl.listStates().some(isActiveState) ||
            Boolean(isBusy()),
        };
      case "toggleOriginalAudio":
        return { ok: true, originalAudioOn: await ctrl.toggleOriginalAudio(msg.tabId) };
      case "editLine":
        await ctrl.editCurrentLine(msg.tabId, msg.text);
        return { ok: true };
      case "tabRemoved":
        if (compactSession.tabId === msg.tabId && compactSession.sessionOpen) await stopCompactHost();
        await ctrl.handleTabRemoved(msg.tabId);
        return { ok: true };
      default:
        return { ok: false, error: `未知同传指令 ${msg?.op || ""}` };
    }
  }

  runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== INTERPRET_HOST) return false;
    handle(msg).then(sendResponse, err => sendResponse({ ok: false, error: errorText(err) }));
    return true;
  });

  return { controller: ctrl, handle };
}
