/**
 * E2E: автозапись места остановки из РЕАЛЬНОГО RuTube-плеера (headless Edge/Chrome, CDP).
 *
 * Сценарий:
 *  1) открыть серию из списка (большое окно);
 *  2) кликнуть Play внутри iframe RuTube и дать видео поиграть (запускаем браузер с
 *     --autoplay-policy=no-user-gesture-required, иначе headless не стартует воспроизведение);
 *  3) убедиться, что в localStorage появился ненулевой прогресс (atg:times:v1) и бейдж
 *     «⏱ … место остановки сохраняется», а плашка в шапке говорит «Вы остановились на …»;
 *  4) закрыть окно крестиком → плашка «Вы остановились на …» над списком с кнопкой «Продолжить с …»;
 *  5) reload → нажать «Продолжить» → src плеера содержит t=<секунды> (возобновление с места остановки);
 *  6) вручную (postMessage-моком) проверить защиту от рекламных откатов: событие adError с чужим
 *     duration не должно обнулить прогресс.
 *
 * Запуск: сервер npm start (5173), Edge headless с --remote-debugging-port=9333
 * и --autoplay-policy=no-user-gesture-required; node scripts/e2e-autosave.mjs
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

  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: URL_ + '/' }); await sleep(2500);
  await evalJs('localStorage.clear()'); await send('Page.reload'); await sleep(2500);

  const R = {};

  // 1) открываем ПЕРВУЮ серию из списка (большое окно, autoplay=1)
  await evalJs('document.querySelectorAll(".card")[0].querySelector(".thumb__play").click()');
  await sleep(3500);
  R.opened = await evalJs('document.querySelector("#modal-title").textContent');
  R.srcWithAutoplay = await evalJs('document.querySelector("#player-frame").src.includes("autoplay=1")');
  // замечание: при запуске с GitHub Pages RuTube может показать «Видео недоступно по решению
  // правообладателя / VPN» (зависит от сети/прокси) — тогда прогресс не появится, и тест это увидит. Ждём до 25с, есть ли воспроизведение:
  let playing = false;
  for (let i = 0; i < 25; i++) { await sleep(1000); const t = await evalJs('localStorage.getItem("atg:times:v1") || "{}"'); if (t !== '{}') { playing = true; break; } }
  R.progressAutoStarted = playing;

  // 2) обеспечим видимость плеера и кликнем по его центру (кнопка play, если автоплей не сработал)
  await evalJs('document.querySelector("#player-frame").scrollIntoView({block:"center"})'); await sleep(500);
  const fr = await evalJs('(() => { const r=document.querySelector("#player-frame").getBoundingClientRect(); return {x:Math.round(r.left+r.width/2), y:Math.round(r.top+r.height/2)}; })()');
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: fr.x, y: fr.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: fr.x, y: fr.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: fr.x, y: fr.y, button: 'left', clickCount: 1 });

  // 3) ждём, пока в localStorage появится прогресс (до 30 с: преролл + реклама могут занять время)
  let times = '{}';
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    times = await evalJs('localStorage.getItem("atg:times:v1") || "{}"');
    if (times !== '{}') break;
  }
  R.timesAfterPlay = times;
  // на всякий случай: если преролл не был пропущен, кликнем «Пропустить»/по центру еще раз и подождём
  if (times === '{}') {
    await evalJs('document.querySelector("#player-frame").scrollIntoView({block:"center"})'); await sleep(400);
    for (let k = 0; k < 4; k++) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: fr.x, y: fr.y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: fr.x, y: fr.y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: fr.x, y: fr.y, button: 'left', clickCount: 1 });
      await sleep(2500);
      times = await evalJs('localStorage.getItem("atg:times:v1") || "{}"');
      if (times !== '{}') break;
    }
    R.timesAfterPlayRetry = times;
  }
  R.badge = await evalJs('document.querySelector("#modal-tc-badge").textContent');
  R.badgeHidden = await evalJs('document.querySelector("#modal-tc-badge").hidden');
  R.modalLabel = await evalJs('document.querySelector("#modal-timecode").textContent');
  let saved = 0;
  try { const o = JSON.parse(times); saved = Object.values(o)[0] || 0; } catch {}
  R.savedSeconds = saved;

  // 4) закрываем крестиком
  await evalJs('document.querySelector("#modal-close").click()'); await sleep(800);
  R.bannerVisible = await evalJs('!document.querySelector("#resume-banner").hidden');
  R.bannerMeta = await evalJs('document.querySelector("#resume-meta").textContent');
  R.bannerContinue = await evalJs('document.querySelector("#resume-continue").textContent');
  R.lastStored = await evalJs('localStorage.getItem("atg:last:v1")');

  // 5) reload → «Продолжить» в плашке → src c t=
  await send('Page.reload'); await sleep(2500);
  R.afterReloadBanner = await evalJs('!document.querySelector("#resume-banner").hidden');
  R.afterReloadMeta = await evalJs('document.querySelector("#resume-meta").textContent');
  await evalJs('document.querySelector("#resume-continue").click()'); await sleep(1800);
  R.reopenSrc = await evalJs('document.querySelector("#player-frame").src');
  R.reopenHasT = await evalJs('/[?&]t=\\d+/.test(document.querySelector("#player-frame").src)');
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(os.tmpdir(), 'atg-autosave.png'), Buffer.from(shot.result.data, 'base64'));

  // 6) защита от рекламных откатов: имитируем adError преролла (чужой duration ~30с) — прогресс не должен сброситься
  if (!R.reopenHasT) {
    // всё равно проверим на текущем: отправим себе message от имени iframe (только для теста)
    await evalJs(`(() => { const f=document.querySelector('#player-frame'); try { f.contentWindow.postMessage({type:'player:adError',data:{currentTime:0.1,duration:30,videoId:'x'}},'*'); } catch(e){} return true; })()`);
    await sleep(300);
    R.timesAfterAdJunk = await evalJs('localStorage.getItem("atg:times:v1")');
  }

  console.log(JSON.stringify(R, null, 1));
  ws.close();
  process.exit(0);
}
main().catch((e) => { console.error('ERR', e); process.exit(1); });
