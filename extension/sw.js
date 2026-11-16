import { installDubDownloads } from "./lib/dub-downloads.js";
import { handleAudioMessage } from "./lib/tab-audio-sw.js";
import { applyOptionalLocalSettings, normalizeSettings } from "./lib/storage.js";
import { createInterpretRouter } from "./lib/interpret-host-sw.js";
import { installInterpretSync } from "./lib/interpret-sync.js";

applyOptionalLocalSettings().catch(() => {});
createInterpretRouter().install();
installDubDownloads();

const interpretSync = installInterpretSync({ role: "interpret", normalizeSettings });
setTimeout(() => {
  interpretSync.syncWithPeer({ reason: "sw-boot" }).catch(() => {});
}, 1200);

chrome.runtime.onInstalled.addListener(() => {
  applyOptionalLocalSettings().catch(() => {});
  interpretSync.syncWithPeer({ reason: "installed" }).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  applyOptionalLocalSettings().catch(() => {});
  interpretSync.syncWithPeer({ reason: "startup" }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg?.type?.startsWith("pl.audio.")) return;
  handleAudioMessage(msg)
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
  return true;
});
