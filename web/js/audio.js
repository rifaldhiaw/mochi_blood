// baked audio playback: WAV sfx with pan/gain, five looping ambience beds and a soft music loop
import { SFX, SFX_BY_CODE, AMBIENCE, AUDIO_BITS, SCENE_BITS } from '../protocol.generated.js';

const MUSIC_FILE = 'assets/ambience/music.wav';
const BED_URL = (name) => `assets/ambience/${name}.wav`;

export function createAudio() {
  let ctx = null;
  let master = null;
  let sfxBus = null;
  let ambBus = null;
  let musicBus = null;
  let musicSrc = null;
  let musicGain = null;
  const buffers = new Map();
  const loading = new Map();
  const beds = new Map();
  let mix = { master: true, ambience: true, sfx: true, music: true, ambVol: 1, sfxVol: 1, musicVol: 0.7 };
  let scene = { biome: 0, period: 1, night: false, watch: false };
  let warmUrls = [];

  function loadBuffer(url) {
    if (buffers.has(url)) return Promise.resolve(buffers.get(url));
    if (loading.has(url)) return loading.get(url);
    const p = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((data) => ctx.decodeAudioData(data))
      .then((buf) => {
        buffers.set(url, buf);
        return buf;
      })
      .catch(() => null);
    loading.set(url, p);
    return p;
  }

  function setupBed(url, key) {
    return loadBuffer(url).then((buf) => {
      if (!buf || !ctx) return;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain);
      gain.connect(ambBus);
      src.start(0);
      beds.set(key, { src, gain });
      applyMix();
    });
  }

  function ensure() {
    if (ctx) {
      if (ctx.state === 'suspended' && audible()) ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      ctx = new AC();
    } catch (_) {
      ctx = null;
      return;
    }
    master = ctx.createGain();
    master.connect(ctx.destination);
    sfxBus = ctx.createGain();
    sfxBus.connect(master);
    ambBus = ctx.createGain();
    ambBus.connect(master);
    musicBus = ctx.createGain();
    musicBus.connect(master);
    for (const name of AMBIENCE) {
      warmUrls.push(BED_URL(name));
      setupBed(BED_URL(name), name);
    }
    loadBuffer(MUSIC_FILE).then((buf) => {
      if (!buf || !ctx) return;
      musicSrc = ctx.createBufferSource();
      musicSrc.buffer = buf;
      musicSrc.loop = true;
      musicGain = ctx.createGain();
      musicGain.gain.value = 0;
      musicSrc.connect(musicGain);
      musicGain.connect(musicBus);
      musicSrc.start(0);
      applyMix();
    });
    for (const name of Object.keys(SFX)) {
      const info = SFX[name];
      warmUrls.push(info.file);
      loadBuffer(info.file);
    }
    applyMix();
    notifyWarm();
  }

  function notifyWarm() {
    if (navigator.serviceWorker && navigator.serviceWorker.controller && warmUrls.length) {
      navigator.serviceWorker.controller.postMessage({ type: 'WARM', urls: warmUrls });
      warmUrls = [];
    }
  }

  function audible() {
    return mix.master && ((mix.sfx && mix.sfxVol > 0) || (mix.ambience && mix.ambVol > 0) || (mix.music && mix.musicVol > 0));
  }

  function applyMix() {
    if (!ctx) return;
    const t = ctx.currentTime;
    master.gain.setTargetAtTime(mix.master ? 0.8 : 0, t, 0.05);
    sfxBus.gain.setTargetAtTime(mix.sfx ? mix.sfxVol : 0, t, 0.05);
    ambBus.gain.setTargetAtTime(mix.ambience ? mix.ambVol * 0.55 : 0, t, 0.08);
    musicBus.gain.setTargetAtTime(mix.music ? mix.musicVol * 0.5 : 0, t, 0.2);
    if (musicGain) musicGain.gain.setTargetAtTime(1, t, 0.2);
    const cur = AMBIENCE[scene.biome] || 'city';
    const periodTone = scene.night ? 0.8 : scene.period === 1 ? 1.0 : 0.92;
    for (const [name, bed] of beds) {
      const target = name === cur ? periodTone : 0;
      bed.gain.gain.setTargetAtTime(target, t, 0.6);
    }
  }

  function setMix(bits) {
    mix = {
      master: (bits & AUDIO_BITS.master) !== 0,
      ambience: (bits & AUDIO_BITS.ambience) !== 0,
      sfx: (bits & AUDIO_BITS.sfx) !== 0,
      music: (bits & AUDIO_BITS.music) !== 0,
      ambVol: ((bits >>> AUDIO_BITS.ambienceVolShift) & 255) / 255,
      sfxVol: ((bits >>> AUDIO_BITS.sfxVolShift) & 255) / 255,
      musicVol: ((bits >>> AUDIO_BITS.musicVolShift) & 255) / 255,
    };
    applyMix();
  }

  function setScene(bits) {
    const next = {
      biome: bits & SCENE_BITS.biomeMask,
      period: (bits >>> SCENE_BITS.periodShift) & SCENE_BITS.periodMask,
      night: (bits & SCENE_BITS.night) !== 0,
      watch: (bits & SCENE_BITS.watch) !== 0,
    };
    if (next.biome !== scene.biome || next.period !== scene.period || next.night !== scene.night) {
      scene = next;
      applyMix();
    }
  }

  function playSfx(code, pan, gain) {
    if (!ctx || !audible()) return;
    const name = SFX_BY_CODE[code];
    if (!name) return;
    const info = SFX[name];
    if (!info) return;
    loadBuffer(info.file).then((buf) => {
      if (!buf || !ctx || ctx.state === 'suspended') return;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      g.gain.value = Math.max(0, Math.min(2, (info.gainPct / 100) * gain));
      if (ctx.createStereoPanner) {
        const p = ctx.createStereoPanner();
        p.pan.value = Math.max(-1, Math.min(1, pan));
        src.connect(g);
        g.connect(p);
        p.connect(sfxBus);
      } else {
        src.connect(g);
        g.connect(sfxBus);
      }
      src.start();
    });
  }

  function decodeEvents(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = Math.floor(bytes.byteLength / 12);
    for (let i = 0; i < n; i++) {
      const o = i * 12;
      const code = dv.getUint16(o, true);
      const pan = dv.getFloat32(o + 4, true);
      const gain = dv.getFloat32(o + 8, true);
      playSfx(code, pan, gain);
    }
  }

  return { ensure, setMix, setScene, decodeEvents, notifyWarm };
}
