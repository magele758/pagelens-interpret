import assert from 'node:assert/strict';
import { silentWav, transcribeAudio } from '../lib/asr.js';
import { createInterpretContext } from '../lib/interpret-context.js';
import { InterpretController } from '../lib/interpret-controller.js';
import { prepareDubPlan } from '../lib/planned-interpret.js';
import {
  formatPinnedTerms,
  normalizePinnedTerms,
  normalizeSettings,
  parsePinnedTermsText,
  pinnedTermsInitialPrompt,
  resolveTranslationModel,
} from '../lib/storage.js';

const pair = { source: 'PageLens', target: '页镜' };

{
  const fresh = createInterpretContext({ pinnedTerms: [pair] });
  assert.deepEqual(fresh.terms(), [pair], 'pinned term is stable before it appears twice');
  fresh.commit('PageLens ships', '页面透镜发布', [{ source: 'PageLens', target: '页面透镜' }]);
  fresh.commit('PageLens again', '页面透镜又来', [{ source: 'PageLens', target: '页面透镜' }]);
  assert.equal(fresh.terms()[0].target, '页镜', 'user pin outranks a repeated model gloss');
  assert.equal(fresh.terms().some(term => term.target === '页面透镜'), false);
  fresh.reset();
  assert.deepEqual(fresh.terms(), [pair], 'reset keeps configured pins');

  const plain = createInterpretContext();
  plain.commit('PageLens ships', '页镜发布', [pair]);
  assert.deepEqual(plain.terms(), [], 'without pins a single mention stays hidden');
  plain.commit('PageLens again', '页镜又来', [pair]);
  assert.deepEqual(plain.terms(), [pair]);
}

{
  const tooLong = 'P'.repeat(41);
  const normalized = normalizeSettings({
    pinnedTerms: [
      pair,
      { source: '  grok ', target: ' 格罗克 ' },
      { source: '', target: '空' },
      { source: 'NoTarget', target: '   ' },
      { source: tooLong, target: '太长' },
      null,
      'PageLens => 页镜',
    ],
    translation: { baseUrl: ' https://tr.test/v1 ', model: ' tr-model ', apiKey: 'tr-key', preset: 'custom' },
  });
  assert.deepEqual(normalizePinnedTerms([pair, { source: 'PageLens', target: '后写无效' }]), [{ source: 'PageLens', target: '后写无效' }]);
  const capped = normalizePinnedTerms(Array.from({ length: 101 }, (_, i) => ({ source: `t${i}`, target: '译' })));
  assert.equal(capped.length, 100);
  assert.deepEqual(normalized.pinnedTerms, [pair, { source: 'grok', target: '格罗克' }]);
  assert.equal(normalized.pinnedTerms.length <= 100, true);
  assert.deepEqual(normalizeSettings({}).pinnedTerms, []);
  assert.equal(normalizeSettings({}).translation, null);
  assert.equal(normalizeSettings({ translation: { preset: 'custom' } }).translation, null);
  assert.equal(normalizeSettings({ translation: { baseUrl: 'https://tr.test/v1' } }).translation.model, '');
  assert.deepEqual(parsePinnedTermsText('PageLens => 页镜\n# comment\n\ngrok=格罗克\nbad line'), [
    pair,
    { source: 'grok', target: '格罗克' },
  ]);
  assert.equal(formatPinnedTerms(normalized.pinnedTerms), 'PageLens => 页镜\ngrok => 格罗克');
  assert.equal(pinnedTermsInitialPrompt([pair, { source: 'Grok', target: '格罗克' }]), 'PageLens, Grok');
  assert.equal(pinnedTermsInitialPrompt(undefined), '');
  const text = { baseUrl: 'https://text.test/v1', model: 'text-model', apiKey: 'text-key' };
  assert.equal(resolveTranslationModel({ text, translation: normalized.translation }).model, 'tr-model');
  assert.equal(resolveTranslationModel({ text }).baseUrl, text.baseUrl);
  assert.equal(resolveTranslationModel({ text, translation: null }).model, 'text-model');
  assert.equal(resolveTranslationModel({ text, translation: { baseUrl: 'https://tr.test/v1', model: '' } }).model, 'text-model');
}

{
  const wav = silentWav(0.2);
  const forms = [];
  globalThis.fetch = async (_url, opts) => {
    forms.push(opts.body);
    return Response.json({ text: 'PageLens', segments: [{ start: 0, end: 0.2, text: 'PageLens ships today.' }] });
  };
  await transcribeAudio(
    { baseUrl: 'https://asr.test/v1', model: 'whisper-1' },
    wav,
    { pinnedTerms: [pair, { source: 'Grok', target: '格罗克' }] },
  );
  assert.equal(forms.at(-1).get('initial_prompt'), 'PageLens, Grok');
  assert.match(forms.at(-1).get('initial_prompt'), /PageLens/);

  await transcribeAudio({ baseUrl: 'https://asr.test/v1', model: 'whisper-1', language: 'en' }, wav);
  assert.equal(forms.at(-1).get('initial_prompt'), null, 'no pinned terms keeps the OpenAI form unchanged');
  assert.equal(forms.at(-1).get('language'), 'en');
  assert.equal(forms.at(-1).get('response_format'), 'verbose_json');

  await transcribeAudio(
    { baseUrl: 'http://127.0.0.1:8002', preset: 'v1-transcribe' },
    wav,
    { initialPrompt: 'PageLens' },
  );
  assert.equal(forms.at(-1).get('initial_prompt'), 'PageLens');
  assert.equal(forms.at(-1).get('task'), 'transcribe');
}

const blob = new Blob([new Uint8Array(2000)], { type: 'audio/wav' });
const spans = [{ start: 0, end: 4, kind: 'speech', speaker: 'A' }];
const source = {
  duration: 4,
  analyze: async () => ({ duration: 4, fingerprint: 'pinned-terms', spans }),
  slice: async (start, seconds) => ({ start, end: start + seconds, seconds, blob }),
  close: async () => {},
};
const textModel = { baseUrl: 'https://text.test/v1', model: 'text-model', apiKey: 'text-key' };
const translationModel = { baseUrl: 'https://tr.test/v1', model: 'tr-model', apiKey: 'tr-key' };
const baseSettings = {
  text: textModel,
  asr: { baseUrl: 'https://asr.test/v1', model: 'w' },
  tts: { baseUrl: 'https://tts.test', preparationMode: 'progressive', contextMode: 'sentence', bufferSeconds: 5 },
};

async function planWith(settings) {
  const asrOpts = [];
  const models = [];
  const payloads = [];
  const chat = async (model, { messages }) => {
    models.push(model);
    const input = JSON.parse(messages[1].content);
    payloads.push(input);
    if (Array.isArray(input?.current)) {
      return JSON.stringify({ lines: input.current.map(item => ({ ids: [item.id], zh: '页镜今天发布。' })) });
    }
    return '笔记';
  };
  const transcribe = async (_model, slice, opts = {}) => {
    asrOpts.push(opts);
    return [{ start: 0, end: slice.seconds, text: 'PageLens ships today.' }];
  };
  const cache = new Map();
  await prepareDubPlan({
    source, settings, signal: new AbortController().signal,
    windowed: true, skipBrief: true,
    transcribe, chat,
    cacheGet: async key => cache.get(key),
    cacheSet: async (key, value) => cache.set(key, value),
  });
  return { asrOpts, models, payloads };
}

{
  const { asrOpts, models, payloads } = await planWith({
    ...baseSettings,
    pinnedTerms: [pair],
    translation: translationModel,
  });
  assert.equal(asrOpts.length, 1);
  assert.match(asrOpts[0].initialPrompt, /PageLens/);
  assert.deepEqual(asrOpts[0].pinnedTerms, [pair]);
  const translated = payloads.find(input => Array.isArray(input.glossary));
  assert.ok(translated, 'translation request carries a glossary');
  assert.deepEqual(translated.glossary[0], pair);
  assert.ok(models.every(model => model.baseUrl === translationModel.baseUrl && model.model === translationModel.model));
}

{
  const { asrOpts, models, payloads } = await planWith(baseSettings);
  assert.equal(asrOpts.length, 1);
  assert.equal(asrOpts[0].initialPrompt, undefined);
  assert.equal(asrOpts[0].pinnedTerms, undefined);
  assert.equal(Object.hasOwn(asrOpts[0], 'initialPrompt'), false);
  const translated = payloads.find(input => Array.isArray(input.current));
  assert.ok(translated);
  assert.deepEqual(translated.glossary, []);
  assert.ok(models.every(model => model.baseUrl === textModel.baseUrl && model.model === textModel.model));
}

{
  const cueSource = {
    duration: 4,
    subtitles: [{ id: 's1', start: 0.2, end: 3.2, src: 'PageLens ships today.' }],
    analyze: async () => ({ duration: 4, fingerprint: 'cue-pins', spans }),
    slice: async (start, seconds) => ({ start, end: start + seconds, seconds, blob }),
  };
  const models = [];
  const payloads = [];
  const chat = async (model, { messages }) => {
    models.push(model);
    const input = JSON.parse(messages[1].content);
    payloads.push(input);
    if (Array.isArray(input?.current)) {
      return JSON.stringify({ lines: input.current.map(item => ({ ids: [String(item.id)], zh: '页镜今天发布。' })) });
    }
    return '笔记';
  };
  await prepareDubPlan({
    source: cueSource,
    settings: { ...baseSettings, tts: { ...baseSettings.tts, contextMode: 'cue' }, pinnedTerms: [pair] },
    signal: new AbortController().signal,
    incrementalContext: '',
    windowed: true,
    chat,
    transcribe: async () => { throw new Error('subtitles must not call ASR'); },
    cacheGet: async () => null,
    cacheSet: async () => true,
  });
  const translated = payloads.find(input => Array.isArray(input.glossary));
  assert.ok(translated, 'cue translation carries pinned glossary');
  assert.deepEqual(translated.glossary[0], pair);
  assert.ok(models.every(model => model === textModel || model.baseUrl === textModel.baseUrl));
}

{
  const video = async () => ({ ok: true, paused: true, currentTime: 1, ended: false });
  const seen = [];
  const start = async (ctrl, settings) => {
    seen.length = 0;
    await ctrl.start({
      tab: { id: 7, url: 'https://example.test/v', title: 'v' },
      settings,
      run: async (opts) => {
        seen.push(opts.streamPlayback);
        return { lines: [] };
      },
    });
    return seen[0];
  };
  const ctrl = new InterpretController({ video });
  assert.equal(await start(ctrl, { tts: { playbackMode: 'stream' } }), true);
  assert.equal(await start(ctrl, { tts: { playbackMode: 'sync' } }), false);
  assert.equal(await start(ctrl, {}), false);
  const audioOnly = new InterpretController({ audioOnly: true, video });
  assert.equal(await start(audioOnly, { tts: { playbackMode: 'stream' } }), false);
}

console.log('PASS pinned terms, translation slot, and stream playback');
