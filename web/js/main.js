// boot + frame loop: loads game.wasm, wires input/audio/profile/renderer, runs the fixed-step frame exchange
import * as protocol from '../protocol.generated.js';
import { createRenderer } from './renderer.js';
import { createInput } from './input.js';
import { createAudio } from './audio.js';
import { createStorage } from './storage.js';
import { setupPwa } from './pwa.js';

const { LOGICAL, ABI, INPUT } = protocol;
const W = LOGICAL.W;
const H = LOGICAL.H;
const MIN_VIEW_W = 360;
const MAX_VIEW_W = W;

const canvas = document.getElementById('game');
const statusEl = document.getElementById('status');

function isMobileBrowser() {
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(ua)) return true;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const noHover = window.matchMedia?.('(hover: none)').matches ?? false;
  const touchPoints = navigator.maxTouchPoints || 0;
  return (coarse || noHover) && (touchPoints > 0 || 'ontouchstart' in window);
}
const touchMode = isMobileBrowser();

let api = null;
let handle = 0n;
let outPtr = 0;
let audioPtr = 0;
let profilePtr = 0;
let lastMix = null;
let lastScene = null;
let renderer = null;
let audio = null;
let storage = null;
let perf = { fps: 60, frameMs: 0, renderMs: 0, commands: 0, bytes: 0 };

let dpr = 1;
let viewScale = 1;
let offX = 0;
let offY = 0;

function syncView() {
  if (!api || !handle) return;
  const vx = -offX / viewScale;
  const vy = -offY / viewScale;
  const vw = window.innerWidth / viewScale;
  const vh = window.innerHeight / viewScale;
  api.set_view(handle, vx, vy, vw, vh, touchMode ? 1 : 0);
}

function resize() {
  const cw = window.innerWidth;
  const ch = window.innerHeight;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  let scale = Math.max(cw / W, ch / H);
  const coverW = cw / scale;
  if (coverW < MIN_VIEW_W) scale = cw / MIN_VIEW_W;
  else if (coverW > MAX_VIEW_W) scale = cw / MAX_VIEW_W;
  viewScale = scale;
  offX = (cw - W * viewScale) / 2;
  offY = ch - H * viewScale;
  if (renderer) {
    renderer.setView({ dpr, scale: viewScale, offX, offY, pixelW: Math.max(1, Math.round(cw * dpr)), pixelH: Math.max(1, Math.round(ch * dpr)) });
    canvas.style.width = `${cw}px`;
    canvas.style.height = `${ch}px`;
  }
  syncView();
}

function toLogical(clientX, clientY) {
  return [(clientX - offX) / viewScale, (clientY - offY) / viewScale];
}

function pushInput(kind, a, b, x, y) {
  if (api && handle) api.push_input(handle, kind, a, b, x, y);
}

async function boot() {
  renderer = createRenderer(canvas);
  resize();
  window.addEventListener('resize', resize);

  const response = await fetch('game.wasm');
  if (!response.ok) throw new Error(`game.wasm: HTTP ${response.status}`);
  const bytes = await response.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const e = instance.exports;
  if (typeof e.__wasm_call_ctors === 'function') e.__wasm_call_ctors();
  api = e;
  handle = e.open_game(W, H);

  const outCap = ABI.DRAW_CAP + 4096;
  outPtr = e.blood_alloc(outCap, 16) >>> 0;
  audioPtr = e.blood_alloc(ABI.AUDIO_CAP, 16) >>> 0;
  profilePtr = e.blood_alloc(ABI.PROFILE_CAP, 16) >>> 0;
  if (!outPtr || !audioPtr || !profilePtr) throw new Error('Blood allocation failed');

  storage = createStorage({ e, handle, profilePtr, profileCap: ABI.PROFILE_CAP });
  window.mochiProfile = { save: () => storage.save(), clear: () => storage.clear() };
  window.mochiPerf = perf;
  storage.load();

  audio = createAudio();
  const resumeAudio = () => audio.ensure();
  window.addEventListener('pointerdown', resumeAudio, { capture: true });
  window.addEventListener('keydown', resumeAudio, { capture: true });

  const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  if (motionQuery) {
    const applyMotion = () => pushInput(INPUT.setMotion, motionQuery.matches ? 1 : 0, 0, 0, 0);
    applyMotion();
    if (motionQuery.addEventListener) motionQuery.addEventListener('change', applyMotion);
  }
  function pushLocalTime() {
    const d = new Date();
    const minutes = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
    pushInput(INPUT.setLocalTime, 0, 0, minutes / 1440, 0);
  }
  pushLocalTime();

  const input = createInput({ canvas, getLogical: toLogical, send: pushInput, protocol });
  syncView();
  statusEl.classList.add('hidden');

  setInterval(() => storage.save(), 4000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) storage.save(); });
  window.addEventListener('pagehide', () => storage.save());
  window.addEventListener('beforeunload', () => storage.save());

  let last = performance.now();
  let localClock = 0;
  let fpsAcc = 0, fpsFrames = 0;
  function tick(now) {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    input.pollGamepads();
    localClock -= dt;
    if (localClock <= 0) {
      localClock = 1;
      pushLocalTime();
    }
    const t0 = performance.now();
    const n = api.frame(handle, dt, outPtr, outCap) >>> 0;
    const t1 = performance.now();
    let cmds = 0;
    if (n > 0) cmds = renderer.draw(new Uint8Array(api.memory.buffer, outPtr, n));
    const t2 = performance.now();
    perf.frameMs = perf.frameMs * 0.9 + (t1 - t0) * 0.1;
    perf.renderMs = perf.renderMs * 0.9 + (t2 - t1) * 0.1;
    perf.bytes = n;
    perf.commands = cmds;
    fpsAcc += dt;
    fpsFrames++;
    if (fpsAcc >= 0.5) {
      perf.fps = Math.round(fpsFrames / fpsAcc);
      fpsAcc = 0;
      fpsFrames = 0;
    }
    const mix = api.audio_state(handle) >>> 0;
    if (mix !== lastMix) {
      lastMix = mix;
      audio.setMix(mix);
    }
    const scene = api.audio_scene(handle) >>> 0;
    if (scene !== lastScene) {
      lastScene = scene;
      audio.setScene(scene);
    }
    const an = api.take_audio(handle, audioPtr, ABI.AUDIO_CAP) >>> 0;
    if (an > 0) audio.decodeEvents(new Uint8Array(api.memory.buffer, audioPtr, an));
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

setupPwa();

boot().catch((err) => {
  console.error(err);
  statusEl.classList.remove('hidden');
  statusEl.classList.add('error');
  statusEl.textContent = `Could not start: ${err?.message ?? err}`;
});
