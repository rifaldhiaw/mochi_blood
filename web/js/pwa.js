// PWA: service worker registration, offline asset warming and the update banner handshake
const updateEl = document.getElementById('update');
const SHELL_URLS = ['index.html', 'js/main.js', 'game.wasm', 'protocol.generated.js'];
let swRegistration = null;
let reloadingForUpdate = false;
let shellSig = null;
let shellCheckBusy = false;

export const pwaUpdate = { available: false, apply: () => applyUpdate() };
window.pwaUpdate = pwaUpdate;

function offerUpdate() {
  if (pwaUpdate.available) return;
  pwaUpdate.available = true;
  if (updateEl) updateEl.classList.add('show');
  window.dispatchEvent(new CustomEvent('pwa:update-available'));
}

async function applyUpdate() {
  try {
    if (swRegistration && swRegistration.waiting) {
      swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 2500);
        navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(timer); resolve(); }, { once: true });
      });
    }
  } catch (_) {
    /* fall through to reload */
  }
  reloadingForUpdate = true;
  location.reload();
}

async function fingerprint(url) {
  try {
    const res = await fetch(`${url}?check=${Date.now()}`, { method: 'HEAD', cache: 'no-store' });
    if (!res.ok) return `${url}:${res.status}`;
    return `${url}:${res.headers.get('etag') || ''}:${res.headers.get('last-modified') || ''}:${res.headers.get('content-length') || ''}`;
  } catch (_) {
    return `${url}:offline`;
  }
}

async function shellSignature() {
  const parts = [];
  for (const url of SHELL_URLS) parts.push(await fingerprint(url));
  return parts.join('|');
}

async function checkShellUpdate() {
  if (shellCheckBusy) return;
  shellCheckBusy = true;
  try {
    const sig = await shellSignature();
    if (shellSig === null) shellSig = sig;
    else if (sig !== shellSig && !sig.includes(':offline')) offerUpdate();
  } finally {
    shellCheckBusy = false;
  }
}

export function setupPwa() {
  if (!('serviceWorker' in navigator)) return;
  shellSignature().then((sig) => { shellSig = sig; }).catch(() => {});
  (async () => {
    try {
      const reg = await navigator.serviceWorker.register('sw.js');
      swRegistration = reg;
      if (reg.waiting && navigator.serviceWorker.controller) offerUpdate();
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) offerUpdate();
        });
      });
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloadingForUpdate) location.reload();
      });
      if (updateEl) updateEl.addEventListener('click', applyUpdate);
      const check = () => {
        if (!navigator.onLine) return;
        reg.update().catch(() => {});
        checkShellUpdate();
      };
      document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
      window.addEventListener('online', check);
      setInterval(check, 5 * 60 * 1000);
    } catch (err) {
      console.warn('[pwa] service worker registration failed:', err);
    }
  })();
}
