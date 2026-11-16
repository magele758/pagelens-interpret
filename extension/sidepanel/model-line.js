import { $ } from "./dom.js";
import { settingsPage } from "./panel-refs.js";
import { state } from "./state.js";
import { escapeAttr } from "./text-providers-ui.js";
import { isAsrReady, isModelReady, isSkillsEnabled, isTtsReady, resolveModel } from "../lib/storage.js";
import { enabledModelOptions } from "../lib/text-providers.js";

function modelLineMetaEl() {
  return $("model-line-meta") || $("model-line");
}

function setModelLineMeta(text) {
  const el = modelLineMetaEl();
  if (el) el.textContent = text || "";
}

function modelExtras() {
  const asr = isAsrReady(state.settings.asr) ? `ASR ${state.settings.asr.model || "自建"}` : "ASR 未配";
  const tts = isTtsReady(state.settings.tts) ? ` · TTS ${state.settings.tts.preset || "已配"}` : " · TTS 未配";
  const host = state.nativeHost?.ok ? " · 媒体服务可用" : "";
  return `${asr}${tts}${host}`;
}

function modelSummary() {
  const text = resolveModel(state.settings, "text");
  if (!isModelReady(text)) return `未配置翻译模型 · 先到设置添加服务商 · ${modelExtras()}`;
  return modelExtras();
}

function skillsOn() {
  return isSkillsEnabled(state.settings);
}

function renderModelLine() {
  const pick = $("text-model-pick");
  const options = enabledModelOptions(state.settings.textProviders);
  const ref = state.settings.textRef;
  if (pick) {
    const groups = new Map();
    for (const opt of options) {
      const list = groups.get(opt.providerName) || [];
      list.push(opt);
      groups.set(opt.providerName, list);
    }
    pick.innerHTML = [...groups.entries()].map(([name, items]) => (
      `<optgroup label="${escapeAttr(name)}">${items.map((item) => {
        const value = `${item.providerId}::${item.modelId}`;
        const selected = ref?.providerId === item.providerId && ref?.modelId === item.modelId ? " selected" : "";
        return `<option value="${escapeAttr(value)}"${selected}>${escapeAttr(item.modelId)}</option>`;
      }).join("")}</optgroup>`
    )).join("");
    pick.classList.toggle("hidden", !options.length);
    pick.value = ref ? `${ref.providerId}::${ref.modelId}` : "";
  }
  setModelLineMeta(modelSummary());
  settingsPage?.refreshModels();
}

function syncComposerHints() {}
function syncSkillFolderControls() {}

function readUiPref(key, fallback) {
  try {
    const value = localStorage.getItem(`pagelens.interpret.${key}`);
    if (value === "1") return true;
    if (value === "0") return false;
  } catch { /* ignore */ }
  return fallback;
}

function writeUiPref(key, value) {
  try { localStorage.setItem(`pagelens.interpret.${key}`, value ? "1" : "0"); } catch { /* ignore */ }
}

function applyUiFont(size) {
  const next = ["md", "lg", "xl"].includes(size) ? size : "md";
  document.documentElement.dataset.font = next;
}

export {
  modelLineMetaEl,
  setModelLineMeta,
  modelExtras,
  modelSummary,
  skillsOn,
  renderModelLine,
  syncComposerHints,
  syncSkillFolderControls,
  readUiPref,
  writeUiPref,
  applyUiFont,
};
