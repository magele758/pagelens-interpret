import { installDubDownloads } from "./lib/dub-downloads.js";
import { handleAudioMessage } from "./lib/tab-audio-sw.js";
import { applyOptionalLocalSettings } from "./lib/storage.js";
import { createInterpretRouter } from "./lib/interpret-host-sw.js";

applyOptionalLocalSettings().catch(() => {});
createInterpretRouter().install();
installDubDownloads();

chrome.runtime.onInstalled.addListener(() => {
  applyOptionalLocalSettings().catch(() => {});
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  applyOptionalLocalSettings().catch(() => {});
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg?.type?.startsWith("pl.audio.")) return;
  handleAudioMessage(msg)
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
  return true;
});
