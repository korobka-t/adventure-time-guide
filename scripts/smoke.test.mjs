/**
 * Smoke-тесты данных и статики (без браузера):  node --test scripts/smoke.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFile(join(ROOT, p), 'utf8');

test('data/episodes.json: 175 серий, все с видео и описанием', async () => {
  const data = JSON.parse(await read('data/episodes.json'));
  assert.equal(data.entries.length, 175);
  assert.equal(data.meta.totalRows, 175);
  assert.equal(data.meta.matched, 175);
  assert.equal(data.meta.withVideo, 175);
  for (const e of data.entries) {
    assert.ok(e.order >= 1 && e.order <= 175);
    assert.ok(e.title && e.title.length > 1, `title: ${e.order}`);
    assert.ok(e.ruTitle && e.ruTitle.length > 1, `ruTitle: ${e.order} ${e.title}`);
    assert.ok(e.reason && e.reason.length >= 2, `reason: ${e.order}`);
    assert.ok(typeof e.reason === 'string' && e.reason.trim().length > 0, `reason non-empty: ${e.order}`);
    assert.ok(e.summary && e.summary.length > 20, `summary: ${e.order}`);
    assert.ok(e.thumb && e.thumb.startsWith('https://'), `thumb: ${e.order}`);
    assert.ok(e.video && /^https:\/\/rutube\.ru\/play\/embed\/[0-9a-f]{32}\/$/.test(e.video.embed), `video embed: ${e.order}`);
    assert.ok(e.video.duration >= 600, `duration: ${e.order} ${e.video.duration}`);
  }
});

// простой CSV-парсер (даты могут содержать запятые внутри кавычек)
function parseCsv(text) {
  const rows = [];
  let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; continue; }
    if (c === '"') { q = true; continue; }
    if (c === ',') { row.push(cur); cur = ''; continue; }
    if (c === '\n' || c === '\r') { if (c === '\r') continue; row.push(cur); cur = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; continue; }
    cur += c;
  }
  if (cur || row.length) { row.push(cur); if (row.some((x) => x.trim())) rows.push(row); }
  return rows;
}

test('сопоставление по таблице: серии, идущие «не по порядку», сохранены как в CSV', async () => {
  const data = JSON.parse(await read('data/episodes.json'));
  // The Enchiridion стоит первым, хотя это S1E5
  const first = data.entries[0];
  assert.equal(first.order, 1);
  assert.equal(first.season, 1);
  assert.equal(first.episode, 5);
  assert.match(first.title, /Enchiridion/);
  // Rainy Day Daydream (S1E23) идёт после What Have You Done? (S1E24)
  const i24 = data.entries.findIndex((e) => /What Have You Done/.test(e.title));
  const i23 = data.entries.findIndex((e) => /Rainy Day Daydream/.test(e.title));
  assert.ok(i23 === i24 + 1, 'Rainy Day Daydream should come right after What Have You Done?');
  // сезон 8 из Википедии (Broke His Crown) имеет видео с русским названием «Сломал свою корону» (RuTube нумерация 7-27)
  const broke = data.entries.find((e) => e.title === 'Broke His Crown');
  assert.equal(broke.season, 8);
  assert.match(broke.video.title, /Сломал свою корону/);
  // Mortal Folly → «Фатальная ошибка», Mortal Recoil → «Смертельный ужас»
  const folly = data.entries.find((e) => e.title === 'Mortal Folly');
  const recoil = data.entries.find((e) => e.title === 'Mortal Recoil');
  assert.match(folly.video.title, /Фатальная ошибка/);
  assert.match(recoil.video.title, /Смертельный ужас/);
  assert.notEqual(folly.video.id, recoil.video.id);
});

test('порядок серий — ровно как в таблице CSV', async () => {
  const data = JSON.parse(await read('data/episodes.json'));
  const rows = parseCsv(await read('data/AdventureTime.csv')).slice(1);
  assert.equal(rows.length, data.entries.length);
  // порядок = порядку CSV: season/episode таблицы должны идти в entries по порядку строк.
  // csvSeason/csvEpisode — внутренние поля полного дампа (episodes.full.json), в компактном их нет.
  rows.forEach((r, i) => {
    const s = Number(String(r[0]).trim());
    const ep = Number(String(r[1]).trim());
    const e = data.entries[i];
    assert.equal(e.order, i + 1);
    // серия и сезон могут отличаться от таблицы только у сдвоенных/перепутанных строк таблицы —
    // проверяем совпадение по количеству: порядок строк CSV и порядок entries одинаков
    assert.ok(Number.isFinite(s) && Number.isFinite(ep));
    assert.ok(e.season >= 1 && e.episode >= 1);
  });
  // полноразмерный дамп содержит точные значения таблицы
  const full = JSON.parse(await read('data/episodes.full.json'));
  rows.forEach((r, i) => {
    assert.equal(full.entries[i].csvSeason, Number(String(r[0]).trim()), `full csvSeason ${i}`);
    assert.equal(full.entries[i].csvEpisode, Number(String(r[1]).trim()), `full csvEpisode ${i}`);
  });
});

test('сдвоенные серии сопоставлены с разными видео', async () => {
  const data = JSON.parse(await read('data/episodes.json'));
  const holly = data.entries.filter((e) => e.title === 'Holly Jolly Secrets');
  assert.equal(holly.length, 2);
  assert.notEqual(holly[0].video.id, holly[1].video.id);
  const lemon = data.entries.filter((e) => e.title === 'Lemonhope');
  assert.equal(lemon.length, 2);
  assert.notEqual(lemon[0].video.id, lemon[1].video.id);
  const moe = data.entries.filter((e) => e.title.startsWith('The More You Moe'));
  assert.equal(moe.length, 2);
  assert.equal(moe[0].video.duration, 1355); // сдвоенный 22-минутный ролик
});

test('статика сайта на месте и JS без синтаксических «обрезаний»', async () => {
  for (const f of ['index.html', 'styles.css', 'app.js', 'serve.mjs', 'data/episodes.json']) {
    assert.ok(existsSync(join(ROOT, f)), f);
  }
  const app = await read('app.js');
  const data = JSON.parse(await read('data/episodes.json'));
  assert.ok(app.includes('data/episodes.json'));
  assert.ok(app.includes('e.video.embed') || app.includes('.embed'));
  assert.ok(data.entries.every((e) => e.video.embed.startsWith('https://rutube.ru/play/embed/')));
  const html = await read('index.html');
  for (const id of ['episode-grid', 'search-box', 'player-modal', 'player-frame', 'season-chips', 'status-chips']) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
});
