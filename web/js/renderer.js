// packed draw-stream renderer for Canvas 2D: batches same-color fills, caches colors,
// gradient strips, glow sprites, cloud paths/gradients and rendered text bitmaps.
import { OP, OP_PAYLOAD, LOGICAL, ABI } from '../protocol.generated.js';

const FONT_STACK = 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", "Nunito", system-ui, sans-serif';
const WEIGHTS = [400, 500, 600, 700];
const CLOUD_PATHS = [
  [[-150, -2, -145, -6, -127, -6, -119, -7, -118, -13, -110, -16, -104, -15, -102, -30, -85, -39, -73, -35, -68, -53, -56, -57, -44, -55, -47, -67, -38, -79, -26, -79, -13, -111, 34, -104, 38, -69, 51, -69, 61, -58, 59, -43, 79, -53, 97, -38, 98, -23, 109, -25, 120, -18, 120, -11, 135, -10, 150, -7, 150, -5, 142, -3, 110, -5, 97, -2, 56, 1, -122, 1, -150, -2]],
  [[-150, -5, -144, -10, -122, -9, -114, -13, -111, -22, -106, -25, -96, -24, -95, -50, -76, -63, -60, -59, -59, -74, -48, -82, -40, -82, -22, -119, 24, -92, 16, -53, 23, -57, 30, -52, 33, -44, 47, -67, 69, -53, 72, -37, 87, -38, 99, -26, 96, -15, 108, -17, 114, -12, 116, -8, 123, -7, 149, -6, 150, -3, 118, -2, 93, -2, 64, -3, 23, 3, -93, -1, -150, -5]],
  [[-150, -4, -129, -10, -118, -11, -112, -12, -108, -26, -95, -27, -88, -24, -85, -36, -71, -43, -60, -40, -56, -60, -40, -75, -20, -70, -10, -96, 10, -104, 24, -95, 40, -92, 51, -71, 49, -57, 64, -59, 76, -49, 75, -32, 84, -42, 98, -34, 101, -22, 112, -24, 121, -18, 124, -10, 131, -8, 148, -9, 150, -5, 85, -1, -42, 4, -150, -4]],
];

// Scalloped cloud shadow and low sunlit shelf (same contours as the rain_world renderer).
const CLOUD_SHADE = [-150, 2, -92, -3, -110, -36, -74, -25, -71, -42, -54, -47, -48, -34,
  -35, -47, -30, -36, -30, -32, -29, -57, -12, -64, 0, -60,
  9, -91, 52, -78, 50, -44, 67, -45, 69, -29, 69, -23,
  77, -31, 91, -25, 92, -17, 107, -24, 136, -9, 169, 4];
const CLOUD_SHELF = [-135, -12, -110, -17, -80, -14, -61, -16, -53, -26, -42, -26, -35, -23,
  -30, -44, -1, -42, 2, -25, 7, -29, 17, -25, 17, -21,
  25, -22, 31, -19, 35, -15, 62, -12, 82, -14, 93, -12,
  58, -9, -77, -7, -135, -12];

function contourPath(points) {
  const p = new Path2D();
  p.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 6) {
    p.bezierCurveTo(points[i], points[i + 1], points[i + 2], points[i + 3], points[i + 4], points[i + 5]);
  }
  p.closePath();
  return p;
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const colors = new Map();
  const grads = new Map();
  const glows = new Map();
  const cloudGrads = new Map();
  const cloudPaths = CLOUD_PATHS.map((pts) => contourPath(pts[0]));
  const cloudShadePath = contourPath(CLOUD_SHADE);
  const cloudShelfPath = contourPath(CLOUD_SHELF);
  const shadeCssCache = new Map();

  let dpr = 1;
  let viewScale = 1;
  let offX = 0;
  let offY = 0;

  function setView(next) {
    dpr = next.dpr;
    viewScale = next.scale;
    offX = next.offX;
    offY = next.offY;
    canvas.width = next.pixelW;
    canvas.height = next.pixelH;
  }

  function colorCss(c) {
    let s = colors.get(c);
    if (s !== undefined) return s;
    if (colors.size > 1500) colors.clear();
    const a = ((c >>> 24) & 255) / 255;
    s = `rgba(${(c >>> 16) & 255},${(c >>> 8) & 255},${c & 255},${a})`;
    colors.set(c, s);
    return s;
  }

  function layeredCss(c, mul) {
    const key = c * 16 + Math.round(mul * 10);
    let s = shadeCssCache.get(key);
    if (s !== undefined) return s;
    const a = (((c >>> 24) & 255) / 255) * mul;
    s = `rgba(${(c >>> 16) & 255},${(c >>> 8) & 255},${c & 255},${a})`;
    shadeCssCache.set(key, s);
    return s;
  }

  function gradientStrip(top, bottom) {
    const key = `${top}|${bottom}`;
    let strip = grads.get(key);
    if (strip) return strip;
    if (grads.size > 256) grads.clear();
    strip = document.createElement('canvas');
    strip.width = 1;
    strip.height = 64;
    const g = strip.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 64);
    grad.addColorStop(0, colorCss(top));
    grad.addColorStop(1, colorCss(bottom));
    g.fillStyle = grad;
    g.fillRect(0, 0, 1, 64);
    grads.set(key, strip);
    return strip;
  }

  function glowSprite(color) {
    let spr = glows.get(color);
    if (spr) return spr;
    if (glows.size > 256) glows.clear();
    spr = document.createElement('canvas');
    spr.width = 64;
    spr.height = 64;
    const g = spr.getContext('2d');
    const a = ((color >>> 24) & 255) / 255;
    const rgb = `${(color >>> 16) & 255},${(color >>> 8) & 255},${color & 255}`;
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, `rgba(${rgb},${a})`);
    grad.addColorStop(0.55, `rgba(${rgb},${a * 0.4})`);
    grad.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    glows.set(color, spr);
    return spr;
  }

  function cloudGrad(light, shade) {
    const key = `${light}|${shade}`;
    let grad = cloudGrads.get(key);
    if (grad) return grad;
    if (cloudGrads.size > 64) cloudGrads.clear();
    grad = ctx.createLinearGradient(0, -100, 0, 0);
    grad.addColorStop(0, colorCss(light));
    grad.addColorStop(0.4, colorCss(light));
    grad.addColorStop(1, colorCss(shade));
    cloudGrads.set(key, grad);
    return grad;
  }

  function rrPath(x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, w, h, rad);
      return;
    }
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.arcTo(x + w, y, x + w, y + rad, rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
    ctx.lineTo(x + rad, y + h);
    ctx.arcTo(x, y + h, x, y + h - rad, rad);
    ctx.lineTo(x, y + rad);
    ctx.arcTo(x, y, x + rad, y, rad);
    ctx.closePath();
  }

  function draw(bytes) {
    const len = bytes.byteLength;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, len);
    const cv = canvas.width;
    const ch = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (len >= 28 && bytes[0] === OP.gradRect) {
      ctx.fillStyle = colorCss(dv.getUint32(20, true));
    } else {
      ctx.fillStyle = '#07050e';
    }
    ctx.fillRect(0, 0, cv, ch);
    ctx.setTransform(dpr * viewScale, 0, 0, dpr * viewScale, dpr * offX, dpr * offY);
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    let alphaMul = 1;
    ctx.globalAlpha = 1;
    const xformAlpha = [];
    const alphaStack = [];
    const clipAlpha = [];
    let pending = false;
    let curFill = -1;

    function flushFill() {
      if (pending) {
        ctx.fill();
        pending = false;
      }
    }
    function beginFill(color) {
      if (color === curFill && pending) return;
      flushFill();
      curFill = color;
      ctx.fillStyle = colorCss(color);
      ctx.beginPath();
      pending = true;
    }
    function endFill() {
      flushFill();
      curFill = -1;
    }
    function setAlpha(a) {
      if (a !== alphaMul) {
        endFill();
        alphaMul = a;
        ctx.globalAlpha = alphaMul;
      }
    }

    let o = 0;
    let count = 0;
    while (o + 4 <= len) {
      const op = bytes[o];
      const aux = bytes[o + 1];
      const plen = bytes[o + 2] | (bytes[o + 3] << 8);
      const p = o + 4;
      o = p + plen;
      if (o > len) break;
      count++;
      switch (op) {
        case OP.gradRect: {
          endFill();
          const x = dv.getFloat32(p, true), y = dv.getFloat32(p + 4, true);
          const w = dv.getFloat32(p + 8, true), h = dv.getFloat32(p + 12, true);
          const top = dv.getUint32(p + 16, true), bottom = dv.getUint32(p + 20, true);
          ctx.drawImage(gradientStrip(top, bottom), x, y, w, h);
          break;
        }
        case OP.rect: {
          beginFill(dv.getUint32(p + 16, true));
          ctx.rect(dv.getFloat32(p, true), dv.getFloat32(p + 4, true), dv.getFloat32(p + 8, true), dv.getFloat32(p + 12, true));
          break;
        }
        case OP.circle: {
          beginFill(dv.getUint32(p + 12, true));
          const r = dv.getFloat32(p + 8, true);
          ctx.moveTo(dv.getFloat32(p, true) + r, dv.getFloat32(p + 4, true));
          ctx.arc(dv.getFloat32(p, true), dv.getFloat32(p + 4, true), r, 0, Math.PI * 2);
          break;
        }
        case OP.tri: {
          beginFill(dv.getUint32(p + 24, true));
          ctx.moveTo(dv.getFloat32(p, true), dv.getFloat32(p + 4, true));
          ctx.lineTo(dv.getFloat32(p + 8, true), dv.getFloat32(p + 12, true));
          ctx.lineTo(dv.getFloat32(p + 16, true), dv.getFloat32(p + 20, true));
          ctx.closePath();
          break;
        }
        case OP.glow: {
          endFill();
          const cx = dv.getFloat32(p, true), cy = dv.getFloat32(p + 4, true), r = dv.getFloat32(p + 8, true);
          const col = dv.getUint32(p + 12, true);
          const ga = ((col >>> 24) & 255) / 255;
          if (ga > 0.002) {
            const prev = ctx.globalAlpha;
            ctx.globalAlpha = prev * ga;
            ctx.drawImage(glowSprite((col & 0xffffff) | 0xff000000), cx - r, cy - r, r * 2, r * 2);
            ctx.globalAlpha = prev;
          }
          break;
        }
        case OP.line: {
          endFill();
          const col = dv.getUint32(p + 20, true);
          ctx.strokeStyle = colorCss(col);
          ctx.lineWidth = dv.getFloat32(p + 16, true);
          ctx.beginPath();
          ctx.moveTo(dv.getFloat32(p, true), dv.getFloat32(p + 4, true));
          ctx.lineTo(dv.getFloat32(p + 8, true), dv.getFloat32(p + 12, true));
          ctx.stroke();
          break;
        }
        case OP.ellipse: {
          beginFill(dv.getUint32(p + 16, true));
          ctx.moveTo(dv.getFloat32(p, true) + dv.getFloat32(p + 8, true), dv.getFloat32(p + 4, true));
          ctx.ellipse(dv.getFloat32(p, true), dv.getFloat32(p + 4, true), dv.getFloat32(p + 8, true), dv.getFloat32(p + 12, true), 0, 0, Math.PI * 2);
          break;
        }
        case OP.quad: {
          endFill();
          ctx.strokeStyle = colorCss(dv.getUint32(p + 28, true));
          ctx.lineWidth = dv.getFloat32(p + 24, true);
          ctx.beginPath();
          ctx.moveTo(dv.getFloat32(p, true), dv.getFloat32(p + 4, true));
          ctx.quadraticCurveTo(dv.getFloat32(p + 8, true), dv.getFloat32(p + 12, true), dv.getFloat32(p + 16, true), dv.getFloat32(p + 20, true));
          ctx.stroke();
          break;
        }
        case OP.ring: {
          endFill();
          ctx.strokeStyle = colorCss(dv.getUint32(p + 16, true));
          ctx.lineWidth = dv.getFloat32(p + 12, true);
          ctx.beginPath();
          ctx.arc(dv.getFloat32(p, true), dv.getFloat32(p + 4, true), dv.getFloat32(p + 8, true), 0, Math.PI * 2);
          ctx.stroke();
          break;
        }
        case OP.arc: {
          endFill();
          ctx.strokeStyle = colorCss(dv.getUint32(p + 24, true));
          ctx.lineWidth = dv.getFloat32(p + 20, true);
          ctx.beginPath();
          ctx.arc(dv.getFloat32(p, true), dv.getFloat32(p + 4, true), dv.getFloat32(p + 8, true), dv.getFloat32(p + 12, true), dv.getFloat32(p + 16, true));
          ctx.stroke();
          break;
        }
        case OP.pushXform: {
          endFill();
          ctx.save();
          xformAlpha.push(alphaMul);
          ctx.translate(dv.getFloat32(p, true), dv.getFloat32(p + 4, true));
          ctx.rotate(dv.getFloat32(p + 8, true));
          ctx.scale(dv.getFloat32(p + 12, true), dv.getFloat32(p + 16, true));
          break;
        }
        case OP.pop: {
          endFill();
          ctx.restore();
          alphaMul = xformAlpha.length ? xformAlpha.pop() : 1;
          ctx.globalAlpha = alphaMul;
          break;
        }
        case OP.alphaPush: {
          endFill();
          alphaStack.push(alphaMul);
          const prev = alphaMul;
          alphaMul *= Math.max(0, Math.min(1, dv.getFloat32(p, true)));
          if (alphaMul !== prev) ctx.globalAlpha = alphaMul;
          break;
        }
        case OP.alphaPop: {
          endFill();
          alphaMul = alphaStack.length ? alphaStack.pop() : 1;
          ctx.globalAlpha = alphaMul;
          break;
        }
        case OP.cloud: {
          endFill();
          const x = dv.getFloat32(p, true), y = dv.getFloat32(p + 4, true);
          const w = dv.getFloat32(p + 8, true), h = dv.getFloat32(p + 12, true);
          const light = dv.getUint32(p + 16, true), shade = dv.getUint32(p + 20, true);
          const shape = Math.max(0, Math.min(2, aux));
          ctx.save();
          ctx.translate(x, y);
          ctx.scale(w / 300, h / 100);
          ctx.fillStyle = cloudGrad(light, shade);
          ctx.fill(cloudPaths[shape]);
          if (h > 32) {
            ctx.clip(cloudPaths[shape]);
            ctx.translate(shape === 1 ? -17 : 7, 0);
            ctx.fillStyle = layeredCss(shade, 0.32);
            ctx.fill(cloudShadePath);
            ctx.fillStyle = layeredCss(light, 0.65);
            ctx.fill(cloudShelfPath);
          }
          ctx.restore();
          break;
        }
        case OP.roundRect: {
          beginFill(dv.getUint32(p + 20, true));
          rrPath(dv.getFloat32(p, true), dv.getFloat32(p + 4, true), dv.getFloat32(p + 8, true), dv.getFloat32(p + 12, true), dv.getFloat32(p + 16, true));
          break;
        }
        case OP.roundStroke: {
          endFill();
          ctx.strokeStyle = colorCss(dv.getUint32(p + 24, true));
          ctx.lineWidth = dv.getFloat32(p + 20, true);
          ctx.beginPath();
          rrPath(dv.getFloat32(p, true), dv.getFloat32(p + 4, true), dv.getFloat32(p + 8, true), dv.getFloat32(p + 12, true), dv.getFloat32(p + 16, true));
          ctx.stroke();
          break;
        }
        case OP.text: {
          endFill();
          const x = dv.getFloat32(p, true), y = dv.getFloat32(p + 4, true), size = dv.getFloat32(p + 8, true);
          const color = dv.getUint32(p + 12, true);
          const weight = bytes[p + 16];
          let text = '';
          const end = Math.min(len, p + plen);
          for (let i = p + 17; i < end; i++) text += String.fromCharCode(bytes[i]);
          if (text.length) {
            ctx.font = `${WEIGHTS[Math.max(0, Math.min(3, weight))]} ${size}px ${FONT_STACK}`;
            ctx.textAlign = aux === 1 ? 'center' : aux === 2 ? 'right' : 'left';
            ctx.textBaseline = 'top';
            ctx.fillStyle = colorCss(color);
            ctx.fillText(text, x, y);
          }
          break;
        }
        case OP.clipPush: {
          endFill();
          ctx.save();
          ctx.beginPath();
          ctx.rect(dv.getFloat32(p, true), dv.getFloat32(p + 4, true), dv.getFloat32(p + 8, true), dv.getFloat32(p + 12, true));
          ctx.clip();
          clipAlpha.push(alphaMul);
          break;
        }
        case OP.clipPop: {
          endFill();
          ctx.restore();
          alphaMul = clipAlpha.length ? clipAlpha.pop() : 1;
          ctx.globalAlpha = alphaMul;
          break;
        }
        default:
          break;
      }
    }
    flushFill();
    ctx.globalAlpha = 1;
    ctx.restore();
    return count;
  }

  return { setView, draw };
}
