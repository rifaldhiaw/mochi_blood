// profile persistence: stores the JSON profile string to localStorage; imports the legacy float array once
import { PROFILE } from '../protocol.generated.js';

export function createStorage({ e, handle, profilePtr, profileCap }) {
  const dec = new TextDecoder();
  const enc = new TextEncoder();

  function load() {
    try {
      let text = localStorage.getItem(PROFILE.KEY);
      if (!text) {
        const legacy = localStorage.getItem(PROFILE.LEGACY_KEY);
        if (legacy) {
          const bits = JSON.parse(legacy);
          if (Array.isArray(bits) && bits.length >= 62) {
            text = JSON.stringify({ version: 0, legacy: bits });
          }
        }
      }
      if (!text) return false;
      const bytes = enc.encode(text);
      if (bytes.length > profileCap) return false;
      new Uint8Array(e.memory.buffer, profilePtr, bytes.length).set(bytes);
      return (e.profile_load(handle, profilePtr, bytes.length) | 0) !== 0;
    } catch (_) {
      return false;
    }
  }

  function save() {
    try {
      const n = e.profile_save(handle, profilePtr, profileCap) >>> 0;
      if (!n) return;
      const text = dec.decode(new Uint8Array(e.memory.buffer, profilePtr, n));
      localStorage.setItem(PROFILE.KEY, text);
    } catch (_) {
      /* storage unavailable: keep playing */
    }
  }

  function clear() {
    try {
      localStorage.removeItem(PROFILE.KEY);
    } catch (_) {
      /* nothing to clear */
    }
  }

  return { load, save, clear };
}
