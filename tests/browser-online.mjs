// Online play end to end: two separate Chrome profiles (two "devices") meet
// through the real public relays, play a shot each with real mouse flicks,
// and must agree on the board. Needs internet access, so it is not part of CI.
// Run: npm run test:browser:online
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function freePort() {
  const server = createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}
const directory = await mkdtemp(join(tmpdir(), 'crokinole-online-'));
const port = await freePort();
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { stdio: 'ignore' });
const app = `http://127.0.0.1:${port}/`;
const browsers = [], sockets = [];

// One headless Chrome per device, each with its own profile and identity.
async function device(name) {
  const debugPort = await freePort();
  const browser = spawn(process.env.CHROME_BIN || 'google-chrome', ['--headless', '--no-sandbox', '--disable-gpu', '--enable-unsafe-swiftshader', '--window-size=1200,900', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${directory}/${name}`, 'about:blank'], { stdio: 'ignore' });
  browsers.push(browser);
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()).find(p => p.type === 'page'); } catch {}
    if (!page) await sleep(100);
  }
  assert.ok(page, `${name}: Chrome opened`);
  const socket = new WebSocket(page.webSocketDebuggerUrl); sockets.push(socket);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let requestId = 0; const pending = new Map();
  socket.onmessage = ({ data }) => { const message = JSON.parse(data); if (pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); } };
  async function call(method, params = {}) {
    const id = ++requestId;
    const response = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${name}: timed out: ${method}`)); }, 20000);
      pending.set(id, message => { clearTimeout(timer); resolve(message); });
      socket.send(JSON.stringify({ id, method, params }));
    });
    if (response.error) throw new Error(`${name}: ${response.error.message}`);
    return response.result;
  }
  async function evaluate(expression) {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(`${name}: ${result.exceptionDetails.text}: ${result.exceptionDetails.exception?.description}`);
    return result.result.value;
  }
  async function until(expression, seconds = 10) {
    for (let i = 0; i < seconds * 10; i++) { try { if (await evaluate(expression)) return; } catch { /* Navigation may replace the context. */ } await sleep(100); }
    throw new Error(`${name}: condition not met: ${expression}\nstatus: ${await evaluate('document.getElementById("online-status")?.textContent + " | " + document.getElementById("turn-banner").textContent').catch(() => '?')}`);
  }
  await call('Page.enable');
  // Quiet, tutorial already seen, no shot clock.
  await call('Page.addScriptToEvaluateOnNewDocument', { source: `if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded','1'); localStorage.setItem('crokinole-tutorial','1'); localStorage.setItem('crokinole-clock','0'); localStorage.setItem('crokinole-table',JSON.stringify({view:'seated',zoom:1.2,zoomChosen:true,muted:true,activeDiscHighlight:false})); }` });
  async function open(url) {
    await evaluate('window.__oldDocument=true').catch(() => {});
    await call('Page.navigate', { url });
    await until('!window.__oldDocument && !!document.getElementById("online-status")');
  }
  const kept = () => evaluate('JSON.parse(localStorage.getItem("crokinole-online-match"))');
  return { name, call, evaluate, until, open, kept };
}

// A real flick from this device's own seat, projected through an independent
// copy of the production scene (as browser-spin.mjs does).
async function flick(d, seat) {
  await d.evaluate(`(async () => {
    const { createScene } = await import('/src/render/scene.ts');
    const rect = document.getElementById('board-canvas').getBoundingClientRect();
    const canvas = document.createElement('canvas');
    Object.assign(canvas.style,{position:'fixed',left:rect.x+'px',top:rect.y+'px',width:rect.width+'px',height:rect.height+'px',visibility:'hidden',pointerEvents:'none'});
    document.body.append(canvas);
    const sceneSource = await (await fetch('/src/render/scene.ts')).text();
    const THREE = await import(sceneSource.match(/from ["']([^"']*three[^"']*)["']/)[1]);
    const lookAt = THREE.Object3D.prototype.lookAt;
    THREE.Object3D.prototype.lookAt = function(...args) { if (this.isPerspectiveCamera) window.__camera = this; return lookAt.apply(this,args); };
    try { window.__calibration = createScene(canvas); } finally { THREE.Object3D.prototype.lookAt = lookAt; }
    window.__three = THREE; window.__discHeight = (await import('/src/sim/constants.ts')).DISC.height;
    window.__calibration.setTilt(62 * Math.PI / 180); window.__calibration.setZoom(1.2);
    window.__calibration.setYawTarget(${seat} * Math.PI); window.__calibrationCanvas = canvas;
  })()`);
  await d.until('!window.__calibration.isViewMoving() && !document.getElementById("camera-toggle").disabled');
  await sleep(1000);
  // The staged disc sits on this seat's shooting line; flick straight inward through it.
  const disc = await d.evaluate(`(() => { const s = JSON.parse(localStorage.getItem('crokinole-online-match')).match; return s.discs.find(x => x.id === s.stagedId); })()`);
  const radius = Math.hypot(disc.x, disc.y), ux = disc.x / radius, uy = disc.y / radius;
  const points = [12.8, 12.3, 11.7, 11.1, 10.5].map(r => ({ x: ux * r, y: uy * r }));
  const screen = await d.evaluate(`(() => {
    const r = window.__calibrationCanvas.getBoundingClientRect(), THREE = window.__three;
    window.__calibration.snapView();
    const out = ${JSON.stringify([...points, { x: disc.x, y: disc.y }, { x: ux * 11.9, y: uy * 11.9 }])}.map(t => {
      const ndc = new THREE.Vector3(t.x, window.__discHeight, t.y).project(window.__camera);
      return { x: r.x + (ndc.x + 1) * r.width / 2, y: r.y + (1 - ndc.y) * r.height / 2 };
    });
    window.__calibration.dispose(); window.__calibrationCanvas.remove();
    return out;
  })()`);
  const [at, inward] = screen.splice(-2);
  const timeScale = Math.hypot(inward.x - at.x, inward.y - at.y) / 0.1 / 30;
  const timestamp = Date.now() / 1000; let elapsed = 0;
  const inputs = [d.call('Input.dispatchMouseEvent', { type: 'mousePressed', timestamp, ...screen[0], button: 'left', buttons: 1, clickCount: 1 })];
  for (const p of screen.slice(1)) {
    const delay = 20 * timeScale; await sleep(delay); elapsed += delay;
    inputs.push(d.call('Input.dispatchMouseEvent', { type: 'mouseMoved', timestamp: timestamp + elapsed / 1000, ...p, button: 'left', buttons: 1 }));
  }
  inputs.push(d.call('Input.dispatchMouseEvent', { type: 'mouseReleased', timestamp: timestamp + (elapsed + 5) / 1000, ...screen.at(-1), button: 'left', buttons: 0, clickCount: 1 }));
  await Promise.all(inputs);
}
const board = match => match.discs.map(d => ({ id: d.id, owner: d.owner, state: d.state, x: d.x, y: d.y }));
const phaseOf = 'JSON.parse(localStorage.getItem("crokinole-online-match") ?? "null")?.match?.phase';

try {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(app)).ok) break; } catch {} await sleep(100); }
  const host = await device('host'), guest = await device('guest');
  await host.open(app);
  await host.evaluate('document.getElementById("online-create").click()');
  await host.until('location.hash.startsWith("#table=") && document.getElementById("online-status").textContent.includes("Online")');
  const link = await host.evaluate('document.getElementById("online-link").value');
  assert.match(link, /#table=[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  console.log('Host opened', link.split('#')[1]);

  await guest.open(link.replace(/^https?:\/\/[^/]+\//, app));
  const started = Date.now();
  await host.until('document.getElementById("online-status").textContent.includes("2 at the table")', 60);
  await guest.until('document.getElementById("online-status").textContent.includes("Waiting for the host")', 60);
  console.log(`Devices met through the relays in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  assert.equal(await guest.evaluate('document.getElementById("new-game").disabled'), true, 'Only the host starts games');
  assert.equal(await guest.evaluate('document.querySelector(".practice-entry").hidden'), true, 'No practice at an online table');

  await host.evaluate('document.getElementById("new-game").click()');
  await host.until(`document.getElementById("turn-banner").textContent.includes("Your turn · Red")`);
  await guest.until(`document.getElementById("turn-banner").textContent.includes("Red's turn")`);
  assert.match(await guest.evaluate('document.querySelector("[data-score-card=\\"1\\"] .name").textContent'), /you/);
  console.log('Game started: host plays Red, guest plays Blue');
  if (process.env.SCREENSHOT_DIR) {
    const capture = async (d, file) => writeFile(join(process.env.SCREENSHOT_DIR, file), Buffer.from((await d.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await host.evaluate('document.getElementById("settings").showModal()'); await sleep(400);
    await capture(host, 'online-host-settings.png');
    await host.evaluate('document.getElementById("settings").close()');
    await guest.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(1200);
    await capture(guest, 'online-guest-phone.png');
    await guest.evaluate('document.getElementById("settings").showModal()'); await sleep(400);
    await capture(guest, 'online-guest-settings-phone.png');
    await guest.evaluate('document.getElementById("settings").close()');
    await guest.call('Emulation.clearDeviceMetricsOverride'); await sleep(800);
    await capture(host, 'online-host-board.png');
  }

  // A guest cannot shoot on Red's turn: its flick is ignored.
  await flick(guest, 1);
  await sleep(500);
  assert.equal(await guest.evaluate(phaseOf), 'pass', "Guest's flick on Red's turn does nothing");

  await flick(host, 0);
  await guest.until(`${phaseOf} === 'moving' || ${phaseOf} === 'review'`, 10);
  console.log('Guest saw the launch');
  await host.until(`${phaseOf} === 'review' || ${phaseOf} === 'pass'`, 20);
  await guest.until(`${phaseOf} === 'review' || ${phaseOf} === 'pass'`, 20);
  const hostAfter = await host.kept(), guestAfter = await guest.kept();
  assert.deepEqual(board(guestAfter.match), board(hostAfter.match), 'Both devices agree on the board after Red shoots');
  assert.deepEqual(guestAfter.stamp, hostAfter.stamp);
  console.log('Boards agree after Red\'s shot:', JSON.stringify(board(hostAfter.match)));

  await guest.until(`document.getElementById("turn-banner").textContent.includes("Your turn · Blue")`, 15);
  await host.until(`document.getElementById("turn-banner").textContent.includes("Blue's turn")`, 15);
  await flick(guest, 1);
  await host.until(`${phaseOf} === 'moving' || ${phaseOf} === 'review'`, 10);
  await host.until(`document.getElementById("turn-banner").textContent.includes("Your turn · Red")`, 25);
  await guest.until(`document.getElementById("turn-banner").textContent.includes("Red's turn")`, 25);
  assert.deepEqual(board((await guest.kept()).match), board((await host.kept()).match), 'Both devices agree after Blue shoots');
  assert.equal((await host.kept()).match.used.join(), '1,1');
  console.log('Boards agree after Blue\'s shot');
  // Online tables always show the live round score, worked out on each device
  // from the same synced board, so both show the same figures.
  const liveOf = `[...document.querySelectorAll('#scoreboard .score-live b')].map(b => b.textContent).join()`;
  await host.until(`${liveOf}.length > 0`, 10); await guest.until(`${liveOf}.length > 0`, 10);
  assert.equal(await guest.evaluate(liveOf), await host.evaluate(liveOf), 'Both devices show the same live round score');
  console.log('Live round score agrees:', await host.evaluate(liveOf));

  // The guest reloads: it picks the match up from its own save and reconnects.
  await guest.evaluate('window.__oldDocument=true'); await guest.call('Page.reload', { ignoreCache: true });
  await guest.until('!window.__oldDocument && !!document.getElementById("online-status")');
  await guest.until(`document.getElementById("turn-banner").textContent.includes("Red's turn")`, 10);
  await host.until('document.getElementById("online-status").textContent.includes("2 connected")', 60);
  await guest.until('document.getElementById("online-status").textContent.includes("2 connected")', 60);
  console.log('Guest reloaded and reconnected');

  // Leaving the table returns the device's own local match.
  await guest.evaluate('document.getElementById("online-leave").click()');
  await guest.until('location.hash === "" && document.getElementById("online-status").hidden', 10);
  assert.equal(await guest.evaluate('localStorage.getItem("crokinole-online-match")'), null);
  console.log('Online play: meeting, seats, turn guard, both shots in agreement, rejoin and leaving passed.');
} finally {
  for (const s of sockets) try { s.close(); } catch {}
  // Chrome keeps writing its profile until it has exited.
  await Promise.all(browsers.map(b => new Promise(resolve => { if (b.exitCode !== null) resolve(); else { b.once('exit', resolve); b.kill(); } })));
  server.kill();
  await rm(directory, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
