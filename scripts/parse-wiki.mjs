// Парсер вики-текста «Episode list» (en.wikipedia: List of Adventure Time episodes / Adventure Time season N).
// Экспортирует parseEpisodeBlocks(text) -> массив объектов серий.

function extractBalanced(text, openIdx) {
  // openIdx указывает на "{{"; возвращает [inner, endIdxExclusive]
  let depth = 0;
  let i = openIdx;
  while (i < text.length) {
    if (text.startsWith('{{', i)) { depth++; i += 2; continue; }
    if (text.startsWith('}}', i)) {
      depth--;
      i += 2;
      if (depth === 0) return [text.slice(openIdx, i), i];
      continue;
    }
    i++;
  }
  return [text.slice(openIdx), text.length];
}

// Разрезает "| key = value" по верх-уровневым "|"
function splitTopLevelInner(inner) {
  // убираем внешние {{ }}
  let body = inner;
  if (body.startsWith('{{') && body.endsWith('}}')) body = body.slice(2, -2);
  const parts = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (body.startsWith('{{', i) || body.startsWith('[[', i)) { depth++; cur += body.slice(i, i + 2); i++; continue; }
    if (body.startsWith('}}', i) || body.startsWith(']]', i)) { depth = Math.max(0, depth - 1); cur += body.slice(i, i + 2); i++; continue; }
    if (ch === '|' && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += ch;
  }
  parts.push(cur);
  return parts;
}

function parseParams(inner) {
  const parts = splitTopLevelInner(inner);
  // first part is the template name ("#invoke:Episode list|sublist|...")
  const out = {};
  for (let i = 1; i < parts.length; i++) {
    const p = parts[i];
    const eq = p.indexOf('=');
    if (eq === -1) continue;
    const key = p.slice(0, eq).trim().toLowerCase();
    let val = p.slice(eq + 1).trim();
    out[key] = val;
  }
  return { name: parts[0].trim(), params: out };
}

function cleanText(s) {
  if (!s) return '';
  let t = s;
  // убираем рефы <ref ...>...</ref> и <ref .../>
  t = t.replace(/<ref[^>]*\/>/gi, '');
  t = t.replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '');
  // шаблоны целиком (Start date, efn, ref и т.п.) — для полей Title/ShortSummary они не нужны
  t = t.replace(/\{\{[^{}]*\}\}/g, '');
  // сноски-примечания {{efn|...}} уже убраны выше; убираем остатки
  // вики-ссылки [[a|b]] -> b, [[a]] -> a
  t = t.replace(/\[\[(?:[^\]|]*\|)?([^\]|]*)\]\]/g, '$1');
  // внешние ссылки [url text] -> text
  t = t.replace(/\[(?:https?:)?\/\/[^\s\]]+\s*([^\]]*)\]/g, '$1');
  // html
  t = t.replace(/<br\s*\/?>/gi, ' ');
  t = t.replace(/<[^>]+>/g, '');
  // курсив/жирный
  t = t.replace(/'''''|'''|''/g, '');
  // .mw-parser-output/rp/rt остатки
  t = t.replace(/&nbsp;/g, ' ');
  t = t.replace(/\s+/g, ' ').trim();
  return t;
}

// Раскрывает вложенные шаблоны, нужные для полей Title/ShortSummary:
//   {{nsl|Prefix|Text}} -> Text (link-suppression template used for miniseries titles)
//   {{efn|...}}, {{ref|...}}, {{note|...}} -> '' (сноски)
//   {{Start date|...}}, {{End date|...}} -> '' (даты обрабатываются отдельно)
function stripTemplates(s) {
  if (!s) return '';
  let out = '';
  let i = 0;
  while (i < s.length) {
    if (s.startsWith('{{', i)) {
      const [inner, end] = extractBalanced(s, i);
      const parts = splitTopLevelInner(inner).map((x) => x.trim());
      const name = parts[0].toLowerCase();
      if (name === 'nsl' || name === 'visible anchor' || name === 'va') {
        // {{nsl|Prefix|Text}} -> последний аргумент; {{va|Text}} -> первый
        out += name === 'nsl' ? (parts[parts.length - 1] || '') : (parts[1] || '');
      } else if (name === 'nowrap' || name === 'small') {
        out += parts[1] || '';
      } else {
        out += '';
      }
      i = end;
      continue;
    }
    out += s[i];
    i++;
  }
  return out;
}

function parseTitle(s) {
  if (!s) return '';
  // снимаем рефы
  let t = s.replace(/<ref[^>]*\/>/gi, '').replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '');
  // берём только до <br> (альтернативные названия после переноса строки)
  const br = t.split(/<br\s*\/?>/i)[0];
  // раскрываем/убираем шаблоны
  let noTemplates = stripTemplates(br);
  // чистим html-теги, чтобы выделить вики-ссылку
  const plain = noTemplates.replace(/<[^>]+>/g, ' ').trim();
  const m = plain.match(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/);
  if (m) {
    return cleanText(m[2] || m[1]);
  }
  return cleanText(plain);
}

function parseDate(s) {
  if (!s) return null;
  const m = s.match(/Start date\s*\|\s*(\d{4})\s*\|\s*(\d{1,2})\s*\|\s*(\d{1,2})/);
  if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
  return null;
}

// Возвращает массив чисел. Серия может быть сдвоенной:
//   "19 <hr/> 20"        -> [19, 20]
//   "14<hr/>15{{efn|...}}" -> [14, 15]
function parseNumbers(s) {
  if (!s) return [];
  let t = s.replace(/<ref[^>]*\/>/gi, '').replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '');
  t = stripTemplates(t);
  // серия бывает сдвоенной/строенной: "19 <hr/> 20", "13 <hr/> 14 <hr/> 15 <hr/> 16".
  // Если <hr/> разбивает поле на несколько частей — каждая часть и есть номер серии.
  const hrParts = t.split(/<hr\s*\/?>/i);
  const collected = [];
  for (const hrPart of hrParts) {
    const pieces = hrPart.split(/<br\s*\/?>|<\/?small>|\u2013|\u2014|--/i);
    for (const piece of pieces) {
      // первое число в части (хвост вроде «16», приклеенный к шаблону, уже отрезан stripTemplates)
      const m = cleanText(piece).match(/\d+/);
      if (m) collected.push(Number(m[0]));
    }
  }
  return collected.filter((n) => Number.isFinite(n));
}

function parseNumber(s) {
  const nums = parseNumbers(s);
  return nums.length ? nums[0] : null;
}

// Объединяет идущие подряд сдвоенные серии в один блок:
//   "Holly Jolly Secrets" (19–20), "The More You Moe..." (14–15).
function mergeMultiEpisodes(list) {
  const out = [];
  for (const ep of list) {
    // NumParts-блок: {{#invoke:Episode list | NumParts = 2 | EpisodeNumber_1 = 154 | EpisodeNumber_2 = 155 ... }}
    if (ep.numParts >= 2 && ep.overallNums.length >= 2) {
      const o = ep.overallNums;
      const n = ep.epNums.length >= 2 ? ep.epNums : o;
      ep.overall = o[0];
      ep.overallRange = [o[0], o[o.length - 1]];
      ep.number = n[0];
      ep.numberRange = [n[0], n[n.length - 1]];
      ep.mergedParts = ep.numParts;
      out.push(ep);
      continue;
    }
    out.push(ep);
  }
  return out;
}

export function parseEpisodeBlocks(text) {
  const episodes = [];
  let i = 0;
  while (i < text.length) {
    const idx = text.indexOf('{{#invoke:Episode list', i);
    if (idx === -1) break;
    const [inner, end] = extractBalanced(text, idx);
    const { params } = parseParams(inner);
    const title = parseTitle(params.title || params['r title'] || '');
    // Поддержка формата {{#invoke:Episode list | NumParts = 2 | EpisodeNumber_1 = 154 | EpisodeNumber_2 = 155 ... }}
    const numParts = Number(params.numparts || 0) || 0;
    const pick = (base, def) => {
      const arr = [];
      for (let k = 1; k <= Math.max(numParts, 1); k++) {
        const v = params[`${base}_${k}`];
        if (v !== undefined) arr.push(...parseNumbers(v));
      }
      if (!arr.length && params[base] !== undefined) arr.push(...parseNumbers(params[base]));
      return arr.length ? arr : def;
    };
    const overallNums = pick('episodenumber', []);
    const numberNums = pick('episodenumber2', overallNums);
    const rawSummary = params.shortsummary || '';
    const summarySegments = rawSummary
      .split(/\n-{3,}\n/)
      .map((seg) => cleanText(stripTemplates(seg)))
      .filter(Boolean);
    const ep = {
      title,
      numParts,
      overallNums,
      epNums: numberNums,
      overall: overallNums[0] ?? null,
      number: numberNums[0] ?? null,
      overallRange: overallNums.length > 1 ? [overallNums[0], overallNums[overallNums.length - 1]] : null,
      numberRange: numberNums.length > 1 ? [numberNums[0], numberNums[numberNums.length - 1]] : null,
      airDate: parseDate(params.originalairdate || ''),
      summary: summarySegments.length ? summarySegments.join('\n') : cleanText(stripTemplates(rawSummary)),
      summarySegments,
      director: cleanText(stripTemplates(params.directedby || '')),
      writer: cleanText(stripTemplates(params.writtenby || '')),
      prodCode: cleanText(params.prodcode || ''),
      altTitle: cleanText(stripTemplates(params.rtitle || '')),
    };
    if (title) episodes.push(ep);
    i = end;
  }
  return mergeMultiEpisodes(episodes);
}

// небольшой самопроверочный CLI
import { pathToFileURL } from 'node:url';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { readFile } = await import('node:fs/promises');
  const f = process.argv[2];
  const t = await readFile(f, 'utf8');
  const eps = parseEpisodeBlocks(t);
  console.log(eps.length, JSON.stringify(eps.slice(0, 3), null, 2));
}
