#!/usr/bin/env node
/**
 * Загружает список серий «Времени приключений» из английской Википедии
 * (страницы Adventure Time season 1..10) и сохраняет сырой вики-текст
 * в scripts/.cache/ для офлайн-разбора и объединения с таблицей
 * (AdventureTime.csv) в data/episodes.json.
 *
 * Запуск:  node scripts/fetch-wikipedia.mjs
 * Требуется доступ к https://en.wikipedia.org (нет доступа — скрипт просто
 * оставит уже существующий кэш нетронутым).
 */
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CACHE = join(HERE, '.cache');
const API = 'https://en.wikipedia.org/w/api.php';
const UA = 'AdventureTimeGuide/1.0 (personal learning project)';

const PAGES = Array.from({ length: 10 }, (_, i) => `Adventure_Time_season_${i + 1}`);

async function fetchJson(url, attempts = 4) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw lastErr;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  await mkdir(CACHE, { recursive: true });
  const metaFile = join(CACHE, 'meta.json');

  const titles = PAGES.join('|');
  const url = `${API}?action=query&prop=revisions&rvprop=content&rvslots=main&titles=${encodeURIComponent(titles)}&format=json&formatversion=2&redirects=1`;
  const json = await fetchJson(url);
  const pages = json.query?.pages ?? [];
  if (!pages.length) throw new Error('Wikipedia вернула пустой ответ');

  const got = [];
  for (const page of pages) {
    const content = page.revisions?.[0]?.slots?.main?.content;
    if (!content) {
      console.warn('Нет содержимого:', page.title);
      continue;
    }
    const m = /season\s+(\d+)/i.exec(page.title);
    const season = m ? Number(m[1]) : null;
    if (!season) {
      console.warn('Не распознан сезон:', page.title);
      continue;
    }
    await writeFile(join(CACHE, `season-${season}.wiki`), content, 'utf8');
    got.push(season);
    console.log(`season ${season}: ${content.length} символов`);
    await sleep(300);
  }

  await writeFile(
    metaFile,
    JSON.stringify({ source: API, fetchedAt: new Date().toISOString(), seasons: got.sort((a, b) => a - b) }, null, 2),
    'utf8'
  );
  console.log('Готово. Кэш:', CACHE);
}

main().catch((err) => {
  console.error('Ошибка загрузки из Википедии:', err.message);
  if (!existsSync(join(CACHE, 'meta.json'))) {
    console.error('Кэша нет — запустите скрипт повторно при наличии интернета.');
    process.exitCode = 1;
  } else {
    console.warn('Кэш уже существует — обновлять нечего, продолжаем с ним.');
  }
});
