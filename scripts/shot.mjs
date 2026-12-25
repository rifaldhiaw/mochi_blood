#!/usr/bin/env node
// Headless Chrome CDP screenshot + in-page timing (window.mochiPerf).
// Usage: node scripts/shot.mjs <out.png> [url] [key:KeyV] [tap:x,y] [wait:ms] ...
// Start the server first: python3 -m http.server 4173 --directory web
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const [, , shotPath, ...rest] = process.argv;
if (!shotPath) {
  console.error('usage: node scripts/shot.mjs out.png [url] [key:Code] [tap:x,y] [click:x,y] [wait:ms]');
  process.exit(2);
}
const url = rest[0] && (rest[0].startsWith('http') || rest[0].startsWith('file')) ? rest.shift() : 'http://127.0.0.1:4173/';
const steps = rest;
const chromePath = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = Number(process.env.CDP_PORT || 9333);
const chrome = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${port}`,
  `--window-size=${process.env.WIN || '1100,760'}`, '--user-data-dir=/tmp/mochi-cdp-prof', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 50; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = list.find((t) => t.type === 'page');
    if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
  } catch (_) { /* not up yet */ }
  await sleep(200);
}
if (!wsUrl) { console.error('chrome did not start'); chrome.kill(); process.exit(1); }
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
const send = (method, params = {}) => new Promise((r) => {
  const myId = ++id;
  pending.set(myId, r);
  ws.send(JSON.stringify({ id: myId, method, params }));
});

await send('Page.enable');
await send('Runtime.enable');
if (process.env.TOUCH) {
  await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
}
await send('Page.navigate', { url });
await sleep(2500);
for (const step of steps) {
  if (step.startsWith('key:')) {
    const code = step.slice(4);
    await send('Runtime.evaluate', { expression: `window.dispatchEvent(new KeyboardEvent('keydown',{code:'${code}'})); window.dispatchEvent(new KeyboardEvent('keyup',{code:'${code}'}));` });
    await sleep(400);
  } else if (step.startsWith('tap:') || step.startsWith('click:')) {
    const [x, y] = step.slice(step.indexOf(':') + 1).split(',').map(Number);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    }
    await sleep(step.startsWith('click:') ? 700 : 120);
  } else if (step.startsWith('hold:')) {
    const [code, ms] = step.slice(5).split(',');
    await send('Runtime.evaluate', { expression: `window.dispatchEvent(new KeyboardEvent('keydown',{code:'${code}'}));` });
    await sleep(Number(ms));
    await send('Runtime.evaluate', { expression: `window.dispatchEvent(new KeyboardEvent('keyup',{code:'${code}'}));` });
    await sleep(200);
  } else if (step.startsWith('joy:')) {
    const [x, y, dx, dy] = step.slice(4).split(',').map(Number);
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx, y: y + dy }] });
    await sleep(400);
  } else if (step.startsWith('wait:')) {
    await sleep(Number(step.slice(5)));
  }
}
await sleep(400);
const perfRes = await send('Runtime.evaluate', { expression: 'JSON.stringify(window.mochiPerf || null)', returnByValue: true });
const perf = perfRes?.result?.result?.value || 'null';
const errRes = await send('Runtime.evaluate', { expression: 'window.__lastError || null', returnByValue: true });
const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(shotPath, Buffer.from(shot.result.data, 'base64'));
console.log(JSON.stringify({ shot: shotPath, perf: JSON.parse(perf), lastError: errRes?.result?.result?.value || null }));
chrome.kill();
process.exit(0);
