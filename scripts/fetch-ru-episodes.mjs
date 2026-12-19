#!/usr/bin/env node
/**
 * Загружает русские названия серий (и соответствующие английские) со страницы
 * ru.wikipedia «Список эпизодов мультсериала „Время приключений“» — это нужно,
 * чтобы сопоставить видео RuTube (они озаглавлены по-русски) с сериями таблицы.
 *
 *   node scripts/fetch-ru-episodes.mjs
 * Результат: scripts/.cache/ru-episodes.json
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CACHE = join(HERE, '.cache');
const OUT = join(CACHE, 'ru-episodes.json');
const TITLE = 'Список эпизодов мультсериала «Время приключений»';
const API = 'https://ru.wikipedia.org/w/api.php';
const UA = 'AdventureTimeGuide/1.0 (personal learning project)';

function clean(s) {
  return String(s || '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/\{\{[^{}]*\}\}/g, '')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]|]*)\]\]/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/'''?/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractBalance(text, openIdx) {
  let depth = 0;
  let i = openIdx;
  while (i < text.length) {
    if (text.startsWith('{{', i)) { depth++; i += 2; continue; }
    if (text.startsWith('}}', i)) { depth--; i += 2; if (depth === 0) return i; continue; }
    i++;
  }
  return text.length;
}

function parseSeason(seg, season) {
  const out = [];
  let i = 0;
  while ((i = seg.indexOf('{{Episode list', i)) >= 0) {
    const end = extractBalance(seg, i);
    const block = seg.slice(i, end);
    i = end;
    const num = (block.match(/EpisodeNumber\s*=\s*([^\n]+)/) || [])[1];
    const title = (block.match(/\|Title\s*=\s*([^\n]+)/) || [])[1];
    const alt = (block.match(/\|AltTitle\s*=\s*([^\n]+)/) || [])[1];
    const rt = (block.match(/\|RTitle\s*=\s*([^\n]+)/) || [])[1];
    if (title) out.push({ season, num: clean(num), ru: clean(title), en: clean(alt || ''), note: clean(rt || '') });
  }
  return out;
}

async function main() {
  await mkdir(CACHE, { recursive: true });
  const url = `${API}?action=query&prop=revisions&rvprop=content&rvslots=main&titles=${encodeURIComponent(TITLE)}&format=json&formatversion=2&redirects=1`;
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const json = await res.json();
  const page = json.query?.pages?.[0];
  const t = page?.revisions?.[0]?.slots?.main?.content || '';
  if (!t) throw new Error('wikitext не получен');
  await writeFile(join(CACHE, 'ru-wiki.txt'), t, 'utf8');

  // границы сезонов: заголовки «== N сезон ==»
  const heads = [...t.matchAll(/^==\s*(\d+)\s*сезон\s*==\s*$/gm)].map((m) => ({ season: Number(m[1]), start: m.index }));
  const eps = [];
  for (let k = 0; k < heads.length; k++) {
    const end = k + 1 < heads.length ? heads[k + 1].start : t.length;
    eps.push(...parseSeason(t.slice(heads[k].start, end), heads[k].season));
  }
  const sizes = {};
  for (const e of eps) sizes[e.season] = (sizes[e.season] || 0) + 1;
  await writeFile(OUT, JSON.stringify({ source: url, fetchedAt: new Date().toISOString(), episodes: eps }, null, 1), 'utf8');
  console.log('ru-episodes:', eps.length, 'по сезонам:', JSON.stringify(sizes));
}

main().catch((err) => {
  console.error('Ошибка ru-episodes:', err.message);
  process.exitCode = 1;
});
