import { $ } from "./dom.js";
import { state } from "./state.js";

function setView(view) {
  state.view = view;
  $("view-chat")?.classList.toggle("hidden", view !== "chat");
  $("view-settings")?.classList.toggle("hidden", view !== "settings");
  $("btn-settings")?.setAttribute?.("aria-current", view === "settings" ? "page" : "false");
}

async function persistSession() {}

async function resolveWindowId() {
  if (Number.isInteger(state.windowId) && state.windowId >= 0) return state.windowId;
  try {
    const win = await chrome.windows?.getCurrent?.();
    if (Number.isInteger(win?.id) && win.id >= 0) {
      state.windowId = win.id;
      return state.windowId;
    }
  } catch { /* ignore */ }
  return null;
}

function downloadText(filename, text, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export {
  setView,
  persistSession,
  resolveWindowId,
  downloadText,
};
