import { normalizeUiTheme, normalizeThemeColors } from "./ui-theme.js";
import { hydrateTextCatalog } from "./text-providers.js";

export const PRESETS = [
  { id: "custom", name: "自定义", baseUrl: "" },
  { id: "local-mock", name: "本地 Mock（开发）", baseUrl: "http://127.0.0.1:18787/v1" },
  { id: "openai", name: "OpenAI", baseUrl: "https://api.openai.com/v1" },
  { id: "openrouter", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  { id: "siliconflow", name: "SiliconFlow", baseUrl: "https://api.siliconflow.cn/v1" },
  { id: "deepseek", name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1" },
  { id: "moonshot", name: "Kimi / Moonshot", baseUrl: "https://api.moonshot.cn/v1" },
  { id: "dashscope", name: "通义 兼容模式", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1" },
  { id: "volcengine", name: "火山方舟 兼容", baseUrl: "https://ark.cn-beijing.volces.com/api/v3" },
  { id: "gemini-compat", name: "Gemini OpenAI 兼容", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" },
  { id: "ollama", name: "Ollama 本地", baseUrl: "http://127.0.0.1:11434/v1" },
  { id: "lmstudio", name: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1" },
];

export const ASR_PRESETS = [
  { id: "custom", name: "自定义", baseUrl: "" },
  { id: "v1-transcribe", name: "自建 /v1/transcribe", baseUrl: "http://127.0.0.1:8002" },
  { id: "openai", name: "OpenAI Whisper", baseUrl: "https://api.openai.com/v1" },
  { id: "groq", name: "Groq Whisper", baseUrl: "https://api.groq.com/openai/v1" },
  { id: "siliconflow", name: "SiliconFlow", baseUrl: "https://api.siliconflow.cn/v1" },
  { id: "local", name: "本地 Whisper（OpenAI 兼容）", baseUrl: "http://127.0.0.1:8000/v1" },
];

export const TTS_PRESETS = [
  { id: "off", name: "关闭", baseUrl: "" },
  { id: "index-tts", name: "Index-TTS 2.5（Gradio）", baseUrl: "http://127.0.0.1:7860" },
  { id: "cosyvoice", name: "CosyVoice 跨语种音色克隆", baseUrl: "http://127.0.0.1:50000" },
  { id: "custom", name: "自定义 Gradio", baseUrl: "" },
];

function emptyModel() {
  return {
    preset: "custom",
    baseUrl: "",
    model: "",
    apiKey: "",
  };
}

function emptyAsr() {
  return {
    ...emptyModel(),
    language: "",
  };
}

function emptyTts() {
  return {
    preset: "off",
    baseUrl: "",
    lang: "ZH",
    durationFactor: 1,
    bufferSegments: 5,
    preparationMode: "progressive",
    contextMode: "cue",
    translateAheadSeconds: 600,
    bufferSeconds: 30,
    playbackMode: "sync",
    gapMs: 0,
  };
}

function emptyLangfuse() {
  return {
    enabled: false,
    baseUrl: "http://localhost:3000",
    publicKey: "",
    secretKey: "",
    environment: "development",
    release: "0.1.0",
  };
}

export const PINNED_TERMS_LIMIT = 100;
export const PINNED_TERM_SOURCE_MAX = 40;

/** Drop blanks and illegal rows. source is at most 40 characters; cap is 100. */
export function normalizePinnedTerms(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  const index = new Map();
  for (const item of list) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const source = String(item.source ?? "").trim();
    const target = String(item.target ?? "").trim();
    if (!source || !target || [...source].length > PINNED_TERM_SOURCE_MAX) continue;
    const key = source.toLowerCase();
    const at = index.get(key);
    if (at != null) {
      out[at] = { source: out[at].source, target };
      continue;
    }
    if (out.length >= PINNED_TERMS_LIMIT) continue;
    index.set(key, out.length);
    out.push({ source, target });
  }
  return out;
}

/** One line is `source => target` or `source=target`. Blank and `#` lines are ignored. */
export function parsePinnedTermsText(text) {
  const items = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const sep = trimmed.includes("=>") ? "=>" : (trimmed.includes("=") ? "=" : "");
    if (!sep) continue;
    const at = trimmed.indexOf(sep);
    items.push({ source: trimmed.slice(0, at).trim(), target: trimmed.slice(at + sep.length).trim() });
  }
  return normalizePinnedTerms(items);
}

export function formatPinnedTerms(terms) {
  return normalizePinnedTerms(terms).map((item) => `${item.source} => ${item.target}`).join("\n");
}

/** Whisper / faster-whisper `initial_prompt`: pinned source strings, comma-joined. */
export function pinnedTermsInitialPrompt(terms) {
  return normalizePinnedTerms(terms).map((item) => item.source).join(", ");
}

/** Empty or incomplete slot stays null so callers keep the chat model. */
export function normalizeTranslationModel(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const preset = String(raw.preset || "custom").trim() || "custom";
  const baseUrl = String(raw.baseUrl || "").trim();
  const model = String(raw.model || "").trim();
  const apiKey = String(raw.apiKey ?? "");
  if (!baseUrl && !model && !apiKey.trim()) return null;
  return { preset, baseUrl, model, apiKey };
}

export const SUMMARY_INPUT_TOKENS = 200000;

export function normalizeSummaryInputTokens(value) {
  const tokens = Number(value);
  return Number.isFinite(tokens) && tokens > 0 ? Math.min(2000000, Math.max(1000, Math.round(tokens))) : SUMMARY_INPUT_TOKENS;
}

export function defaultSettings() {
  return {
    text: { ...emptyModel(), summaryInputTokens: SUMMARY_INPUT_TOKENS },
    translation: null,
    pinnedTerms: [],
    multimodal: emptyModel(),
    asr: emptyAsr(),
    tts: emptyTts(),
    langfuse: emptyLangfuse(),
    multimodalSameAsText: false,
    answerLanguage: "zh-CN",
    uiFont: "md",
    uiTheme: "default",
    uiThemeColors: {},
    shareActiveTab: true,
    nativeShell: true,
    skillsEnabled: false,
    dailyNotesFolder: "Daily",
    shortcuts: [],
    textProviders: [],
    textRef: null,
  };
}

export function normalizeSettings(raw) {
  const base = defaultSettings();
  const merged = { ...base, ...(raw || {}) };
  merged.dailyNotesFolder = typeof raw?.dailyNotesFolder === "string"
    ? raw.dailyNotesFolder.trim().replace(/^\/+|\/+$/g, "")
    : (base.dailyNotesFolder || "Daily");
  merged.text = { ...base.text, ...(raw?.text || {}) };
  merged.text.summaryInputTokens = normalizeSummaryInputTokens(merged.text.summaryInputTokens);
  const catalog = hydrateTextCatalog(raw || merged, merged.text);
  merged.textProviders = catalog.textProviders;
  merged.textRef = catalog.textRef;
  merged.text = { ...merged.text, ...catalog.text };
  merged.text.summaryInputTokens = normalizeSummaryInputTokens(merged.text.summaryInputTokens);
  merged.pinnedTerms = normalizePinnedTerms(raw?.pinnedTerms);
  merged.translation = normalizeTranslationModel(raw?.translation);
  merged.multimodal = { ...base.multimodal, ...(raw?.multimodal || {}) };
  merged.asr = { ...base.asr, ...(raw?.asr || {}) };
  merged.tts = { ...base.tts, ...(raw?.tts || {}) };
  const factor = Number(merged.tts.durationFactor);
  merged.tts.durationFactor = Number.isFinite(factor) && factor > 0 ? factor : 1;
  const bufSegs = Number(merged.tts.bufferSegments);
  merged.tts.bufferSegments = Number.isFinite(bufSegs) && bufSegs >= 1 ? Math.min(10, Math.max(1, Math.round(bufSegs))) : 5;
  merged.tts.preparationMode = ['full', 'buffered', 'progressive'].includes(merged.tts.preparationMode) ? merged.tts.preparationMode : 'progressive';
  merged.tts.contextMode = merged.tts.contextMode === 'sentence' ? 'sentence' : 'cue';
  const ahead = Number(merged.tts.translateAheadSeconds);
  merged.tts.translateAheadSeconds = Number.isFinite(ahead) && ahead >= 30 ? Math.min(7200, Math.round(ahead)) : 600;
  if (!merged.tts.preparationVersion) merged.tts.preparationMode = 'progressive';
  merged.tts.preparationVersion = 1;
  merged.tts.bufferSeconds = Math.max(5, Math.min(120, Number(merged.tts.bufferSeconds) || 30));
  merged.tts.playbackMode = ['stream', 'sync'].includes(merged.tts.playbackMode) ? merged.tts.playbackMode : 'sync';
  const gap = Number(merged.tts.gapMs);
  merged.tts.gapMs = Number.isFinite(gap) && gap >= 0 ? Math.min(2000, gap) : 0;
  if (!["ZH", "EN", "JA", "AR", "ES"].includes(merged.tts.lang)) merged.tts.lang = "ZH";
  merged.uiFont = ["md", "lg", "xl"].includes(raw?.uiFont) ? raw.uiFont : "md";
  merged.uiTheme = normalizeUiTheme(raw?.uiTheme);
  merged.uiThemeColors = normalizeThemeColors(raw?.uiThemeColors);
  merged.nativeShell = raw?.nativeShell !== false;
  merged.skillsEnabled = raw?.skillsEnabled === true;
  merged.langfuse = {
    enabled: raw?.langfuse?.enabled === true,
    baseUrl: String(raw?.langfuse?.baseUrl || "http://localhost:3000").trim().replace(/\/+$/, ""),
    publicKey: String(raw?.langfuse?.publicKey || "").trim(),
    secretKey: String(raw?.langfuse?.secretKey || "").trim(),
    environment: String(raw?.langfuse?.environment || "development").trim(),
    release: String(raw?.langfuse?.release || "0.1.0").trim(),
  };
  delete merged.interpretUseCaptions;
  merged.shortcuts = Array.isArray(raw?.shortcuts)
    ? raw.shortcuts.map((s) => ({
        id: String(s?.id || crypto.randomUUID()),
        label: String(s?.label || "").trim(),
        prompt: String(s?.prompt || "").trim(),
      }))
    : [];
  return merged;
}

export async function loadSettings() {
  const { settings } = await chrome.storage.local.get("settings");
  return normalizeSettings(settings);
}

/** Optional unpacked-only overlay (extension/local-settings.json, gitignored). */
export async function applyOptionalLocalSettings() {
  try {
    const res = await fetch(chrome.runtime.getURL("local-settings.json"));
    if (!res.ok) return null;
    const extra = await res.json();
    if (!extra || extra.rev == null) return null;
    const { plLocalApplied } = await chrome.storage.local.get("plLocalApplied");
    if (plLocalApplied === extra.rev) return null;
    const cur = await loadSettings();
    const next = { ...cur };
    if (extra.text && typeof extra.text === "object") next.text = { ...cur.text, ...extra.text };
    if (Array.isArray(extra.textProviders)) next.textProviders = extra.textProviders;
    if (extra.textRef && typeof extra.textRef === "object") next.textRef = extra.textRef;
    if (extra.asr && typeof extra.asr === "object") next.asr = { ...cur.asr, ...extra.asr };
    if (extra.tts && typeof extra.tts === "object") next.tts = { ...cur.tts, ...extra.tts };
    if (extra.translation && typeof extra.translation === "object") next.translation = { ...(cur.translation || {}), ...extra.translation };
    if (Array.isArray(extra.pinnedTerms)) next.pinnedTerms = extra.pinnedTerms;
    if (extra.langfuse && typeof extra.langfuse === "object") next.langfuse = { ...cur.langfuse, ...extra.langfuse };
    const saved = normalizeSettings(next);
    saved.shortcuts = saved.shortcuts.filter((s) => s.label && s.prompt);
    await chrome.storage.local.set({ settings: saved, plLocalApplied: extra.rev });
    return saved;
  } catch {
    return null;
  }
}

export async function saveSettings(settings) {
  const next = normalizeSettings(settings);
  next.shortcuts = next.shortcuts.filter((s) => s.label && s.prompt);
  await chrome.storage.local.set({ settings: next });
  return next;
}

export function resolveModel(settings, kind) {
  if (kind === "multimodal" && settings.multimodalSameAsText) {
    return settings.text;
  }
  return kind === "multimodal" ? settings.multimodal : settings.text;
}

/** Dedicated translation slot when both endpoint and model are set; otherwise the chat model. */
export function resolveTranslationModel(settings) {
  const slot = settings?.translation;
  if (slot && typeof slot === "object" && String(slot.baseUrl || "").trim() && String(slot.model || "").trim()) {
    return slot;
  }
  return resolveModel(settings, "text");
}

export function isModelReady(model) {
  if (!model?.baseUrl?.trim() || !model?.model?.trim()) return false;
  if (model.apiKey?.trim()) return true;
  try {
    const url = new URL(model.baseUrl);
    return ["http:", "https:"].includes(url.protocol)
      && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

export function isAsrReady(model) {
  if (!model?.baseUrl?.trim()) return false;
  const preset = String(model.preset || "");
  if (preset === "v1-transcribe" || preset === "faster-whisper") return true;
  if (/\/v1\/transcribe/i.test(model.baseUrl || "")) return true;
  return Boolean(model.model?.trim());
}

export function isTtsReady(tts) {
  return Boolean(tts?.baseUrl?.trim());
}

export function isSkillsEnabled(settings) {
  return settings?.skillsEnabled === true;
}

export function presetsFor(group) {
  if (group === "asr") return ASR_PRESETS;
  if (group === "tts") return TTS_PRESETS;
  return PRESETS;
}
