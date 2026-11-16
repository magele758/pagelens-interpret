import "./panel-log.js";
import { bindDubQueue } from "./dub-queue-ui.js";
import {
  changeCompactRate,
  clearCurrentDubbingCache,
  closeCompactPlayer,
  downloadCompactAudio,
  generateFullCompactAudio,
  getCompactDuration,
  regenerateCurrentDubbing,
  seekCompactPlayback,
  syncCompactHostState,
  toggleCompactPlayback,
  toggleDubPlayback,
} from "./compact-player.js";
import { $, on } from "./dom.js";
import {
  applyMediaLayout,
  backToVideoTab,
  renderMediaChrome,
  toggleMiniPlayback,
  toggleVideoPicker,
} from "./media-chrome.js";
import { pushError } from "./messages.js";
import {
  applyUiFont,
  readUiPref,
  renderModelLine,
  setModelLineMeta,
  writeUiPref,
} from "./model-line.js";
import { copyText, nativeInstallCommand, paintNativeHostStatus, refreshNativeHost } from "./native-host-ui.js";
import { bindSettingsPage, settingsPage } from "./panel-refs.js";
import { downloadText, resolveWindowId, setView } from "./session.js";
import { refreshTtsRefLabel, renderSettingsForm } from "./settings-form.js";
import { createSettingsPage } from "./settings-page.js";
import { state } from "./state.js";
import { refreshTab } from "./tab-context.js";
import { syncTextCatalog } from "./text-providers-ui.js";
import { applyUiTheme, bindThemeEditor } from "./theme.js";
import {
  startInterpret,
  toggleOriginalAudio,
} from "./video-actions.js";
import { cleanExpiredMediaArchives } from "../lib/audio-composer.js";
import { injectVideo } from "../lib/chrome.js";
import { exportDebugLogFresh } from "../lib/debug-log.js";
import {
  SYNC_APPLIED_MSG,
  SYNC_NOW_MSG,
  SYNC_STATUS_MSG,
  resolveSyncPeerId,
  saveSyncPeerId,
} from "../lib/interpret-sync.js";
import { testLangfuseConnection } from "../lib/langfuse.js";
import { formatTime } from "../lib/prompts.js";
import {
  applyOptionalLocalSettings,
  defaultSettings,
  isModelReady,
  loadSettings,
  normalizeSettings,
  resolveModel,
  saveSettings,
} from "../lib/storage.js";
import { getSharedAudioContext } from "../lib/streaming-audio-player.js";
import { abortRecording } from "../lib/tab-audio.js";

const queryParams = typeof location !== "undefined" ? new URLSearchParams(location.search) : new URLSearchParams();
const UI_MODE = queryParams.get("mode") || (queryParams.get("view") === "settings" ? "tab" : "sidepanel");
const INITIAL_VIEW = queryParams.get("view") === "settings" ? "settings" : "chat";

if (typeof document !== "undefined") {
  document.documentElement.dataset.mode = UI_MODE;
}

function paintSyncUi(status) {
  const pill = $("btn-sync-pill");
  const detail = $("sync-status-text");
  if (!status) return;
  if (pill) {
    pill.classList.remove("ok", "bad");
    if (status.connected) {
      pill.textContent = "已同步";
      pill.classList.add("ok");
      const time = status.lastSyncAt ? new Date(status.lastSyncAt).toLocaleTimeString() : "刚刚";
      pill.title = `已与 PageLens 同步（${time}），点击立即再同步`;
    } else if (status.lastError) {
      pill.textContent = "同步离线";
      pill.classList.add("bad");
      pill.title = `未能连接 PageLens（${status.lastError}），请确认 PageLens 已启用后点击重试`;
    } else {
      pill.textContent = "同步";
    }
  }
  if (detail) {
    detail.className = status.connected ? "status ok" : status.lastError ? "status bad" : "status";
    if (status.connected) {
      const time = status.lastSyncAt ? new Date(status.lastSyncAt).toLocaleTimeString() : "刚刚";
      const counts = status.lastResult
        ? ` · 拉取 ${status.lastResult.pulled || 0} / 推送 ${status.lastResult.pushed || 0}`
        : "";
      detail.textContent = `已连接 PageLens · 上次同步 ${time}${counts}`;
    } else {
      detail.textContent = status.lastError
        ? `未连接 PageLens：${status.lastError}（请确认 PageLens 扩展已启用）`
        : "尚未同步";
    }
  }
}

async function triggerSyncNow(reason = "manual") {
  const pill = $("btn-sync-pill");
  if (pill) pill.textContent = "同步中…";
  try {
    const res = await chrome.runtime.sendMessage({ type: SYNC_NOW_MSG, reason });
    if (res?.status) paintSyncUi(res.status);
    return res;
  } catch (err) {
    paintSyncUi({ connected: false, lastError: err?.message || String(err) });
    return null;
  }
}

function openDetailedSettings() {
  if (UI_MODE === "popup") {
    const url = chrome.runtime.getURL("sidepanel/index.html?view=settings");
    chrome.tabs?.create?.({ url }).then(() => window.close()).catch(() => {});
    return;
  }
  if (state.view === "settings") {
    setView("chat");
    return;
  }
  renderSettingsForm();
  setView("settings");
}

function wire() {
  if (UI_MODE === "popup") {
    $("btn-open-sidepanel")?.classList.remove("hidden");
    $("btn-open-sidepanel")?.addEventListener("click", async () => {
      try {
        const winId = await resolveWindowId();
        if (winId != null && chrome.sidePanel?.open) {
          await chrome.sidePanel.open({ windowId: winId });
          window.close();
        }
      } catch (err) {
        pushError("无法打开侧栏：" + (err?.message || err));
      }
    });
  }

  if (!settingsPage) {
    bindSettingsPage(createSettingsPage({
      root: $("view-settings"),
      getSettings: () => state.settings,
      onModelChange: (value) => {
        const select = $("text-model-pick");
        if (!select) return;
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      },
    }));
  }

  $("btn-sync-pill")?.addEventListener("click", () => {
    void triggerSyncNow("manual");
  });
  $("btn-sync-now")?.addEventListener("click", async () => {
    const peerInput = $("sync-peer-id");
    const statusEl = $("sync-status-text");
    try {
      if (peerInput) await saveSyncPeerId(peerInput.value);
      if (statusEl) { statusEl.textContent = "正在与 PageLens 双向同步…"; statusEl.className = "status"; }
      await triggerSyncNow("manual");
      state.settings = await loadSettings();
      renderSettingsForm();
      renderModelLine();
    } catch (err) {
      if (statusEl) { statusEl.textContent = err?.message || String(err); statusEl.className = "status bad"; }
    }
  });

  $("btn-debug-export")?.addEventListener("click", async () => {
    const json = await exportDebugLogFresh();
    downloadText(`pagelens-interpret-debug-${Date.now()}.json`, json, "application/json");
  });

  $("text-model-pick")?.addEventListener("change", async (e) => {
    const value = String(e.target.value || "");
    const sep = value.indexOf("::");
    if (sep < 0) return;
    state.settings.textRef = { providerId: value.slice(0, sep), modelId: value.slice(sep + 2) };
    syncTextCatalog();
    try {
      state.settings = await saveSettings(state.settings);
    } catch {
      /* keep local selection */
    }
    renderModelLine();
  });

  try {
    on("btn-settings", "click", () => openDetailedSettings());
    on("btn-media-toggle", "click", () => {
      state.mediaExpanded = !state.mediaExpanded;
      writeUiPref("mediaExpanded", state.mediaExpanded);
      applyMediaLayout();
      renderMediaChrome();
    });
    on("btn-tasks-toggle", "click", () => {
      state.tasksExpanded = !state.tasksExpanded;
      writeUiPref("tasksExpanded", state.tasksExpanded);
      applyMediaLayout();
    });
    on("btn-media-mini-pause", "click", () => toggleMiniPlayback());
    on("btn-back-video", "click", () => backToVideoTab());
    on("btn-add-video", "click", () => toggleVideoPicker());
    on("btn-download-audio", "click", () => downloadCompactAudio());
    on("btn-back", "click", () => {
      if (UI_MODE === "tab") {
        window.close();
        return;
      }
      setView("chat");
    });

    bindDubQueue(toggleDubPlayback);

    $("btn-interpret")?.addEventListener("click", () => {
      getSharedAudioContext();
      startInterpret();
    });
    $("btn-compact-player")?.addEventListener("click", () => {
      getSharedAudioContext();
      $("compact-player-bar")?.classList.remove("hidden");
      void toggleCompactPlayback();
    });
    $("cp-play-btn")?.addEventListener("click", () => {
      toggleCompactPlayback();
    });
    $("cp-rate-btn")?.addEventListener("click", () => changeCompactRate());
    $("btn-generate-full")?.addEventListener("click", () => generateFullCompactAudio().catch(err => pushError(err.message)));
    $("btn-clear-dub-cache")?.addEventListener("click", () => clearCurrentDubbingCache().catch(err => pushError(err.message)));
    $("cp-regen-btn")?.addEventListener("click", () => regenerateCurrentDubbing());
    $("btn-regen-dub")?.addEventListener("click", () => regenerateCurrentDubbing());
    $("cp-download-btn")?.addEventListener("click", () => downloadCompactAudio());
    $("cp-close-btn")?.addEventListener("click", () => closeCompactPlayer());
    const cpSlider = $("cp-slider");
    if (cpSlider) {
      cpSlider.addEventListener("input", (e) => {
        cpSlider.dataset.dragging = "true";
        const ratio = Number(e.target.value) / 1000;
        const dur = getCompactDuration();
        const timeEl = $("cp-time");
        if (timeEl && dur > 0) {
          timeEl.textContent = `${formatTime(ratio * dur)} / ${formatTime(dur)}`;
        }
      });
      cpSlider.addEventListener("change", (e) => {
        delete cpSlider.dataset.dragging;
        const ratio = Number(e.target.value) / 1000;
        seekCompactPlayback(ratio);
      });
    }
    $("btn-play-archive")?.addEventListener("click", () => toggleDubPlayback());
    $("btn-original-audio")?.addEventListener("click", () => toggleOriginalAudio());
    const primeAudioContext = () => {
      try {
        const ctx = typeof getSharedAudioContext === "function" ? getSharedAudioContext() : null;
        if (ctx && ctx.state === "suspended") {
          ctx.resume().catch(() => {});
        }
      } catch {}
    };
    window.addEventListener("click", primeAudioContext, { capture: true, passive: true });
    window.addEventListener("pointerdown", primeAudioContext, { capture: true, passive: true });
    window.addEventListener("keydown", primeAudioContext, { capture: true, passive: true });

    $("btn-video-switch")?.addEventListener("click", async () => {
      if (!state.tab?.id) return;
      const n = Number(state.pack?.videoCount) || (Array.isArray(state.pack?.videos) ? state.pack.videos.length : 0);
      if (n < 2) return;
      const cur = Number.isInteger(state.pack?.videoIndex) ? state.pack.videoIndex : 0;
      const next = (cur + 1) % n;
      try {
        await injectVideo(state.tab.id, "select", { index: next });
        await refreshTab();
      } catch (err) {
        pushError("无法切换画面：" + (err?.message || err));
      }
    });

    on("btn-save", "click", async () => {
      const button = $("btn-save");
      button.disabled = true;
      try {
        if ($("sync-peer-id")) {
          await saveSyncPeerId($("sync-peer-id").value);
        }
        if ($("langfuse-enabled")) {
          if (!state.settings.langfuse) state.settings.langfuse = {};
          state.settings.langfuse.enabled = $("langfuse-enabled").checked;
          if ($("langfuse-url")) state.settings.langfuse.baseUrl = $("langfuse-url").value.trim();
          if ($("langfuse-pk")) state.settings.langfuse.publicKey = $("langfuse-pk").value.trim();
          if ($("langfuse-sk")) state.settings.langfuse.secretKey = $("langfuse-sk").value.trim();
          if ($("langfuse-env")) state.settings.langfuse.environment = $("langfuse-env").value.trim();
        }
        state.settings = await saveSettings(state.settings);
        applyUiFont(state.settings.uiFont);
        renderModelLine();
        $("save-status").textContent = "已保存到本机并同步";
        $("save-status").className = "status ok";
        settingsPage?.refreshSummary();
      } catch (error) {
        $("save-status").textContent = "保存失败，请重试：" + (error.message || String(error));
        $("save-status").className = "status bad";
      } finally {
        button.disabled = false;
      }
    });

    $("langfuse-enabled")?.addEventListener("change", (e) => {
      if (!state.settings.langfuse) state.settings.langfuse = {};
      state.settings.langfuse.enabled = e.target.checked;
    });
    $("langfuse-url")?.addEventListener("input", (e) => {
      if (!state.settings.langfuse) state.settings.langfuse = {};
      state.settings.langfuse.baseUrl = e.target.value.trim();
    });
    $("langfuse-pk")?.addEventListener("input", (e) => {
      if (!state.settings.langfuse) state.settings.langfuse = {};
      state.settings.langfuse.publicKey = e.target.value.trim();
    });
    $("langfuse-sk")?.addEventListener("input", (e) => {
      if (!state.settings.langfuse) state.settings.langfuse = {};
      state.settings.langfuse.secretKey = e.target.value.trim();
    });
    $("langfuse-env")?.addEventListener("input", (e) => {
      if (!state.settings.langfuse) state.settings.langfuse = {};
      state.settings.langfuse.environment = e.target.value.trim();
    });
    $("btn-langfuse-test")?.addEventListener("click", async () => {
      const status = $("langfuse-status");
      if (!status) return;
      status.textContent = "连接测试中…";
      status.className = "status";
      const cfg = {
        baseUrl: $("langfuse-url")?.value?.trim() || state.settings?.langfuse?.baseUrl,
        publicKey: $("langfuse-pk")?.value?.trim() || state.settings?.langfuse?.publicKey,
        secretKey: $("langfuse-sk")?.value?.trim() || state.settings?.langfuse?.secretKey,
      };
      const res = await testLangfuseConnection(cfg);
      status.textContent = res.message;
      status.className = res.ok ? "status ok" : "status bad";
    });
    bindThemeEditor(state);
    on("ui-font", "change", (e) => {
      state.settings.uiFont = e.target.value;
      applyUiFont(state.settings.uiFont);
    });
    $("native-shell")?.addEventListener("change", (e) => {
      state.settings.nativeShell = e.target.checked;
      paintNativeHostStatus(state.nativeHost);
      renderModelLine();
    });
    $("btn-native-copy-id")?.addEventListener("click", async () => {
      try {
        await copyText(chrome.runtime.id);
        paintNativeHostStatus(state.nativeHost, "已复制扩展 ID");
      } catch (err) {
        paintNativeHostStatus(state.nativeHost, err.message || String(err));
      }
    });
    $("btn-native-copy-install")?.addEventListener("click", async () => {
      try {
        await copyText(nativeInstallCommand());
        paintNativeHostStatus(state.nativeHost, "已复制安装命令");
      } catch (err) {
        paintNativeHostStatus(state.nativeHost, err.message || String(err));
      }
    });
    $("btn-native-test")?.addEventListener("click", async () => {
      await refreshNativeHost();
    });

    chrome.storage?.onChanged?.addListener((changes, area) => {
      if (area === "local" && changes.settings?.newValue) {
        state.settings = normalizeSettings(changes.settings.newValue);
        applyUiFont(state.settings.uiFont);
        applyUiTheme(state.settings.uiTheme, state.settings.uiThemeColors);
        renderModelLine();
        if (state.view === "settings") renderSettingsForm();
      }
    });
    chrome.runtime?.onMessage?.addListener((msg) => {
      if (msg?.type !== SYNC_APPLIED_MSG) return false;
      const kinds = Array.isArray(msg.kinds) ? msg.kinds : [];
      if (kinds.includes("ttsRef")) refreshTtsRefLabel().catch(() => {});
      if (kinds.includes("archive") || kinds.includes("captions")) refreshTab().catch(() => {});
      chrome.runtime.sendMessage({ type: SYNC_STATUS_MSG }).then((res) => {
        if (res?.status) paintSyncUi(res.status);
      }).catch(() => {});
      return false;
    });

    chrome.tabs?.onActivated?.addListener(() => {
      refreshTab();
    });
    chrome.tabs?.onUpdated?.addListener((tabId, info, tab) => {
      if (tab.active && (info.status === "complete" || info.title || info.url)) {
        refreshTab();
      }
    });
    window.addEventListener("pagehide", () => {
      state.recordAbort?.abort();
      state.workAbort?.abort();
      abortRecording();
    });
  } catch (err) {
    console.error("[pagelens-interpret] wire rest", err);
  }
}

function markWired() {
  document.documentElement.dataset.pagelensWired = "1";
  const line = $("model-line");
  if (line) line.dataset.pagelensBoot = "1";
}

async function boot() {
  console.info("[pagelens-interpret] boot", UI_MODE, INITIAL_VIEW);
  try {
    try {
      state.settings = (await applyOptionalLocalSettings()) || (await loadSettings());
      applyUiFont(state.settings.uiFont);
    } catch (err) {
      console.error("[pagelens-interpret] boot settings", err);
      state.settings = defaultSettings();
    }
    applyUiTheme(state.settings.uiTheme, state.settings.uiThemeColors);
    state.mediaExpanded = readUiPref("mediaExpanded", true);
    state.toolsExpanded = readUiPref("toolsExpanded", true);
    state.tasksExpanded = readUiPref("tasksExpanded", true);
    wire();
    markWired();
    applyMediaLayout();
    renderModelLine();
    if ($("sync-peer-id")) {
      $("sync-peer-id").value = await resolveSyncPeerId({ role: "interpret" });
    }
    if (UI_MODE === "tab" && $("btn-back")) {
      $("btn-back").textContent = "关闭设置页";
    }
    console.info("[pagelens-interpret] wired");
  } catch (err) {
    console.error("[pagelens-interpret] boot ui", err);
    setModelLineMeta("启动失败：" + (err?.message || err));
  }
  refreshNativeHost({ silent: true }).catch(() => {});
  await resolveWindowId().catch(() => {});
  const statusRes = await chrome.runtime?.sendMessage?.({ type: SYNC_STATUS_MSG }).catch(() => null);
  if (statusRes?.status) paintSyncUi(statusRes.status);
  if (!statusRes?.status?.connected || !statusRes?.status?.lastSyncAt) {
    await triggerSyncNow("panel-boot");
    state.settings = await loadSettings().catch(() => state.settings);
    applyUiFont(state.settings.uiFont);
    applyUiTheme(state.settings.uiTheme, state.settings.uiThemeColors);
    renderModelLine();
  }
  refreshTab().catch((err) => console.warn("[pagelens-interpret] tab", err));
  syncCompactHostState().catch(() => {});
  cleanExpiredMediaArchives().catch(() => {});
  if (INITIAL_VIEW === "settings" || (!isModelReady(resolveModel(state.settings, "text")) && UI_MODE !== "popup")) {
    try {
      renderSettingsForm();
    } catch (err) {
      console.warn("[pagelens-interpret] settings form", err);
    }
    setView("settings");
  }
}

boot().catch((err) => {
  console.error("[pagelens-interpret] boot", err);
  setModelLineMeta("启动失败：" + (err?.message || err));
});
