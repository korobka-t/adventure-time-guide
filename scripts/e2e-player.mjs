/**
 * Проверка поведения интерфейса вокруг плеера (headless Edge/Chrome через CDP).
 * Настоящий плеер RuTube в headless отдаёт тестовую заставку, поэтому здесь
 * в iframe карточек подставляется «мок-плеер» с такими же по смыслу кнопками
 * («Пропустить заставку» → play). Клики производятся НАСТОЯЩЕЙ мышью CDP Input
 * по координатам экрана, как это делает пользователь.
 *
 * Требует: static-сервер (serve.mjs) и браузер с --remote-debugging-port=9333.
 *   node scripts/e2e-player.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const URL_ = process.argv[2] || 'http://127.0.0.1:5173';
const CDP = process.argv[3] || 'http://127.0.0.1:9333';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MOCK_HTML = `<!doctype html><html><body style="margin:0;background:#0a0a0a;color:#fff;font:15px sans-serif;height:100vh">
<div id="holder" style="display:grid;place-items:center;height:100vh;position:relative">
  <div id="splash" style="position:absolute;inset:0;display:grid;place-items:center">
    <span>заставка</span>
    <button id="skip" style="position:absolute;right:8px;top:8px;padding:8px 10px;font-size:13px">Пропустить заставку</button>
  </div>
  <button id="play" style="padding:16px 22px;font-size:16px">▶ Проверка: клик по плееру</button>
</div>
<script>
  skip.onclick = () => { splash.remove(); };
  play.onclick = () => { play.textContent = '▶ ВОСПРОИЗВОДИТСЯ'; document.title = 'PLAYED_AFTER_SKIP'; };
</script></body></html>`;
// Важно: srcdoc вместо data:-URL — с srcdoc iframe остаётся same-origin (родительская страница
// может читать его contentDocument). Так строится и настоящий плеер RuTube? Нет: RuTube
// кросс-доменный, поэтому в реальном сайте мы НЕ читаем его DOM — здесь это лишь для теста кликов.
const MOCK_WRAP = (url) => `srcdoc="${MOCK_HTML.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`;

async function main() {
  const t = await (await fetch(CDP + '/json/new?' + encodeURIComponent('about:blank'), { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'eval');
    return r.result?.result?.value;
  };
  const mouseClick = async (x, y) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  };
  const shot = async (name) => {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(os.tmpdir(), name), Buffer.from(s.result.data, 'base64'));
  };

  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: URL_ + '/' });
  await sleep(2500);

  const R = {};

  // ── подменяем iframe первых двух карточек: srcdoc с мок-плеером ──
  R.injected = await evalJs(`(() => {
    const frames = [...document.querySelectorAll('.thumb__frame')].slice(0, 2);
    for (const f of frames) { f.setAttribute('srcdoc', ${JSON.stringify(MOCK_HTML)}); f.removeAttribute('data-src'); }
    return frames.length;
  })()`);
  await sleep(900);

  // прокрутим страницу к первой карточке
  await evalJs('window.scrollTo(0, document.querySelector(".card").getBoundingClientRect().top + window.scrollY - 90);');
  await sleep(500);

  // ── клик по «Смотреть здесь» (наша заставка) настоящей мышью ──
  const gate = await evalJs(`(() => { const c = document.querySelector('.card'); const g = c.querySelector('.thumb__gate'); const r = g.getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; })()`);
  R.gatePos = gate;
  await mouseClick(gate.x, gate.y);
  await sleep(700);

  // плеер в карточке: наш перехватчик и оверлеи исчезли, на верху iframe
  R.isPlaying = await evalJs('document.querySelector(".card").classList.contains("is-playing")');
  R.gateGone = await evalJs('!document.querySelector(".card .thumb__gate")');
  R.overlayGone = await evalJs('!document.querySelector(".card .thumb__overlay")');
  R.modalClosed = await evalJs('!document.querySelector("#player-modal").open');
  R.topElementAtCenter = await evalJs(`(() => { const f = document.querySelector('.card .thumb__frame'); const r = f.getBoundingClientRect(); return document.elementsFromPoint(r.left + r.width/2, r.top + r.height/2)[0].tagName; })()`);

  // клик по «Смотреть здесь» перезагрузил iframe (autoplay=1 → в настоящем плеере пошло видео);
  // мок вернём (srcdoc) и проверим клики по его кнопкам мышью — как в настоящем плеере.
  await evalJs(`(() => { const f = document.querySelector('.card .thumb__frame'); f.removeAttribute('src'); f.setAttribute('srcdoc', ${JSON.stringify(MOCK_HTML)}); return true; })()`);
  for (let i = 0; i < 40; i++) {
    const ready = await evalJs(`(() => { try { const f = document.querySelector('.card .thumb__frame'); const d = f.contentDocument; return !!(d && d.getElementById('skip')); } catch (e) { return false; } })()`);
    if (ready) break;
    await sleep(300);
  }
  R.mockReady = await evalJs(`(() => { const d = document.querySelector('.card .thumb__frame').contentDocument; return !!(d && d.getElementById('skip')); })()`);

  // ищем кнопку skip внутри iframe и кликаем её мышью по экранным координатам
  const skip = await evalJs(`(() => { const f = document.querySelector('.card .thumb__frame'); const fr = f.getBoundingClientRect(); const d = f.contentDocument; const b = d.getElementById('skip').getBoundingClientRect(); return { x: Math.round(fr.left + b.left + 90), y: Math.round(fr.top + b.top + 18) }; })()`);
  R.skipBtnPos = skip;
  await mouseClick(skip.x, skip.y);
  await sleep(500);
  R.skipWorked = await evalJs(`!document.querySelector('.card .thumb__frame').contentDocument.getElementById('skip')`);
  R.playBtnTextBefore = await evalJs(`document.querySelector('.card .thumb__frame').contentDocument.getElementById('play').textContent`);
  await shot('atg-player-after-skip.png');

  // кликаем по «play» внутри iframe мышью
  const play = await evalJs(`(() => { const f = document.querySelector('.card .thumb__frame'); const fr = f.getBoundingClientRect(); const b = f.contentDocument.getElementById('play').getBoundingClientRect(); return { x: Math.round(fr.left + b.left + b.width/2), y: Math.round(fr.top + b.top + b.height/2) }; })()`);
  await mouseClick(play.x, play.y);
  await sleep(500);
  R.playBtnTextAfter = await evalJs(`document.querySelector('.card .thumb__frame').contentDocument.getElementById('play').textContent`);
  R.playWorked = R.playBtnTextAfter.includes('ВОСПРОИЗВОДИТСЯ');
  await shot('atg-player-after-play.png');

  console.log(JSON.stringify(R, null, 1));
  ws.close();
  process.exit(0);
}
main().catch((e) => { console.error('ERR', e); process.exit(1); });
