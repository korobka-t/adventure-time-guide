#!/usr/bin/env node
/**
 * Собирает data/episodes.json из нескольких источников:
 *   1. data/AdventureTime.csv        — порядок просмотра из таблицы (Season, Episode, Title, Reason);
 *      источник: https://gist.github.com/CharlieScarver/ef5d6f43a7c3b63ec1cc4dbce66f5579#file-adventuretime-csv
 *   2. scripts/.cache/season-N.wiki  — английская Википедия: названия, даты, описания, сценаристы
 *   3. scripts/.cache/cinemeta.json  — Cinemeta (IMDb/TVDB): обложки, превью, рейтинг
 *   4. scripts/.cache/rutube.json    — RuTube: видео для плеера (ссылки)
 *   5. scripts/.cache/ru-episodes.json — русские названия серий (для сопоставления RuTube)
 *
 * Запуск: node scripts/build-data.mjs [путь-к-csv]
 */
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEpisodeBlocks } from './parse-wiki.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const CACHE = join(HERE, '.cache');
const CSV_ARG = process.argv[2] || process.env.AT_CSV || null;

// ───────── CSV ─────────
function parseCsvText(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = false;
      } else cur += ch;
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === ',') { row.push(cur); cur = ''; continue; }
    if (ch === '\r') continue;
    if (ch === '\n') { row.push(cur); cur = ''; if (row.some((c) => c.trim() !== '')) rows.push(row); row = []; continue; }
    cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); if (row.some((c) => c.trim() !== '')) rows.push(row); }
  return rows;
}

async function loadCsv() {
  const candidates = [];
  if (CSV_ARG) candidates.push(CSV_ARG);
  candidates.push(join(ROOT, 'data', 'AdventureTime.csv'));
  candidates.push(join(ROOT, 'AdventureTime.csv'));
  for (const c of candidates) {
    if (existsSync(c)) return { path: c, text: await readFile(c, 'utf8') };
  }
  throw new Error('Не найден CSV с таблицей порядка просмотра (ожидался data/AdventureTime.csv)');
}

function parseCsvTable(text) {
  const rows = parseCsvText(text);
  if (!rows.length) return [];
  let start = 0;
  if (/^season$/i.test(rows[0][0].trim())) start = 1;
  return rows.slice(start).map((r) => ({
    season: Number(String(r[0] || '').trim()),
    episode: Number(String(r[1] || '').trim()),
    title: String(r[2] || '').trim(),
    reason: String(r[3] || '').trim(),
  })).filter((r) => Number.isFinite(r.season) && Number.isFinite(r.episode) && r.title);
}

// ───────── вспомогательное ─────────
function normTitle(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[–—−]/g, '-')
    .replace(/\*\*/g, '')
    .replace(/\*/g, '')
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z0-9']+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanCsvTitle(s) {
  return String(s || '').replace(/\*\*/g, '').replace(/\*/g, '').replace(/\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim();
}

function normRu(s) {
  return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ').trim();
}

function range(a, b) {
  const out = [];
  for (let i = a; i <= b; i++) out.push(i);
  return out;
}

// ───────── кэши ─────────
async function loadCinemeta() {
  const p = join(CACHE, 'cinemeta.json');
  if (!existsSync(p)) return null;
  try { return JSON.parse(await readFile(p, 'utf8')); } catch { return null; }
}

async function loadJson(name) {
  const p = join(CACHE, name);
  if (!existsSync(p)) return null;
  try { return JSON.parse(await readFile(p, 'utf8')); } catch { return null; }
}

async function loadWikiSeasons() {
  const files = (await readdir(CACHE)).filter((f) => /^season-\d+\.wiki$/.test(f));
  if (!files.length) throw new Error('Нет кэша Википедии в scripts/.cache — запустите fetch-wikipedia.mjs');
  const seasons = [];
  const all = [];
  for (const f of files) {
    const n = Number(f.match(/(\d+)/)[1]);
    const text = await readFile(join(CACHE, f), 'utf8');
    const eps = parseEpisodeBlocks(text);
    const normalized = eps.map((e) => ({
      ...e,
      csvTitles: buildVariants(e),
      sourceUrl: `https://en.wikipedia.org/wiki/Adventure_Time_season_${n}`,
      wikiSeason: n,
    }));
    seasons.push({ season: n, episodes: normalized });
    all.push(...normalized.map((e) => ({ ...e, season: n })));
  }
  seasons.sort((a, b) => a.season - b.season);
  return { seasons, all };
}

function buildVariants(ep) {
  const set = new Set();
  const add = (s) => { const t = normTitle(s); if (t) set.add(t); };
  add(ep.title);
  if (ep.altTitle) add(ep.altTitle);
  const m = /^(?:Stakes|Islands|Elements)\s+Part\s+\d+\s*:\s*(.+)$/i.exec(ep.title || '');
  if (m) add(m[1]);
  add(String(ep.title || '').replace(', the ', ' the '));
  add(String(ep.title || '').replace(/^(The|A|An)\s+/i, ''));
  return [...set];
}

// ───────── сопоставление CSV ↔ Википедия ─────────
function scoreMatch(csv, wiki, season) {
  let score = 0;
  const csvN = normTitle(cleanCsvTitle(csv.title));
  if (wiki.season === season) score += 4;
  const nums = wiki.numberRange ? range(wiki.numberRange[0], wiki.numberRange[1]) : [wiki.number];
  if (nums.includes(csv.episode)) score += 6;
  if (wiki.csvTitles.includes(csvN)) score += 10;
  else {
    const strip = (s) => s.replace(/\b(pt|part|\d+|i|ii|iii)\b/g, '').replace(/\s+/g, ' ').trim();
    const a = strip(csvN);
    if (a && wiki.csvTitles.some((v) => {
      const b = strip(v);
      if (!b || b.length <= 5) return false;
      return b === a || b.startsWith(a) || a.startsWith(b);
    })) score += 5;
  }
  return score;
}

// ───────── RuTube: привязка видео к серии ─────────
/**
 * Видео RuTube пронумерованы по-разному для разных сезонов (в 7-м сезоне
 * RuTube объединяет сезоны 7+8 в один «7 сезон» из 39 серий, а острова — в «8 сезон»).
 * Поэтому основная привязка — по русскому названию серии (из ru-wiki), с проверкой
 * что длительность похожа на серию (~11 минут, сдвоенные ~22, финал ~40).
 */
function buildRutubeIndex(rutube, ruEpisodes) {
  const videos = rutube?.videos || {};
  const rtByRuTitle = new Map(); // normRu(русское название) -> { key, video }
  const rtByKey = new Map();     // "s-e" -> video
  for (const [key, v] of Object.entries(videos)) {
    if (!v) continue;
    rtByKey.set(key, v);
    const m = /серия\s+«([^»]+)»/i.exec(v.title || '');
    if (m) rtByRuTitle.set(normRu(m[1]), { key, video: v });
  }

  // ru-wiki: english/normalized -> массив русских записей (одно англ. название может
  // соответствовать нескольким записям из-за разных нумераций сезонов 7/8)
  const ruByEn = new Map();
  for (const e of ruEpisodes?.episodes || []) {
    const add = (s) => {
      const n = normTitle(s);
      if (!n) return;
      if (!ruByEn.has(n)) ruByEn.set(n, []);
      ruByEn.get(n).push(e);
    };
    if (e.en) {
      add(e.en);
      add(e.en.replace(/^The\s+/i, ''));
      add(e.en.replace(/^(Islands|Stakes|Elements)[:\s-]*(?:Part\s*\d+\s*:?\s*)?/i, ''));
      const inner = /^(.+?)\s*\((\d+)\)\s*$/.exec(e.en || '');
      if (inner) add(inner[1]);
    }
  }

  const ruNormMatches = (a, b) => {
    // сравнение русских названий с допуском на падежи/окончания
    const x = normRu(a), y = normRu(b);
    if (!x || !y) return false;
    if (x === y) return true;
    const stem = (s) => s.replace(/[аяыоейуюьи]+$/g, '');
    return stem(x) === stem(y) || (x.length > 4 && y.length > 4 && (x.startsWith(y) || y.startsWith(x)));
  };

  const resolve = (ep) => {
    const enTitle = ep.title || '';
    // Holly Jolly Secrets: в ru-wiki один блок, в RuTube — «Весёлые секреты 1» (3-19) и «… 2» (3-20)
    if (/^holly jolly secrets$/i.test(normTitle(enTitle))) {
      const want = ep.episode === 20 ? 2 : 1;
      for (const [ruN, hit] of rtByRuTitle) {
        if (new RegExp(`веселые секреты ${want}`).test(ruN)) {
          return { key: ruN === '' ? hit.key : hit.key, video: hit.video, ruTitle: hit.video.title.match(/«([^»]+)»/)?.[1] || '', method: 'manual' };
        }
      }
    }
    // ищем русские названия через ru-wiki
    const candidates = [enTitle, enTitle.replace(/^The\s+/i, ''), enTitle.replace(/^(Islands|Stakes|Elements)\s+Part\s+\d+\s*:\s*/i, '')];
    // Для «Part N» без прямого совпадения — достаём русское название по описанию (Story-name)
    const ruCandidates = [];
    for (const c of candidates) {
      const arr = ruByEn.get(normTitle(c));
      if (arr) ruCandidates.push(...arr);
    }
    // «Islands Part 4: Imaginary Resources» → ru-wiki: en="Imaginary Resources"
    {
      const inner = /^(?:Islands|Stakes|Elements)\s+Part\s+\d+\s*:\s*(.+)$/i.exec(enTitle);
      if (inner) {
        const arr = ruByEn.get(normTitle(inner[1].trim()));
        if (arr) ruCandidates.push(...arr);
      }
    }
    // «The More You Moe, the Moe You Know» и «Mortal Folly/Recoil»: в ru-wiki короткие en
    if (/mortal folly|mortal recoil/i.test(enTitle)) {
      const arr = ruByEn.get(normTitle(enTitle));
      if (arr) ruCandidates.push(...arr);
    }
    // Reboot: в ru-wiki en="Reboot" (2 часть), имя «Перезагрузка»; а RuTube назвал её же «Предзагрузка, часть 2» (7-39)
    if (/^reboot$/i.test(normTitle(enTitle))) {
      for (const [ruN, hit] of rtByRuTitle) {
        if (/предзагрузка.*2/i.test(ruN) || /перезагрузка/i.test(ruN)) return { key: hit.key, video: hit.video, ruTitle: hit.video.title.match(/«([^»]+)»/)?.[1] || '', method: 'manual' };
      }
    }
    // Ручные соответствия для партий, где нумерация RuTube разошлась с Википедией
    // (в 2 сезоне RuTube сдвигает «Mortal Folly/Recoil» на 2-24/2-25, а в Википедии они 2-24/2-25 же — проверяем по русскому названию).
    const MANUAL = {
      'Mortal Folly': 'Смертельная оплошность',
      'Mortal Recoil': 'Смертельный ужас',
      'The More You Moe, the Moe You Know': 'Чем больше Мо, тем мольше знаешь',
    };
    for (const [en, ruName] of Object.entries(MANUAL)) {
      if (normTitle(en) === normTitle(enTitle)) {
        for (const [k, v] of rtByKey) {
          const rn = (/«([^»]+)»/.exec(v.title || '') || [])[1] || '';
          if (normRu(rn).includes(normRu(ruName).slice(0, 12))) {
            return { key: k, video: v, ruTitle: rn, method: 'manual' };
          }
        }
        // на RuTube у «Фильмача» Mortal Folly выложена как 2-24 «Фатальная ошибка»
        // (название-дубль): ищем видео 2 сезона с похожим началом
        if (/^mortal folly$/i.test(normTitle(enTitle))) {
          const cand = rtByKey.get(`${ep.season}-${ep.episode}`) || rtByKey.get(`${ep.season}-24`);
          if (cand) return { key: `${ep.season}-24`, video: cand, ruTitle: (/«([^»]+)»/.exec(cand.title || '') || [])[1] || '', method: 'manual' };
        }
      }
    }
    // В ru-wiki у Lemonhope и др. английского нет — ищем по сезону и номеру:
    // запись с (en пустым или совпадающим) и ru-названием; эвристика: если нет ru
    // по названию, ищем запись того же сезона, где начало ru первого слова совпадает
    // с корнем английского названия (транслитерация Лимончик ← Lemonhope и т.п.)
    if (!ruCandidates.length) {
      const ruS = ruEpisodes?.episodes || [];
      const normEn = normTitle(enTitle);
      const alternatives = ruS.filter((r) => normTitle(r.en) === normEn);
      ruCandidates.push(...alternatives);
      // Lemonhope-подобные: en совпадает по началу с русским названием не помогает —
      // поэтому используем отдельную таблицу эвристик (см. ниже)
      if (/^lemonhope/i.test(normEn)) {
        // в ru-wiki Lemonhope — один блок на две части, без английского названия;
        // в RuTube — два ролика «Лимончик Надежды 1» и «… 2». Подбираем по номеру серии.
        const part = /(\d+)$/.test(String(enTitle)) ? 0 : (ep.episode === 51 ? 2 : 1);
        const re = part === 2 ? /лимончик надежды 2/i : /лимончик надежды 1/i;
        const lp = ruS.find((r) => re.test(r.ru));
        if (lp) ruCandidates.push(lp);
        // прямой матч через rtByRuTitle (там есть оба названия, если они в кэше)
        for (const [ruN, hit] of rtByRuTitle) {
          if ((part === 2 ? /2$/ : /1$/).test(ruN) && /лимончик надежды/.test(ruN)) {
            return { key: hit.key, video: hit.video, ruTitle: hit.video.title.match(/«([^»]+)»/)?.[1] || '', method: 'title' };
          }
        }
      }
      if (!ruCandidates.length && /^bonnie/i.test(normEn)) {
        const b = ruS.find((r) => /бонни и недди/i.test(r.ru));
        if (b) ruCandidates.push(b);
      }
      if (!ruCandidates.length && /empress eyes/i.test(normEn)) {
        const b = ruS.find((r) => /глаза императрицы/i.test(r.ru));
        if (b) ruCandidates.push(b);
      }
      if (!ruCandidates.length && /^reboot$/i.test(normEn)) {
        const b = ruS.find((r) => /перезагрузка/i.test(r.ru));
        if (b) ruCandidates.push(b);
      }
      if (!ruCandidates.length && /^preboot$/i.test(normEn)) {
        const b = ruS.find((r) => /предзагрузка/i.test(r.ru));
        if (b) ruCandidates.push(b);
      }
    }
    // для каждого русского названия — прямое совпадение в RuTube по точному нормированному названию
    for (const rc of ruCandidates) {
      const exact = rtByRuTitle.get(normRu(rc.ru));
      if (exact) {
        // привязка по sezonu RuTube с запасом по названию
        return { key: exact.key, video: exact.video, ruTitle: rc.ru, method: 'title' };
      }
    }
    // мягкое сравнение по русским названиям (падежи)
    for (const rc of ruCandidates) {
      for (const [ruN, hit] of rtByRuTitle) {
        if (ruNormMatches(rc.ru, ruN)) return { key: hit.key, video: hit.video, ruTitle: rc.ru, method: 'title-soft' };
      }
    }
    // fallback — прямой номер, но только если у видео нет другого русского названия,
    // т.е. определяем по точному номеру ключа
    const direct = rtByKey.get(`${ep.season}-${ep.episode}`);
    if (direct) {
      // проверяем, что название видео не противоречит ожидаемому русскому
      const got = (/«([^»]+)»/.exec(direct.title || '') || [])[1] || '';
      if (!got || ruCandidates.some((rc) => ruNormMatches(rc.ru, got))) {
        return { key: `${ep.season}-${ep.episode}`, video: direct, ruTitle: null, method: 'number' };
      }
    }
    return null;
  };
  return { resolve, rtByKey };
}

// ───────── основной сбор ─────────
async function main() {
  const { text: csvText, path: csvPath } = await loadCsv();
  const csvRows = parseCsvTable(csvText);
  const { seasons, all } = await loadWikiSeasons();
  const cinemeta = await loadCinemeta();
  const rutube = await loadJson('rutube.json');
  const ruEpisodes = await loadJson('ru-episodes.json');
  const translations = await loadJson('translations-ru.json'); // { reasons: {EN: RU}, summaries: {EN: RU} }

  const cmByKey = new Map();
  if (cinemeta) {
    for (const v of cinemeta.videos || []) {
      if (v.season >= 1) cmByKey.set(`${v.season}|${v.episode}`, v);
    }
  }
  const rtIndex = buildRutubeIndex(rutube, ruEpisodes);
  // сдвоенные/сборные ролики: «7 сезон 14-15 серия» → доступен и для 14, и для 15
  const rtBySpan = new Map();
  for (const [key, v] of Object.entries(rutube?.videos || {})) {
    if (!v || !Array.isArray(v.span) || v.span.length < 2) continue;
    const [s, , e] = key.split('-');
    for (let ep = v.span[0]; ep <= v.span[1]; ep++) rtBySpan.set(`${s}-${ep}`, { key, video: v, ruTitle: null, method: 'span' });
  }
  const resolveRt = (ep) => rtIndex.resolve(ep) || rtBySpan.get(`${ep.season}-${ep.episode}`) || null;

  const entries = [];
  const unmatched = [];
  const warnings = [];

  csvRows.forEach((row, index) => {
    const scored = all
      .map((w) => ({ w, score: scoreMatch(row, w, row.season) }))
      .filter((x) => x.score >= 10)
      .sort((a, b) => b.score - a.score);
    const best = scored[0];
    let match = null;
    if (best && best.score >= 10 && (scored.length === 1 || scored[1].score < best.score)) {
      match = best.w;
    } else if (best && best.score >= 10) {
      const tied = scored.filter((x) => x.score === best.score);
      const sameSeason = tied.find((x) => x.w.season === row.season);
      match = (sameSeason || best).w;
      warnings.push(`Неоднозначное совпадение для «${row.title}» (S${row.season}E${row.episode}) — выбран «${match.title}»`);
    } else {
      match = all.find((w) => w.season === row.season && (w.numberRange ? range(w.numberRange[0], w.numberRange[1]) : [w.number]).includes(row.episode)) || null;
      if (match) warnings.push(`Сопоставлено по номеру без совпадения названия: «${row.title}» -> «${match.title}» (S${match.season}E${match.number})`);
    }

    if (!match) {
      unmatched.push(row);
      return;
    }

    const part = match.numberRange ? [match.numberRange[0], match.numberRange[1]] : null;
    const episode = part ? Math.min(Math.max(row.episode, part[0]), part[1]) : match.number;
    const cm = cmByKey.get(`${match.season}|${episode}`) || null;

    // видео RuTube
    const rt = resolveRt({ season: match.season, episode, title: match.title });

    const notes = [];
    const csvT = normTitle(cleanCsvTitle(row.title));
    const ruTitle = ruEpisodes?.episodes?.find((e) => e.en && normTitle(e.en) === normTitle(match.title))?.ru || rt?.ruTitle || '';
    if (match.title && !match.csvTitles.includes(csvT)) notes.push(`В таблице: «${cleanCsvTitle(row.title)}»`);
    if (match.numberRange && episode !== match.numberRange[0]) notes.push(`Серия ${episode} из ${match.numberRange[0]}–${match.numberRange[1]} (общий блок «${match.title}»)`);

    entries.push({
      order: entries.length + 1,
      season: match.season,
      episode,
      csvSeason: row.season,
      csvEpisode: row.episode,
      title: match.title,
      ruTitle,
      csvTitle: row.title,
      reason: row.reason,
      reasonRu: translations?.reasons?.[row.reason.trim()] || '',
      airDate: match.airDate,
      summary: match.summary,
      summaryRu: translations?.summaries?.[match.summary] || '',
      summarySegments: match.summarySegments || [],
      overall: match.overall,
      overallRange: match.overallRange || null,
      director: match.director,
      writer: match.writer,
      prodCode: match.prodCode || '',
      sourceUrl: match.sourceUrl,
      thumb: cm?.thumb || '',
      tvdbId: cm?.tvdbId || null,
      note: notes.join(' · '),
      video: rt
        ? {
            id: rt.video.id,
            title: rt.video.title,
            duration: rt.video.duration,
            author: rt.video.author || '',
            url: rt.video.url || `https://rutube.ru/video/${rt.video.id}/`,
            embed: rt.video.embed || `https://rutube.ru/play/embed/${rt.video.id}/`,
            matchedBy: rt.method,
          }
        : null,
      csvIndex: index,
    });
  });

  const seasonMeta = seasons.map(({ season, episodes }) => ({
    season,
    count: episodes.reduce((n, e) => n + (e.numberRange ? e.numberRange[1] - e.numberRange[0] + 1 : 1), 0),
    first: episodes[0]?.title || '',
    last: episodes[episodes.length - 1]?.title || '',
    sourceUrl: `https://en.wikipedia.org/wiki/Adventure_Time_season_${season}`,
  }));

  const seen = new Map();
  for (const e of entries) {
    const key = `${e.season}-${e.episode}`;
    if (seen.has(key)) warnings.push(`Один блок Википедии сопоставлен дважды: S${e.season}E${e.episode} (порядок ${seen.get(key)} и ${e.order})`);
    else seen.set(key, e.order);
  }

  const withVideo = entries.filter((e) => e.video).length;
  const out = {
    meta: {
      generatedAt: new Date().toISOString(),
      source: 'en.wikipedia.org — List of Adventure Time episodes / Adventure Time season N',
      csv: 'data/AdventureTime.csv',
      totalRows: csvRows.length,
      matched: entries.length,
      unmatched: unmatched.length,
      withVideo,
      warnings,
      show: cinemeta
        ? {
            name: cinemeta.name,
            year: cinemeta.year,
            imdbId: cinemeta.imdbId,
            imdbRating: cinemeta.imdbRating,
            genres: cinemeta.genres,
            poster: cinemeta.poster,
            background: cinemeta.background,
            logo: cinemeta.logo,
            description: cinemeta.description,
            source: cinemeta.source,
          }
        : null,
      sources: {
        wikipedia: 'https://en.wikipedia.org/wiki/Adventure_Time',
        wikipediaRu: 'https://ru.wikipedia.org/wiki/Список_эпизодов_мультсериала_«Время_приключений»',
        cinemeta: cinemeta?.source || 'https://v3-cinemeta.strem.io/meta/series/tt1305826.json',
        rutube: rutube?.source || 'https://rutube.ru',
      },
    },
    seasons: seasonMeta,
    entries,
  };

  await mkdir(join(ROOT, 'data'), { recursive: true });
  await writeFile(join(ROOT, 'data', 'episodes.full.json'), JSON.stringify(out, null, 2), 'utf8');

  const compact = {
    meta: out.meta,
    seasons: out.seasons,
    entries: entries.map((e) => ({
      order: e.order,
      season: e.season,
      episode: e.episode,
      numberRange: e.numberRange,
      title: e.title,
      ruTitle: e.ruTitle,
      csvTitle: e.csvTitle,
      reason: e.reason,
      reasonRu: e.reasonRu || '',
      airDate: e.airDate,
      summary: e.summary,
      summaryRu: e.summaryRu || '',
      summarySegments: e.summarySegments,
      note: e.note || '',
      thumb: e.thumb || '',
      video: e.video,
    })),
  };
  await writeFile(join(ROOT, 'data', 'episodes.json'), JSON.stringify(compact, null, 2), 'utf8');

  console.log(`CSV: ${csvPath}`);
  console.log(`Строк в таблице: ${csvRows.length}, сопоставлено: ${entries.length}, не найдено: ${unmatched.length}, с видео: ${withVideo}`);
  if (warnings.length) {
    console.log('Предупреждения:');
    for (const w of warnings) console.log('  ! ' + w);
  }
  if (unmatched.length) {
    console.log('Не сопоставлено:');
    for (const u of unmatched) console.log(`  ? S${u.season}E${u.episode} «${u.title}»`);
  }
  console.log('Записано: data/episodes.json и data/episodes.full.json');
}

main().catch((err) => {
  console.error('Ошибка сборки данных:', err.message);
  process.exitCode = 1;
});
