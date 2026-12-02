// Небольшой безопасный рендер markdown: сначала экранируем HTML, потом размечаем.
// Таймкоды вида [12:34] / [1:02:03] превращаем в ссылки с data-t (секунды).

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function tsToSeconds(ts) {
  return ts.split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
}

function inline(s, withTimestamps) {
  const codes = [];
  s = s.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = esc(s);
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`);
  if (withTimestamps) {
    // [12:34], [1:02:03], а также диапазоны [12:34–13:10] — ссылкой делаем начало
    s = s.replace(/\[(\d{1,2}(?::\d{2}){1,2})(\s*[-–—]\s*\d{1,2}(?::\d{2}){1,2})?\]/g,
      (_, a, rest) => `<a href="#" class="ts" data-t="${tsToSeconds(a)}">${a}${rest || ''}</a>`);
  }
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>');
  s = s.replace(/(^|\W)_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>');
  s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[+i])}</code>`);
  return s;
}

export function renderMarkdown(src, { timestamps = false } = {}) {
  const lines = String(src || '').replace(/\r/g, '').split('\n');
  let html = '';
  let list = null; // 'ul' | 'ol'
  let para = [];
  const flushPara = () => {
    if (para.length) { html += `<p>${para.map(l => inline(l, timestamps)).join('<br>')}</p>`; para = []; }
  };
  const closeList = () => { if (list) { html += `</${list}>`; list = null; } };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^```/.test(line)) {
      flushPara(); closeList();
      const buf = [];
      while (++i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i]);
      html += `<pre><code>${esc(buf.join('\n'))}</code></pre>`;
      continue;
    }
    let m;
    if ((m = line.match(/^\s{0,3}(#{1,6})\s+(.*)$/))) {
      flushPara(); closeList();
      const lvl = Math.min(m[1].length + 1, 4);
      html += `<h${lvl}>${inline(m[2], timestamps)}</h${lvl}>`;
      continue;
    }
    if ((m = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/))) {
      flushPara();
      const type = /^\s*\d/.test(line) ? 'ol' : 'ul';
      if (list !== type) { closeList(); html += `<${type}>`; list = type; }
      html += `<li>${inline(m[1], timestamps)}</li>`;
      continue;
    }
    if (!line.trim()) { flushPara(); closeList(); continue; }
    closeList();
    para.push(line);
  }
  flushPara(); closeList();
  return html;
}
