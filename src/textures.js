// src/textures.js
// Процедурная генерация PBR-текстур (Canvas 2D + value-noise со smooth-интерполяцией).
// Поддерживается подмена карт внешними URL (TextureLoader) — см. applyExternalWood().
import * as THREE from 'three';

// ---------- детерминированный value-noise (аналог Simplex для наших задач) ----------
function makeNoise(seed = 1337) {
  const perm = new Uint8Array(512);
  let s = seed >>> 0;
  const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = (rand() * (i + 1)) | 0; [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const fade = (t) => t * t * (3 - 2 * t);
  const grad = (h, x, y) => ((h & 1) ? -x : x) + ((h & 2) ? -y : y);
  return function noise2(x, y) {
    const X = Math.floor(x) & 255, Y = Math.floor(y) & 255;
    x -= Math.floor(x); y -= Math.floor(y);
    const u = fade(x), v = fade(y);
    const a = perm[X] + Y, b = perm[X + 1] + Y;
    const lerp = (t, g1, g2) => g1 + t * (g2 - g1);
    return lerp(v,
      lerp(u, grad(perm[a], x, y), grad(perm[b], x - 1, y)),
      lerp(u, grad(perm[a + 1], x, y - 1), grad(perm[b + 1], x - 1, y - 1)));
  };
}
const noise = makeNoise(90210);
function fbm(x, y, oct = 4) {
  let v = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) { v += a * noise(x * f, y * f); a *= 0.5; f *= 2.03; }
  return v;
}

function canvasTexture(size, painter, { repeat = [1, 1], srgb = true } = {}) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  painter(ctx, size);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.anisotropy = 4;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------- дерево: доски с волокнами, сучками и смоляными полосами ----------
export function makeWoodTexture({ base = [104, 74, 44], dark = [58, 39, 22], planks = 6, size = 512, vertical = false } = {}) {
  return canvasTexture(size, (ctx, S) => {
    const img = ctx.createImageData(S, S);
    const d = img.data;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const u = vertical ? y : x, v = vertical ? x : y;
        const plankIdx = Math.floor(v / (S / planks));
        const plankSeed = plankIdx * 17.31;
        const grain = fbm(u * 0.012 + plankSeed, v * 0.11 + plankSeed, 4);
        const streak = Math.sin((u * 0.05) + fbm(u * 0.02, v * 0.02 + plankSeed, 3) * 6.0) * 0.5 + 0.5;
        let t = 0.52 + grain * 0.55 + streak * 0.16;
        // сучки
        const knot = fbm(u * 0.05 + plankSeed * 2.7, v * 0.05, 3);
        if (knot > 0.42) t -= (knot - 0.42) * 2.2;
        // швы между досками
        const seam = Math.abs((v % (S / planks)) - 0) < 2 || Math.abs((v % (S / planks)) - (S / planks)) < 2;
        if (seam) t *= 0.35;
        t = Math.max(0.08, Math.min(1.1, t));
        const i = (y * S + x) * 4;
        d[i]     = Math.min(255, dark[0] + (base[0] - dark[0]) * t + 14 * streak);
        d[i + 1] = Math.min(255, dark[1] + (base[1] - dark[1]) * t + 9 * streak);
        d[i + 2] = Math.min(255, dark[2] + (base[2] - dark[2]) * t + 4 * streak);
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });
}

// ---------- палуба: светлые просмоленные доски с конопаткой ----------
export function makeDeckTexture() {
  return canvasTexture(512, (ctx, S) => {
    const img = ctx.createImageData(S, S);
    const d = img.data;
    const planks = 10;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const pi = Math.floor(y / (S / planks));
        const seed = pi * 23.7;
        const grain = fbm(x * 0.02 + seed, y * 0.16 + seed, 4);
        let t = 0.62 + grain * 0.4 + Math.sin(x * 0.045 + seed) * 0.05;
        const seamY = (y % (S / planks)) < 2.2;
        const butt = ((x + pi * 61) % 170) < 2.2;
        if (seamY || butt) t *= 0.32;
        t = Math.max(0.1, Math.min(1.05, t));
        const i = (y * S + x) * 4;
        d[i] = 92 + 118 * t; d[i + 1] = 66 + 92 * t; d[i + 2] = 40 + 58 * t; d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, { repeat: [4, 2] });
}

// ---------- парусина: полотняное переплетение + швы полотнищ ----------
export function makeSailTexture({ tint = [232, 222, 198] } = {}) {
  return canvasTexture(256, (ctx, S) => {
    const img = ctx.createImageData(S, S);
    const d = img.data;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const weave = (Math.sin(x * 1.9) * Math.sin(y * 1.9)) * 0.06;
        const dirt = fbm(x * 0.02, y * 0.02, 4) * 0.14;
        const seam = (x % 42) < 1.6 ? -0.18 : 0;
        let t = 0.9 + weave - Math.max(0, dirt) + seam;
        t = Math.max(0.55, Math.min(1.05, t));
        const i = (y * S + x) * 4;
        d[i] = tint[0] * t; d[i + 1] = tint[1] * t; d[i + 2] = tint[2] * t; d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, { repeat: [2, 2] });
}

// ---------- флаги наций XVII века ----------
export const FLAGS = {
  pirates: 'Пиратский (Весёлый Роджер)',
  england: 'Англия',
  spain: 'Испания',
  france: 'Франция',
  netherlands: 'Голландия',
  merchant: 'Торговый'
};

export function makeFlagTexture(kind = 'pirates') {
  return canvasTexture(256, (ctx, S) => {
    const W = S, H = S;
    const fill = (c) => { ctx.fillStyle = c; ctx.fillRect(0, 0, W, H); };
    switch (kind) {
      case 'england': {
        fill('#f4f1e8');
        ctx.fillStyle = '#c8102e';
        ctx.fillRect(W * 0.42, 0, W * 0.16, H);
        ctx.fillRect(0, H * 0.42, W, H * 0.16);
        break;
      }
      case 'spain': {
        fill('#c60b1e');
        ctx.fillStyle = '#ffc400';
        ctx.fillRect(0, H * 0.25, W, H * 0.5);
        ctx.fillStyle = '#8b1a1a';
        ctx.fillRect(W * 0.2, H * 0.36, W * 0.12, H * 0.28);
        break;
      }
      case 'france': {
        fill('#f4f1e8');
        ctx.fillStyle = '#23398f';
        ctx.beginPath(); ctx.arc(W / 2, H / 2, H * 0.2, 0, 7); ctx.fill();
        ctx.fillStyle = '#e8c987';
        for (let i = 0; i < 8; i++) {
          const a = i / 8 * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(W / 2 + Math.cos(a) * H * 0.28, H / 2 + Math.sin(a) * H * 0.28, H * 0.035, 0, 7);
          ctx.fill();
        }
        break;
      }
      case 'netherlands': {
        ctx.fillStyle = '#ae1c28'; ctx.fillRect(0, 0, W, H / 3);
        ctx.fillStyle = '#f4f1e8'; ctx.fillRect(0, H / 3, W, H / 3);
        ctx.fillStyle = '#21468b'; ctx.fillRect(0, 2 * H / 3, W, H / 3);
        break;
      }
      case 'merchant': {
        fill('#e8e2cf');
        ctx.fillStyle = '#3c6e47';
        ctx.fillRect(0, H * 0.4, W, H * 0.2);
        ctx.fillStyle = '#8a6d3b';
        ctx.beginPath(); ctx.arc(W * 0.5, H * 0.5, H * 0.09, 0, 7); ctx.fill();
        break;
      }
      case 'pirates':
      default: {
        fill('#101010');
        ctx.fillStyle = '#e8e2cf';
        // череп
        ctx.beginPath(); ctx.arc(W * 0.5, H * 0.4, H * 0.16, 0, 7); ctx.fill();
        ctx.fillRect(W * 0.44, H * 0.5, W * 0.12, H * 0.08);
        ctx.fillStyle = '#101010';
        ctx.beginPath(); ctx.arc(W * 0.44, H * 0.38, H * 0.045, 0, 7); ctx.fill();
        ctx.beginPath(); ctx.arc(W * 0.56, H * 0.38, H * 0.045, 0, 7); ctx.fill();
        ctx.fillRect(W * 0.485, H * 0.44, W * 0.03, H * 0.05);
        // скрещенные кости
        ctx.strokeStyle = '#e8e2cf'; ctx.lineWidth = H * 0.045; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(W * 0.26, H * 0.66); ctx.lineTo(W * 0.74, H * 0.8); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(W * 0.74, H * 0.66); ctx.lineTo(W * 0.26, H * 0.8); ctx.stroke();
        break;
      }
    }
    // потертость ткани
    ctx.globalAlpha = 0.12;
    for (let i = 0; i < 900; i++) {
      const x = Math.random() * W, y = Math.random() * H;
      ctx.fillStyle = Math.random() > 0.5 ? '#000' : '#fff';
      ctx.fillRect(x, y, 2, 1);
    }
    ctx.globalAlpha = 1;
  });
}

// ---------- спрайты эффектов ----------
export function makeSoftCircleTexture({ inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)', size = 128 } = {}) {
  return canvasTexture(size, (ctx, S) => {
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, inner);
    g.addColorStop(0.55, inner.replace(/[\d.]+\)$/, '0.45)'));
    g.addColorStop(1, outer);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
  }, { srgb: false });
}

export function makeSmokeTexture() {
  return canvasTexture(128, (ctx, S) => {
    const img = ctx.createImageData(S, S);
    const d = img.data;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const dx = x - S / 2, dy = y - S / 2;
        const r = Math.sqrt(dx * dx + dy * dy) / (S / 2);
        const n = fbm(x * 0.06, y * 0.06, 4) * 0.5 + 0.5;
        const a = Math.max(0, 1 - r) * (0.5 + n * 0.6);
        const i = (y * S + x) * 4;
        d[i] = d[i + 1] = d[i + 2] = 235;
        d[i + 3] = Math.min(255, a * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }, { srgb: false });
}

// ---------- подмена текстуры дерева внешним файлом ----------
export function applyExternalWood(url, materials) {
  return new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(url, (tex) => {
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      for (const m of materials) { m.map = tex; m.needsUpdate = true; }
      resolve(tex);
    }, undefined, reject);
  });
}
