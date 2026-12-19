/**
 * E2E-проверка UI через CDP (headless Edge/Chrome).
 * Требует запущенный static-сервер и браузер с --remote-debugging-port=9333.
 *   node scripts/e2e-check.mjs [url=http://127.0.0.1:5173] [cdp=http://127.0.0.1:9333]
 * Делает скриншоты в %TEMP%/atg-e2e*.png и печатает результаты проверок.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const URL_ = process.argv[2] || 'http://127.0.0.1:5173';
const CDP = process.argv[3] || 'http://127.0.0.1:9333';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const t = await (await fetch(CDP + '/json/new?' + encodeURIComponent('about:blank'), { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  const logs = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return; }
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type !== 'warning' && msg.params.type !== 'info') logs.push('[console.' + msg.params.type + '] ' + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    if (msg.method === 'Runtime.exceptionThrown') logs.push('[exception] ' + (msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text));
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'eval error');
    return r.result?.result?.value;
  };
  const shot = async (name, clip) => {
    const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
    const file = path.join(os.tmpdir(), name);
    fs.writeFileSync(file, Buffer.from(s.result.data, 'base64'));
    return file;
  };

  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: URL_ + '/' });
  await sleep(2500);

  const results = {};
  results.title = await evalJs('document.title');
  results.cards = await evalJs('document.querySelectorAll(".card").length');
  results.resultsCount = await evalJs('document.querySelector("#results-count")?.textContent');
  results.firstCard = await evalJs('(() => { const c = document.querySelector(".card"); return c ? { key: c.dataset.key, title: c.querySelector(".card__title")?.textContent.trim().slice(0,80), why: c.querySelector(".card__why")?.textContent.trim().slice(0,90) } : null })()');
  results.framesWithSrc = await evalJs('document.querySelectorAll(".thumb__frame[src]").length');
  await shot('atg-e2e-hero.png');

  // прокрутим к сетке
  await evalJs('document.querySelector(".toolbar").scrollIntoView({block:"start"}); window.scrollBy(0,-8);');
  await sleep(2500);
  const gridShot = await shot('atg-e2e-grid.png');
  results.gridShot = gridShot;

  // поиск
  await evalJs('document.querySelector("#search-box").value = "лумп"; document.querySelector("#search-box").dispatchEvent(new Event("input", {bubbles:true}));');
  await sleep(500);
  results.searchCount = await evalJs('document.querySelectorAll(".card").length');
  results.searchFirst = await evalJs('document.querySelector(".card .card__title")?.textContent.trim().slice(0,60)');
  results.searchS1E5 = await evalJs('document.querySelector("#search-box").value = "s1e5"; document.querySelector("#search-box").dispatchEvent(new Event("input", {bubbles:true})); new Promise(r => setTimeout(() => r([...document.querySelectorAll(".card .card__title")].map(x => x.textContent.trim().slice(0,40))), 400))');
  results.searchSeasonPhrase = await evalJs('document.querySelector("#search-box").value = "сезон 3 серия 10"; document.querySelector("#search-box").dispatchEvent(new Event("input", {bubbles:true})); new Promise(r => setTimeout(() => r([...document.querySelectorAll(".card .card__title")].map(x => x.textContent.trim().slice(0,40))), 400))');

  await evalJs('document.querySelector("#search-box").value = ""; document.querySelector("#search-box").dispatchEvent(new Event("input", {bubbles:true}));');
  await sleep(400);
  results.afterClear = await evalJs('document.querySelectorAll(".card").length');

  // сезон 7
  await evalJs('document.querySelector(".season-chip[data-season=\\"7\\"]").click();');
  await sleep(400);
  results.season7 = await evalJs('document.querySelectorAll(".card").length');

  // отметить первую просмотренной
  await evalJs('document.querySelector(".season-chip[data-season=\\"all\\"]").click();');
  await sleep(400);
  await evalJs('document.querySelector(".card .card__check").click();');
  await sleep(500);
  results.doneAfterCheck = await evalJs('document.querySelector("#done-count")?.textContent');
  results.watchedCards = await evalJs('document.querySelectorAll(".card.is-watched").length');

  // 1) клик по превью → видео стартует ПРЯМО В КАРТОЧКЕ (без модалки)
  //    Настоящий плеер RuTube здесь реальный (cross-origin), поэтому проверяем:
  //    класс is-playing, исчезновение наших перехватчиков, src с autoplay=1 и кто сверху.
  async function mouseClick(x, y) {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    await sleep(500);
  }
  await evalJs('window.scrollTo(0, document.querySelector(".card").getBoundingClientRect().top + window.scrollY - 90);');
  await sleep(500);
  const gatePos = await evalJs(`(() => { const g = document.querySelector('.card .thumb__gate'); const r = g.getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; })()`);
  await mouseClick(gatePos.x, gatePos.y);
  await sleep(700);
  results.inCardPlaying = await evalJs('document.querySelector(".card").classList.contains("is-playing")');
  results.inCardGateRemoved = await evalJs('!document.querySelector(".card .thumb__gate")');
  results.inCardOverlayRemoved = await evalJs('!document.querySelector(".card .thumb__overlay")');
  results.inCardAutoplayUrl = await evalJs('(() => { const s = document.querySelector(".card .thumb__frame").src; return s.slice(0,60) + " → " + (/autoplay=1/.test(s) ? "autoplay=1" : "NO AUTOPLAY"); })()');
  results.modalStillClosed = await evalJs('!document.querySelector("#player-modal").open');
  // что лежит ПОВЕРХ плеера после клика: должен быть только iframe (наши слои удалены)
  results.elementsOnTopOfIframe = await evalJs(`(() => {
    const f = document.querySelector('.card .thumb__frame');
    const r = f.getBoundingClientRect();
    return document.elementsFromPoint(r.left + r.width/2, r.top + r.height/2).slice(0,3).map(el => el.tagName + '.' + (el.className||'').toString().slice(0,40));
  })()`);
  await shot('atg-e2e-playing.png');
  await sleep(6000);
  await shot('atg-e2e-playing2.png');

  // 2) большая кнопка «в большом плеере» → модалка; в ней НЕ должно быть заглушки «откройте RuTube»
  // Открываем плеер так же, как пользователь: нажатие на кнопку ⤢ во второй карточке.
  // (Клик через CDP по документу с iframe сдвигает фокус во фрейм, поэтому жмём напрямую кнопку.)
  await evalJs('document.querySelectorAll(".card")[1].querySelector(".thumb__overlay").click();');
  await sleep(3200);
  results.modalOpen = await evalJs('document.querySelector("#player-modal").open');
  results.modalTitle = await evalJs('document.querySelector("#modal-title")?.textContent');
  results.playerSrc = await evalJs('document.querySelector("#player-frame")?.src?.slice(0,70)');
  results.blockedHidden = await evalJs('document.querySelector("#player-blocked").hidden');
  await shot('atg-e2e-modal.png');
  // проверим, что заглушка не появляется и через 16 секунд (раньше таймер 12с её показывал)
  await sleep(16000);
  results.blockedAfter16s = await evalJs('document.querySelector("#player-blocked").hidden');
  results.loaderHiddenAfter16s = await evalJs('document.querySelector("#player-loader").classList.contains("is-hidden")');
  await evalJs('document.querySelector("#modal-watch").click();');
  await sleep(300);
  await evalJs('document.querySelector("#modal-close").click();');
  await sleep(500);
  results.modalClosed = await evalJs('!document.querySelector("#player-modal").open');
  results.doneAfterUncheck = await evalJs('document.querySelector("#done-count")?.textContent');

  // мобильный вид
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await sleep(600);
  await evalJs('window.scrollTo(0, 0);');
  await sleep(600);
  await shot('atg-e2e-mobile.png');
  results.mobileCards = await evalJs('document.querySelectorAll(".card").length');
  results.hasHorizontalOverflow = await evalJs('document.documentElement.scrollWidth > window.innerWidth + 2');

  results.logs = logs.slice(0, 10);
  console.log(JSON.stringify(results, null, 1));
  ws.close();
}
main().catch((e) => { console.error('E2E ERR', e); process.exitCode = 1; });
