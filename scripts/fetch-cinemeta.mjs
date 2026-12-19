#!/usr/bin/env node
/**
 * Загружает метаданные сериала «Adventure Time» (обложки, превью серий,
 * рейтинг IMDb) из открытого Stremio-каталога Cinemeta (данные — из IMDb / TVDB).
 *
 *   node scripts/fetch-cinemeta.mjs
 *
 * Результат: scripts/.cache/cinemeta.json
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CACHE = join(HERE, '.cache');
const SERIES_ID = 'tt1305826'; // Adventure Time (2010) на IMDb

async function main() {
  await mkdir(CACHE, { recursive: true });
  const url = `https://v3-cinemeta.strem.io/meta/series/${SERIES_ID}.json`;
  const res = await fetch(url, { headers: { 'User-Agent': 'AdventureTimeGuide/1.0 (personal project)' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} от ${url}`);
  const json = await res.json();
  const m = json.meta || {};
  const out = {
    source: url,
    fetchedAt: new Date().toISOString(),
    imdbId: m.imdb_id || SERIES_ID,
    name: m.name,
    year: m.year,
    releaseInfo: m.releaseInfo,
    imdbRating: m.imdbRating,
    genres: m.genres,
    description: m.description,
    poster: m.poster,
    background: m.background,
    logo: m.logo,
    videos: (m.videos || []).map((v) => ({
      season: v.season,
      episode: v.number ?? v.episode,
      name: v.name,
      overview: v.overview || v.description || '',
      airDate: (v.firstAired || v.released || '').slice(0, 10) || null,
      thumb: v.thumbnail || '',
      tvdbId: v.tvdb_id || null,
    })),
  };
  await writeFile(join(CACHE, 'cinemeta.json'), JSON.stringify(out, null, 2), 'utf8');
  console.log(`Cinemeta: ${out.name} (${out.year}), IMDb ${out.imdbRating}; серий: ${out.videos.length}; обложка: ${out.background ? 'есть' : 'нет'}`);
}

main().catch((err) => {
  console.error('Cinemeta недоступна:', err.message);
  process.exitCode = 1;
});
