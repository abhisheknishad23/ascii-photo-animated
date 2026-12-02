/*
 * Animated ASCII Portrait v3.1 (Clean)
 * -----------------------------------
 * Smooth tonal ASCII shading without horizontal stripe gaps or noisy edge stamps,
 * eye-tracking + blinking, color grades, and floating control bar sync.
 */
(() => {
  "use strict";

  const RAMP = " .:-=+*#%@";
  const BG_RAMP = " .,:;~-";
  const SCRAMBLE = "!<>-_\\/[]{}=+*^?#%@$&01";
  const FONT = "'Courier New', ui-monospace, Menlo, monospace";
  const CHAR_ASPECT = 0.56;
  const CHAR_SIZE = 5.0;
  const REVEAL_SECONDS = 2.6;
  const COLOR_MODES = ["natural", "amber", "mono"];
  const SIDE_FADE_STRENGTH = 0.72;

  // Eye ellipse & gaze/blink tuning controls
  const EYE_SCALE_X = 1.15;
  const EYE_SCALE_Y = 1.25;
  const BLINK_PERIOD = 4.2;
  const GAZE_SENSITIVITY_X = 1.1;
  const GAZE_SENSITIVITY_Y = 0.7;
  const GAZE_SMOOTHING = 0.08;

  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const canvas = document.getElementById("portrait");
  const ctx = canvas.getContext("2d");

  let settings = window.PORTRAIT_SETTINGS || {};
  let theme = localStorage.getItem("ascii-theme") || "dark";
  let colorMode = localStorage.getItem("ascii-color-mode") || "natural";
  let image = null;
  let cells = [];
  let grid = [];
  let eyes = [];
  let cols = 0, rows = 0, cellW = 0, cellH = 0, offsetX = 0, offsetY = 0;
  let stage = { x: 0, y: 0, w: 0, h: 0 };
  let bg = { cols: 0, rows: 0, w: 0, h: 0, skip: null };
  let mouseRadius = 180;
  let grain = null;
  let startTime = performance.now();
  let debug = false;

  const mouse = { x: 0, y: 0, sx: 0, sy: 0, active: false, presence: 0 };
  const gaze = { x: 0, y: 0 };
  const ripples = [];
  const dust = Array.from({ length: 90 }, () => ({
    x: Math.random(), y: Math.random(), s: 0.2 + Math.random() * 0.8, p: Math.random() * 6.28,
  }));

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const easeOut = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
  const hash = (a, b, c = 0) => {
    const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };

  const pointInPoly = (x, y, poly) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };

  const btnTheme = document.getElementById("btn-theme");
  const btnColor = document.getElementById("btn-color");
  const btnCalib = document.getElementById("btn-calibrate");

  function syncControlLabels() {
    if (btnTheme) btnTheme.textContent = `Theme: ${theme === "dark" ? "Dark" : "Paper"}`;
    if (btnColor) {
      const label = colorMode.charAt(0).toUpperCase() + colorMode.slice(1);
      btnColor.textContent = `Color: ${label}`;
    }
  }

  function build() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = window.innerWidth, H = window.innerHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    canvas.style.width = W + "px"; canvas.style.height = H + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    stage = { x: 0, y: 0, w: W, h: H };
    if (!image) return;

    const imgAspect = image.width / image.height;
    const portraitH = W >= H ? stage.h * 0.94 : Math.min(stage.h * 0.88, (stage.w * 0.92) / imgAspect);
    rows = clamp(Math.round(portraitH / CHAR_SIZE), 80, 220);
    cols = Math.round((rows * imgAspect) / CHAR_ASPECT);
    cellH = portraitH / rows; cellW = cellH * CHAR_ASPECT;
    offsetX = stage.x + (stage.w - cols * cellW) / 2;
    offsetY = stage.y + (stage.h - rows * cellH) / 2;
    mouseRadius = Math.max(100, stage.h * 0.16);

    const off = document.createElement("canvas");
    off.width = cols; off.height = rows;
    const octx = off.getContext("2d", { willReadFrequently: true });
    octx.imageSmoothingQuality = "high";
    octx.drawImage(image, 0, 0, cols, rows);
    const px = octx.getImageData(0, 0, cols, rows).data;

    const lumAt = (c, r) => {
      const j = (clamp(r, 0, rows - 1) * cols + clamp(c, 0, cols - 1)) * 4;
      return (0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2]) / 255;
    };
    const localMean = (c, r) => {
      let sum = 0, n = 0;
      for (let y = r - 2; y <= r + 2; y++) for (let x = c - 2; x <= c + 2; x++) { sum += lumAt(x, y); n++; }
      return sum / n;
    };

    const isBackdrop = (c, r) => {
      const j = (r * cols + c) * 4;
      if (px[j + 3] < 200) return true;
      const sat = Math.max(px[j], px[j + 1], px[j + 2]) - Math.min(px[j], px[j + 1], px[j + 2]);
      return lumAt(c, r) > 0.88 && sat < 20;
    };

    const bgMask = new Uint8Array(cols * rows);
    const stack = [];
    for (let c = 0; c < cols; c++) stack.push(c, 0, c, rows - 1);
    for (let r = 0; r < rows; r++) stack.push(0, r, cols - 1, r);
    while (stack.length) {
      const r = stack.pop(), c = stack.pop();
      if (c < 0 || r < 0 || c >= cols || r >= rows || bgMask[r * cols + c] || !isBackdrop(c, r)) continue;
      bgMask[r * cols + c] = 1;
      stack.push(c + 1, r, c - 1, r, c, r + 1, c, r - 1);
    }
    const bgAt = (c, r) => c < 0 || r < 0 || c >= cols || r >= rows ? r < rows : bgMask[r * cols + c];

    const hand = settings.hand && settings.hand.length > 2 ? settings.hand : null;
    const fingers = (settings.fingers || []).map((line) => line.map(([x, y]) => [x * cols, y * rows]));
    const distToLine = (c, r, pts) => {
      let best = 1e9, bestU = 0, total = 0, run = 0;
      for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      for (let i = 1; i < pts.length; i++) {
        const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
        const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy, len = Math.sqrt(len2);
        const k = clamp(((c - ax) * dx + (r - ay) * dy) / len2, 0, 1);
        const d = Math.hypot((ax + dx * k - c) * CHAR_ASPECT, ay + dy * k - r);
        if (d < best) { best = d; bestU = (run + k * len) / total; }
        run += len;
      }
      return [best, bestU];
    };

    const face = settings.face || { x: 0.5, y: 0.35, w: 0.22, h: 0.28 };
    const fcx = face.x * cols, fcy = face.y * rows;
    cells = []; grid = Array.from({ length: rows }, () => new Array(cols).fill(null));

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = (r * cols + c) * 4;
        if (bgAt(c, r)) continue;
        const R = px[i], G = px[i + 1], B = px[i + 2];
        const base = lumAt(c, r);
        const detail = base - localMean(c, r);
        const inHand = hand && pointInPoly(c / cols, r / rows, hand);
        const lum = clamp(base + detail * 0.45, 0, 1);

        const cell = { c, r, R, G, B, lum };
        const fd = Math.hypot((c - fcx) / (face.w * cols), (r - fcy) / (face.h * rows));
        const onBody = (settings.body || []).some((poly) => pointInPoly(c / cols, r / rows, poly));
        cell.hair = fd > 1 && lum < 0.33 && !onBody ? clamp((fd - 1) * 1.4, 0, 1) * smooth(fcy - face.h * rows, rows * 0.7, r) : 0;
        cell.body = r / rows;
        cell.delay = 0.35 + clamp(fd / 3.2, 0, 1) * (REVEAL_SECONDS - 1.0) + hash(c, r) * 0.35;
        cell.seed = hash(r, c, 7);

        if (inHand && fingers.length) {
          let d1 = 1e9, d2 = 1e9, best = -1, along = 0;
          fingers.forEach((line, fi) => {
            const [d, u] = distToLine(c, r, line);
            if (d < d1) { d2 = d1; d1 = d; best = fi; along = u; } else if (d < d2) d2 = d;
          });
          if (d1 < 2.2) {
            cell.finger = best;
            cell.along = along;
            cell.crease = d2 - d1 < 0.6;
            cell.core = d1 < 0.7;
          }
        }
        if (cell.hair) {
          const strand = Math.floor((c + Math.sin(r * 0.08) * 2.5) / 1.5);
          cell.sPhase = hash(strand, 1) * 6.283;
          cell.sSpeed = 0.6 + hash(strand, 2) * 0.8;
          cell.strand = strand;
          cell.windSide = smooth(face.x - 0.05, face.x + 0.3, c / cols);
        }
        cells.push(cell);
        grid[r][c] = cell;
      }
    }

    bg.h = cellH * 2; bg.w = bg.h * CHAR_ASPECT;
    bg.cols = Math.ceil(stage.w / bg.w); bg.rows = Math.ceil(stage.h / bg.h);
    bg.skip = new Uint8Array(bg.cols * bg.rows);
    for (let r = 0; r < bg.rows; r++) for (let c = 0; c < bg.cols; c++) {
      const gc = Math.floor((stage.x + (c + 0.5) * bg.w - offsetX) / cellW);
      const gr = Math.floor((stage.y + (r + 0.5) * bg.h - offsetY) / cellH);
      if (grid[gr] && grid[gr][gc]) bg.skip[r * bg.cols + c] = 1;
    }

    const sorted = cells.map((k) => k.lum).sort((a, b) => a - b);
    const lo = sorted[Math.floor(sorted.length * 0.03)] || 0;
    const hi = sorted[Math.floor(sorted.length * 0.97)] || 1;
    for (const k of cells) {
      if (!k.hand) k.lum = clamp((k.lum - lo) / (hi - lo || 1), 0, 1);
    }

    // Subject focus with gentle side background fade
    const focusRx = Math.max(face.w * cols * 1.75, cols * 0.26);
    const focusRy = Math.max(face.h * rows * 2.25, rows * 0.44);
    const focusCy = fcy + face.h * rows * 0.35;

    for (const k of cells) {
      const dx = (k.c - fcx) / focusRx;
      const dy = (k.r - focusCy) / focusRy;
      const distNorm = Math.hypot(dx, dy);

      const coreFocus = 1 - smooth(0.55, 1.45, distNorm);
      const minSideAlpha = 1 - SIDE_FADE_STRENGTH * 0.85;
      const subjectWeight = minSideAlpha + (1 - minSideAlpha) * coreFocus;

      const edgeX = Math.min(k.c + 1, cols - k.c);
      const edgeY = Math.min(k.r + 1, rows - k.r);
      const edgeFade = smooth(0, Math.max(10, rows * 0.12), Math.min(edgeX * 1.1, edgeY));

      const f = clamp(Math.pow(edgeFade * subjectWeight, 1.12), 0.05, 1);
      k.fade = f;

      if (k.hair) {
        const loose = f < 0.9;
        const active = hash(k.strand, 4) > 0.75 || (loose && hash(k.strand, 5) > 0.4);
        k.sAmp = active ? (0.6 + hash(k.strand, 3) * 0.9) * (0.3 + 0.7 * k.windSide) : 0.08;
      }
    }

    applyTheme();
    buildEyes();
  }

  function gradeColor(R, G, B, ink, dark) {
    const lumVal = 0.299 * R + 0.587 * G + 0.114 * B;
    const value = dark ? 110 + ink * 145 : 120 - ink * 95;

    if (colorMode === "mono") {
      const v = clamp(value, 0, 255) | 0;
      return `rgb(${v},${v},${v})`;
    }
    if (colorMode === "amber") {
      const scale = value / 255;
      const r = clamp((0.45 + 0.55 * (lumVal / 255)) * 255 * scale * 1.12, 0, 255) | 0;
      const g = clamp((0.25 + 0.52 * (lumVal / 255)) * 255 * scale * 1.02, 0, 255) | 0;
      const b = clamp(0.08 * 255 * scale, 0, 255) | 0;
      return `rgb(${r},${g},${b})`;
    }

    const sat = 0.95;
    let r = lumVal + (R - lumVal) * sat;
    let g = lumVal + (G - lumVal) * sat;
    let b = lumVal + (B - lumVal) * sat;
    const m = Math.max(r, g, b, 1);
    r = clamp((r / m) * value, 0, 255) | 0;
    g = clamp((g / m) * value, 0, 255) | 0;
    b = clamp((b / m) * value, 0, 255) | 0;
    return `rgb(${r},${g},${b})`;
  }

  function applyTheme() {
    document.body.dataset.theme = theme;
    document.body.dataset.colorMode = colorMode;
    const dark = theme === "dark";
    for (const cell of cells) {
      const { lum, R, G, B } = cell;
      const tone = dark ? lum : 1 - lum;
      const ink = clamp((0.1 + 0.9 * Math.pow(tone, 1.05)) * (0.55 + 0.45 * cell.fade), 0, 1);
      cell.ink = ink;
      cell.ch = cell.wisp || RAMP[clamp(Math.round(ink * (RAMP.length - 1)), 0, RAMP.length - 1)];
      cell.color = gradeColor(R, G, B, ink, dark);
    }

    grain = document.createElement("canvas");
    grain.width = grain.height = 160;
    const g = grain.getContext("2d");
    const img = g.createImageData(160, 160);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() * 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    grain = ctx.createPattern(grain, "repeat");
  }

  function buildEyes() {
    eyes = (settings.eyes || []).map((e) => {
      const cx = e.x * cols;
      const cy = e.y * rows;
      const rx = ((e.w * cols) / 2) * EYE_SCALE_X;
      const ry = Math.max(((e.h * rows) / 2) * EYE_SCALE_Y, 1.5);
      const list = [];
      for (let r = Math.floor(cy - ry); r <= Math.ceil(cy + ry); r++) {
        for (let c = Math.floor(cx - rx); c <= Math.ceil(cx + rx); c++) {
          const cell = grid[r] && grid[r][c];
          if (!cell) continue;
          const u = (c - cx) / rx, v = (r - cy) / ry;
          if (u * u + v * v <= 1) { cell.eye = { u, v }; list.push(cell); }
        }
      }
      const lid = grid[Math.round(cy - ry - 1.5)]?.[Math.round(cx)] || list[0];
      for (const cell of list) cell.eye.lid = lid;
      return { cells: list, cx, cy, rx, ry };
    });
  }

  function blinkAmount(t) {
    const n = Math.floor(t / BLINK_PERIOD);
    const local = t - n * BLINK_PERIOD - hash(n, 3) * 1.5;
    const one = (x) => (x > 0 && x < 0.22 ? Math.sin((x / 0.22) * Math.PI) : 0);
    return Math.max(one(local), hash(n, 9) > 0.7 ? one(local - 0.3) : 0);
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const W = window.innerWidth, H = window.innerHeight;
    const t = (now - startTime) / 1000;
    const motion = calib && !calib.done ? 0 : reduceMotion ? 0.2 : 1;
    const dark = theme === "dark";
    const S = stage;

    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.beginPath(); ctx.rect(S.x, S.y, S.w, S.h); ctx.clip();
    ctx.fillStyle = dark ? "#050505" : "#f2f2f2";
    ctx.fillRect(S.x, S.y, S.w, S.h);
    if (!cells.length) { ctx.restore(); return; }

    mouse.sx += (mouse.x - mouse.sx) * 0.14;
    mouse.sy += (mouse.y - mouse.sy) * 0.14;
    mouse.presence += ((mouse.active ? 1 : 0) - mouse.presence) * 0.06;

    drawBackdrop(t, motion, dark);

    const face = settings.face || { x: 0.5, y: 0.35 };
    const eyeY = eyes.length ? eyes[0].cy / rows : face.y;
    const intro = easeOut(t / (REVEAL_SECONDS + 1.6));
    const fx = offsetX + face.x * cols * cellW;
    const fy = offsetY + (eyeY + (face.y - eyeY) * intro) * rows * cellH;
    const zoom = (1 + (1 - intro) * 0.9 * motion) *
                 (1 + motion * 0.05 * smooth(REVEAL_SECONDS, REVEAL_SECONDS + 5, t) * (0.5 - 0.5 * Math.cos(t * 0.14)));
    const driftX = Math.sin(t * 0.21) * 8 * motion, driftY = Math.cos(t * 0.17) * 5 * motion;
    const breathe = Math.sin(t * 1.25) * motion;
    ctx.save();
    ctx.translate(fx + driftX, fy + driftY);
    ctx.scale(zoom, zoom);
    ctx.translate(-fx, -fy);

    const toWorld = (sx, sy) => [(sx - fx - driftX) / zoom + fx, (sy - fy - driftY) / zoom + fy];
    const [mx, my] = toWorld(mouse.sx, mouse.sy);
    const R = mouseRadius / zoom, pres = mouse.presence;

    if (pres > 0.01) {
      const spot = ctx.createRadialGradient(mx, my, 0, mx, my, R * 1.3);
      spot.addColorStop(0, dark ? `rgba(255,255,255,${0.12 * pres})` : `rgba(255,255,255,${0.5 * pres})`);
      spot.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = spot;
      ctx.fillRect(mx - R * 1.3, my - R * 1.3, R * 2.6, R * 2.6);
    }

    const eyeMidX = offsetX + (eyes.length ? eyes.reduce((s, e) => s + e.cx, 0) / eyes.length : 0) * cellW;
    const eyeMidY = offsetY + (eyes.length ? eyes[0].cy : 0) * cellH;
    const wanderX = Math.sin(t * 0.4) * 0.4, wanderY = Math.sin(t * 0.3) * 0.2;
    const targetX = wanderX + (clamp((mx - eyeMidX) / 300, -1, 1) - wanderX) * pres;
    const targetY = wanderY + (clamp((my - eyeMidY) / 300, -1, 1) - wanderY) * pres;
    gaze.x += (targetX - gaze.x) * GAZE_SMOOTHING;
    gaze.y += (targetY - gaze.y) * GAZE_SMOOTHING;
    const blink = blinkAmount(t);
    const wind = settings.wind || { x: 1, y: 0 };
    const chestX = offsetX + cols * cellW * 0.5;

    for (let i = ripples.length - 1; i >= 0; i--) if (t - ripples[i].t > 2.5) ripples.splice(i, 1);
    const rippleWorld = ripples.map((rp) => { const [x, y] = toWorld(rp.x, rp.y); return { x, y, age: t - rp.t }; });

    ctx.font = `600 ${cellH * 1.18}px ${FONT}`;
    ctx.textBaseline = "top";
    let lastStyle = "";
    const glowing = [];

    for (const cell of cells) {
      const p = (t - cell.delay) / 0.7;
      if (p <= 0) continue;
      let ch = cell.ch, color = cell.color, alpha = cell.fade;
      if (p < 1) {
        alpha *= p;
        ch = SCRAMBLE[(Math.floor(t * 30 + cell.seed * 100)) % SCRAMBLE.length];
      }

      let x = offsetX + cell.c * cellW;
      let y = offsetY + cell.r * cellH;
      let glow = 0;

      const lower = smooth(0.45, 1, cell.body);
      y -= breathe * 3.2 * lower;
      x += (x - chestX) * 0.006 * breathe * lower + Math.sin(t * 0.55) * 1.6 * lower * motion;

      if (cell.hair) {
        const w = cell.hair * motion * cell.sAmp;
        const sp = cell.sSpeed, ph = cell.sPhase;
        const gust = Math.pow(0.5 + 0.5 * Math.sin(t * sp + ph - cell.r * 0.09), 2);
        const flutter = Math.sin(t * sp * 3.1 + cell.r * 0.35 + ph * 2) * 0.25;
        x += (wind.x * gust * 2.4 + flutter) * w * cellW;
        y += (wind.y * gust * 2.4) * w * cellH * 0.6;
      }

      if (cell.finger !== undefined && p >= 1) {
        if (cell.crease) { ch = ":"; alpha *= 0.5; }
        else {
          if (cell.core) ch = "@";
          const wave = (t * 0.7 - cell.finger * 0.18) % 2.5;
          const glint = 1 - Math.abs(wave * 1.6 - cell.along) * 4;
          glow = Math.max(glow, cell.core ? 0.25 : 0.1, glint > 0 ? glint * 0.9 : 0);
        }
      }

      if (cell.eye && p >= 1) {
        const gx = Math.round(gaze.x * GAZE_SENSITIVITY_X);
        const gy = Math.round(gaze.y * GAZE_SENSITIVITY_Y);
        const src = grid[cell.r - gy]?.[cell.c - gx];
        if (src && src.eye && Math.abs(cell.eye.u) < 0.9) { ch = src.ch; color = src.color; }
        const lidLine = -1 + 2.2 * blink;
        if (cell.eye.v < lidLine - 0.35) { ch = cell.eye.lid.ch; color = cell.eye.lid.color; }
        else if (cell.eye.v < lidLine + 0.35 && blink > 0.05) { ch = "-"; color = dark ? "#2a2a2a" : "#111"; }
      }

      if (pres > 0.01) {
        const dx = x - mx, dy = y - my, d2 = dx * dx + dy * dy;
        if (d2 < R * R) {
          const d = Math.sqrt(d2) || 1;
          const f = Math.pow(1 - d2 / (R * R), 2) * pres;
          const wave = Math.sin(d * 0.09 - t * 6);
          const push = wave * f * 4.5 * motion;
          x += (dx / d) * push; y += (dy / d) * push;
          glow = Math.max(0, wave) * f * 0.6;
        }
      }

      for (const rp of rippleWorld) {
        const radius = rp.age * 420;
        const rdx = x - rp.x, rdy = y - rp.y, rd = Math.hypot(rdx, rdy);
        const band = 1 - Math.abs(rd - radius) / 50;
        if (band > 0) {
          const k = band * band * (1 - rp.age / 2.5);
          x += (rdx / (rd || 1)) * k * 10; y += (rdy / (rd || 1)) * k * 10;
          glow = Math.max(glow, k);
        }
      }

      if (p >= 1 && hash(cell.c, cell.r, Math.floor(t * 4)) > 0.996) glow = Math.max(glow, 0.6);

      if (ch === " ") continue;
      if (color + alpha !== lastStyle) {
        ctx.fillStyle = color; ctx.globalAlpha = alpha; lastStyle = color + alpha;
      }
      ctx.fillText(ch, x, y);
      if (glow > 0.03) glowing.push(ch, x, y, glow * cell.fade);
    }

    ctx.fillStyle = dark ? "#ffffff" : "#000000";
    for (let i = 0; i < glowing.length; i += 4) {
      ctx.globalAlpha = Math.min(1, glowing[i + 3] * 0.8);
      ctx.fillText(glowing[i], glowing[i + 1], glowing[i + 2]);
    }
    ctx.globalAlpha = 1;

    if (debug) {
      ctx.globalAlpha = 0.4;
      ctx.drawImage(image, offsetX, offsetY, cols * cellW, rows * cellH);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "lime"; ctx.lineWidth = 1;
      const f = settings.face || {};
      ctx.beginPath();
      ctx.ellipse(offsetX + f.x * cols * cellW, offsetY + f.y * rows * cellH, f.w * cols * cellW, f.h * rows * cellH, 0, 0, 6.29);
      for (const e of eyes) { ctx.moveTo(offsetX + (e.cx + e.rx) * cellW, offsetY + e.cy * cellH); ctx.ellipse(offsetX + e.cx * cellW, offsetY + e.cy * cellH, e.rx * cellW, e.ry * cellH, 0, 0, 6.29); }
      ctx.stroke();
    }
    ctx.restore();

    if (dark) drawBloom(W, H);
    drawLens(t, dark);
    ctx.restore();
  }

  function drawBackdrop(t, motion, dark) {
    const S = stage;
    ctx.font = `${bg.h * 0.95}px ${FONT}`;
    ctx.textBaseline = "top";
    ctx.fillStyle = dark ? "rgb(200,200,200)" : "rgb(90,90,90)";
    const tm = t * motion;
    const fade = smooth(0, 1.5, t);
    for (let r = 0; r < bg.rows; r++) {
      for (let c = 0; c < bg.cols; c++) {
        if (bg.skip[r * bg.cols + c]) continue;
        const n = Math.sin(c * 0.09 + tm * 0.35) + Math.sin(r * 0.15 - tm * 0.25 + c * 0.03) +
                  Math.sin((c + r) * 0.05 + tm * 0.2);
        const v = (n + 3) / 6;
        const u = c / bg.cols, w = r / bg.rows;
        const beam = Math.exp(-Math.pow((u - 0.15 - w * 0.55) * 4.2, 2)) * (1 - w * 0.5);
        const level = v * (0.35 + beam * 0.9);
        if (level < 0.26) continue;
        ctx.globalAlpha = fade * clamp((level - 0.26) * (dark ? 0.9 : 0.6), 0, 0.45);
        ctx.fillText(BG_RAMP[clamp(Math.floor(level * BG_RAMP.length), 1, BG_RAMP.length - 1)], S.x + c * bg.w, S.y + r * bg.h);
      }
    }
    ctx.globalAlpha = 1;

    ctx.fillStyle = dark ? "rgba(255,255,255,0.35)" : "rgba(0,0,0,0.2)";
    for (const d of dust) {
      const x = S.x + ((d.x + t * 0.004 * d.s) % 1) * S.w;
      const y = S.y + ((d.y - t * 0.006 * d.s + 1) % 1) * S.h + Math.sin(t * 0.5 + d.p) * 8;
      ctx.fillRect(x, y, d.s * 1.8, d.s * 1.8);
    }
  }

  const bloom = document.createElement("canvas");
  const bctx = bloom.getContext("2d");
  function drawBloom(W, H) {
    const bw = Math.ceil(W / 3), bh = Math.ceil(H / 3);
    if (bloom.width !== bw || bloom.height !== bh) { bloom.width = bw; bloom.height = bh; }
    bctx.drawImage(canvas, 0, 0, bloom.width, bloom.height);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.6;
    ctx.filter = "blur(5px)";
    ctx.drawImage(bloom, 0, 0, W, H);
    ctx.restore();
  }

  function drawLens(t, dark) {
    const S = stage, cx = S.x + S.w / 2, cy = S.y + S.h / 2;
    const vig = ctx.createRadialGradient(cx, cy, S.h * 0.45, cx, cy, S.w * 0.66);
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(1, dark ? "rgba(0,0,0,0.6)" : "rgba(0,0,0,0.25)");
    ctx.fillStyle = vig;
    ctx.fillRect(S.x, S.y, S.w, S.h);

    if (grain) {
      ctx.save();
      ctx.globalAlpha = dark ? 0.05 : 0.06;
      ctx.globalCompositeOperation = "overlay";
      ctx.translate(Math.random() * 160, Math.random() * 160);
      ctx.fillStyle = grain;
      ctx.fillRect(S.x - 160, S.y - 160, S.w + 160, S.h + 160);
      ctx.restore();
    }

    const fadeIn = 1 - smooth(0, 1.2, t);
    if (fadeIn > 0) { ctx.fillStyle = `rgba(0,0,0,${fadeIn})`; ctx.fillRect(S.x, S.y, S.w, S.h); }
  }

  function load(src, newSettings) {
    const img = new Image();
    img.onload = () => {
      image = img;
      if (newSettings) settings = newSettings;
      startTime = performance.now();
      build();
    };
    img.src = src;
  }

  const welcome = document.getElementById("welcome");
  const toast = document.getElementById("toast");
  const showToast = (html) => { toast.innerHTML = html; toast.hidden = !html; };

  function loadFile(file) {
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      const base = window.PORTRAIT_SETTINGS || {};
      load(reader.result, { face: base.face || { x: 0.5, y: 0.42, w: 0.18, h: 0.28 }, wind: base.wind });
      if (welcome) welcome.hidden = true;
      showToast("Photo loaded. Press <b>C</b> and click your eyes and chin to switch on blinking and eye-tracking.");
      setTimeout(() => { if (!calib) showToast(""); }, 8000);
    };
    reader.readAsDataURL(file);
  }
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => { e.preventDefault(); loadFile(e.dataTransfer.files[0]); });
  const picker = document.getElementById("picker");
  if (picker) picker.addEventListener("change", () => loadFile(picker.files[0]));

  let calib = null;
  const CALIB_STEPS = ["the centre of the eye on the <b>left</b> of the screen",
                       "the centre of the eye on the <b>right</b> of the screen",
                       "the <b>bottom of the chin</b>"];
  function startCalib() {
    if (!image) return;
    calib = { pts: [] };
    startTime = performance.now() - 60000;
    showToast(`Set-up 1/3: click ${CALIB_STEPS[0]}. <i>(Esc to cancel)</i>`);
  }
  function calibClick(x, y) {
    calib.pts.push([(x - offsetX) / (cols * cellW), (y - offsetY) / (rows * cellH)]);
    const n = calib.pts.length;
    if (n < 3) { showToast(`Set-up ${n + 1}/3: click ${CALIB_STEPS[n]}.`); return; }
    const [[lx, ly], [rx, ry], [, chinY]] = calib.pts;
    const dx = Math.abs(rx - lx), eyeY = (ly + ry) / 2, aspect = image.width / image.height;
    const r3 = (v) => Math.round(v * 1000) / 1000;
    const ew = r3(dx * 0.45), eh = r3(dx * 0.45 * aspect * 0.42);
    const eyesSet = [{ x: r3(lx), y: r3(ly), w: ew, h: eh }, { x: r3(rx), y: r3(ry), w: ew, h: eh }];
    const faceSet = { x: r3((lx + rx) / 2), y: r3(eyeY + (chinY - eyeY) * 0.25), w: r3(dx), h: r3((chinY - eyeY) * 0.83) };
    settings = Object.assign({}, settings, { eyes: eyesSet, face: faceSet });
    calib = null;
    build();
    const code = `eyes: [\n    ${JSON.stringify(eyesSet[0])},\n    ${JSON.stringify(eyesSet[1])}\n  ],\n  face: ${JSON.stringify(faceSet)},`
      .replace(/"(\w+)":/g, "$1: ").replace(/,(?=\w)/g, ", ");
    if (navigator.clipboard) navigator.clipboard.writeText(code).catch(() => {});
    showToast(`Done! Blinking and eye-tracking are on. To keep these, paste into the settings in
      <b>my-portrait.js</b>, replacing the eyes/face lines:<pre>${code}</pre>
      <i>Press D to check the green shapes. Click anywhere to close.</i>`);
    calib = { done: true };
  }

  btnTheme?.addEventListener("click", (e) => {
    e.stopPropagation();
    theme = theme === "dark" ? "paper" : "dark";
    localStorage.setItem("ascii-theme", theme);
    applyTheme();
    syncControlLabels();
  });

  btnColor?.addEventListener("click", (e) => {
    e.stopPropagation();
    const idx = COLOR_MODES.indexOf(colorMode);
    colorMode = COLOR_MODES[(idx + 1) % COLOR_MODES.length];
    localStorage.setItem("ascii-color-mode", colorMode);
    applyTheme();
    syncControlLabels();
  });

  btnCalib?.addEventListener("click", (e) => {
    e.stopPropagation();
    startCalib();
  });

  const setMouse = (x, y) => {
    if (!mouse.active && mouse.presence < 0.05) { mouse.sx = x; mouse.sy = y; }
    mouse.x = x; mouse.y = y; mouse.active = true;
  };
  window.addEventListener("pointermove", (e) => setMouse(e.clientX, e.clientY));
  document.addEventListener("pointerleave", () => { mouse.active = false; });
  window.addEventListener("blur", () => { mouse.active = false; });
  window.addEventListener("pointerdown", (e) => {
    if (e.target.closest && e.target.closest("#welcome, #toast pre, .ascii-controls")) return;
    if (calib && calib.done) { calib = null; showToast(""); return; }
    if (calib) { calibClick(e.clientX, e.clientY); return; }
    setMouse(e.clientX, e.clientY);
    ripples.push({ x: e.clientX, y: e.clientY, t: (performance.now() - startTime) / 1000 });
  });
  window.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    if (k === "t") {
      theme = theme === "dark" ? "paper" : "dark";
      localStorage.setItem("ascii-theme", theme);
      applyTheme();
      syncControlLabels();
    }
    if (k === "m") {
      const idx = COLOR_MODES.indexOf(colorMode);
      colorMode = COLOR_MODES[(idx + 1) % COLOR_MODES.length];
      localStorage.setItem("ascii-color-mode", colorMode);
      applyTheme();
      syncControlLabels();
      showToast(`Color grade: <b>${colorMode.toUpperCase()}</b>`);
      setTimeout(() => { if (!calib) showToast(""); }, 1800);
    }
    if (k === "s") {
      const dpr = canvas.width / window.innerWidth;
      const out = document.createElement("canvas");
      out.width = Math.round(stage.w * dpr); out.height = Math.round(stage.h * dpr);
      out.getContext("2d").drawImage(canvas, stage.x * dpr, stage.y * dpr, out.width, out.height, 0, 0, out.width, out.height);
      const a = document.createElement("a");
      a.download = "animated-ascii-portrait.png"; a.href = out.toDataURL("image/png"); a.click();
    }
    if (k === "r") startTime = performance.now();
    if (k === "d") debug = !debug;
    if (k === "c") startCalib();
    if (k === "escape" && calib) { calib = null; showToast(""); }
  });

  let resizeTimer;
  window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(build, 150); });

  syncControlLabels();
  build();
  if (window.PORTRAIT_SRC) load(window.PORTRAIT_SRC);
  else if (welcome) welcome.hidden = false;
  requestAnimationFrame(frame);
})();