// Minimal CDP driver: launch headless chrome, navigate, evaluate, screenshot.
// usage: bun tools/cdp.mjs <url> [out.png] [js-to-eval]
const BIN = '/home/peek/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux-arm64/chrome-headless-shell';
const port = 9333;
const url = process.argv[2] || 'http://127.0.0.1:8123/index.html';
const out = process.argv[3] || '/tmp/cdp.png';
const js = process.argv[4] || '';

const proc = Bun.spawn([
  BIN, '--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle',
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--remote-debugging-port=' + port, '--window-size=1600,1100', '--hide-scrollbars',
  'about:blank',
], { stdout: 'ignore', stderr: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let wsUrl = null;
for (let i = 0; i < 60; i++) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`);
    wsUrl = (await r.json()).webSocketDebuggerUrl;
    break;
  } catch { await sleep(200); }
}
if (!wsUrl) { console.error('chrome did not start'); process.exit(1); }

const browser = new WebSocket(wsUrl);
await new Promise((res) => { browser.onopen = res; });

let id = 0;
const pending = new Map();
const events = [];
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const msgId = ++id;
  pending.set(msgId, { resolve, reject });
  browser.send(JSON.stringify({ id: msgId, method, params, sessionId }));
});
browser.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) p.reject(new Error(JSON.stringify(m.error)));
    else p.resolve(m.result);
  } else if (m.method) {
    events.push(m);
  }
};

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });

const logs = [];
browser.onmessage = ((prev) => (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Runtime.consoleAPICalled') {
    logs.push(m.params.type + ': ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  }
  if (m.method === 'Runtime.exceptionThrown') {
    logs.push('EXCEPTION: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  }
  if (m.method === 'Log.entryAdded') {
    logs.push('LOG ' + m.params.entry.level + ': ' + m.params.entry.text);
  }
  return prev(ev);
})(browser.onmessage);

await send('Runtime.enable', {}, sessionId);
await send('Log.enable', {}, sessionId);
await send('Page.enable', {}, sessionId);
const W = Number(process.env.W || 1600);
const H = Number(process.env.H || 1000);
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false }, sessionId);
await send('Page.navigate', { url }, sessionId);

await sleep(Number(process.env.WAIT || 9000));

const evalJs = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
  if (r.exceptionDetails) return 'ERR ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};

if (js) {
  const res = await evalJs(js);
  console.log('EVAL:', typeof res === 'string' ? res : JSON.stringify(res));
}

const shot = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
await Bun.write(out, Buffer.from(shot.data, 'base64'));
console.log('shot', out);
if (logs.length) console.log('LOGS:\n' + logs.join('\n'));
proc.kill();
process.exit(0);
