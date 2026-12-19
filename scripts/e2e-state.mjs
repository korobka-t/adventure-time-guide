/**
 * Проверка «таймкодов и состояния» через CDP (headless Edge/Chrome):
 *  - клик по серии из списка открывает БОЛЬШОЕ окно плеера (не маленькое в карточке);
 *  - клик по затемнению (за границей окна) НЕ закрывает, крестик — закрывает;
 *  - после закрытия сохраняются: последняя открытая серия и таймкод (localStorage);
 *  - после перезагрузки страницы плашка «Вы остановились на…» и кнопка «Продолжить» ведут
 *    на ту же серию с тем же таймкодом (в URL плеера t=<секунды>, RuTube его поддерживает);
 *  - «Продолжить» в топбаре и кнопка в hero тоже ведут на сохранённую серию с таймкодом.
 * Требует static-сервер (serve.mjs) и браузер с --remote-debugging-port=9333.
 *   node scripts/e2e-state.mjs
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
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'eval');
    return r.result?.result?.value;
  };
  const shot = async (name) => { const s = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(os.tmpdir(), name), Buffer.from(s.result.data, 'base64')); };

  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: URL_ + '/' });
  await sleep(2500);
  await evalJs('localStorage.clear()');
  await send('Page.reload');
  await sleep(2500);

  const R = {};

  // 1) Клик по кнопке «Смотреть» третьей серии в списке → должно открыться большое окно (модалка)
  await evalJs('window.scrollTo(0, document.querySelectorAll(".card")[2].getBoundingClientRect().top + window.scrollY - 120);');
  await sleep(400);
  const gatePos = await evalJs(`(() => { const c = document.querySelectorAll('.card')[2]; const g = c.querySelector('.thumb__play'); const r = g.getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: gatePos.x, y: gatePos.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: gatePos.x, y: gatePos.y, button: 'left', clickCount: 1 });
  await sleep(2500);
  R.modalOpenFromList = await evalJs('document.querySelector("#player-modal").open');
  R.modalTitle = await evalJs('document.querySelector("#modal-title").textContent');
  R.inCardPlayingFalse = await evalJs('!document.querySelectorAll(".card")[2].classList.contains("is-playing")');
  R.playerSrcOnOpen = await evalJs('document.querySelector("#player-frame").src');
  await shot('atg-state-modal.png');

  // 2) Клик за границами окна (по затемнению) НЕ закрывает
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 40, y: 40, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 40, y: 40, button: 'left', clickCount: 1 });
  await sleep(500);
  R.stillOpenAfterBackdropClick = await evalJs('document.querySelector("#player-modal").open');

  // 3) вводим таймкод 03:21 и сохраняем
  await evalJs(`(() => { const i = document.querySelector('#timecode-input'); i.value = '03:21'; i.form.dispatchEvent(new Event('submit', {bubbles:true, cancelable:true})); return true; })()`);
  await sleep(1500);
  R.srcAfterTimecode = await evalJs('document.querySelector("#player-frame").src');
  R.storageAfterSave = await evalJs('localStorage.getItem("atg:times:v1")');
  R.lastAfterSave = await evalJs('localStorage.getItem("atg:last:v1")');

  // 4) клик по крестику закрывает
  await evalJs('document.querySelector("#modal-close").click()');
  await sleep(700);
  R.closedByCross = await evalJs('!document.querySelector("#player-modal").open');
  R.bannerVisible = await evalJs('!document.querySelector("#resume-banner").hidden');
  R.bannerTitle = await evalJs('document.querySelector("#resume-title").textContent');
  R.bannerMeta = await evalJs('document.querySelector("#resume-meta").textContent');
  R.bannerContinueText = await evalJs('document.querySelector("#resume-continue").textContent');
  await evalJs('window.scrollTo(0, document.querySelector("#resume-banner").getBoundingClientRect().top + window.scrollY - 100);');
  await sleep(300);
  await shot('atg-state-banner.png');

  // 5) перезагружаем страницу — состояние должно восстановиться из localStorage
  await send('Page.reload');
  // на GitHub Pages после reload данные приходят чуть позже — ждём, пока появится плашка
  for (let i = 0; i < 40; i++) {
    const ready = await evalJs('(() => { const b = document.querySelector("#resume-banner"); return !!b && !b.hidden; })()');
    if (ready) break;
    await sleep(300);
  }
  await sleep(500);
  R.afterReloadBannerVisible = await evalJs('!document.querySelector("#resume-banner").hidden');
  R.afterReloadBannerTitle = await evalJs('document.querySelector("#resume-title").textContent');
  R.afterReloadBannerMeta = await evalJs('document.querySelector("#resume-meta").textContent');
  R.afterReloadContinueText = await evalJs('document.querySelector("#resume-continue").textContent');
  R.afterReloadTopbarContinue = await evalJs('document.querySelector("#btn-continue").textContent');
  R.afterReloadTopbarTitle = await evalJs('document.querySelector("#btn-continue").title');
  R.afterReloadHeroStart = await evalJs('document.querySelector("#hero-start").textContent');

  // 6) «Продолжить» в плашке → та же серия, t=201
  await evalJs('document.querySelector("#resume-continue").click()');
  await sleep(1800);
  R.reopenTitle = await evalJs('document.querySelector("#modal-title").textContent');
  R.reopenSrc = await evalJs('document.querySelector("#player-frame").src');
  R.reopenTimecodeLabel = await evalJs('document.querySelector("#modal-timecode").textContent');
  await shot('atg-state-reopen.png');

  // 7) «С начала» в шапке плеера: убираем t из URL, но сохранённый таймкод остаётся,
  //    и появляется кнопка «Продолжить с 03:21»
  await evalJs('document.querySelector("#modal-from-start").click()');
  await sleep(1000);
  R.srcFromStart = await evalJs('document.querySelector("#player-frame").src');
  R.timesAfterFromStart = await evalJs('localStorage.getItem("atg:times:v1")');
  R.continueTimeBtnVisible = await evalJs('!document.querySelector("#modal-continue-time").hidden');
  R.continueTimeBtnText = await evalJs('document.querySelector("#modal-continue-time").textContent');
  // нажимаем кнопку «Продолжить с 03:21» — плеер возвращается на t=201
  await evalJs('document.querySelector("#modal-continue-time").click()');
  await sleep(1000);
  R.srcAfterContinueBtn = await evalJs('document.querySelector("#player-frame").src');
  await evalJs('document.querySelector("#modal-close").click()');
  await sleep(600);

  // 8) «Продолжить» в топбаре → та же серия с сохранённым таймкодом t=201
  R.topbarContinueText = await evalJs('document.querySelector("#btn-continue").textContent');
  await evalJs('document.querySelector("#btn-continue").click()');
  await sleep(1500);
  R.topbarContinueSrc = await evalJs('document.querySelector("#player-frame").src');
  R.topbarContinueTitle = await evalJs('document.querySelector("#modal-title").textContent');
  await evalJs('document.querySelector("#modal-close").click()');
  await sleep(400);
  R.lastAfterTopbar = await evalJs('localStorage.getItem("atg:last:v1")');
  R.timesAfterTopbar = await evalJs('localStorage.getItem("atg:times:v1")');
  R.btnHiddenAfterTopbar = await evalJs('document.querySelector("#btn-continue").hidden');

  // 9) сохраняем таймкод 05:10 для той же серии и проверяем тексты/ссылку «Продолжить»
  await evalJs('document.querySelector("#btn-continue").click()');
  await sleep(1200);
  R.open9Title = await evalJs('document.querySelector("#modal-title").textContent');
  R.open9Src = await evalJs('document.querySelector("#player-frame").src');
  R.tcInputExists = await evalJs('!!document.querySelector("#timecode-input")');
  R.tcSubmit = await evalJs(`(() => { const i = document.querySelector('#timecode-input'); i.value = '05:10'; const e = new Event('submit', {bubbles:true, cancelable:true}); i.form.dispatchEvent(e); return { prevented: e.defaultPrevented, src: document.querySelector('#player-frame').src, times: localStorage.getItem('atg:times:v1') }; })()`);
  await sleep(1200);
  R.afterSave9 = { src: await evalJs('document.querySelector("#player-frame").src'), times: await evalJs('localStorage.getItem("atg:times:v1")'), last: await evalJs('localStorage.getItem("atg:last:v1")') };
  await evalJs('document.querySelector("#modal-close").click()');
  await sleep(500);
  R.heroTextAfterSave = await evalJs('document.querySelector("#hero-start").textContent');
  R.topbarTextAfterSave = await evalJs('document.querySelector("#btn-continue").textContent');
  R.bannerMetaAfterSave = await evalJs('document.querySelector("#resume-meta").textContent');

  // 10) hero-кнопка «Продолжить с 05:10 · …» → та же серия с t=310
  await evalJs('document.querySelector("#hero-start").click()');
  await sleep(1500);
  R.heroSrc = await evalJs('document.querySelector("#player-frame").src');
  R.heroTitle = await evalJs('document.querySelector("#modal-title").textContent');
  await evalJs('document.querySelector("#modal-close").click()');
  await sleep(300);

  console.log(JSON.stringify(R, null, 1));
  ws.close();
  process.exit(0);
}
main().catch((e) => { console.error('ERR', e); process.exit(1); });
