// Промпты и подготовка материала для модели.

export const MAX_CHARS = 600_000; // ~150–200 тыс. токенов; больше не шлём

const fmtTime = s => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? h + ':' : '') + mm + ':' + String(sec).padStart(2, '0');
};
export { fmtTime };

/** Склеиваем фрагменты субтитров в строки примерно по 30 секунд, чтобы не тратить токены на таймкоды. */
function transcriptToText(segments) {
  const out = [];
  let cur = null;
  for (const s of segments) {
    if (!cur || s.t - cur.t >= 30) {
      cur = { t: s.t, parts: [] };
      out.push(cur);
    }
    cur.parts.push(s.text);
  }
  return out.map(c => `[${fmtTime(c.t)}] ${c.parts.join(' ')}`).join('\n');
}

/** Из результата извлечения делаем текст материала. */
export function buildMaterial(data) {
  let header, body;
  if (data.kind === 'youtube') {
    const subs = data.auto === true ? 'автоматические (возможны ошибки распознавания)'
      : data.auto === false ? 'авторские' : 'неизвестно';
    header = [
      'Тип: видео на YouTube',
      `Название: ${data.title}`,
      data.channel && `Канал: ${data.channel}`,
      data.duration && `Длительность: ${fmtTime(data.duration)}`,
      data.lang && `Язык субтитров: ${data.lang}`,
      `Субтитры: ${subs}`,
      `URL: ${data.url}`,
      data.description && `Описание видео:\n${data.description.slice(0, 1500)}`,
    ].filter(Boolean).join('\n');
    body = 'Расшифровка:\n' + transcriptToText(data.segments);
  } else {
    header = [
      'Тип: веб-страница',
      `Заголовок: ${data.title}`,
      data.siteName && `Сайт: ${data.siteName}`,
      data.byline && `Автор: ${data.byline}`,
      `URL: ${data.url}`,
    ].filter(Boolean).join('\n');
    body = data.text;
  }
  let truncated = false;
  if (body.length > MAX_CHARS) { body = body.slice(0, MAX_CHARS) + '\n[…дальше обрезано: материал слишком длинный]'; truncated = true; }
  return { text: header + '\n\n' + body, truncated };
}

export function systemPrompt(material, kind) {
  return [
    'Ты помогаешь пользователю быстро понять, что на веб-странице или в видео.',
    'Отвечай по-русски, даже если материал на другом языке.',
    'Опирайся только на материал ниже. Если ответа в нём нет — так и скажи, не додумывай. Если добавляешь что-то из общих знаний, явно пометь: «(не из материала)».',
    'Пиши просто и по делу: без вступлений вроде «В этой статье рассказывается…», без воды и повторов.',
    kind === 'youtube'
      ? 'Когда ссылаешься на место в видео, ставь таймкод в квадратных скобках: [12:34] или [1:02:03]. Субтитры могут быть автоматическими — имена и термины в них иногда распознаны с ошибками, учитывай это.'
      : '',
    '',
    '<материал>',
    material,
    '</материал>',
  ].filter(s => s !== null).join('\n');
}

export function summaryRequest(kind) {
  return [
    'Сделай краткий пересказ.',
    '- Первая строка — суть в 1–2 предложениях.',
    `- Дальше 3–7 пунктов с главным: ключевые мысли, факты, цифры.${kind === 'youtube' ? ' В начале каждого пункта — таймкод, где это обсуждается.' : ''}`,
    '- Если у автора есть явный вывод или рекомендация — одной строкой в конце.',
    'Всего не больше ~180 слов. Без заголовков.',
  ].join('\n');
}

export const SUMMARY_LABEL = 'Краткий пересказ';
