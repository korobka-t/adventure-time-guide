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
  function loadUser() {
    return { watched: readSet(LS.watched), stars: readSet(LS.stars) };
  }
  const keyOf = (e) => `${e.season}-${e.episode}`;
  const isWatched = (e) => state.user.watched.has(keyOf(e));
  const isStarred = (e) => state.user.stars.has(keyOf(e));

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
      openFromOrder(firstUnwatchedOrder());
    });
  }

  function updateHeroIfNeeded(done) {
    const heroDone = $('#stat-done');
    if (heroDone) heroDone.textContent = done;
    const total = state.entries.length;
    const cont = $('#btn-continue');
    if (cont) {
      cont.hidden = done === 0 || done === total;
      cont.textContent = done === total ? 'Смотрят все' : 'Продолжить →';
    }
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
          e.season + 'x' + String(e.episode).padStart(2, '0'), 'e' + e.episode, String(e.episode), e.summary, e.reason, e.video?.title, e.video?.author,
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

    const cont = $('#btn-continue');
    cont.hidden = done === 0 || done === total;
    cont.textContent = done === total ? 'Смотрят все' : 'Продолжить →';
    cont.onclick = () => openFromOrder(firstUnwatchedOrder());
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
    activateVisibleFrames();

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
    const summary = escapeHtml(e.summary || '');
    const summaryShort = summary.length > 210 ? summary.slice(0, 207).replace(/\s+\S*$/, '') + '…' : summary;
    const truncated = summary.length > 210;
    const videoId = e.video?.id || '';
    const cls = ['card', w ? 'is-watched' : '', isNext ? 'is-next' : ''].filter(Boolean).join(' ');

    return `
    <article class="${cls}" data-key="${keyOf(e)}" data-order="${e.order}">
      <div class="thumb" style="background-color:${hexToRgba(seasonColor(e.season), 0.35)}">
        <img src="${esc(e.thumb)}" alt="Кадр из серии «${esc(e.title)}»" loading="lazy" decoding="async"
             onerror="this.style.display='none'">
        ${hasVideo ? `<iframe class="thumb__frame" data-src="${esc(e.video.embed)}?autoplay=0" title="Плеер: ${esc(e.title)}" loading="lazy" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="no-referrer"></iframe>` : ''}
        <span class="thumb__order">#${e.order}</span>
        <span class="thumb__se">S${e.season} · E${e.episode}</span>
        ${hasVideo ? `<span class="thumb__dur" title="Длительность видео на RuTube">${fmtDuration(e.video.duration)}</span>` : ''}
        ${w ? '<span class="thumb__badge-watched">✓ просмотрено</span>' : ''}
        ${hasVideo ? `<button class="thumb__gate" data-action="play" aria-label="Смотреть ${esc(e.title)} — запустить видео в карточке" title="Смотреть здесь"></button>
        <span class="thumb__hint" aria-hidden="true">▶ Смотреть здесь</span>` : ''}
        <button class="thumb__overlay" data-action="open" aria-label="Открыть «${esc(e.title)}» в большом плеере с описанием" title="Открыть в большом плеере с описанием"></button>
      </div>
      <div class="card__body">
        <div class="card__title-row">
          <h3 class="card__title">${esc(e.title)}${e.ruTitle ? `<small>${ruTitle}</small>` : ''}</h3>
          <button class="card__star ${star ? 'is-on' : ''}" data-action="star"
            aria-label="${star ? 'Убрать из избранного' : 'Добавить в избранное'}" aria-pressed="${star}"
            title="${star ? 'Убрать из избранного' : 'В избранное'}">${star ? '★' : '☆'}</button>
        </div>
        <p class="card__why"><span class="card__why-icon">🎯</span><span><b>Зачем смотреть:</b> ${esc(e.reason)}</span></p>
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

  // Ленивая загрузка iframe: грузим только те карточки, что близко к экрану
  let frameObserver = null;
  function activateVisibleFrames() {
    const frames = $$('.thumb__frame[data-src]');
    if (!frames.length) return;
    if (!('IntersectionObserver' in window)) {
      frames.forEach((f) => { f.src = f.dataset.src; f.removeAttribute('data-src'); });
      return;
    }
    if (!frameObserver) {
      frameObserver = new IntersectionObserver((entries) => {
        for (const en of entries) {
          if (!en.isIntersecting) continue;
          const f = en.target;
          if (f.dataset.src) { f.src = f.dataset.src; f.removeAttribute('data-src'); }
          frameObserver.unobserve(f);
        }
      }, { rootMargin: '600px 0px' });
    }
    frames.forEach((f) => frameObserver.observe(f));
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

    if (action === 'play') {
      ev.preventDefault();
      // Плеер встроен прямо в карточку (iframe RuTube): клик по превью — начинаем смотреть
      // здесь же, ничего не открывая и не перекрывая кнопки самого плеера.
      startInCard(card, e);
    } else if (action === 'open') {
      ev.preventDefault();
      openPlayer(e); // большой плеер с описанием и кнопками
    } else if (action === 'watch') {
      const now = toggleWatched(e);
      toast(now ? `Отмечено: «${e.ruTitle || e.title}» просмотрено` : `Снята отметка: «${e.ruTitle || e.title}»`);
      renderAll();
    } else if (action === 'star') {
      toggleStar(e);
      renderAll();
    } else if (action === 'more') {
      const sum = card.querySelector('[data-summary]');
      if (sum) { sum.textContent = e.summary; sum.dataset.expanded = '1'; }
    }
  });

  // ───────── inline player (карточка) ─────────
  // Пока карточка не «активирована», iframe закрыт прозрачной заставкой (thumb__gate):
  // так он не грузится пачкой и не мешает листать. Клик по заставке запускает видео
  // в самой карточке; дальше все клики (пропуск заставки, пауза, громкость, fullscreen)
  // уходят прямо в плеер RuTube — поверх него нет наших оверлеев.
  function startInCard(card, e) {
    const gate = card.querySelector('.thumb__gate');
    const iframe = card.querySelector('.thumb__frame');
    if (!iframe) { openPlayer(e); return; } // нет встроенного видео — большой плеер/поиск
    if (card.dataset.activated === '1') return; // уже запущено — клики идут в плеер

    card.dataset.activated = '1';
    card.classList.add('is-playing');

    // Автовоспроизведение: браузеры разрешают звук только после «пользовательского жеста».
    // Клик по превью — как раз такой жест, поэтому стартуем сразу без нажатия Play на заставке.
    // (Если карточка ещё не грузила iframe — стартуем по data-src; иначе перезагружаем
    //  текущий src с autoplay=1, чтобы плеер начал воспроизведение сам.)
    const base = iframe.dataset.src || iframe.getAttribute('src') || '';
    if (base) {
      const sep = base.includes('?') ? '&' : '?';
      const withAuto = base.replace(/([?&])autoplay=[^&]*/i, '$1autoplay=1');
      iframe.src = withAuto === base ? base + sep + 'autoplay=1' : withAuto;
      iframe.removeAttribute('data-src');
    }

    // Снимаем нашу заставку сразу: дальше все клики (кнопка Play, пропуск заставки,
    // пауза, звук, fullscreen) уходят прямо в плеер RuTube — поверх него наших слоёв нет.
    if (gate) gate.remove();
  }

  // ───────── modal player ─────────
  let currentEntry = null;

  function bindModal() {
    const modal = $('#player-modal');
    $('#modal-close').addEventListener('click', closePlayer);
    modal.addEventListener('click', (ev) => { if (ev.target === modal) closePlayer(); });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && modal.open) closePlayer();
    });
    $('#modal-watch').addEventListener('click', () => {
      if (!currentEntry) return;
      const now = toggleWatched(currentEntry);
      toast(now ? 'Отмечено как просмотренное ✓' : 'Отметка снята');
      refreshModalMeta();
      renderStats();
      // не перерисовываем сетку под открытым плеером — обновим после закрытия
    });
    $('#modal-prev').addEventListener('click', () => moveModal(-1));
    $('#modal-next').addEventListener('click', () => moveModal(1));
  }

  function moveModal(delta) {
    if (!currentEntry) return;
    const cur = state.entries.findIndex((e) => e.order === currentEntry.order);
    const next = state.entries[cur + delta];
    if (!next) { toast(delta > 0 ? 'Это последняя серия из таблицы' : 'Это первая серия из таблицы'); return; }
    openPlayer(next);
  }

  function openFromOrder(order) {
    const e = state.entries.find((x) => x.order === order);
    if (e) openPlayer(e);
  }

  function openPlayer(e) {
    currentEntry = e;
    const modal = $('#player-modal');
    fillModal(e);
    modal.showModal();
    document.body.style.overflow = 'hidden';
  }
  function closePlayer() {
    const modal = $('#player-modal');
    if (!modal.open) return;
    modal.close();
    document.body.style.overflow = '';
    stopFrame();
    currentEntry = null;
    renderList(); // подтянуть отметки/избранное, изменённые в модалке
  }
  function stopFrame() {
    clearTimeout(fillModal._loadTimer);
    const frame = $('#player-frame');
    frame.onload = null;
    frame.src = 'about:blank';
    $('#player-blocked').hidden = true;
    $('#player-loader').classList.add('is-hidden');
  }

  function fillModal(e) {
    $('#modal-order').textContent = `#${e.order} из ${state.entries.length} · сезон ${e.season} · серия ${e.episode}`;
    $('#modal-title').textContent = e.ruTitle ? `${e.title} / ${e.ruTitle}` : e.title;
    $('#modal-sub').textContent = [e.airDate ? fmtDate(e.airDate) : '', e.video ? `RuTube · ${fmtDurationLong(e.video.duration)}` : '', e.video?.author].filter(Boolean).join(' · ');
    $('#modal-reason').innerHTML = `<span class="card__why-icon">🎯</span><span><b>Зачем смотреть:</b> ${esc(e.reason)}</span>`;
    $('#modal-summary').textContent = e.summary || '';
    const meta = [];
    if (e.note) meta.push(esc(e.note));
    if (e.director) meta.push('Режиссёр: ' + esc(e.director));
    if (e.writer) meta.push('Сценарий: ' + esc(e.writer));
    $('#modal-meta').innerHTML = meta.map((m) => `<span>${m}</span>`).join('');
    refreshModalMeta();

    const frame = $('#player-frame');
    const loader = $('#player-loader');
    const blocked = $('#player-blocked');
    clearTimeout(fillModal._loadTimer);
    loader.classList.remove('is-hidden');
    blocked.hidden = true;
    if (e.video) {
      $('#modal-rutube').href = e.video.url;
      $('#player-open').href = e.video.url;
      // Плеер RuTube — кросс-доменный: «видео пошло/не пошло» из него не прочитать.
      // Поэтому: 1) при onload просто убираем спиннер, 2) таймер — только если
      // onload так и не пришёл: снимаем спиннер и НЕ показываем заглушку «открыть на RuTube»
      // (раньше она перекрывала работающий плеер — это и была та самая ложная плашка).
      let loaded = false;
      frame.onload = () => { loaded = true; loader.classList.add('is-hidden'); };
      frame.src = e.video.embed + (e.video.embed.includes('?') ? '&' : '?') + 'autoplay=1';
      fillModal._loadTimer = setTimeout(() => {
        if (currentEntry !== e) return;
        loader.classList.add('is-hidden');
        // onload не пришёл — но страница плеера могла всё равно отрисоваться (частая ловушка
        // при медленной загрузке/кэше). Оставляем плеер кликабельным, без перекрытий.
        if (!loaded) console.debug('[guide] плеер долго грузится, но мы его не блокируем');
      }, 15000);
      $('#modal-rutube').style.display = '';
    } else {
      // у серии нет встроенного видео — только здесь показываем заглушку с поиском
      $('#modal-rutube').style.display = 'none';
      loader.classList.add('is-hidden');
      blocked.hidden = false;
      $('#player-open').textContent = `Найти «${e.title}» на RuTube ↗`;
      $('#player-open').href = 'https://rutube.ru/search/?query=' + encodeURIComponent(`Время приключений ${e.season} сезон ${e.episode} серия`);
    }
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
  }

  // ───────── go ─────────
  init();
})();
