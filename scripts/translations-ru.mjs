#!/usr/bin/env node
/**
 * Объединяет русские переводы полей «Зачем смотреть» (reason) и «Описание» (summary):
 *   - scripts/translations-ru.data.mjs            — { [reasonEN]: RU }
 *   - scripts/translations-ru.summaries.data.mjs  — { [summaryEN]: RU }
 *
 * Пишет scripts/.cache/translations-ru.json  { reasons: {EN→RU}, summaries: {EN→RU} }, который
 * читает scripts/build-data.mjs и кладёт в data/episodes.json поля reasonRu / summaryRu.
 *
 * Запуск: node scripts/translations-ru.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'data', 'episodes.json'), 'utf8'));

const REASONS = (await import('./translations-ru.data.mjs')).default ?? {};
const SUMMARIES = (await import('./translations-ru.summaries.data.mjs')).default ?? {};

const out = { reasons: {}, summaries: {}, missingReasons: [], missingSummaries: [] };

const uniqueReasons = [...new Set(DATA.entries.map((e) => e.reason.trim()))];
const uniqueSummaries = [...new Set(DATA.entries.map((e) => e.summary))];

for (const r of uniqueReasons) {
  if (REASONS[r]) out.reasons[r] = REASONS[r];
  else out.missingReasons.push(r);
}
for (const s of uniqueSummaries) {
  if (SUMMARIES[s]) out.summaries[s] = SUMMARIES[s];
  else out.missingSummaries.push(s);
}

fs.mkdirSync(path.join(HERE, '.cache'), { recursive: true });
fs.writeFileSync(path.join(HERE, '.cache', 'translations-ru.json'), JSON.stringify(out, null, 1), 'utf8');

console.log(`reason: переведено ${uniqueReasons.length - out.missingReasons.length} из ${uniqueReasons.length}; summary: переведено ${uniqueSummaries.length - out.missingSummaries.length} из ${uniqueSummaries.length}`);
if (out.missingReasons.length) { console.log('НЕ переведены reason:'); for (const m of out.missingReasons) console.log('  - ' + m); }
if (out.missingSummaries.length) {
  console.log('НЕ переведены summary (' + out.missingSummaries.length + '):');
  fs.writeFileSync(path.join(HERE, '.cache', 'summaries-missing.json'), JSON.stringify(out.missingSummaries, null, 1), 'utf8');
  for (const m of out.missingSummaries.slice(0, 3)) console.log('  - ' + m.slice(0, 100));
  console.log('  ... полный список: scripts/.cache/summaries-missing.json');
}
