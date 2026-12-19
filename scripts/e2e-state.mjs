/**
 * Проверка «места остановки и состояния» через CDP (headless Edge/Chrome).
 * Прогресс создаётся так же, как в реальности: плеер RuTube шлёт postMessage
 *   {"type":"player:currentTime","data":{"videoId":"…","time":201.4,"currentTime":201.4,"duration":720,"playerId":"video_frame"}}
 * (реальное воспроизведение + автозапись проверяется отдельно в scripts/e2e-autosave.mjs).
 *
 * Что проверяем:
 *  - клик по кнопке «▶ Смотреть» в списке открывает БОЛЬШОЕ окно плеера;
 *  - клик по затемнению (за границей окна) НЕ закрывает, крестик — закрывает;
 *  - события плеера сохраняют место остановки в localStorage (atg:times:v1) и в atg:last:v1;
 *  - рекламный шум (чужой duration) и «0» в начале не откатывают прогресс;
 *  - после перезагрузки страницы плашка «Вы остановились на…» и кнопки «Продолжить»
 *    ведут на ту же серию с тем же моментом (в URL плеера t=<секунды>);
 *  - «С начала» убирает t, «Продолжить с места остановки» возвращает t.
 *
 * Требует static-сервер (serve.mjs) и браузер с --remote-debugging-port=9333.
 *   node scripts/e2e-state.mjs [url] [cdp]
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
  let id = 0; const pending = new Map();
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
  await send('Page.navigate', { url: URL_ + '/' }); await sleep(2500);
  await evalJs('localStorage.clear()');
  await send('Page.reload'); await sleep(2500);

  const R = {};

  // 1) Клик по кнопке «▶ Смотреть» третьей серии в списке → большое окно
  await evalJs('window.scrollTo(0, document.querySelectorAll(".card")[2].getBoundingClientRect().top + window.scrollY - 120);');
  await sleep(400);
  const btn = await evalJs(`(() => { const c = document.querySelectorAll('.card')[2]; const g = c.querySelector('.thumb__play'); const r = g.getBoundingClientRect(); return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: btn.x, y: btn.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: btn.x, y: btn.y, button: 'left', clickCount: 1 });
  await sleep(2000);
  R.modalOpenFromList = await evalJs('document.querySelector("#player-modal").open');
  R.modalTitle = await evalJs('document.querySelector("#modal-title").textContent');
  R.hasManualTimecodeField = await evalJs('!!document.querySelector("#timecode-input")');
  await shot('atg-state-modal.png');

  // 2) Клик по затемнению НЕ закрывает
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 40, y: 40, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 40, y: 40, button: 'left', clickCount: 1 });
  await sleep(400);
  R.stillOpenAfterBackdropClick = await evalJs('document.querySelector("#player-modal").open');

  // 3) «Плеер прислал позицию» — как в реальном RuTube. Время показываем «как в плеере» —
  //    округляем ВНИЗ: 201.4 c → 201 (03:21), не 03:22; 305.9 → 305 (05:05).
  //    В headless после полной загрузки RuTube-фрейма наши postMessage из родителя не доходят
  //    как ev.source===iframe.contentWindow, поэтому продублируем событие синтетически
  //    — создаём MessageEvent с source=iframe.contentWindow:
  const videoId = await evalJs('document.querySelector("#player-frame").src.split("/embed/")[1].split("/")[0]');
  R.videoId = videoId;
  const post = (type, data) => evalJs(`(() => { const f = document.querySelector('#player-frame'); try { const ev = new MessageEvent('message', { data: ${JSON.stringify({ type, data })}, origin: 'https://rutube.ru', source: f.contentWindow }); window.dispatchEvent(ev); } catch (e) { return 'ERR ' + e.message; } return true; })()`);
  await post('player:currentTime', { videoId, time: 201.4, currentTime: 201.4, duration: 720, playerId: 'video_frame' });
  await sleep(400);
  R.storedAfter201 = await evalJs('localStorage.getItem("atg:times:v1")');

  // 3а) рекламный шум: adError (преролл, duration 30) + currentTime рекламы (duration 30) — не должны откатить
  await post('player:adError', { currentTime: 0.13, duration: 30, aformat: 'preroll2', videoId });
  await post('player:currentTime', { videoId: 'ad', time: 0.2, currentTime: 0.2, duration: 30, playerId: 'video_frame' });
  await sleep(300);
  R.storedAfterAdJunk = await evalJs('localStorage.getItem("atg:times:v1")');
  // после рекламы пришло «правильное» событие основного видео (duration = серия) — можно писать дальше
  await post('player:currentTime', { videoId, time: 305.9, currentTime: 305.9, duration: 720, playerId: 'video_frame' });
  await sleep(400);
  R.storedAfter305 = await evalJs('localStorage.getItem("atg:times:v1")');
  R.lastAfter305 = await evalJs('localStorage.getItem("atg:last:v1")');
  R.badgeAfter305 = await evalJs('document.querySelector("#modal-tc-badge").textContent');
  R.badgeHiddenAfter305 = await evalJs('document.querySelector("#modal-tc-badge").hidden');
  R.modalLabelAfter305 = await evalJs('document.querySelector("#modal-timecode").textContent');

  // 4) закрываем крестиком
  await evalJs('document.querySelector("#modal-close").click()');
  await sleep(700);
  R.closedByCross = await evalJs('!document.querySelector("#player-modal").open');
  R.bannerVisible = await evalJs('!document.querySelector("#resume-banner").hidden');
  R.bannerTitle = await evalJs('document.querySelector("#resume-title").textContent');
  R.bannerMeta = await evalJs('document.querySelector("#resume-meta").textContent');
  R.bannerContinueText = await evalJs('document.querySelector("#resume-continue").textContent');
  R.cardBadge = await evalJs('document.querySelector(".card[data-key=\\"1-3\\"] .thumb__tc")?.textContent');
  await evalJs('window.scrollTo(0, document.querySelector("#resume-banner").getBoundingClientRect().top + window.scrollY - 100);');
  await sleep(300);
  await shot('atg-state-banner.png');

  // 5) перезагружаем страницу — состояние восстанавливается из localStorage
  await send('Page.reload');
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
  R.afterReloadHeroStart = await evalJs('document.querySelector("#hero-start").textContent');

  // 6) «Продолжить» в плашке → та же серия, t=305
  await evalJs('document.querySelector("#resume-continue").click()');
  await sleep(1800);
  R.reopenTitle = await evalJs('document.querySelector("#modal-title").textContent');
  R.reopenSrc = await evalJs('document.querySelector("#player-frame").src');
  R.reopenTimecodeLabel = await evalJs('document.querySelector("#modal-timecode").textContent');
  await shot('atg-state-reopen.png');

  // 7) «С начала»: t убирается, сохранённое место остаётся, появляется «Продолжить с места остановки»
  await evalJs('document.querySelector("#modal-from-start").click()');
  await sleep(1000);
  R.srcFromStart = await evalJs('document.querySelector("#player-frame").src');
  R.timesAfterFromStart = await evalJs('localStorage.getItem("atg:times:v1")');
  R.continueTimeBtnVisible = await evalJs('!document.querySelector("#modal-continue-time").hidden');
  R.continueTimeBtnText = await evalJs('document.querySelector("#modal-continue-time").textContent');
  await evalJs('document.querySelector("#modal-continue-time").click()');
  await sleep(1000);
  R.srcAfterContinueBtn = await evalJs('document.querySelector("#player-frame").src');
  await evalJs('document.querySelector("#modal-close").click()');
  await sleep(600);

  // 8) «Продолжить» в топбаре → та же серия с t=305
  R.topbarContinueText = await evalJs('document.querySelector("#btn-continue").textContent');
  await evalJs('document.querySelector("#btn-continue").click()');
  await sleep(1500);
  R.topbarContinueSrc = await evalJs('document.querySelector("#player-frame").src');
  R.topbarContinueTitle = await evalJs('document.querySelector("#modal-title").textContent');
  await evalJs('document.querySelector("#modal-close").click()');
  await sleep(400);
  R.btnHiddenAfterTopbar = await evalJs('document.querySelector("#btn-continue").hidden');

  // 9) герой-кнопка
  await evalJs('document.querySelector("#hero-start").click()');
  await sleep(1500);
  R.heroSrc = await evalJs('document.querySelector("#player-frame").src');
  await evalJs('document.querySelector("#modal-close").click()');
  await sleep(300);

  console.log(JSON.stringify(R, null, 1));
  ws.close();
  process.exit(0);
}
main().catch((e) => { console.error('ERR', e); process.exit(1); });
