// 화면 확인용 (선택): 로컬 서버 화면을 헤드리스 크롬으로 열어 사진으로 저장. 외부 접속 없음
// node test/ui-shots.mjs http://localhost:8799 /tmp/shots testadmin
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.argv[2] || 'http://localhost:8799';
const OUT = process.argv[3] || '/tmp/onestop-shots';
const TOKEN = process.argv[4] || 'testadmin';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
mkdirSync(OUT, { recursive: true });
const port = 9333;
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'shots-'))}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ver;
for (let i = 0; i < 40 && !ver; i++) { try { ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { await sleep(250); } }
const tgt = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
const ws = new WebSocket(tgt.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const wait = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const n = ++id; wait.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const evalJs = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
await send('Emulation.setDeviceMetricsOverride', { width: 420, height: 900, deviceScaleFactor: 1, mobile: true });

async function shot(name, path, setup) {
  await send('Page.navigate', { url: BASE + path });
  await sleep(1500);
  if (setup) { await evalJs(setup); await sleep(1500); }
  const h = await evalJs('document.documentElement.scrollHeight');
  await send('Emulation.setDeviceMetricsOverride', { width: 420, height: Math.min(h || 900, 6000), deviceScaleFactor: 1, mobile: true });
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, name + '.png'), Buffer.from(r.result.data, 'base64'));
  await send('Emulation.setDeviceMetricsOverride', { width: 420, height: 900, deviceScaleFactor: 1, mobile: true });
  console.log('사진', name, h);
}
await shot('0-login', '/login.html', `localStorage.setItem('onestop_token', ${JSON.stringify(TOKEN)})`);
await shot('1-office-form', '/office-form.html');
await shot('2-office-requests', '/office-requests.html');
await shot('4-office-ads', '/office-ads.html');
// 손님 화면: 내놓기·아파트, 사무소 두 곳 고른 상태
await shot('3-request', '/request.html', `(async () => {
  [...document.querySelectorAll('#kindSeg button')].find((b) => b.textContent === '내놓기').click();
  await new Promise((r) => setTimeout(r, 800));
  const boxes = [...document.querySelectorAll('#offices input')].slice(0, 2); boxes.forEach((c) => { c.checked = true; c.onchange(); });
})()`);
ws.close(); chrome.kill();
