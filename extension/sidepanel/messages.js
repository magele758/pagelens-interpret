import { $ } from "./dom.js";
import { state } from "./state.js";
import { isLangfuseConfigured, sendTraceToLangfuse } from "../lib/langfuse.js";

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function formatTokenCount(num) {
  const n = Math.max(0, Number(num) || 0);
  if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
  if (n >= 1000) return (n / 1000).toFixed(1) + "k";
  return String(n);
}

function formatDuration(ms) {
  const n = Math.max(0, Number(ms) || 0);
  if (n < 1000) return `${n}ms`;
  return `${(n / 1000).toFixed(1)}s`;
}

function pushError(text) {
  const msg = String(text || "").trim();
  if (!msg) return;
  console.warn("[pagelens-interpret] error:", msg);
  const note = $("media-note");
  if (note) {
    note.textContent = msg;
    note.className = "media-tiny status bad";
  }
}

function maybeUploadTraceToLangfuse(traceLog) {
  const cfg = state.settings?.langfuse;
  if (!isLangfuseConfigured(cfg)) return;
  sendTraceToLangfuse(cfg, traceLog).catch((err) => {
    console.warn("[pagelens-interpret] langfuse upload failed:", err?.message || err);
  });
}

function renderMessages() {}
function renderSkills() {}

export {
  hostOf,
  formatTokenCount,
  formatDuration,
  pushError,
  maybeUploadTraceToLangfuse,
  renderMessages,
  renderSkills,
};
