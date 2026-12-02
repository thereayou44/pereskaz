// Клиент для любого OpenAI-совместимого API (OpenRouter, OpenAI, DeepSeek, Ollama…) со стримингом.

import { isOpenRouter } from './providers.js';

export class LlmError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

function humanError(status, msg, name = 'API') {
  if (status === 401) return `Ключ ${name} не подошёл (401). Проверьте его в настройках.`;
  if (status === 402) return `У ${name} закончились деньги на балансе или упёрлись в лимит ключа (402).`;
  if (status === 403) return `${name} отказал в доступе (403): ${msg}`;
  if (status === 429) return 'Слишком много запросов (429). Подождите немного и повторите.';
  if (status === 404) return `Не найдено (404) — проверьте адрес API и id модели: ${msg}`;
  return `Ошибка ${name}${status ? ' ' + status : ''}: ${msg}`;
}

const normBase = url => (url || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');

function headers(apiKey, baseUrl) {
  const h = { 'Content-Type': 'application/json' };
  if (apiKey) h['Authorization'] = `Bearer ${apiKey}`;
  if (isOpenRouter(baseUrl)) h['X-Title'] = 'Pereskaz (Chrome extension)';
  return h;
}

// Необязательные параметры. Если провайдер ругается на какой-то из них (400/422),
// убираем его и повторяем запрос.
function optionalParams(baseUrl) {
  if (isOpenRouter(baseUrl)) {
    return {
      usage: { include: true },                        // токены и стоимость в ответе
      reasoning: { effort: 'low', exclude: true },     // рассуждения для пересказа не нужны
      temperature: 0.3,
    };
  }
  return {
    stream_options: { include_usage: true },
    reasoning_effort: 'low',
    temperature: 0.3,
  };
}

const PARAM_HINTS = {
  stream_options: /stream_options|include_usage/i,
  reasoning_effort: /reasoning/i,
  reasoning: /reason/i,
  temperature: /temperature/i,
  usage: /\busage\b/i,
};

/**
 * Стримит ответ. onDelta(textSoFar) вызывается на каждый кусок.
 * Возвращает { text, usage }.
 */
export async function streamChat({ baseUrl, apiKey, model, messages, signal, onDelta, providerName }) {
  const base = normBase(baseUrl);
  if (!base) throw new LlmError('Не указан адрес API. Откройте настройки.');
  const name = providerName || 'API';
  const opt = optionalParams(base);

  let res;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        signal,
        headers: headers(apiKey, base),
        body: JSON.stringify({ model, messages, stream: true, ...opt }),
      });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new LlmError(`Не удалось достучаться до ${base}: ${e.message}`);
    }
    if (res.ok || (res.status !== 400 && res.status !== 422)) break;
    const t = await res.text();
    const keys = Object.keys(opt);
    const bad = keys.filter(k => PARAM_HINTS[k]?.test(t));
    if (bad.length) bad.forEach(k => delete opt[k]);
    else if (keys.length) keys.forEach(k => delete opt[k]);   // непонятно, что не так, — пробуем голый запрос
    else throw new LlmError(humanError(res.status, extractMsg(t), name), res.status);
  }
  if (!res.ok) {
    const t = await res.text();
    throw new LlmError(humanError(res.status, extractMsg(t), name), res.status);
  }

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '', text = '', usage = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue; // комментарии вроде ": OPENROUTER PROCESSING" и пустые строки
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;
      let j;
      try { j = JSON.parse(data); } catch { continue; }
      if (j.error) throw new LlmError(humanError(j.error.code, j.error.message || 'ошибка в потоке', name), j.error.code);
      const d = j.choices?.[0]?.delta?.content;
      if (d) { text += d; onDelta?.(visible(text)); }
      if (j.usage) usage = j.usage;
    }
  }
  return { text: visible(text), usage };
}

// Некоторые модели (особенно локальные) присылают рассуждения прямо в тексте: <think>…</think>.
function visible(t) {
  if (!/^\s*<think>/i.test(t)) return t;
  const i = t.search(/<\/think>/i);
  return i < 0 ? '' : t.slice(i + 8).replace(/^\s+/, '');
}

function extractMsg(t) {
  try {
    const j = JSON.parse(t);
    const e = Array.isArray(j) ? j[0]?.error : j.error;
    return (typeof e === 'string' ? e : e?.message) || j.message || j.detail || t.slice(0, 300);
  } catch { return t.slice(0, 300); }
}

/**
 * Проверка ключа + список моделей провайдера.
 * Возвращает { message, models: string[] }.
 */
export async function checkKey({ baseUrl, apiKey, providerName }) {
  const base = normBase(baseUrl);
  if (!base) throw new LlmError('Не указан адрес API.');
  const name = providerName || 'API';
  const parts = [];

  if (isOpenRouter(base)) {
    // /models у OpenRouter открыт без ключа, поэтому ключ проверяем отдельно.
    const r = await fetch(`${base}/key`, { headers: headers(apiKey, base) });
    const t = await r.text();
    if (!r.ok) throw new LlmError(humanError(r.status, extractMsg(t), name), r.status);
    const d = JSON.parse(t).data || {};
    const used = typeof d.usage === 'number' ? `$${d.usage.toFixed(4)}` : '?';
    const limit = d.limit == null ? 'без лимита' : `лимит $${d.limit}`;
    parts.push(`Ключ работает. Потрачено: ${used}, ${limit}.`);
  }

  let models = [];
  let r;
  try {
    r = await fetch(`${base}/models`, { headers: headers(apiKey, base) });
  } catch (e) {
    throw new LlmError(`Не удалось достучаться до ${base}: ${e.message}`);
  }
  const t = await r.text();
  if (r.ok) {
    try {
      const j = JSON.parse(t);
      const list = Array.isArray(j) ? j : (j.data || j.models || []);
      models = list.map(m => (typeof m === 'string' ? m : m.id || m.name || ''))
        .map(id => id.replace(/^models\//, ''))   // Gemini отдаёт id с префиксом models/
        .filter(Boolean)
        .sort();
    } catch { /* не JSON — просто без списка */ }
    if (!parts.length) parts.push('Ключ работает.');
    if (models.length) parts.push(`Моделей доступно: ${models.length} — выберите в поле «Модель».`);
  } else if (r.status === 401 || r.status === 403) {
    throw new LlmError(humanError(r.status, extractMsg(t), name), r.status);
  } else if (!parts.length) {
    parts.push(`Список моделей провайдер не отдал (${r.status}), так что ключ проверится при первом запросе. Id модели впишите вручную.`);
  }
  return { message: parts.join(' '), models };
}
