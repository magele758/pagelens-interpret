import { enabledModelOptions } from "../lib/text-providers.js";
import { isModelReady, isAsrReady, isTtsReady } from "../lib/storage.js";

const SETTINGS_DISCLOSURE_PREFIX = "pagelens.interpret.settingsDisclosure.";

function rememberDisclosures(root) {
  for (const node of root.querySelectorAll("details.accordion, details.settings-group")) {
    if (!node.id) continue;
    const key = SETTINGS_DISCLOSURE_PREFIX + node.id;
    let stored = null;
    try { stored = localStorage.getItem(key); } catch { stored = null; }
    if (stored === "open") node.open = true;
    else if (stored === "collapsed") node.open = false;
    node.addEventListener("toggle", () => {
      try { localStorage.setItem(key, node.open ? "open" : "collapsed"); } catch { /* ignore */ }
    });
  }
}

export function createSettingsPage({ root, getSettings, onModelChange }) {
  const find = (id) => root.querySelector(`#${id}`);
  const tabs = [...root.querySelectorAll("[data-settings-tab]")];
  const scroll = find("settings-scroll");
  const positions = { basic: 0, advanced: 0 };
  let active = "basic";
  const setText = (id, text) => {
    const el = find(id);
    if (el) el.textContent = text;
  };

  function showTab(name, focus = false) {
    if (!["basic", "advanced"].includes(name)) return;
    if (scroll) positions[active] = scroll.scrollTop;
    active = name;
    for (const tab of tabs) {
      const selected = tab.dataset.settingsTab === name;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      const panel = find(tab.getAttribute("aria-controls"));
      if (panel) panel.hidden = !selected;
      if (selected && focus) tab.focus();
    }
    if (scroll) scroll.scrollTop = positions[name];
  }

  function reveal(id) {
    const target = find(id);
    if (!target) return;
    const panel = target.closest('[role="tabpanel"]');
    if (panel) showTab(panel.id === "settings-basic" ? "basic" : "advanced");
    for (let node = target; node && node !== root; node = node.parentElement) {
      if (node.tagName === "DETAILS") node.open = true;
    }
    target.scrollIntoView({ block: "nearest" });
  }

  function refreshSummary() {
    const settings = getSettings();
    setText("settings-model-state", isModelReady(settings.text) ? "已配置" : "待配置");
    const asrReady = isAsrReady(settings.asr), ttsReady = isTtsReady(settings.tts);
    setText("settings-state-audio", asrReady && ttsReady ? "已配置" : asrReady ? "仅转写" : ttsReady ? "仅配音" : "未配置");
    setText("settings-state-native", settings.nativeShell === false ? "已关闭" : "本机服务");
    setText("settings-state-trace", settings.langfuse?.enabled ? "已启用" : "未启用");
    setText("settings-state-colors", Object.keys(settings.uiThemeColors?.[settings.uiTheme] || {}).length ? "自定义" : "默认");
  }

  function refreshModels() {
    const settings = getSettings();
    const select = find("settings-text-model");
    if (select) {
      const options = enabledModelOptions(settings.textProviders);
      select.replaceChildren();
      if (!options.length) select.append(new Option("请先添加服务商和模型", ""));
      for (const option of options) {
        select.append(new Option(`${option.providerName} · ${option.modelId}`, `${option.providerId}::${option.modelId}`));
      }
      select.disabled = !options.length;
      if (settings.textRef) select.value = `${settings.textRef.providerId}::${settings.textRef.modelId}`;
      const mgr = find("settings-provider-manager");
      if (!options.length && mgr) mgr.open = true;
    }

    const activeProvider = (settings.textRef && settings.textProviders?.find((p) => p.id === settings.textRef.providerId))
      || settings.textProviders?.[0];
    if (find("settings-provider-name")) {
      find("settings-provider-name").textContent = activeProvider?.name || "我的模型服务";
    }
    if (find("settings-provider-type")) {
      find("settings-provider-type").textContent = isModelReady(settings.text)
        ? (activeProvider?.preset === "custom" ? "OpenAI 兼容服务" : (activeProvider?.name ? `${activeProvider.name} · 服务` : "OpenAI 兼容服务"))
        : "尚未配置模型服务";
    }

    refreshSummary();
  }

  function render() {
    refreshModels();
  }

  for (const tab of tabs) {
    tab.addEventListener("click", () => showTab(tab.dataset.settingsTab));
    tab.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      showTab(event.key === "Home" ? "basic" : event.key === "End" ? "advanced" : active === "basic" ? "advanced" : "basic", true);
    });
  }
  root.querySelectorAll("[data-settings-link]").forEach(button => {
    button.addEventListener("click", () => reveal(button.dataset.settingsLink));
  });
  find("settings-text-model")?.addEventListener("change", (event) => onModelChange(event.target.value));

  const toggleBtn = find("btn-toggle-provider-manager");
  const mgr = find("settings-provider-manager");
  if (toggleBtn && mgr) {
    toggleBtn.addEventListener("click", (e) => {
      e.preventDefault();
      mgr.open = !mgr.open;
      toggleBtn.setAttribute("aria-expanded", String(mgr.open));
      toggleBtn.textContent = mgr.open ? "收起" : "管理";
    });
    mgr.addEventListener("toggle", () => {
      toggleBtn.setAttribute("aria-expanded", String(mgr.open));
      toggleBtn.textContent = mgr.open ? "收起" : "管理";
    });
  }

  root.addEventListener("input", (event) => {
    if (!event.target.matches("[data-theme-color]")) {
      setText("save-status", "有未保存的更改");
      const statusEl = find("save-status");
      if (statusEl) statusEl.className = "status";
    }
    queueMicrotask(refreshSummary);
  });
  root.addEventListener("change", () => queueMicrotask(refreshSummary));
  root.addEventListener("click", (event) => {
    if (event.target.closest('[data-ui-theme],#btn-theme-reset,[data-del]')) queueMicrotask(refreshSummary);
  });
  rememberDisclosures(root);
  render();
  return { render, refreshModels, refreshSummary, showTab, reveal };
}
