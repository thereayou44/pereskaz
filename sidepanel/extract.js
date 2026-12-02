// Функции, которые внедряются на страницу через chrome.scripting.executeScript.
// Каждая должна быть самодостаточной: Chrome сериализует её текст, замыкания не переносятся.

/** Статья: Readability (уже подгружен в изолированный мир) → чистый текст с абзацами. */
export function pageExtractArticle() {
  function htmlToText(root) {
    const BLOCK = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'BLOCKQUOTE', 'PRE', 'TABLE', 'TR', 'UL', 'OL', 'FIGURE', 'FIGCAPTION', 'DL', 'DT', 'DD', 'HR']);
    let out = '';
    (function walk(node) {
      for (const n of node.childNodes) {
        if (n.nodeType === 3) { out += n.nodeValue.replace(/\s+/g, ' '); continue; }
        if (n.nodeType !== 1) continue;
        const tag = n.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') continue;
        if (tag === 'BR') { out += '\n'; continue; }
        if (/^H[1-6]$/.test(tag)) { out += '\n\n' + '#'.repeat(+tag[1]) + ' '; walk(n); out += '\n'; continue; }
        if (tag === 'LI') { out += '\n- '; walk(n); continue; }
        if (tag === 'TD' || tag === 'TH') { walk(n); out += ' | '; continue; }
        const block = BLOCK.has(tag);
        if (block) out += '\n\n';
        walk(n);
        if (block) out += '\n\n';
      }
    })(root);
    return out.split('\n').map(l => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  const selection = String(window.getSelection?.() || '').trim();
  let article = null;
  try {
    if (typeof Readability === 'function') {
      article = new Readability(document.cloneNode(true), { charThreshold: 300 }).parse();
    }
  } catch (e) { /* упадём на innerText */ }

  let text = '';
  if (article?.content) {
    const doc = new DOMParser().parseFromString(article.content, 'text/html');
    text = htmlToText(doc.body);
  }
  let method = 'readability';
  if (text.length < 300) {
    text = (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
    method = 'innerText';
  }
  return {
    kind: 'article',
    method,
    url: location.href,
    title: article?.title || document.title,
    byline: (article?.byline || '').replace(/^\s*(автор|by)\s*:?\s*/i, '').trim(),
    siteName: article?.siteName || location.hostname,
    lang: document.documentElement.lang || '',
    selection: selection.length >= 200 ? selection : '',
    text,
  };
}

/** YouTube: метаданные + субтитры на языке оригинала. Запускается в MAIN world. */
export async function pageExtractYouTube() {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const videoId = new URL(location.href).searchParams.get('v') ||
    (location.pathname.match(/^\/(?:shorts|live)\/([\w-]{6,})/) || [])[1] || '';
  const log = [];

  // Ответ плеера: у #movie_player он актуален и после SPA-переходов; ytInitialPlayerResponse — только для первой загрузки.
  let resp = null;
  for (let i = 0; i < 20; i++) {
    try { resp = document.querySelector('#movie_player')?.getPlayerResponse?.() || null; } catch (e) {}
    if (!resp || resp.videoDetails?.videoId !== videoId) {
      const init = window.ytInitialPlayerResponse;
      resp = init?.videoDetails?.videoId === videoId ? init : null;
    }
    if (resp) break;
    await sleep(250);
  }
  const vd = resp?.videoDetails || {};
  const meta = {
    kind: 'youtube',
    url: location.href,
    videoId,
    title: vd.title || document.title.replace(/ - YouTube$/, ''),
    channel: vd.author || '',
    duration: +vd.lengthSeconds || 0,
    description: (vd.shortDescription || '').slice(0, 4000),
  };

  // Язык оригинала = язык автосубтитров (их YouTube делает по речи в видео).
  const tracks = resp?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
  const asr = tracks.find(t => t.kind === 'asr');
  const origLang = asr?.languageCode || tracks[0]?.languageCode || '';
  const hasManualOrig = !!tracks.find(t => t.kind !== 'asr' && t.languageCode === origLang);
  log.push(`дорожек: ${tracks.length}, язык оригинала: ${origLang || '?'}${hasManualOrig ? ' (есть авторские)' : asr ? ' (только авто)' : ''}`);
  if (!tracks.length) return { ...meta, ok: false, method: 'none', reason: 'no-captions', segments: [], log };

  const parseTs = s => {
    const p = String(s || '').trim().split(':').map(Number);
    if (p.length < 2 || p.some(isNaN)) return null;
    return p.reduce((a, b) => a * 60 + b, 0);
  };

  // Способ 1: тот же запрос, которым YouTube грузит панель расшифровки, но с hl = язык оригинала.
  // Сервер отдаёт дорожку на языке hl, если она есть, и сам ничего не переводит.
  try {
    const cfg = window.ytcfg;
    const ctx = structuredClone(cfg.get('INNERTUBE_CONTEXT'));
    if (origLang) ctx.client.hl = origLang;
    let params = null;
    try {
      const d = document.querySelector('ytd-video-description-transcript-section-renderer')?.data;
      const cmds = d?.primaryButton?.buttonRenderer?.command?.commandExecutorCommand?.commands || [];
      params = cmds.map(c => c.updateEngagementPanelContentCommand?.globalConfiguration?.params).find(Boolean) || null;
      // params из кнопки должны относиться к текущему видео (после SPA-перехода кнопка может быть старой)
      if (params && !atob(params.replace(/-/g, '+').replace(/_/g, '/')).includes(videoId)) params = null;
    } catch (e) {}
    if (!params) {
      const inner = [0x0a, videoId.length, ...[...videoId].map(c => c.charCodeAt(0)), 0x18, 0x01];
      params = btoa(String.fromCharCode(0xaa, 0x09, inner.length, ...inner));
    }
    const r = await fetch('/youtubei/v1/get_panel?prettyPrint=false', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'content-type': 'application/json',
        'x-youtube-client-name': String(cfg.get('INNERTUBE_CONTEXT_CLIENT_NAME') || 1),
        'x-youtube-client-version': cfg.get('INNERTUBE_CLIENT_VERSION') || '',
        'x-goog-visitor-id': cfg.get('VISITOR_DATA') || '',
      },
      body: JSON.stringify({ context: ctx, panelId: 'PAmodern_transcript_view', params }),
    });
    const j = await r.json();
    const segments = [];
    (function walk(o) {
      if (!o || typeof o !== 'object') return;
      for (const k in o) {
        const v = o[k];
        if (k === 'transcriptSegmentViewModel' && v) {
          const t = parseTs(v.timestamp);
          const text = String(v.simpleText ?? v.text?.content ?? '').replace(/\s+/g, ' ').trim();
          if (t !== null && text) segments.push({ t, text });
        } else if (k === 'transcriptSegmentRenderer' && v) {
          const t = Math.floor((+v.startMs || 0) / 1000);
          const text = (v.snippet?.runs || []).map(x => x.text).join('').replace(/\s+/g, ' ').trim();
          if (text) segments.push({ t, text });
        } else walk(v);
      }
    })(j);
    log.push(`1: http ${r.status}, сегментов ${segments.length}`);
    if (segments.length) {
      return { ...meta, ok: true, method: 'get_panel', lang: origLang, auto: !hasManualOrig, segments, log };
    }
  } catch (e) { log.push('1: ' + e.message); }

  // Способ 2 (запасной): открыть панель «Расшифровка» и прочитать её из DOM.
  // Внимание: панель показывает дорожку на языке интерфейса, если такая есть — это может быть не оригинал.
  const SEG = 'transcript-segment-view-model, ytd-transcript-segment-renderer';
  const readSegments = () => {
    const segs = [];
    for (const n of document.querySelectorAll(SEG)) {
      const ts = n.querySelector('.ytwTranscriptSegmentViewModelTimestamp, .segment-timestamp');
      const tx = n.querySelector('span[role="text"], .segment-text');
      const t = parseTs(ts?.textContent);
      const text = (tx?.textContent || '').replace(/\s+/g, ' ').trim();
      if (t !== null && text) segs.push({ t, text });
    }
    return segs;
  };
  const panelOf = () => document.querySelector(SEG)?.closest('ytd-engagement-panel-section-list-renderer');
  const sig = segs => segs.slice(0, 5).map(x => x.t + x.text).join('|');
  const before = readSegments();
  const staleSig = before.length ? sig(before) : null;
  const wasOpen = panelOf()?.getAttribute('visibility') === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED';
  let expanded = false;
  let btn = document.querySelector('ytd-video-description-transcript-section-renderer button');
  if (!btn) {
    const exp = document.querySelector('ytd-watch-metadata #description-inline-expander #expand, ytd-text-inline-expander #expand');
    if (exp) { exp.click(); expanded = true; await sleep(500); }
    btn = document.querySelector('ytd-video-description-transcript-section-renderer button');
  }
  let segments = [];
  if (btn) {
    btn.click();
    let prev = -1, stable = 0;
    for (let i = 0; i < 60; i++) {
      await sleep(300);
      const cur = readSegments();
      if (!cur.length || (staleSig && sig(cur) === staleSig)) { stable = 0; prev = -1; continue; }
      segments = cur;
      if (cur.length === prev) { if (++stable >= 3) break; } else stable = 0;
      prev = cur.length;
    }
    if (!wasOpen) panelOf()?.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
  }
  if (expanded) document.querySelector('ytd-watch-metadata #description-inline-expander #collapse, ytd-text-inline-expander #collapse')?.click();
  log.push(`2: ${btn ? 'панель' : 'кнопки нет'}, сегментов ${segments.length}`);
  if (segments.length) return { ...meta, ok: true, method: 'panel-dom', lang: '', auto: null, maybeTranslated: true, segments, log };

  return { ...meta, ok: false, method: 'none', reason: 'failed', segments: [], log };
}

/** Перемотка видео на YouTube. MAIN world. */
export function pageSeekVideo(seconds) {
  const v = document.querySelector('video');
  if (!v) return false;
  v.currentTime = seconds;
  v.play?.();
  return true;
}
