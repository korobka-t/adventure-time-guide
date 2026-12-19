/* ============================================================
   Время приключений — гид по сериям
   Читает data/episodes.json (собирается scripts/build-data.mjs)
   ============================================================ */
(() => {
  'use strict';

  const PAGE = 24;
  const LS = {
    watched: 'atg:watched:v1',
    stars: 'atg:stars:v1',
    last: 'atg:last:v1',        // последняя открытая серия + таймкод: { key, order, time, updatedAt }
    times: 'atg:times:v1',      // таймкоды всех серий: { [key]: seconds }
    lastSeen: 'atg:lastseen:v1',// последняя открытая серия (без плеера), чтобы «Продолжить»/«начать оттуда»
  };

  const state = {
    entries: [],
    meta: {},
    seasons: [],
    filter: { q: '', season: 'all', status: 'all', onlyImportant: false },
    limit: PAGE,
    user: loadUser(),
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  // ───────── storage ─────────
  function readSet(key) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      return new Set(Array.isArray(arr) ? arr : []);
    } catch { return new Set(); }
  }
  function writeSet(key, set) {
    try { localStorage.setItem(key, JSON.stringify([...set])); } catch { /* приватный режим */ }
  }
  function readObj(key) {
    try { const raw = localStorage.getItem(key); if (!raw) return {}; const o = JSON.parse(raw); return o && typeof o === 'object' ? o : {}; } catch { return {}; }
  }
  function writeObj(key, obj) {
    try { localStorage.setItem(key, JSON.stringify(obj)); } catch { /* приватный режим */ }
  }
  function readVal(key) {
    try { const raw = localStorage.getItem(key); if (!raw) return null; const o = JSON.parse(raw); return o && typeof o === 'object' ? o : null; } catch { return null; }
  }
  function loadUser() {
    const times = readObj(LS.times);
    // при старте игры в проде: чистим NaN/битые значения
    for (const k of Object.keys(times)) { const n = Number(times[k]); if (!Number.isFinite(n) || n < 0) delete times[k]; else times[k] = n; }
    return {
      watched: readSet(LS.watched),
      stars: readSet(LS.stars),
      times,
      last: readVal(LS.last),
      lastSeen: readVal(LS.lastSeen),
      justOpened: null, // при открытии: «время с которого продолжить» для текущей серии
    };
  }
  const keyOf = (e) => `${e.season}-${e.episode}`;
  const isWatched = (e) => state.user.watched.has(keyOf(e));
  const isStarred = (e) => state.user.stars.has(keyOf(e));
  /** Русский перевод поля «Зачем смотреть»; если перевода нет — оригинал. */
  const reasonRu = (e) => e.reasonRu || e.reason;
  /** Русский перевод описания серии; если нет — английское описание. */
  const summaryRu = (e) => e.summaryRu || e.summary || '';

  function toggleWatched(e, force) {
    const k = keyOf(e);
    const next = force !== undefined ? force : !state.user.watched.has(k);
    if (next) state.user.watched.add(k); else state.user.watched.delete(k);
    writeSet(LS.watched, state.user.watched);
    return next;
  }
  function toggleStar(e) {
    const k = keyOf(e);
    if (state.user.stars.has(k)) state.user.stars.delete(k); else state.user.stars.add(k);
    writeSet(LS.stars, state.user.stars);
    return state.user.stars.has(k);
  }

  // ───────── таймкоды и «последняя серия» (localStorage) ─────────
  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    const mm = String(m).padStart(2, '0'), ss = String(s).padStart(2, '0');
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }
  function timeOf(e) { return Number(state.user.times[keyOf(e)] || 0); }
  function resumeOf(e) { return state.user.justOpened && state.user.justOpened.key === keyOf(e) ? state.user.justOpened.time : timeOf(e); }
  function setTime(e, sec, source = 'manual') {
    const k = keyOf(e);
    sec = Math.max(0, Math.floor(Number(sec) || 0));
    const prev = Number(state.user.times[k] || 0);
    // Автоматический источник (плеер) не имеет права обнулить/сильно уменьшить только что
    // установленный вручную таймкод — отсекаем шумные/ошибочные откаты.
    if (source === 'player') {
      const dur = Number(e.video?.duration) || 0;
      if (sec === 0 && prev > 3) return;
      if (sec < prev - 3) return;
      if (dur > 0 && sec > dur + 5) return;
    }
    if (!sec) delete state.user.times[k]; else state.user.times[k] = sec;
    writeObj(LS.times, state.user.times);
  }
  function saveLast(e, opts = {}) {
    // opts.manual=true — вызывающий только что задал таймкод, автотрекер это уже не перебьёт
    const rec = { key: keyOf(e), order: e.order, time: timeOf(e), updatedAt: Date.now() };
    state.user.last = rec;
    writeObj(LS.last, rec);
  }
  function saveLastSeen(e) {
    const rec = { key: keyOf(e), order: e.order, updatedAt: Date.now() };
    state.user.lastSeen = rec;
    writeObj(LS.lastSeen, rec);
  }
  function clearProgress(e) {
    setTime(e, 0);
    if (state.user.last && state.user.last.key === keyOf(e)) { state.user.last = { ...state.user.last, time: 0 }; writeObj(LS.last, state.user.last); }
  }
  /** Куда «Продолжить»: последняя открытая серия (если не отмечена просмотренной);
      если её нет или она уже просмотрена — первая непросмотренная. */
  function continueTarget() {
    const last = state.user.last;
    if (last) {
      const e = state.entries.find((x) => keyOf(x) === last.key);
      if (e && !isWatched(e)) return e;
    }
    const next = state.entries.find((x) => !isWatched(x));
    return next || state.entries[0] || null;
  }
  /** Есть ли, что продолжать: была открытая серия или есть сохранённые таймкоды. */
  function hasResumePoint() {
    if (state.user.last || state.user.lastSeen) return true;
    return Object.values(state.user.times || {}).some((v) => Number(v) > 0);
  }
  /** Последняя открытая серия (даже без просмотра) — чтоб предложить «вернуться». */
  function lastOpenedEntry() {
    const rec = state.user.last || state.user.lastSeen;
    if (!rec) return null;
    const e = state.entries.find((x) => keyOf(x) === rec.key);
    return e || null;
  }

  // ───────── helpers ─────────
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fmtDuration(sec) {
    if (!sec) return '';
    const m = Math.floor(sec / 60), s = Math.round(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }
  function fmtDurationLong(sec) {
    if (!sec) return '';
    const m = Math.round(sec / 60);
    if (m >= 60) { const h = Math.floor(m / 60); return `${h} ч ${m % 60} мин`; }
    return `${m} мин`;
  }
  function plural(n, one, few, many) {
    const n10 = Math.abs(n) % 10, n100 = Math.abs(n) % 100;
    if (n10 === 1 && n100 !== 11) return one;
    if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
    return many;
  }
  function fmtCount(n) { return `${n} ${plural(n, 'серия', 'серии', 'серий')}`; }
  function fmtSeasonsCount(n) { return `${n} ${plural(n, 'сезон', 'сезона', 'сезонов')}`; }

  const seasonColor = (s) => {
    const palette = ['#ffd166', '#2ec4b6', '#f4845f', '#8e7dbe', '#ef7b9a', '#5aa9e6', '#7bc950', '#e9a13b', '#d160a2', '#4fa3a1'];
    return palette[(s - 1) % palette.length];
  };

  function toast(text) {
    const el = $('#toast');
    el.textContent = text;
    el.classList.add('is-on');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('is-on'), 2200);
  }

  // ───────── init ─────────
  async function init() {
    try {
      const res = await fetch('data/episodes.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      state.entries = data.entries || [];
      state.meta = data.meta || {};
      state.seasons = data.seasons || [];
    } catch (err) {
      showLoadError(err);
      return;
    }
    setupHero();
    buildSeasonChips();
    bindToolbar();
    bindModal();
    renderAll();
  }

  function showLoadError(err) {
    const grid = $('#episode-grid');
    grid.innerHTML = `
      <div class="empty" style="grid-column:1/-1">
        <div class="empty__icon">📡</div>
        <h3>Не удалось загрузить список серий</h3>
        <p>${esc(err && err.message || err)}</p>
        <p>Откройте сайт через локальный сервер (<code>npm start</code>) или пересоберите данные (<code>npm run build:data</code>).</p>
      </div>`;
  }

  // ───────── hero ─────────
  function setupHero() {
    const show = state.meta.show;
    if (show) {
      const poster = $('#hero-poster');
      if (show.poster) poster.src = show.poster;
      if (show.imdbRating) $('#hero-rating').textContent = show.imdbRating;
    }
    const total = state.entries.length;
    $('#brand-count').textContent = total;
    $('#stat-count').textContent = total;
    $('#stat-videos').textContent = state.entries.filter((e) => e.video).length;
    $('#stat-seasons').textContent = new Set(state.entries.map((e) => e.season)).size;
    $('#total-count').textContent = total;
    $('#hero-start').addEventListener('click', () => {
      // «Смотреть с первой серии»: если уже есть прогресс — продолжаем с таймкода
      // последней серии (или первой непросмотренной); иначе открываем самую первую.
      openPlayer(continueTarget() || state.entries[0]);
    });
  }

  function updateHeroIfNeeded(done) {
    const heroDone = $('#stat-done');
    if (heroDone) heroDone.textContent = done;
    const total = state.entries.length;
    // «Продолжить» в топбаре: показываем, когда есть что продолжать (последняя открытая серия,
    // сохранённые таймкоды или есть просмотренные).
    const cont = $('#btn-continue');
    const target = continueTarget();
    const tResume = target ? resumeOf(target) : 0;
    if (cont) {
      const has = !!(state.user.last || state.user.lastSeen || tResume > 0 || done > 0);
      cont.hidden = !has;
      cont.textContent = has && tResume > 0 ? `Продолжить с ${fmtTime(tResume)} →` : 'Продолжить →';
      cont.title = target ? `Продолжить: «${target.ruTitle || target.title}»${tResume > 0 ? ' с ' + fmtTime(tResume) : ''}` : '';
      // Топбар «Продолжить»: к последней серии; таймкод берётся из сохранённых times.
      // ВАЖНО: target решается в момент клика (после закрытия прошлой модалки state мог измениться).
      cont.onclick = () => { const tgt = continueTarget(); if (tgt) openPlayer(tgt); };
    }
    // Кнопка героя: «Продолжить с …» когда есть последняя открытая серия (даже без таймкода)
    const hs = $('#hero-start');
    if (hs) {
      const last = state.user.last;
      const target = continueTarget();
      const t = target ? resumeOf(target) : 0;
      const resume = !!(last && target) || (hasResumePoint() && target && t > 0);
      if (resume && target) {
        hs.textContent = t > 0 ? `▶ Продолжить с ${fmtTime(t)} · «${target.title}»` : `▶ Продолжить · «${target.title}»`;
        hs.title = `Продолжить «${target.ruTitle || target.title}»${t > 0 ? ' с ' + fmtTime(t) : ''}`;
      } else {
        hs.textContent = '▶ Смотреть с первой серии';
        hs.title = '';
      }
    }
    // Плашка «последняя серия» над списком
    renderResumeBanner();
    const pct = total ? Math.round((done / total) * 100) : 0;
    const ring = $('#ring-fg');
    if (ring) {
      const c = 2 * Math.PI * 15.5;
      ring.style.strokeDasharray = String(c);
      ring.style.strokeDashoffset = String(c * (1 - done / total));
      $('#ring-text').textContent = pct + '%';
    }
    const dc = $('#done-count'); if (dc) dc.textContent = done;
    const tp = $('#topbar-progress'); if (tp) tp.title = `Просмотрено ${done} из ${total} серий (${pct}%)`;
  }

  function firstUnwatchedOrder() {
    const next = state.entries.find((e) => !isWatched(e));
    return next ? next.order : (state.entries[0]?.order ?? null);
  }
  function firstUnwatchedIndex() {
    const idx = state.entries.findIndex((e) => !isWatched(e));
    return idx === -1 ? 0 : idx;
  }

  // ───────── season chips ─────────
  function buildSeasonChips() {
    const wrap = $('#season-chips');
    const seasons = [...new Set(state.entries.map((e) => e.season))].sort((a, b) => a - b);
    const html = [`<button class="season-chip is-active" data-season="all">Все сезоны</button>`];
    for (const s of seasons) {
      html.push(`<button class="season-chip" data-season="${s}" style="--c:${seasonColor(s)}">${s}</button>`);
    }
    wrap.innerHTML = html.join('');
    wrap.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.season-chip');
      if (!btn) return;
      state.filter.season = btn.dataset.season === 'all' ? 'all' : Number(btn.dataset.season);
      state.limit = PAGE;
      $$('.season-chip', wrap).forEach((b) => b.classList.toggle('is-active', b === btn));
      renderAll();
    });
  }

  // ───────── toolbar ─────────
  function bindToolbar() {
    const search = $('#search-box');
    let t = null;
    search.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(() => {
        state.filter.q = search.value.trim().toLowerCase();
        state.limit = PAGE;
        renderAll();
      }, 120);
    });

    $('#status-chips').addEventListener('click', (ev) => {
      const btn = ev.target.closest('.chip');
      if (!btn) return;
      state.filter.status = btn.dataset.status;
      state.limit = PAGE;
      $$('.chip', $('#status-chips')).forEach((b) => b.classList.toggle('is-active', b === btn));
      renderAll();
    });

    $('#only-important').addEventListener('change', (ev) => {
      state.filter.onlyImportant = ev.target.checked;
      state.limit = PAGE;
      renderAll();
    });

    $('#btn-reset-filters').addEventListener('click', () => {
      state.filter = { q: '', season: 'all', status: 'all', onlyImportant: false };
      search.value = '';
      $('#only-important').checked = false;
      $$('.chip', $('#status-chips')).forEach((b) => b.classList.toggle('is-active', b.dataset.status === 'all'));
      $$('.season-chip', $('#season-chips')).forEach((b) => b.classList.toggle('is-active', b.dataset.season === 'all'));
      state.limit = PAGE;
      renderAll();
    });

    $('#btn-more').addEventListener('click', () => { state.limit += PAGE; renderList(); });

    // горячая клавиша "/" — фокус в поиск
    document.addEventListener('keydown', (ev) => {
      if (ev.key === '/' && !isTyping(ev.target)) { ev.preventDefault(); search.focus(); search.select(); }
    });

    $('#hero-search').addEventListener('click', () => {
      setTimeout(() => search.focus(), 60);
    });
  }
  function isTyping(el) {
    if (!el) return false;
    const t = el.tagName;
    return t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT' || el.isContentEditable;
  }

  // ───────── filtering & rendering ─────────
  function filtered() {
    const { q, season, status, onlyImportant } = state.filter;
    return state.entries.filter((e) => {
      if (season !== 'all' && e.season !== season) return false;
      if (status === 'watched' && !isWatched(e)) return false;
      if (status === 'unwatched' && isWatched(e)) return false;
      if (onlyImportant && !isStarred(e)) return false;
      if (q) {
        const hay = [
          e.title, e.ruTitle, e.csvTitle, e.season + ' сезон', e.season + ' сезон ' + e.episode,
          's' + e.season + 'e' + e.episode, 's' + e.season + ' e' + e.episode, 's' + e.season + ' e ' + e.episode,
          e.season + 'x' + String(e.episode).padStart(2, '0'), 'e' + e.episode, String(e.episode), e.summary, e.summaryRu, e.reason, e.reasonRu, e.video?.title, e.video?.author,
        ].filter(Boolean).join(' ').toLowerCase();

        // S3E10, s3 e10, 3x10, s3-10 — точный номер сезона/серии
        const code = /(?:^|\s)s(\d{1,2})\s*[-x.: _]?\s*e?(\d{1,2})(?=\s|$)/.exec(q) || /(?:^|\s)(\d{1,2})x(\d{1,2})(?=\s|$)/.exec(q);
        if (code) {
          if (Number(code[1]) !== e.season || Number(code[2]) !== e.episode) return false;
          const rest = q.replace(code[0], ' ').trim();
          // если кроме кода есть слова — ищем их по обычным полям
          if (!rest) return true;
          const clean = hay.replace(/\b(?:s\d{1,2}\s*e\d{1,2}|e\d{1,2}|\d{1,2}x\d{1,2})\b/g, ' ');
          return rest.split(/\s+/).every((w) => clean.includes(w));
        }

        // «сезон 3 серия 10» / «3 сезон 10 серия» — строгий номер
        const sNum = /сезон[а-я]*\s*(\d{1,2})/.exec(q);
        const eNum = /(?:серия|эпизод|episode)\s*(\d{1,2})/.exec(q);
        if (sNum && eNum) {
          if (Number(sNum[1]) !== e.season || Number(eNum[1]) !== e.episode) return false;
          const rest = q.replace(sNum[0], ' ').replace(eNum[0], ' ').trim();
          if (!rest) return true;
          return rest.split(/\s+/).every((w) => hay.includes(w));
        }
        // обычный текстовый поиск: все слова должны встретиться
        const words = q.split(/\s+/).filter(Boolean);
        if (!words.every((w) => hay.includes(w))) return false;
      }
      return true;
    });
  }

  function renderAll() {
    renderStats();
    renderList(false);
  }

  // ───────── stats (topbar, hero, ring) ─────────
  function renderStats() {
    const total = state.entries.length;
    const done = state.entries.filter(isWatched).length;
    updateHeroIfNeeded(done);
    const pct = total ? Math.round((done / total) * 100) : 0;
    $('#done-count').textContent = done;
    $('#total-count').textContent = total;
    $('#stat-done').textContent = done;
    $('#ring-text').textContent = pct + '%';
    const ring = $('#ring-fg');
    const c = 2 * Math.PI * 15.5;
    ring.style.strokeDasharray = String(c);
    ring.style.strokeDashoffset = String(c * (1 - done / total));
    $('#topbar-progress').title = `Просмотрено ${done} из ${total} серий (${pct}%)`;
    // Кнопка «Продолжить» в топбаре настраивается в updateHeroIfNeeded() (вызван выше).
  }

  function renderList(keepLimit = true) {
    const list = filtered();
    const grid = $('#episode-grid');
    const empty = $('#empty-state');
    const more = $('#btn-more');
    const hint = $('#pager-hint');
    const count = $('#results-count');

    const nextIdx = state.entries.findIndex((e) => !isWatched(e));
    const nextKey = nextIdx >= 0 ? keyOf(state.entries[nextIdx]) : null;

    const shown = list.slice(0, state.limit);
    grid.innerHTML = shown.map((e) => cardHtml(e, nextKey)).join('');
    empty.hidden = list.length > 0;
    // (ленточные iframe в карточках убраны — плеер только в большом окне)

    const total = state.entries.length;
    count.textContent = list.length === total ? `Все ${fmtCount(total)}` : `${list.length} из ${fmtCount(total)}`;

    const remaining = list.length - shown.length;
    more.hidden = remaining <= 0;
    if (remaining > 0) {
      more.innerHTML = `Показать ещё ${Math.min(remaining, PAGE)} <span id="more-count"></span>`;
      more.setAttribute('aria-label', `Показать ещё ${Math.min(remaining, PAGE)} из ${remaining}`);
    }
    hint.textContent = list.length
      ? `Показано ${shown.length} из ${list.length} · порядок — как в таблице`
      : '';
  }

  function cardHtml(e, nextKey) {
    const w = isWatched(e);
    const star = isStarred(e);
    const isNext = keyOf(e) === nextKey;
    const hasVideo = !!e.video;
    const ruTitle = e.ruTitle ? `«${esc(e.ruTitle)}»` : '';
    const summary = escapeHtml(summaryRu(e) || '');
    const summaryShort = summary.length > 210 ? summary.slice(0, 207).replace(/\s+\S*$/, '') + '…' : summary;
    const truncated = summary.length > 210;
    const videoId = e.video?.id || '';
    const cls = ['card', w ? 'is-watched' : '', isNext ? 'is-next' : ''].filter(Boolean).join(' ');

    return `
    <article class="${cls}" data-key="${keyOf(e)}" data-order="${e.order}">
      <div class="thumb" style="background-color:${hexToRgba(seasonColor(e.season), 0.35)}">
        <img src="${esc(e.thumb)}" alt="Кадр из серии «${esc(e.title)}»" loading="lazy" decoding="async"
             onerror="this.style.display='none'">
        <span class="thumb__order">#${e.order}</span>
        <span class="thumb__se">S${e.season} · E${e.episode}</span>
        ${hasVideo ? `<span class="thumb__dur" title="Длительность видео на RuTube">${fmtDuration(e.video.duration)}</span>` : ''}
        ${w ? '<span class="thumb__badge-watched">✓ просмотрено</span>' : ''}
        <button class="thumb__play" data-action="play" aria-label="Смотреть ${esc(e.title)} в плеере" title="Открыть плеер в большом окне"><span>▶</span></button>
        ${timeOf(e) > 0 && !w ? `<span class="thumb__tc" title="Вы остановились на этом моменте">⏱ ${fmtTime(timeOf(e))}</span>` : ''}
      </div>
      <div class="card__body">
        <div class="card__title-row">
          <h3 class="card__title">${esc(e.title)}${e.ruTitle ? `<small>${ruTitle}</small>` : ''}</h3>
          <button class="card__star ${star ? 'is-on' : ''}" data-action="star"
            aria-label="${star ? 'Убрать из избранного' : 'Добавить в избранное'}" aria-pressed="${star}"
            title="${star ? 'Убрать из избранного' : 'В избранное'}">${star ? '★' : '☆'}</button>
        </div>
        <p class="card__why"><span class="card__why-icon">🎯</span><span><b>Зачем смотреть:</b> ${esc(reasonRu(e))}</span></p>
        <p class="card__summary" data-summary>${summaryShort}${truncated ? ` <button class="more" data-action="more">Читать далее</button>` : ''}</p>
        ${e.note ? `<p class="note">${esc(e.note)}</p>` : ''}
        <div class="card__foot">
          <div class="card__meta">
            <span>${fmtDate(e.airDate)}</span>
            ${e.video ? `<span class="dot">·</span><span title="Видео на RuTube">${fmtDurationLong(e.video.duration)}</span>` : ''}
          </div>
          <div class="card__actions">
            ${e.video ? `<a class="card__textlink" href="${esc(e.video.url)}" target="_blank" rel="noopener" title="Открыть видео на RuTube">RuTube ↗</a>` : ''}
            <button class="card__check ${w ? 'is-on' : ''}" data-action="watch" aria-pressed="${w}">${w ? '✓ смотрено' : 'отметить'}</button>
          </div>
        </div>
      </div>
    </article>`;
  }

  function escapeHtml(s) {
    return String(s ?? '');
  }
  function hexToRgba(hex, a) {
    const h = hex.replace('#', '');
    const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  }
  function fmtDate(iso) {
    if (!iso) return '';
    const d = new Date(iso + 'T00:00:00');
    if (isNaN(d)) return iso;
    const months = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
    return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
  }

  // ───────── grid events (delegation) ─────────
  document.addEventListener('click', (ev) => {
    const card = ev.target.closest('.card');
    if (!card) return;
    const key = card.dataset.key;
    const e = state.entries.find((x) => keyOf(x) === key);
    if (!e) return;
    const actionEl = ev.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.action;

    if (action === 'play' || action === 'open') {
      // ВАЖНО: из списка серий серия открывается в БОЛЬШОМ окне плеера с описанием,
      // таймкодами и кнопками «Предыдущая/Следующая» — как при «Смотреть с первой серии».
      ev.preventDefault();
      openPlayer(e);
    } else if (action === 'watch') {
      const now = toggleWatched(e);
      toast(now ? `Отмечено: «${e.ruTitle || e.title}» просмотрено` : `Снята отметка: «${e.ruTitle || e.title}»`);
      renderAll();
    } else if (action === 'star') {
      toggleStar(e);
      renderAll();
    } else if (action === 'more') {
      const sum = card.querySelector('[data-summary]');
      if (sum) { sum.textContent = summaryRu(e) || ''; sum.dataset.expanded = '1'; }
    }
  });

  // ───────── плашка «Вы остановились на…» ─────────
  function renderResumeBanner() {
    const box = $('#resume-banner');
    if (!box) return;
    const e = lastOpenedEntry();
    if (!e) { box.hidden = true; return; }
    const rec = state.user.last && state.user.last.key === keyOf(e) ? state.user.last : state.user.lastSeen || {};
    const t = timeOf(e);
    const dur = e.video?.duration || 0;
    const finished = isWatched(e) || (dur > 0 && t >= dur - 45);
    box.hidden = false;
    box.dataset.key = keyOf(e);
    $('#resume-title').textContent = `${e.ruTitle || e.title} · #${e.order} из ${state.entries.length}`;
    $('#resume-meta').textContent = finished
      ? 'Серия просмотрена — можно пересмотреть'
      : (t > 0 ? `Остановились на ${fmtTime(t)}${dur ? ' из ' + fmtTime(dur) : ''}` : 'Место остановки ещё не записано — просто откройте серию');
    const contBtn = $('#resume-continue');
    contBtn.textContent = finished ? '▶ Пересмотреть' : (t > 0 ? `▶ Продолжить с ${fmtTime(t)}` : '▶ Продолжить');
    contBtn.onclick = () => openPlayer(e, { startAt: finished ? 0 : t });
    $('#resume-from-start').textContent = 'С начала';
    $('#resume-from-start').onclick = () => openPlayer(e, { startAt: 0 });
    $('#resume-dismiss').onclick = () => {
      clearProgress(e);
      state.user.lastSeen = null;
      try { localStorage.removeItem(LS.lastSeen); } catch { /* ignore */ }
      if (state.user.last && state.user.last.key === keyOf(e)) { state.user.last = null; try { localStorage.removeItem(LS.last); } catch { /* ignore */ } }
      renderAll();
    };
  }

  /** Собираем URL встроенного плеера с таймкодом и autoplay.
      RuTube понимает параметр t=<секунды> (плеер делает seek на старте). */
  function embedWithTime(embed, seconds, { autoplay = true } = {}) {
    const sep = embed.includes('?') ? '&' : '?';
    const parts = [];
    if (autoplay) parts.push('autoplay=1');
    if (seconds && seconds > 0) parts.push('t=' + Math.floor(seconds));
    return embed + (parts.length ? sep + parts.join('&') : '');
  }

  // ───────── modal player ─────────
  let currentEntry = null;
  let currentResume = 0;

  function bindModal() {
    const modal = $('#player-modal');
    $('#modal-close').addEventListener('click', closePlayer);
    // ВАЖНО: клик по затемнению (за границей окна) НЕ закрывает — только крестик (и Esc).
    // Поэтому обработчик click по modal (ev.target === modal) убран намеренно.
    $('#modal-watch').addEventListener('click', () => {
      if (!currentEntry) return;
      const now = toggleWatched(currentEntry);
      if (now) clearProgress(currentEntry);
      toast(now ? 'Отмечено как просмотренное ✓' : 'Отметка снята');
      refreshModalMeta();
      renderStats();
      // не перерисовываем сетку под открытым плеером — обновим после закрытия
    });
    $('#modal-prev').addEventListener('click', () => moveModal(-1));
    $('#modal-next').addEventListener('click', () => moveModal(1));
    // «Продолжить с сохранённого таймкода» и «С начала» — перезапускают плеер на нужной секунде.
    // ВАЖНО: выбор «с начала»/«продолжить» — это и есть новый прогресс серии: «последняя
    // открытая серия» и «Продолжить» должны вести туда, где пользователь остановился.
    $('#modal-continue-time').addEventListener('click', () => {
      if (!currentEntry) return;
      const saved = timeOf(currentEntry);
      if (!saved) return;
      currentResume = saved;
      setTime(currentEntry, saved);
      saveLast(currentEntry);
      fillModal(currentEntry, saved);
    });
    $('#modal-from-start').addEventListener('click', () => {
      if (!currentEntry) return;
      const e = currentEntry;
      const saved = timeOf(e);
      currentResume = 0;
      // «С начала» — перезапустить плеер с нуля; НО сохранённый таймкод не теряем:
      // пользователь может передумать и вернуться к нему кнопкой «Продолжить с …».
      fillModal(e, 0);
      // помним, что для «Продолжить» серия начиналась с нуля только пока таймкод не сохранён заново
      saveLast(e);
    });
    // при закрытии любым способом (крестик, Esc, form method=dialog) сохраняем
    modal.addEventListener('close', () => {
      document.body.style.overflow = '';
      if (currentEntry) {
        const e = currentEntry;
        saveLast(e);
        stopFrame();
        currentEntry = null;
        renderList();
        renderStats();
      }
    });
  }

  function moveModal(delta) {
    if (!currentEntry) return;
    const cur = state.entries.findIndex((e) => e.order === currentEntry.order);
    const next = state.entries[cur + delta];
    if (!next) { toast(delta > 0 ? 'Это последняя серия из таблицы' : 'Это первая серия из таблицы'); return; }
    // текущую сохраняем перед переходом
    saveLast(currentEntry);
    openPlayer(next);
  }

  function openFromOrder(order) {
    const e = state.entries.find((x) => x.order === order);
    if (e) openPlayer(e);
  }

  /**
   * Большое окно плеера. Одинаковое для «Смотреть с первой серии», «Продолжить»
   * и клика по серии из списка. Теперь из списка серия тоже открывается в этом окне
   * (прежнее «маленькое окно в карточке» убрано).
   * opts.startAt — с какого таймкода начать; по умолчанию — сохранённый таймкод серии.
   */
  function openPlayer(e, opts = {}) {
    currentEntry = e;
    saveLastSeen(e);
    const saved = timeOf(e);
    currentResume = opts.startAt !== undefined ? opts.startAt : saved;
    // если серия была просмотрена, а таймкода нет — начнём с начала
    if (!Number.isFinite(currentResume)) currentResume = 0;
    // «последняя открытая серия» с её таймкодом
    saveLast(e);
    const modal = $('#player-modal');
    fillModal(e, currentResume);
    modal.showModal();
    document.body.style.overflow = 'hidden';
  }

  function closePlayer() {
    const modal = $('#player-modal');
    if (!modal.open) return;
    // Сначала останавливаем плеер (about:blank + снятие постмессаж-слушателей), чтобы
    // никакие отложенные сообщения от него не перезаписали таймкод уже при закрытии.
    stopFrame();
    modal.close(); // обработчик close сохранит состояние
  }

  function stopFrame() {
    clearTimeout(fillModal._loadTimer);
    stopTimeTracking();
    const frame = $('#player-frame');
    frame.onload = null;
    frame.src = 'about:blank';
    $('#player-blocked').hidden = true;
    $('#player-loader').classList.add('is-hidden');
    const tcBadge = $('#modal-tc-badge');
    if (tcBadge) tcBadge.hidden = true;
  }

  function fillModal(e, startAt = 0) {
    $('#modal-order').textContent = `#${e.order} из ${state.entries.length} · сезон ${e.season} · серия ${e.episode}`;
    $('#modal-title').textContent = e.ruTitle ? `${e.title} / ${e.ruTitle}` : e.title;
    $('#modal-sub').textContent = [e.airDate ? fmtDate(e.airDate) : '', e.video ? `RuTube · ${fmtDurationLong(e.video.duration)}` : '', e.video?.author].filter(Boolean).join(' · ');
    $('#modal-reason').innerHTML = `<span class="card__why-icon">🎯</span><span><b>Зачем смотреть:</b> ${esc(reasonRu(e))}</span>`;
    $('#modal-summary').textContent = summaryRu(e) || '';
    const meta = [];
    if (e.note) meta.push(esc(e.note));
    if (e.director) meta.push('Режиссёр: ' + esc(e.director));
    if (e.writer) meta.push('Сценарий: ' + esc(e.writer));
    if (startAt > 0) meta.push('Продолжим с ' + fmtTime(startAt));
    $('#modal-meta').innerHTML = meta.map((m) => `<span>${m}</span>`).join('');
    refreshModalMeta();

    const frame = $('#player-frame');
    const loader = $('#player-loader');
    const blocked = $('#player-blocked');
    clearTimeout(fillModal._loadTimer);
    loader.classList.remove('is-hidden');
    blocked.hidden = true;
    const tcBadge = $('#modal-tc-badge');
    if (tcBadge) tcBadge.hidden = true;

    // Строка «где вы остановились» в шапке плеера
    const tc = $('#modal-timecode');
    if (tc) {
      const saved = timeOf(e);
      if (startAt > 0) tc.textContent = `▶ Продолжаем с места остановки — ${fmtTime(startAt)}`;
      else if (saved > 0) tc.textContent = `Вы остановились на ${fmtTime(saved)}`;
      else tc.textContent = '';
    }
    $('#modal-from-start').hidden = true;
    $('#modal-continue-time').hidden = true;
    // После fillModal — обновляем кнопки «с начала» / «продолжить с места остановки»
    refreshModalMeta();

    if (e.video) {
      $('#modal-rutube').href = e.video.url;
      $('#player-open').href = e.video.url;
      let loaded = false;
      fillModal._preventLoadUntil = 0;
      frame.onload = () => {
        loaded = true;
        loader.classList.add('is-hidden');
        // Если эта загрузка — сброс (about:blank при закрытии/перезагрузке), не считаем её плеером
        if (!frame.src || frame.src === 'about:blank') return;
      };
      frame.src = embedWithTime(e.video.embed, startAt, { autoplay: true });
      fillModal._loadTimer = setTimeout(() => {
        if (currentEntry !== e) return;
        loader.classList.add('is-hidden');
        if (!loaded) console.debug('[guide] плеер долго грузится, но мы его не блокируем');
      }, 15000);
      $('#modal-rutube').style.display = '';
      // Позиция воспроизведения: плеер RuTube кросс-доменный, DOM не читаем, но сам шлёт
      // postMessage (player:currentTime / player:changeState). Ловим их и сохраняем место остановки.
      startTimeTracking(e, startAt);
    } else {
      $('#modal-rutube').style.display = 'none';
      loader.classList.add('is-hidden');
      blocked.hidden = false;
      $('#player-open').textContent = `Найти «${e.title}» на RuTube ↗`;
      $('#player-open').href = 'https://rutube.ru/search/?query=' + encodeURIComponent(`Время приключений ${e.season} сезон ${e.episode} серия`);
    }
  }

  // ───────── позиция воспроизведения из плеера RuTube ─────────
  // Плеер RuTube (кросс-доменный iframe) сам шлёт postMessage-события:
  //   player:currentTime { currentTime, time, duration }, player:changeState { state: playing|paused|… }
  // Ловим их и сохраняем «место остановки» в localStorage — автоматически, без ручного ввода.
  let timeTracker = { key: null, timer: null, last: 0, src: 'player', videoId: '', duration: 0 };

  function startTimeTracking(e, startAt) {
    stopTimeTracking();
    const k = keyOf(e);
    timeTracker.key = k;
    timeTracker.last = startAt > 0 ? startAt : timeOf(e);
    timeTracker.videoId = e.video?.id || '';
    timeTracker.duration = Number(e.video?.duration) || 0;
    // Плеер RuTube шлёт postMessage вида:
    //   {"type":"player:currentTime","data":{"videoId":"…","time":12.34,"currentTime":12.34,"duration":712.2,"playerId":"video_frame"}}
    //   {"type":"player:changeState","data":{"status":"playing|paused|seeking|…","isPlaying":true}}
    //   {"type":"player:init","data":{"videoId":"…"}} / {"type":"player:ready",...}
    // По ним и сохраняем реальную позицию — «где остановился в просмотре».
    // ВАЖНО: реклама/преролл тоже шлёт currentTime (свои 0.1–30 сек) — её события игнорируем,
    // иначе место остановки «откатится» на секунды рекламы. Считаем только основной контент.
    const dur = Number(e.video?.duration) || 0;
    timeTracker.adPlaying = false;
    timeTracker.onMessage = (ev) => {
      if (currentEntry !== e) return;
      const frame = $('#player-frame');
      if (!frame || ev.source !== frame.contentWindow) return;
      let d = ev.data;
      if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return; } }
      if (!d || typeof d !== 'object') return;
      const type = String(d.type || d.event || d.action || '').toLowerCase();
      const data = d.data && typeof d.data === 'object' ? d.data : d;

      // Реклама: включаем режим «не сохранять» на время преролла/мидролла.
      // player:adStart / player:adBegin / player:adError (события рекламы) → adPlaying=true;
      // player:adEnd (реклама закончилась) → false. Основной currentTime с правильной
      // длительностью тоже сбрасывает этот режим (см. ниже).
      if (type.startsWith('player:ad')) {
        if (/adstart|adbegin|adend|adfinish|adcomplete/i.test(type)) {
          timeTracker.adPlaying = !/adend|adfinish|adcomplete/i.test(type);
        } else {
          // adError, adEvent, adLoaded, adPlay... — реклама ещё в процессе
          timeTracker.adPlaying = true;
        }
        return;
      }

      if (type === 'player:init' || type === 'player:ready') {
        // идентификатор видео из плеера — сверяем, что это наша серия (защита от чужого iframe)
        if (data.videoId) timeTracker.videoId = String(data.videoId);
        return;
      }
      if (type === 'player:durationchange' || type === 'player:durationChange'.toLowerCase()) {
        const dv = Number(data.duration);
        if (Number.isFinite(dv) && dv > 0) timeTracker.duration = dv;
        return;
      }
      // Текущая позиция
      if (type === 'player:currenttime' || type === 'player:timeupdate' || type === 'timeupdate' || type === 'player:seeked' || type === 'player:seek') {
        if (timeTracker.videoId && data.videoId && String(data.videoId) !== timeTracker.videoId) return;
        const raw = data.currentTime ?? data.time ?? data.position ?? data.seconds;
        const cur = Number(raw);
        if (!Number.isFinite(cur) || cur < 0) return;
        const total = Number(data.duration) || timeTracker.duration || dur;
        // РЕКЛАМА: во время преролла duration в event = длительность рекламы (≈30 с), а не серии.
        // Пока ad-режим — событие не наше, пропускаем; сбрасываем его при первом currentTime,
        // у которого длительность совпадает с длительностью серии (±8 с).
        if (timeTracker.adPlaying) {
          if (total > 0 && dur > 0 && Math.abs(total - dur) <= 8) timeTracker.adPlaying = false;
          else return;
        }
        if (total > 0 && dur > 0 && Math.abs(total - dur) > 8) return; // длительность чужого ролика (рекламы)
        if (total > 0 && cur > total + 5) return; // явно не наша длительность — мусор
        // Игнорируем служебный «0» в первые мгновения загрузки, если уже есть прогресс
        if (cur < 0.5 && timeTracker.last > 3) return;
        // Откат назад без явного seek — игнорируем (перезагрузка медиа).
        // Небольшие колебания (<1.5 с) тоже игнорируем: пусть счётчик идёт только вперёд.
        if (cur < timeTracker.last - 1.5 && !/seek/.test(type)) return;
        timeTracker.last = cur;
        timeTracker.duration = total || timeTracker.duration;
        timeTracker.src = 'player';
        // Пишем в секундах как их показывает плеер — ОКРУГЛЕНИЕ ВНИЗ (floor): так счётчик не
        // «спешит» на секунду (раньше ceil показывал 00:01, когда плеер ещё на 00:00.4).
        const s = Math.floor(cur);
        // При перемотке вперёд/назад разрешаем только реальное изменение
        const stored = Number(state.user.times[k] || 0);
        if (s === stored) { updateContinueBadge(s); return; }
        setTime(e, s, 'player');
        saveLast(e);
        updateTimecodeLabel();
        renderStats();
        updateContinueBadge(s);
        return;
      }
      // Состояние воспроизведения: paused / ended — фиксируем позицию как точку остановки
      if (type === 'player:changestate' || type === 'player:changestate'.toLowerCase()) {
        const status = String(data.status || data.state || '').toLowerCase();
        if (status === 'paused' || status === 'ended' || status === 'stopped') {
          const cur = Number(timeTracker.last || 0);
          if (cur > 0) {
            const s = Math.floor(cur);
            setTime(e, s, 'player');
            saveLast(e);
            renderStats();
            updateContinueBadge(s);
          }
        }
        return;
      }
      // На всякий случай — сообщения без типа, но с полями времени
      const sec = firstTimeField(d);
      if (sec !== null && Number.isFinite(sec) && sec >= 0) {
        if (sec < 0.5 && timeTracker.last > 3) return;
        if (sec < timeTracker.last - 1.5) return;
        timeTracker.last = sec;
        timeTracker.src = 'player';
        setTime(e, Math.floor(sec), 'player');
        saveLast(e);
        updateTimecodeLabel();
        renderStats();
        updateContinueBadge(Math.floor(sec));
      }
    };
    window.addEventListener('message', timeTracker.onMessage);
    // Резерв: если у плеера всё же доступен DOM <video> (не кросс-домен / dev-сборка),
    // раз в секунду читаем currentTime. У настоящего RuTube это просто no-op (try/catch).
    timeTracker.timer = setInterval(() => {
      if (currentEntry !== e) return;
      try {
        const frame = $('#player-frame');
        const doc = frame.contentDocument; // cross-origin → null/throw
        if (!doc) return;
        const v = doc.querySelector('video');
        if (v && Number.isFinite(v.currentTime)) {
          const sec = Math.floor(v.currentTime);
          if (sec !== timeTracker.last) {
            timeTracker.last = sec;
            timeTracker.src = 'player';
            setTime(e, sec, 'player');
            saveLast(e);
            updateTimecodeLabel();
            renderStats();
            updateContinueBadge(sec);
          }
        }
      } catch { /* cross-origin: работаем только по postMessage */ }
    }, 1000);
  }

  function firstTimeField(d) {
    const pick = (o) => {
      if (!o || typeof o !== 'object') return null;
      for (const k of ['currentTime', 'current_time', 'time', 'position', 'seconds', 'elapsed', 'cur_time']) {
        const v = Number(o[k]);
        if (Number.isFinite(v) && v >= 0) return v;
      }
      if (o.data && typeof o.data === 'object') return pick(o.data);
      if (o.value && typeof o.value === 'object') return pick(o.value);
      return null;
    };
    return pick(d);
  }
  function stopTimeTracking() {
    if (timeTracker.onMessage) window.removeEventListener('message', timeTracker.onMessage);
    timeTracker.onMessage = null;
    if (timeTracker.timer) { clearInterval(timeTracker.timer); timeTracker.timer = null; }
    timeTracker.key = null;
  }
  function updateTimecodeLabel() {
    const tc = $('#modal-timecode');
    if (!tc || !currentEntry) return;
    const t = timeOf(currentEntry);
    const resuming = currentResume > 0 && t === currentResume; // только что открыли с места остановки
    if (!t) { tc.textContent = ''; return; }
    tc.textContent = resuming ? `▶ Продолжаем с места остановки — ${fmtTime(t)}`
      : `Вы остановились на ${fmtTime(t)}`;
  }
  /** Маленький бейдж в углу плеера: «⏱ 03:21 · место остановки сохранено». */
  function updateContinueBadge(sec) {
    const badge = $('#modal-tc-badge');
    if (!badge) return;
    badge.hidden = false;
    badge.textContent = `⏱ ${fmtTime(sec)} · место остановки сохраняется`;
  }

  function refreshModalMeta() {
    if (!currentEntry) return;
    const e = currentEntry;
    const btn = $('#modal-watch');
    const w = isWatched(e);
    btn.textContent = w ? '✓ Просмотрено (снять)' : '✓ Я посмотрел(а)';
    btn.style.opacity = w ? '0.75' : '';
    const cur = state.entries.findIndex((x) => x.order === e.order);
    $('#modal-prev').disabled = cur <= 0;
    $('#modal-next').disabled = cur >= state.entries.length - 1;
    // Кнопки внизу: «С начала» — когда запущено с таймкода (>0); «Продолжить с …» — когда
    // есть сохранённый таймкод и мы сейчас не на нём (например, после «С начала»).
    const cont = $('#modal-continue-time');
    const saved = timeOf(e);
    const fromStart = $('#modal-from-start');
    if (cont) {
      cont.hidden = !(saved > 0 && currentResume !== saved);
      cont.textContent = `↻ Продолжить с места остановки — ${fmtTime(saved)}`;
    }
    if (fromStart) fromStart.hidden = !(currentResume > 0);
  }

  // ───────── go ─────────
  init();
})();
