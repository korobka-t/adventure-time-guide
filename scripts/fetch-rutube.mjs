#!/usr/bin/env node
/**
 * Находит на RuTube ролики с полными сериями «Времени приключений»
 * (приоритет — канал «Фильмач»; ролики других каналов — только как крайний случай).
 *
 *   node scripts/fetch-rutube.mjs [--force]
 *
 * Результат: scripts/.cache/rutube.json → привязывается в build-data.mjs по русским названиям.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CACHE = join(HERE, '.cache');
const OUT = join(CACHE, 'rutube.json');
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

const FORCE = process.argv.includes('--force');
// «Время приключений 7 сезон 14-15 серия …»
const RE = /Время приключений\s+(\d+)\s+сезон[,\s]+(\d+)(?:\s*[-–—]\s*(\d+))?\s*серия/i;
const PREFERRED_AUTHOR = 'Фильмач';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * Приоритет записи: сначала «Фильмач» (формат с русским названием в кавычках),
 * затем полные ролики других каналов; при равенстве — более поздние по дате.
 */
function quality(v) {
  const author = v.author?.name || v.author || '';
  const title = v.title || '';
  const named = /серия\s+«/.test(title);
  return {
    preferred: author.startsWith(PREFERRED_AUTHOR),
    named,
    full: (v.duration || 0) >= 400,
    duration: v.duration || 0,
  };
}

function better(a, b) {
  // a лучше b?
  const qa = quality(a), qb = quality(b);
  if (qa.preferred !== qb.preferred) return qa.preferred;
  if (qa.named !== qb.named) return qa.named;
  if (qa.full !== qb.full) return qa.full;
  return qa.duration > qb.duration;
}

async function main() {
  const data = JSON.parse(await readFile(join(HERE, '..', 'data', 'episodes.json'), 'utf8'));
  await mkdir(CACHE, { recursive: true });
  const existing = !FORCE && existsSync(OUT) ? JSON.parse(await readFile(OUT, 'utf8')) : {};
  const videos = { ...(existing.videos || {}) };

  const addVideo = (v, query) => {
    const m = RE.exec(v.title || '');
    if (!m) return false;
    const key = `${m[1]}-${m[2]}`;
    const entry = {
      id: v.id,
      title: v.title,
      duration: v.duration,
      author: v.author?.name || '',
      created: (v.created_ts || '').slice(0, 10),
      url: `https://rutube.ru/video/${v.id}/`,
      embed: `https://rutube.ru/play/embed/${v.id}/`,
      span: m[3] ? [Number(m[2]), Number(m[3])] : [Number(m[2])],
      via: query,
    };
    if (!videos[key] || better(entry, videos[key])) {
      videos[key] = entry;
      return true;
    }
    return false;
  };

  // набор запросов: по сезонам + по каждой серии таблицы (с приоритетным результатом)
  const queries = new Set();
  for (const s of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
    queries.add(`Время приключений ${s} сезон`);
    queries.add(`Время приключений ${s} сезон смотреть`);
  }
  for (const e of data.entries) {
    queries.add(`Время приключений ${e.season} сезон ${e.episode} серия`);
  }
  for (const t of ['Чем больше Мо', 'Бонни и Недди', 'Быть больше']) queries.add(`Время приключений ${t}`);

  let qn = 0;
  for (const q of queries) {
    if (!FORCE && existing.done && existing.done.includes(q)) { qn++; continue; }
    try {
      const j = await getJson('https://rutube.ru/api/search/video/?query=' + encodeURIComponent(q) + '&limit=50');
      for (const v of j.results || []) addVideo(v, q);
    } catch (err) {
      console.warn('query failed:', q, err.message);
    }
    qn++;
    if (qn % 25 === 0) console.log(`  запросов: ${qn}/${queries.size}, роликов: ${Object.keys(videos).length}`);
    await sleep(200);
  }

  // повторный проход по промахам (сбойные запросы) — только если есть серии без приоритетного ролика
  const out = {
    fetchedAt: new Date().toISOString(),
    source: 'rutube.ru search API',
    queries: [...queries],
    done: [...queries],
    videos,
  };
  await writeFile(OUT, JSON.stringify(out, null, 1), 'utf8');
  const pref = Object.values(videos).filter((v) => (v.author || '').startsWith(PREFERRED_AUTHOR)).length;
  console.log(`RuTube: роликов в кэше ${Object.keys(videos).length}, из них «Фильмач»: ${pref}`);
}

main().catch((err) => {
  console.error('Ошибка:', err.message);
  process.exitCode = 1;
});
