import { $ } from "./dom.js";
import { state } from "./state.js";
import { isModelReady, resolveModel } from "../lib/storage.js";

function needModelMessage(kind) {
  return kind === "multimodal"
    ? "未配置多模态模型。点右上角「设置」配置模型。"
    : "未配置翻译文本模型。点右上角「设置」添加服务商并勾选模型。";
}

function requireModel(kind = "text") {
  const model = resolveModel(state.settings, kind);
  if (isModelReady(model)) return model;
  console.warn("[pagelens-interpret] no-model", kind);
  const el = $("save-status");
  if (el) {
    el.textContent = needModelMessage(kind);
    el.className = "status bad";
  }
  return null;
}

function paintBot() {}
async function sendPrompt() {}
function lastUserAskedForSkill() { return false; }
async function resumeInterruptedRun() {}

export {
  needModelMessage,
  requireModel,
  paintBot,
  sendPrompt,
  lastUserAskedForSkill,
  resumeInterruptedRun,
};
