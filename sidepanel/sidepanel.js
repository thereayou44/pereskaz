import { pageExtractArticle, pageExtractYouTube, pageSeekVideo } from './extract.js';
import { streamChat, checkKey } from './llm.js';
import { PROVIDERS, providerById, isLocal } from './providers.js';
import { buildMaterial, systemPrompt, summaryRequest, SUMMARY_LABEL, fmtTime } from './prompts.js';
import { renderMarkdown } from './markdown.js';

const MAX_SESSIONS = 25;

const $ = id => document.getElementById(id);
const el = {
  kind: $('kind'), pageTitle: $('pageTitle'), pageInfo: $('pageInfo'),
  btnReset: $('btnReset'), btnSettings: $('btnSettings'),
  chatView: $('chatView'), empty: $('empty'), messages: $('messages'), btnSummarize: $('btnSummarize'),
  settingsView: $('settingsView'), provider: $('provider'), baseUrl: $('baseUrl'),
  apiKey: $('apiKey'), btnShowKey: $('btnShowKey'), keyHint: $('keyHint'),
  model: $('model'), models: $('models'), modelHint: $('modelHint'),
  btnSave: $('btnSave'), btnCheckKey: $('btnCheckKey'), btnClearCache: $('btnClearCache'),
  settingsStatus: $('settingsStatus'), btnBack: $('btnBack'),
  composer: $('composer'), input: $('input'), btnSend: $('btnSend'), btnStop: $('btnStop'),
};

const S = {
  windowId: null,
  key: null,               // ключ текущей страницы
  sessions: new Map(),     // key -> session
  // provider — выбранный провайдер; profiles[id] = { baseUrl, apiKey, model } — свои настройки у каждого.
  settings: { provider: 'openrouter', profiles: {} },
  draft: null,             // несохранённые правки на экране настроек
  modelLists: {},          // id провайдера -> модели, загруженные кнопкой «Проверить ключ»
};

// Настройки провайдера с подставленными значениями по умолчанию.
function profileOf(id, profiles = S.settings.profiles) {
  const preset = providerById(id);
  const p = profiles[id] || {};
  return {
    id: preset.id,
    name: preset.name,
    baseUrl: p.baseUrl || preset.baseUrl || '',
    apiKey: p.apiKey || '',
    model: p.model || preset.defaultModel || '',
    keyOptional: !!preset.keyOptional,
  };
}
const activeProfile = () => profileOf(S.settings.provider);
const needsKey = p => !p.keyOptional && !isLocal(p.baseUrl);

// ---------- Ключ страницы ----------

function pageKey(url) {
  let u;
  try { u = new URL(url); } catch { return { key: null, kind: 'unsupported' }; }
  if (!/^https?:$/.test(u.protocol)) return { key: null, kind: 'unsupported' };
  if (/^(chromewebstore\.google\.com|chrome\.google\.com)$/.test(u.hostname)) return { key: null, kind: 'unsupported' };
  if (/(^|\.)youtube\.com$/.test(u.hostname)) {
    const v = u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|live)\/([\w-]{6,})/) || [])[1];
    if (v) return { key: 'yt:' + v, kind: 'youtube', videoId: v };
  }
  if (/\.pdf$/i.test(u.pathname)) return { key: null, kind: 'unsupported', reason: 'pdf' };
  u.hash = '';
  return { key: u.toString(), kind: 'article' };
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, windowId: S.windowId });
  return tab || null;
}

// ---------- Хранилище ----------

async function loadAll() {
  const { settings, sessions } = await chrome.storage.local.get(['settings', 'sessions']);
  if (settings?.profiles) {
    S.settings = { ...S.settings, ...settings };
  } else if (settings) {
    // Старый формат (только OpenRouter): { apiKey, model }.
    S.settings.profiles.openrouter = { apiKey: settings.apiKey || '', model: settings.model || '' };
    chrome.storage.local.set({ settings: S.settings });
  }
  if (!PROVIDERS.some(p => p.id === S.settings.provider)) S.settings.provider = 'openrouter';
  for (const s of Object.values(sessions || {})) S.sessions.set(s.key, { ...s, streaming: false, abort: null });
}

function saveSessions() {
  const list = [...S.sessions.values()]
    .filter(s => s.messages.length)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_SESSIONS);
  const obj = {};
  for (const s of list) {
    const { abort, streaming, ...rest } = s;
    rest.messages = rest.messages.filter(m => !m.pending);
    obj[s.key] = rest;
  }
  return chrome.storage.local.set({ sessions: obj }).catch(e => console.error('save', e));
}

function getSession(info, tab) {
  let s = S.sessions.get(info.key);
  if (!s) {
    s = {
      key: info.key, kind: info.kind, url: tab.url, title: tab.title || tab.url,
      material: null, info: '', truncated: false, messages: [], updatedAt: Date.now(),
      streaming: false, abort: null,
    };
    S.sessions.set(info.key, s);
  }
  return s;
}

const current = () => (S.key ? S.sessions.get(S.key) : null);

// ---------- Синхронизация с вкладкой ----------

let unsupportedReason = '';
async function syncTab() {
  const tab = await activeTab();
  if (!tab) return;
  const info = pageKey(tab.url || '');
  if (!info.key) {
    S.key = null;
    unsupportedReason = info.reason === 'pdf'
      ? 'PDF в просмотрщике Chrome расширение прочитать не может.'
      : 'Эту страницу Chrome не даёт читать расширениям.';
    render(tab);
    return;
  }
  const s = getSession(info, tab);
  if (!s.material && !s.messages.length) { s.title = tab.title || s.title; s.url = tab.url; }
  if (S.key !== info.key) { S.key = info.key; render(tab); }
  else renderHeader(tab);
}

// ---------- Извлечение текста ----------

async function extract(tabId, kind) {
  try {
    if (kind === 'youtube') {
      const [r] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: pageExtractYouTube });
      return r.result;
    }
    await chrome.scripting.executeScript({ target: { tabId }, files: ['lib/Readability.js'] });
    const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: pageExtractArticle });
    return r.result;
  } catch (e) {
    if (/Cannot access|cannot be scripted|chrome:\/\//i.test(e.message)) throw new Error('Chrome не даёт расширению читать эту страницу.');
    throw new Error('Не удалось прочитать страницу: ' + e.message);
  }
}

async function ensureMaterial(s) {
  if (s.material) return;
  const tab = await activeTab();
  if (!tab || pageKey(tab.url).key !== s.key) throw new Error('Вкладка сменилась — вернитесь на страницу и повторите.');
  const data = await extract(tab.id, s.kind);
  if (!data) throw new Error('Страница ничего не вернула. Попробуйте обновить её.');
  if (s.kind === 'youtube') {
    console.log('[Пересказчик] субтитры:', data.method, data.log);
    if (!data.ok) {
      throw new Error(data.reason === 'no-captions'
        ? 'У этого видео нет субтитров, а без распознавания речи пересказать его не получится.'
        : 'Не удалось получить субтитры. Обновите страницу видео и попробуйте ещё раз.\n' + (data.log || []).join('; '));
    }
  } else if ((data.text || '').length < 200) {
    throw new Error('На странице почти нет текста для пересказа.');
  }
  const m = buildMaterial(data);
  s.material = m.text;
  s.truncated = m.truncated;
  s.title = data.title || s.title;
  const tokens = Math.round(m.text.length / 3.3 / 1000);
  const tok = tokens >= 1 ? `~${tokens} тыс. токенов` : '<1 тыс. токенов';
  if (s.kind === 'youtube') {
    const subs = data.auto === true ? 'автосубтитры' : data.auto === false ? 'авторские субтитры' : 'субтитры';
    s.info = [data.channel, data.duration && fmtTime(data.duration), `${subs}${data.lang ? ' ' + data.lang : ''}`, tok].filter(Boolean).join(' · ');
    if (data.maybeTranslated) s.info += ' · язык не проверен';
  } else {
    s.info = [data.siteName, tok].filter(Boolean).join(' · ');
  }
  if (m.truncated) s.info += ' · обрезано';
  if (S.key === s.key) renderHeader();
}

// ---------- Диалог ----------

async function ask(s, text, { summary = false } = {}) {
  if (!s || s.streaming) return;
  const prof = activeProfile();
  const problem = !prof.baseUrl ? 'Укажите адрес API.'
    : needsKey(prof) && !prof.apiKey ? `Сначала вставьте ключ ${prof.name}.`
    : !prof.model ? 'Укажите модель.' : '';
  if (problem) { openSettings(problem, 'err'); return; }

  const userMsg = summary
    ? { role: 'user', content: summaryRequest(s.kind), label: SUMMARY_LABEL }
    : { role: 'user', content: text };
  const botMsg = { role: 'assistant', content: '', pending: true, status: s.material ? '' : 'Читаю страницу…' };
  s.messages.push(userMsg, botMsg);
  s.streaming = true;
  s.updatedAt = Date.now();
  if (S.key === s.key) render();

  const ctrl = new AbortController();
  s.abort = ctrl;
  try {
    await ensureMaterial(s);
    botMsg.status = '';
    updateLast(s);
    const history = s.messages
      .filter(m => (m.role === 'user' || m.role === 'assistant') && !m.pending && !m.failed && m.content)
      .map(m => ({ role: m.role, content: m.content }));
    const { text: answer, usage } = await streamChat({
      baseUrl: prof.baseUrl,
      apiKey: prof.apiKey,
      model: prof.model,
      providerName: prof.name,
      messages: [{ role: 'system', content: systemPrompt(s.material, s.kind) }, ...history],
      signal: ctrl.signal,
      onDelta: t => { botMsg.content = t; updateLast(s); },
    });
    botMsg.content = answer || '_(пустой ответ модели)_';
    botMsg.usage = { ...(usage || {}), model: prof.model };
  } catch (e) {
    if (e.name === 'AbortError') {
      botMsg.content = (botMsg.content || '') + '\n\n_(остановлено)_';
      if (!botMsg.content.trim()) userMsg.failed = true;
    } else {
      botMsg.role = 'error';
      botMsg.content = e.message;
      userMsg.failed = true;
    }
  } finally {
    botMsg.pending = false;
    botMsg.status = '';
    s.streaming = false;
    s.abort = null;
    s.updatedAt = Date.now();
    saveSessions();
    if (S.key === s.key) render();
  }
}

// ---------- Отрисовка ----------

function renderHeader(tab) {
  const s = current();
  if (!s) {
    el.kind.textContent = '';
    el.pageTitle.textContent = tab?.title || '—';
    el.pageInfo.textContent = unsupportedReason;
    el.pageInfo.className = 'page-info warn';
    el.btnReset.hidden = true;
    return;
  }
  el.kind.textContent = s.kind === 'youtube' ? 'YouTube' : 'Страница';
  el.pageTitle.textContent = s.title;
  el.pageTitle.title = s.title;
  el.pageInfo.textContent = s.info || '';
  el.pageInfo.className = 'page-info';
  el.btnReset.hidden = !(s.material || s.messages.length);
}

function msgNode(m, s) {
  const div = document.createElement('div');
  div.className = 'msg ' + m.role + (m.pending ? ' streaming' : '');
  if (m.role === 'user') {
    div.textContent = m.label || m.content;
    return div;
  }
  if (m.role === 'error') {
    div.textContent = m.content;
    return div;
  }
  const body = document.createElement('div');
  body.className = 'body';
  if (m.pending && !m.content) body.innerHTML = `<p class="hint">${m.status || 'Думаю…'}</p>`;
  else body.innerHTML = renderMarkdown(m.content, { timestamps: s.kind === 'youtube' });
  div.appendChild(body);
  if (m.usage) {
    const u = m.usage;
    const meta = document.createElement('div');
    meta.className = 'meta';
    const cost = typeof u.cost === 'number' ? ` · $${u.cost < 0.001 ? u.cost.toFixed(5) : u.cost.toFixed(4)}` : '';
    const tok = u.prompt_tokens != null ? ` · ${u.prompt_tokens} → ${u.completion_tokens ?? '?'} ток.` : '';
    meta.textContent = `${(u.model || '').split('/').pop()}${tok}${cost}`;
    div.appendChild(meta);
  }
  return div;
}

function render(tab) {
  renderHeader(tab);
  const s = current();
  el.messages.innerHTML = '';
  const has = s && s.messages.length;
  el.empty.hidden = !!has || !s;
  if (s) for (const m of s.messages) el.messages.appendChild(msgNode(m, s));
  renderControls();
  el.chatView.scrollTop = el.chatView.scrollHeight;
}

function updateLast(s) {
  if (S.key !== s.key) return;
  const last = el.messages.lastElementChild;
  const m = s.messages[s.messages.length - 1];
  if (!last || !m) return;
  const nearBottom = el.chatView.scrollHeight - el.chatView.scrollTop - el.chatView.clientHeight < 80;
  last.replaceWith(msgNode(m, s));
  if (nearBottom) el.chatView.scrollTop = el.chatView.scrollHeight;
}

function renderControls() {
  const s = current();
  const busy = !!s?.streaming;
  el.btnSend.hidden = busy;
  el.btnStop.hidden = !busy;
  el.input.disabled = !s;
  el.btnSend.disabled = !s;
  el.btnSummarize.disabled = !s || busy;
}

// ---------- Настройки ----------

function fillProviderSelect() {
  el.provider.innerHTML = '';
  for (const p of PROVIDERS) el.provider.add(new Option(p.name, p.id));
}

// Заполнить поля формы настройками провайдера id (из черновика).
let shownProvider = null;      // чей профиль сейчас в полях формы
function showProfile(id) {
  shownProvider = id;
  const preset = providerById(id);
  const p = profileOf(id, S.draft);
  el.provider.value = p.id;
  el.baseUrl.value = p.baseUrl;
  el.apiKey.value = p.apiKey;
  el.apiKey.placeholder = needsKey(p) ? (preset.keyPlaceholder || 'ключ API') : 'не нужен';
  el.keyHint.textContent = preset.keyHint || '';
  el.model.value = p.model;
  fillModels(id);
}

function fillModels(id) {
  const loaded = S.modelLists[id];
  const list = loaded || providerById(id).models || [];
  el.models.innerHTML = '';
  for (const m of list) el.models.appendChild(new Option(m, m));
  el.modelHint.textContent = loaded
    ? 'Начните вводить — появятся подсказки из списка моделей.'
    : id === 'openrouter'
      ? 'Любой id модели с openrouter.ai/models. «Проверить ключ» подгрузит полный список.'
      : '«Проверить ключ» подгрузит список моделей провайдера в подсказки.';
}

// Запомнить в черновик то, что сейчас в полях формы.
function stashForm() {
  const id = shownProvider;
  const preset = providerById(id);
  const baseUrl = el.baseUrl.value.trim();
  S.draft[id] = {
    baseUrl: baseUrl === preset.baseUrl ? undefined : baseUrl,   // свой адрес храним, только если меняли
    apiKey: el.apiKey.value.trim(),
    model: el.model.value.trim(),
  };
  return id;
}

function openSettings(msg = '', cls = '') {
  S.draft = structuredClone(S.settings.profiles);
  showProfile(S.settings.provider);
  setStatus(msg, cls);
  el.chatView.hidden = true;
  el.composer.hidden = true;
  el.settingsView.hidden = false;
}
function closeSettings() {
  S.draft = null;
  el.settingsView.hidden = true;
  el.chatView.hidden = false;
  el.composer.hidden = false;
}
function setStatus(msg, cls = '') {
  el.settingsStatus.textContent = msg;
  el.settingsStatus.className = 'status ' + cls;
}

async function saveSettings() {
  S.settings.provider = stashForm();
  S.settings.profiles = structuredClone(S.draft);
  await chrome.storage.local.set({ settings: S.settings });
}

// ---------- События ----------

el.btnSummarize.addEventListener('click', () => ask(current(), '', { summary: true }));

function send() {
  const text = el.input.value.trim();
  const s = current();
  if (!text || !s || s.streaming) return;
  el.input.value = '';
  autoresize();
  ask(s, text);
}
el.btnSend.addEventListener('click', send);
el.input.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
});
function autoresize() {
  el.input.style.height = 'auto';
  el.input.style.height = Math.min(el.input.scrollHeight + 2, 160) + 'px';
}
el.input.addEventListener('input', autoresize);

el.btnStop.addEventListener('click', () => current()?.abort?.abort());

el.btnReset.addEventListener('click', () => {
  const s = current();
  if (!s || s.streaming) return;
  s.messages = [];
  s.material = null;
  s.info = '';
  saveSessions();
  render();
});

el.messages.addEventListener('click', async e => {
  const a = e.target.closest('a.ts');
  if (!a) return;
  e.preventDefault();
  const s = current();
  const t = +a.dataset.t;
  const tab = await activeTab();
  if (tab && pageKey(tab.url).key === s.key) {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: pageSeekVideo, args: [t] }).catch(() => {});
  } else if (s.key.startsWith('yt:')) {
    chrome.tabs.create({ url: `https://www.youtube.com/watch?v=${s.key.slice(3)}&t=${t}s` });
  }
});

el.btnSettings.addEventListener('click', () => (el.settingsView.hidden ? openSettings() : closeSettings()));
el.btnBack.addEventListener('click', closeSettings);
el.btnShowKey.addEventListener('click', () => { el.apiKey.type = el.apiKey.type === 'password' ? 'text' : 'password'; });
el.btnSave.addEventListener('click', async () => {
  await saveSettings();
  setStatus('Сохранено.', 'ok');
  setTimeout(closeSettings, 500);
});
el.provider.addEventListener('change', () => {
  stashForm();                  // запомнить введённое для прежнего провайдера
  showProfile(el.provider.value);
  setStatus('');
});
el.btnCheckKey.addEventListener('click', async () => {
  await saveSettings();
  const p = activeProfile();
  if (!p.baseUrl) return setStatus('Не указан адрес API.', 'err');
  if (needsKey(p) && !p.apiKey) return setStatus('Ключ пустой.', 'err');
  setStatus('Проверяю…');
  try {
    const { message, models } = await checkKey({ baseUrl: p.baseUrl, apiKey: p.apiKey, providerName: p.name });
    if (models.length) { S.modelLists[p.id] = models; fillModels(p.id); }
    setStatus(message, 'ok');
  } catch (e) {
    setStatus(e.message, 'err');
  }
});
el.btnClearCache.addEventListener('click', async () => {
  for (const s of S.sessions.values()) s.abort?.abort();
  S.sessions.clear();
  await chrome.storage.local.remove('sessions');
  S.key = null;
  setStatus('История очищена.', 'ok');
  syncTab();
});

// ---------- Старт ----------

(async function init() {
  const win = await chrome.windows.getCurrent();
  S.windowId = win.id;
  await loadAll();
  fillProviderSelect();
  chrome.tabs.onActivated.addListener(({ windowId }) => { if (windowId === S.windowId) syncTab(); });
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    if (tab.windowId === S.windowId && tab.active && (info.url || info.title || info.status === 'complete')) syncTab();
  });
  await syncTab();
  const p = activeProfile();
  if (needsKey(p) && !p.apiKey) openSettings('Выберите провайдера и вставьте ключ, чтобы начать.');
})();
