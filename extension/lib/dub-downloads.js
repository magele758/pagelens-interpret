import { listDubArchives } from "./audio-composer.js";
import { dubKey } from "./dub-cache.js";
import { offscreenDoc } from "./offscreen-doc.js";

const retryAlarm = "pl.dub.save-retry";

async function finished(downloads, id) {
  let listener;
  try {
    await new Promise((resolve, reject) => {
      const check = state => {
        if (state === "complete") resolve();
        if (state === "interrupted") reject(Error("音频下载中断"));
      };
      listener = change => { if (change.id === id) check(change.state?.current); };
      downloads.onChanged.addListener(listener);
      downloads.search({ id }).then(([item]) => item ? check(item.state) : reject(Error("下载记录已丢失")), reject);
    });
  } finally { downloads.onChanged.removeListener(listener); }
}

async function releaseAudioUrl(url) {
  if (!url || !await offscreenDoc.exists()) return;
  await offscreenDoc.send({ type: "pl.dub.file.release", url }).catch(() => {});
  await offscreenDoc.release();
}

async function saveDubFile(id, version) {
  const hash = (await dubKey(id)).split(":").pop();
  const key = "dub-file:" + hash;
  await navigator.locks.request(key, async () => {
    const store = chrome.storage.local, downloads = chrome.downloads;
    const previous = (await store.get(key))[key];
    if (previous?.version >= version) {
      // Earlier exports also stored completed downloads without a state field.
      if (!previous.pending) return;
      const [item] = await downloads.search({ id: previous.downloadId });
      if (item && item.state !== "interrupted") {
        try {
          await finished(downloads, item.id);
          await store.set({ [key]: { version: previous.version, downloadId: item.id } });
        } finally { await releaseAudioUrl(previous.url); }
        return;
      }
      await releaseAudioUrl(previous.url);
    }
    const result = await offscreenDoc.withDocument(() => offscreenDoc.send({ type: "pl.dub.file", id, version }));
    if (!result.ok) throw Error(result.error || "无法读取配音文件");
    if (!result.url) { await offscreenDoc.release(); return; }
    try {
      const title = (result.title || "视频配音").replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 60).trim() || "视频配音";
      const filename = `PageLens/${title}-${hash.slice(0, 12)}.wav`;
      const downloadId = await downloads.download({ url: result.url, filename, conflictAction: "overwrite", saveAs: false });
      await store.set({ [key]: { version, downloadId, pending: true, url: result.url } });
      await finished(downloads, downloadId);
      await store.set({ [key]: { version, downloadId } });
    } finally {
      await releaseAudioUrl(result.url);
    }
  });
}

export function installDubDownloads() {
  const retry = async err => {
    console.warn("[PageLens] 配音保存失败，将重试", err.message);
    await chrome.alarms.create(retryAlarm, { delayInMinutes: 2 });
  };
  const restore = async () => {
    for (const row of await listDubArchives()) await saveDubFile(row.id, row.added).catch(retry);
  };
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg?.type !== "pl.dub.saved" || sender.id !== chrome.runtime.id) return false;
    saveDubFile(msg.id, msg.version).then(() => reply({ ok: true }), async err => {
      await retry(err);
      reply({ ok: false, error: err.message });
    });
    return true;
  });
  chrome.runtime.onStartup.addListener(() => { void restore().catch(retry); });
  chrome.runtime.onInstalled.addListener(() => { void restore().catch(retry); });
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === retryAlarm) void restore().catch(retry);
  });
}
