import "./panel-log.js";
import { defaultSettings } from "../lib/storage.js";

const state = {
  settings: defaultSettings(),
  tab: null,
  pack: null,
  share: true,
  messages: [],
  image: null,
  busy: false,
  view: "chat",
  abort: null,
  sessionId: null,
  windowId: null,
  transcribe: null,
  recordAbort: null,
  workAbort: null,
  interpret: null,
  siCapture: null,
  originalAudioOn: true,
  library: { configured: false, granted: false, name: "" },
  textProviderUi: { adding: false, editingId: "", query: "", addModel: {}, msg: "", err: "" },
  nativeHost: { ok: false, checked: false },
  dubPlaying: false,
  mediaExpanded: true,
  toolsExpanded: true,
  tasksExpanded: true,
  chatRef: null,
  videoSummary: null,
  mediaTab: null,
  mediaPack: null,
  pageRevision: 0,
  dismissedPage: null,
};

export {
  state,
};
