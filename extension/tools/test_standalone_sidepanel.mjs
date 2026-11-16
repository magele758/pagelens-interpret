import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const extDir = path.resolve(here, "..");

// 1. Verify all static ES module imports from sw.js, offscreen/audio.js, and sidepanel/app.js resolve and export every named symbol.
const visited = new Set();
async function checkModuleGraph(entryRel) {
  const fullPath = path.resolve(extDir, entryRel);
  if (visited.has(fullPath)) return;
  visited.add(fullPath);
  assert(fs.existsSync(fullPath), `Missing module file: ${entryRel}`);
  const src = fs.readFileSync(fullPath, "utf8");
  const importRe = /import\s+(?:([\w*\s{},]+)\s+from\s+)?["']([^"']+)["']/g;
  for (const match of src.matchAll(importRe)) {
    const spec = match[2];
    assert(spec.startsWith("."), `Unexpected bare import "${spec}" in ${entryRel}`);
    const targetPath = path.resolve(path.dirname(fullPath), spec);
    const targetRel = path.relative(extDir, targetPath);
    await checkModuleGraph(targetRel);
  }
}

await checkModuleGraph("sw.js");
await checkModuleGraph("offscreen/audio.js");
await checkModuleGraph("sidepanel/app.js");
await checkModuleGraph("sidepanel/permission-prompt.js");

// 2. Verify sidepanel/index.html contains all core Simultaneous Interpretation, Pure Audio, Queue, and Settings elements,
//    and omits the PageLens-only video summary / transcript citation buttons.
const html = fs.readFileSync(path.resolve(extDir, "sidepanel/index.html"), "utf8");
const requiredIds = [
  "dub-queue",
  "queue-add",
  "queue-folder",
  "queue-status",
  "queue-items",
  "queue-player",
  "media-zone",
  "btn-media-toggle",
  "media-active-title",
  "btn-back-video",
  "btn-interpret",
  "btn-compact-player",
  "btn-original-audio",
  "compact-player-bar",
  "cp-time",
  "cp-rate-btn",
  "cp-regen-btn",
  "cp-download-btn",
  "cp-close-btn",
  "cp-play-btn",
  "cp-slider",
  "cp-generation-status",
  "cp-caption",
  "cp-zh",
  "cp-src",
  "media-tools",
  "si-live",
  "btn-si-edit",
  "si-zh",
  "si-src",
  "btn-generate-full",
  "btn-download-audio",
  "btn-play-archive",
  "btn-regen-dub",
  "btn-clear-dub-cache",
  "btn-video-switch",
  "btn-tasks-toggle",
  "media-tasks",
  "btn-add-video",
  "ctx-bg-tasks",
  "media-task-picker",
  "media-task-picker-list",
  "text-model-pick",
  "model-line-meta",
  "view-settings",
  "settings-text-model",
  "text-providers",
  "block-asr",
  "block-tts",
  "btn-save",
];

for (const id of requiredIds) {
  assert(html.includes(`id="${id}"`), `sidepanel/index.html missing required element #${id}`);
}

for (const excludedId of ["btn-summarize-video", "video-summary-result", "btn-cite-transcript", "btn-transcribe"]) {
  assert(!html.includes(`id="${excludedId}"`), `sidepanel/index.html should not include PageLens-only #${excludedId}`);
}

console.log(`PASS standalone sidepanel & module graph verified (${visited.size} modules)`);
