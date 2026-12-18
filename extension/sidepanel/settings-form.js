import { $ } from "./dom.js";
import { renderNativeHostStatus } from "./native-host-ui.js";
import { settingsPage } from "./panel-refs.js";
import { state } from "./state.js";
import { escapeAttr, fieldBlock, renderTextProviders } from "./text-providers-ui.js";
import { applyUiTheme } from "./theme.js";
import { testTranscriptions } from "../lib/asr.js";
import { testConnection } from "../lib/openai.js";
import { formatPinnedTerms, isAsrReady, isModelReady, isTtsReady, parsePinnedTermsText, presetsFor } from "../lib/storage.js";
import { beginTabCapture, discardCapture, recordFromCapture } from "../lib/tab-audio.js";
import { TTS_LANGS, blobToWav, clearTtsRef, getTtsRef, setTtsRef, synthesizeTts, testTts } from "../lib/tts.js";

function renderSettingsForm() {
  renderTextProviders();
  if ($("block-asr")) {
    $("block-asr").querySelectorAll(".field, .row-btns").forEach((n) => n.remove());
    $("block-asr").insertAdjacentHTML(
      "beforeend",
      fieldBlock("asr", state.settings.asr, {
        baseUrl: "http://127.0.0.1:8002",
        model: "可空（自建已加载）",
        key: "可空",
      }) + asrExtraFields(state.settings.asr),
    );
  }
  if ($("block-translation")) {
    $("block-translation").querySelectorAll(".field, .row-btns").forEach((n) => n.remove());
    const slot = state.settings.translation || { preset: "custom", baseUrl: "", model: "", apiKey: "" };
    $("block-translation").insertAdjacentHTML("beforeend", fieldBlock("translation", slot, {
      baseUrl: "留空则使用当前对话模型",
      model: "留空则使用当前对话模型",
      key: "可空",
    }));
  }
  const termsInput = $("pinned-terms");
  if (termsInput && document.activeElement !== termsInput) {
    termsInput.value = formatPinnedTerms(state.settings.pinnedTerms);
  }
  if ($("block-tts")) {
    $("block-tts").querySelectorAll(".field, .row-btns, .tts-ref").forEach((n) => n.remove());
    $("block-tts").insertAdjacentHTML("beforeend", ttsFields(state.settings.tts));
  }
  refreshTtsRefLabel();
  if ($("ui-font")) $("ui-font").value = state.settings.uiFont || "md";
  applyUiTheme(state.settings.uiTheme, state.settings.uiThemeColors);
  if ($("native-shell")) $("native-shell").checked = state.settings.nativeShell !== false;
  const lf = state.settings.langfuse || {};
  if ($("langfuse-enabled")) $("langfuse-enabled").checked = lf.enabled === true;
  if ($("langfuse-url")) $("langfuse-url").value = lf.baseUrl || "http://localhost:3000";
  if ($("langfuse-pk")) $("langfuse-pk").value = lf.publicKey || "";
  if ($("langfuse-sk")) $("langfuse-sk").value = lf.secretKey || "";
  if ($("langfuse-env")) $("langfuse-env").value = lf.environment || "development";
  if ($("langfuse-status")) {
    $("langfuse-status").textContent = "";
    $("langfuse-status").className = "status";
  }
  renderNativeHostStatus();
  bindSettingFields();
  bindTtsRefControls();
  settingsPage?.render();
}

function asrExtraFields(asr) {
  const languageField = (key, label) => {
    const lang = asr?.[key] || "";
    return `
      <label class="field">${label}
        <select data-k="asr.${key}">
          <option value="" ${lang === "" ? "selected" : ""}>自动</option>
          <option value="zh" ${lang === "zh" ? "selected" : ""}>中文</option>
          <option value="en" ${lang === "en" ? "selected" : ""}>English</option>
        </select>
      </label>`;
  };
  return languageField("language", "普通转写识别语言") + languageField("interpretLanguage", "同传原声语言");
}

function ttsFields(tts) {
  const presetOpts = presetsFor("tts").map(
    (p) => `<option value="${p.id}" ${p.id === tts.preset ? "selected" : ""}>${p.name}</option>`,
  ).join("");
  const langOpts = TTS_LANGS.map(
    (l) => `<option value="${l}" ${l === tts.lang ? "selected" : ""}>${l}</option>`,
  ).join("");
  return `
    <label class="field">预设
      <select data-k="tts.preset">${presetOpts}</select>
    </label>
    <label class="field">base_url
      <input data-k="tts.baseUrl" value="${escapeAttr(tts.baseUrl)}" placeholder="http://127.0.0.1:7860" />
    </label>
    <label class="field">语言
      <select data-k="tts.lang">${langOpts}</select>
    </label>
    <label class="field">时长系数 duration_factor
      <input data-k="tts.durationFactor" type="number" min="0.5" max="2" step="0.05" value="${escapeAttr(tts.durationFactor)}" />
    </label>
    <label class="field">配音准备方式
      <select data-k="tts.preparationMode">
        <option value="progressive" ${tts.preparationMode === 'progressive' ? 'selected' : ''}>快速起播，后台持续翻译与配音（推荐）</option>
        <option value="full" ${tts.preparationMode === 'full' ? 'selected' : ''}>完整配音后播放（播放时无需等待生成）</option>
        <option value="buffered" ${tts.preparationMode === 'buffered' ? 'selected' : ''}>全文翻译后，边准备配音边播放</option>
      </select>
    </label>
    <label class="field">翻译上下文
      <select data-k="tts.contextMode">
        <option value="sentence" ${tts.contextMode === 'sentence' ? 'selected' : ''}>按语义句翻译，并带上下文</option>
        <option value="cue" ${tts.contextMode !== 'sentence' ? 'selected' : ''}>按字幕条翻译（默认）</option>
      </select>
    </label>
    <label class="field">连续配音预缓存（秒，快速模式中途缓冲时也使用）
      <input data-k="tts.bufferSeconds" type="number" min="5" max="120" step="5" value="${Number(tts.bufferSeconds) || 30}" />
    </label>
    <label class="field">播放方式
      <select data-k="tts.playbackMode">
        <option value="sync" ${tts.playbackMode !== "stream" ? "selected" : ""}>整句合成后播放（默认）</option>
        <option value="stream" ${tts.playbackMode === "stream" ? "selected" : ""}>按句流式播放</option>
      </select>
    </label>
    <div class="tts-ref">
      <label class="field">参考音色
        <input id="tts-ref-file" type="file" accept="audio/wav,audio/x-wav,audio/mpeg,.wav,.mp3" />
      </label>
      <div class="row-btns">
        <button class="secondary" type="button" id="btn-tts-ref-video">从当前视频截取音色</button>
        <button class="secondary" type="button" id="btn-tts-ref-clear">清除参考音</button>
        <span class="status" id="tts-ref-status"></span>
      </div>
    </div>
    <div class="row-btns">
      <button class="secondary" type="button" data-test="tts">测试连接</button>
      <button class="secondary" type="button" id="btn-tts-preview">试听一句</button>
      <span class="status" data-test-status="tts"></span>
    </div>
  `;
}

async function refreshTtsRefLabel() {
  const el = $("tts-ref-status");
  if (!el) return;
  const rec = await getTtsRef();
  if (!rec) {
    el.textContent = "未上传";
    el.className = "status";
    return;
  }
  const kb = Math.max(1, Math.round((rec.bytes || 0) / 1024));
  el.textContent = `${rec.name || "ref.wav"} · ${kb} KB`;
  el.className = "status ok";
}

function bindTtsRefControls() {
  $("tts-ref-file")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    const el = $("tts-ref-status");
    if (!file) return;
    try {
      await setTtsRef({ blob: file, name: file.name, type: file.type });
      await refreshTtsRefLabel();
    } catch (err) {
      if (el) {
        el.textContent = err.message || String(err);
        el.className = "status bad";
      }
    }
  });
  $("btn-tts-ref-clear")?.addEventListener("click", async () => {
    await clearTtsRef();
    const input = $("tts-ref-file");
    if (input) input.value = "";
    await refreshTtsRefLabel();
  });
  $("btn-tts-ref-video")?.addEventListener("click", () => captureVoiceRef());
  $("btn-tts-preview")?.addEventListener("click", () => previewTts());
}

async function captureVoiceRef() {
  const el = $("tts-ref-status");
  if (!state.tab?.id) {
    if (el) {
      el.textContent = "先打开要配音的视频标签";
      el.className = "status bad";
    }
    return;
  }
  if (el) {
    el.textContent = "正在从当前画面录约 7 秒，请让人声清楚播放…";
    el.className = "status";
  }
  let capture = null;
  try {
    capture = await beginTabCapture(state.tab.id);
    const rec = await recordFromCapture(capture, { maxSeconds: 7, minSeconds: 3, fromStart: false });
    capture = null;
    const wav = await blobToWav(rec.blob);
    const saved = await setTtsRef({ blob: wav, name: "video-ref.wav", type: "audio/wav" });
    await refreshTtsRefLabel();
    if (el) {
      el.textContent = `已截取 ${saved.name} · 可点试听（用译文合成这个音色）`;
      el.className = "status ok";
    }
  } catch (err) {
    if (el) {
      el.textContent = err.message || String(err);
      el.className = "status bad";
    }
  } finally {
    await discardCapture(capture);
  }
}

async function previewTts() {
  const status = document.querySelector(`[data-test-status="tts"]`);
  if (!isTtsReady(state.settings.tts)) {
    if (status) {
      status.textContent = "先填配音 base_url 并上传参考音";
      status.className = "status bad";
    }
    return;
  }
  if (status) {
    status.textContent = "合成中…";
    status.className = "status";
  }
  try {
    const rec = await getTtsRef();
    if (!rec) throw new Error("请先上传参考音色 wav");
    const out = await synthesizeTts(state.settings.tts, "你好，这是 PageLens 同传试听。");
    const url = URL.createObjectURL(out.blob);
    const audio = new Audio(url);
    audio.onended = () => URL.revokeObjectURL(url);
    await audio.play();
    if (status) {
      status.textContent = "已播放";
      status.className = "status ok";
    }
  } catch (err) {
    if (status) {
      status.textContent = err.message || String(err);
      status.className = "status bad";
    }
  }
}

function bindPinnedTerms() {
  const terms = $("pinned-terms");
  if (!terms || terms.dataset.settingBound) return;
  terms.dataset.settingBound = "true";
  const commit = () => {
    state.settings.pinnedTerms = parsePinnedTermsText(terms.value);
  };
  terms.addEventListener("input", commit);
  terms.addEventListener("change", () => {
    commit();
    const formatted = formatPinnedTerms(state.settings.pinnedTerms);
    if (formatted !== terms.value.trim()) terms.value = formatted;
  });
}

function bindSettingFields() {
  bindPinnedTerms();
  document.querySelectorAll("[data-k]").forEach((el) => {
    if (el.dataset.settingBound) return;
    el.dataset.settingBound = "true";
    el.addEventListener("change", () => writeField(el));
    el.addEventListener("input", () => writeField(el));
  });
  document.querySelectorAll("[data-test]").forEach((btn) => {
    if (btn.dataset.settingBound) return;
    btn.dataset.settingBound = "true";
    btn.addEventListener("click", () => runTest(btn.dataset.test));
  });
}

function writeField(el) {
  const [group, key] = el.dataset.k.split(".");
  if (!state.settings[group]) state.settings[group] = {};
  if (key === "durationFactor") state.settings[group][key] = Number(el.value) || 1;
  else if (key === "summaryInputTokens") state.settings[group][key] = Number(el.value) || 200000;
  else if (key === "bufferSegments" || key === "bufferSeconds") state.settings[group][key] = Number(el.value) || 5;
  else state.settings[group][key] = el.value;
  if (key === "preset") {
    const preset = presetsFor(group).find((p) => p.id === el.value);
    if (preset) {
      state.settings[group].baseUrl = preset.baseUrl || "";
      const input = document.querySelector(`[data-k="${group}.baseUrl"]`);
      if (input) input.value = preset.baseUrl || "";
    }
  }
}

async function runTest(group) {
  const status = document.querySelector(`[data-test-status="${group}"]`);
  const model = state.settings[group];
  if (group === "asr") {
    if (!isAsrReady(model)) {
      status.textContent = "请先填 ASR 的 base_url";
      status.className = "status bad";
      return;
    }
  } else if (group === "tts") {
    if (!isTtsReady(model)) {
      status.textContent = "请先填配音 base_url";
      status.className = "status bad";
      return;
    }
  } else if (!isModelReady(model)) {
    status.textContent = "请先填满 base_url、model_name、api_key";
    status.className = "status bad";
    return;
  }
  status.textContent = "测试中…";
  status.className = "status";
  try {
    let result;
    if (group === "asr") result = await testTranscriptions(model);
    else if (group === "tts") result = await testTts(model);
    else result = await testConnection(model);
    status.textContent = `可用 · ${result.ms}ms${result.note ? ` · ${result.note}` : ""}`;
    status.className = "status ok";
  } catch (err) {
    status.textContent = err.message || String(err);
    status.className = "status bad";
  }
}

export {
  renderSettingsForm,
  asrExtraFields,
  ttsFields,
  refreshTtsRefLabel,
  bindTtsRefControls,
  captureVoiceRef,
  previewTts,
  bindSettingFields,
  writeField,
  runTest,
};
