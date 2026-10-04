"use strict";

/* ---------- State ---------- */
const state = {
  canvasW: 1600,
  canvasH: 1200,
  aspect: "4:3",
  bg: "#ffffff",
  images: [],          // { img, x, y, w, h, rot, scale, clip:null|{x,y,w,h} }
  sel: [],             // array of selected image indices (last is primary)
  selected: -1,        // primary (last) selection index, derived from sel
  frame: "none",       // global: 'none' | 'white' | 'custom'
  frameColor: "#1d1d1f", // used when frame === 'custom'
  frameSize: 18,       // global, pixels at canvas resolution
  drag: null,
  history: [],         // undo stack
  redo: [],            // redo stack
};
const HIST_MAX = 100;

/* ---------- Selection helpers ---------- */
function syncPrimary() {
  state.selected = state.sel.length ? state.sel[state.sel.length - 1] : -1;
}
function clearSelection() { state.sel = []; syncPrimary(); }
function selectOnly(idx) {
  if (idx < 0) { clearSelection(); return; }
  state.sel = [idx];
  syncPrimary();
}
function toggleInSelection(idx) {
  const i = state.sel.indexOf(idx);
  if (i >= 0) state.sel.splice(i, 1);
  else state.sel.push(idx);
  syncPrimary();
}
// Move the image at `idx` to the top of the z-order; remap state.sel so the
// same image objects stay selected. Returns the new index.
function promoteToFront(idx) {
  if (idx < 0 || idx >= state.images.length) return idx;
  const last = state.images.length - 1;
  if (idx === last) return last;
  const [item] = state.images.splice(idx, 1);
  state.images.push(item);
  state.sel = state.sel.map(i => {
    if (i === idx) return last;
    if (i > idx) return i - 1;
    return i;
  });
  syncPrimary();
  return last;
}

/* ---------- History ---------- */
function snapshot() {
  return {
    images: state.images.map(im => ({
      img: im.img,
      x: im.x, y: im.y, w: im.w, h: im.h,
      rot: im.rot, scale: im.scale,
      clip: im.clip ? { ...im.clip } : null,
    })),
    sel: [...state.sel],
    frame: state.frame,
    frameColor: state.frameColor,
    frameSize: state.frameSize,
    bg: state.bg,
    aspect: state.aspect,
    canvasW: state.canvasW,
    canvasH: state.canvasH,
  };
}
function restore(snap) {
  state.images = snap.images.map(im => ({
    img: im.img,
    x: im.x, y: im.y, w: im.w, h: im.h,
    rot: im.rot, scale: im.scale,
    clip: im.clip ? { ...im.clip } : null,
  }));
  state.sel = (snap.sel || []).filter(i => i >= 0 && i < state.images.length);
  syncPrimary();
  state.frame = snap.frame;
  state.frameColor = snap.frameColor;
  state.frameSize = snap.frameSize;
  state.bg = snap.bg;
  const fcSwatchEl = document.getElementById("frame-color-swatch");
  const fcInputEl = document.getElementById("frame-color-input");
  if (fcSwatchEl) fcSwatchEl.style.background = state.frameColor;
  if (fcInputEl) fcInputEl.value = state.frameColor;
  const aspectChanged = state.aspect !== snap.aspect;
  state.aspect = snap.aspect;
  state.canvasW = snap.canvasW;
  state.canvasH = snap.canvasH;
  if (aspectChanged) resizeCanvas();
  // sync UI
  if (typeof updateFrameButtons === "function") updateFrameButtons();
  const fsRange = document.getElementById("frame-size-range");
  const fsVal = document.getElementById("frame-size-val");
  if (fsRange) { fsRange.value = state.frameSize; fsVal.textContent = state.frameSize; }
  // undo/redo replaces image objects; re-base an open size slider on them
  if (sizeBase) resetSizeSlider();
  render();
}
function pushHistory() {
  state.history.push(snapshot());
  if (state.history.length > HIST_MAX) state.history.shift();
  state.redo.length = 0;
}
function undo() {
  if (state.history.length === 0) { toast("これ以上戻せません"); return; }
  state.redo.push(snapshot());
  restore(state.history.pop());
  toast("元に戻しました");
}
function redoOp() {
  if (state.redo.length === 0) { toast("やり直す操作がありません"); return; }
  state.history.push(snapshot());
  restore(state.redo.pop());
  toast("やり直しました");
}

let gestureActive = false;
function beginGesture() {
  if (gestureActive) return;
  pushHistory();
  gestureActive = true;
}
function endGesture() { gestureActive = false; }
let wheelGestureTimer = null;
function wheelGesture() {
  beginGesture();
  clearTimeout(wheelGestureTimer);
  wheelGestureTimer = setTimeout(endGesture, 350);
}
let sliderGestureTimer = null;
function sliderGesture() {
  beginGesture();
  clearTimeout(sliderGestureTimer);
  sliderGestureTimer = setTimeout(endGesture, 350);
}

/* ---------- Elements ---------- */
const cvs = document.getElementById("canvas");
const ctx = cvs.getContext("2d");
const wrap = document.getElementById("canvas-wrap");
const stage = document.getElementById("stage");
const hint = document.getElementById("drop-hint");
const toastEl = document.getElementById("toast");
const fileInput = document.getElementById("file-input");

/* ---------- Sizing ---------- */
function setAspect(aspect) {
  state.aspect = aspect;
  const [a, b] = aspect.split(":").map(Number);
  // pick a base resolution
  const base = 1600;
  if (a >= b) {
    state.canvasW = base;
    state.canvasH = Math.round(base * b / a);
  } else {
    state.canvasH = base;
    state.canvasW = Math.round(base * a / b);
  }
  resizeCanvas();
  render();
}

function resizeCanvas() {
  // Compute displayed size that fits stage, keep aspect
  const padX = 48, padY = 120;
  const availW = window.innerWidth - padX * 2;
  const availH = window.innerHeight - padY * 2;
  const ar = state.canvasW / state.canvasH;
  let dispW = availW;
  let dispH = dispW / ar;
  if (dispH > availH) {
    dispH = availH;
    dispW = dispH * ar;
  }
  wrap.style.width = dispW + "px";
  wrap.style.height = dispH + "px";

  // backing store at canvas resolution
  cvs.width = state.canvasW;
  cvs.height = state.canvasH;
  cvs.style.width = dispW + "px";
  cvs.style.height = dispH + "px";
}

/* ---------- Coord mapping (display px <-> canvas px) ---------- */
function toCanvasCoords(clientX, clientY) {
  const rect = cvs.getBoundingClientRect();
  const x = (clientX - rect.left) * (state.canvasW / rect.width);
  const y = (clientY - rect.top) * (state.canvasH / rect.height);
  return { x, y };
}

/* ---------- Render ---------- */
function render(forExport = false) {
  ctx.save();
  ctx.clearRect(0, 0, cvs.width, cvs.height);
  if (state.bg === "transparent") {
    if (!forExport) drawCheckerboard();
  } else {
    ctx.fillStyle = state.bg;
    ctx.fillRect(0, 0, cvs.width, cvs.height);
  }
  ctx.restore();

  for (let i = 0; i < state.images.length; i++) {
    drawImage(state.images[i]);
  }
  // Outlines for all selected, then handles only on the primary (single selection)
  for (const i of state.sel) {
    if (state.images[i]) drawOutline(state.images[i]);
  }
  if (state.sel.length === 1 && state.images[state.selected]) {
    drawHandles(state.images[state.selected]);
  }

  hint.classList.toggle("hidden", state.images.length > 0);
}

function drawCheckerboard() {
  const cell = 24;
  for (let y = 0; y < cvs.height; y += cell) {
    for (let x = 0; x < cvs.width; x += cell) {
      const odd = (((x / cell) | 0) + ((y / cell) | 0)) % 2 === 0;
      ctx.fillStyle = odd ? "#ffffff" : "#e8e8ec";
      ctx.fillRect(x, y, cell, cell);
    }
  }
}

function drawImage(item) {
  const { img, x, y, w, h, rot, scale, clip } = item;
  const frame = state.frame;
  const sw = w * scale;
  const sh = h * scale;
  const fs = frame === "none" ? 0 : state.frameSize;

  if (clip) {
    // slot mode: frame paints the slot edge, image fills the inner area
    if (frame !== "none") {
      ctx.save();
      ctx.fillStyle = frame === "white" ? "#ffffff" : state.frameColor;
      ctx.fillRect(clip.x, clip.y, clip.w, clip.h);
      ctx.restore();
    }
    const ix = clip.x + fs;
    const iy = clip.y + fs;
    const iw = Math.max(1, clip.w - fs * 2);
    const ih = Math.max(1, clip.h - fs * 2);
    ctx.save();
    ctx.beginPath();
    ctx.rect(ix, iy, iw, ih);
    ctx.clip();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.drawImage(img, -sw / 2, -sh / 2, sw, sh);
    ctx.restore();
  } else {
    // free mode: frame wraps the image, soft shadow underneath
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.shadowColor = "rgba(0,0,0,0.18)";
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 6;
    const totalW = sw + fs * 2;
    const totalH = sh + fs * 2;
    if (frame !== "none") {
      ctx.fillStyle = frame === "white" ? "#ffffff" : state.frameColor;
      ctx.fillRect(-totalW / 2, -totalH / 2, totalW, totalH);
    }
    ctx.shadowColor = frame === "none" ? "rgba(0,0,0,0.18)" : "transparent";
    ctx.drawImage(img, -sw / 2, -sh / 2, sw, sh);
    ctx.restore();
  }
}

function drawOutline(item) {
  const { x, y, w, h, rot, scale, clip } = item;
  const frame = state.frame;
  ctx.save();
  ctx.strokeStyle = "#0a84ff";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 5]);
  if (clip) {
    ctx.strokeRect(clip.x, clip.y, clip.w, clip.h);
  } else {
    const fs = frame === "none" ? 0 : state.frameSize;
    const totalW = w * scale + fs * 2;
    const totalH = h * scale + fs * 2;
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.strokeRect(-totalW / 2, -totalH / 2, totalW, totalH);
  }
  ctx.setLineDash([]);
  ctx.restore();
}

function drawHandles(item) {
  const { x, y, w, h, rot, scale, clip } = item;
  const frame = state.frame;
  if (clip) {
    ctx.save();
    drawHandle(clip.x + clip.w, clip.y + clip.h, "scale");
    drawHandle(clip.x, clip.y + clip.h, "scale");
    drawHandle(clip.x + clip.w, clip.y, "scale");
    drawHandle(clip.x, clip.y, "scale");
    const rcx = clip.x + clip.w / 2;
    const rcy = clip.y - 32;
    ctx.strokeStyle = "#0a84ff";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(rcx, clip.y);
    ctx.lineTo(rcx, rcy);
    ctx.stroke();
    drawHandle(rcx, rcy, "rotate");
    ctx.restore();
    return;
  }
  const fs = frame === "none" ? 0 : state.frameSize;
  const totalW = w * scale + fs * 2;
  const totalH = h * scale + fs * 2;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  drawHandle(totalW / 2, totalH / 2, "scale");
  drawHandle(-totalW / 2, totalH / 2, "scale");
  drawHandle(totalW / 2, -totalH / 2, "scale");
  drawHandle(-totalW / 2, -totalH / 2, "scale");
  const rh = -totalH / 2 - 32;
  ctx.strokeStyle = "#0a84ff";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, -totalH / 2);
  ctx.lineTo(0, rh);
  ctx.stroke();
  drawHandle(0, rh, "rotate");
  ctx.restore();
}

function drawHandle(hx, hy, kind) {
  ctx.save();
  ctx.fillStyle = "#fff";
  ctx.strokeStyle = "#0a84ff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (kind === "rotate") {
    ctx.arc(hx, hy, 8, 0, Math.PI * 2);
  } else {
    ctx.rect(hx - 7, hy - 7, 14, 14);
  }
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/* ---------- Hit testing ---------- */
function pointInImage(px, py, item) {
  if (item.clip) {
    const c = item.clip;
    return px >= c.x && px <= c.x + c.w && py >= c.y && py <= c.y + c.h;
  }
  const dx = px - item.x;
  const dy = py - item.y;
  const cos = Math.cos(-item.rot), sin = Math.sin(-item.rot);
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  const fs = state.frame === "none" ? 0 : state.frameSize;
  const halfW = item.w * item.scale / 2 + fs;
  const halfH = item.h * item.scale / 2 + fs;
  return lx >= -halfW && lx <= halfW && ly >= -halfH && ly <= halfH;
}

function hitTestHandles(px, py, item) {
  const hitR = 14;
  if (item.clip) {
    const c = item.clip;
    const rcx = c.x + c.w / 2;
    const rcy = c.y - 32;
    if (Math.hypot(px - rcx, py - rcy) <= 12) return "rotate";
    const corners = [
      [c.x + c.w, c.y + c.h, "scale-br"],
      [c.x, c.y + c.h, "scale-bl"],
      [c.x + c.w, c.y, "scale-tr"],
      [c.x, c.y, "scale-tl"],
    ];
    for (const [cx, cy, name] of corners) {
      if (Math.abs(px - cx) <= hitR && Math.abs(py - cy) <= hitR) return name;
    }
    return null;
  }

  const dx = px - item.x;
  const dy = py - item.y;
  const cos = Math.cos(-item.rot), sin = Math.sin(-item.rot);
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  const fs = state.frame === "none" ? 0 : state.frameSize;
  const halfW = item.w * item.scale / 2 + fs;
  const halfH = item.h * item.scale / 2 + fs;

  const rh = -halfH - 32;
  if (Math.hypot(lx - 0, ly - rh) <= 12) return "rotate";

  const corners = [
    [halfW, halfH, "scale-br"],
    [-halfW, halfH, "scale-bl"],
    [halfW, -halfH, "scale-tr"],
    [-halfW, -halfH, "scale-tl"],
  ];
  for (const [cx, cy, name] of corners) {
    if (Math.abs(lx - cx) <= hitR && Math.abs(ly - cy) <= hitR) return name;
  }
  return null;
}

function pickImage(px, py) {
  for (let i = state.images.length - 1; i >= 0; i--) {
    if (pointInImage(px, py, state.images[i])) return i;
  }
  return -1;
}

/* ---------- Image loading ---------- */
function loadImageFromSrc(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

// HEIC/HEIF often arrives with an empty MIME type on Windows, so check the extension too
function isHeic(file) {
  return /^image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name || "");
}
function isImageFile(file) {
  return file.type.startsWith("image/") || isHeic(file);
}

// Only Safari decodes HEIC natively; elsewhere load heic2any on first use.
const HEIC2ANY_SRC = "https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js";
let heic2anyPromise = null;
function loadHeic2any() {
  if (!heic2anyPromise) {
    heic2anyPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = HEIC2ANY_SRC;
      s.onload = () => resolve(window.heic2any);
      s.onerror = () => { heic2anyPromise = null; reject(new Error("heic2any load failed")); };
      document.head.appendChild(s);
    });
  }
  return heic2anyPromise;
}

async function decodeImageFile(file) {
  const url = URL.createObjectURL(file);
  try {
    return await loadImageFromSrc(url);
  } catch (err) {
    URL.revokeObjectURL(url);
    if (!isHeic(file)) throw err;
  }
  toast("HEIC を変換しています…");
  const heic2any = await loadHeic2any();
  const out = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.92 });
  // multi-image HEIC (bursts etc.) returns an array; use the first frame
  const blob = Array.isArray(out) ? out[0] : out;
  return loadImageFromSrc(URL.createObjectURL(blob));
}

async function addImageFile(file, dropClient) {
  if (!isImageFile(file)) return;
  let img;
  try {
    img = await decodeImageFile(file);
  } catch (err) {
    console.error(err);
    toast(isHeic(file) ? "HEIC を読み込めませんでした（ネット接続が必要です）" : "画像を読み込めませんでした");
    return;
  }
  let pos = null;
  if (dropClient) pos = toCanvasCoords(dropClient.x, dropClient.y);
  addImage(img, pos);
}

function addImage(img, pos) {
  pushHistory();
  const target = Math.min(state.canvasW, state.canvasH) * 0.5;
  const ratio = target / Math.max(img.naturalWidth, img.naturalHeight);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const jitter = (Math.random() - 0.5) * 60;
  const item = {
    img,
    x: pos ? pos.x : state.canvasW / 2 + jitter,
    y: pos ? pos.y : state.canvasH / 2 + jitter,
    w, h,
    rot: 0,
    scale: ratio,
    clip: null,
  };
  state.images.push(item);
  selectOnly(state.images.length - 1);
  render();
}

/* ---------- Interaction ---------- */
function onPointerDown(e) {
  cvs.setPointerCapture(e.pointerId);
  const { x, y } = toCanvasCoords(e.clientX, e.clientY);

  // handles available only on a single selection
  if (state.sel.length === 1) {
    const item = state.images[state.selected];
    const handle = hitTestHandles(x, y, item);
    if (handle === "rotate") {
      pushHistory();
      item.clip = null;
      promoteToFront(state.selected);
      state.drag = {
        mode: "rotate",
        startAngle: Math.atan2(y - item.y, x - item.x),
        startRot: item.rot,
      };
      render();
      return;
    }
    if (handle && handle.startsWith("scale")) {
      pushHistory();
      item.clip = null;
      promoteToFront(state.selected);
      const dx = x - item.x, dy = y - item.y;
      const startDist = Math.hypot(dx, dy);
      state.drag = {
        mode: "scale",
        startDist,
        startScale: item.scale,
      };
      render();
      return;
    }
  }

  const idx = pickImage(x, y);

  if (idx === -1) {
    if (!e.shiftKey) clearSelection();
    render();
    return;
  }

  if (e.shiftKey) {
    const wasSelected = state.sel.includes(idx);
    toggleInSelection(idx);
    if (!wasSelected) promoteToFront(state.sel[state.sel.length - 1]);
    state.drag = null;
    render();
    return;
  }

  // If clicked image is part of multi-selection: move all selected together
  if (state.sel.includes(idx) && state.sel.length > 1) {
    pushHistory();
    const newIdx = promoteToFront(idx);
    const item = state.images[newIdx];
    state.drag = {
      mode: "move-multi",
      startX: x, startY: y,
      starts: state.sel.map(i => {
        const im = state.images[i];
        return {
          im,
          x: im.x, y: im.y,
          clip: im.clip ? { ...im.clip } : null,
        };
      }),
    };
    render();
    return;
  }

  // Plain click: promote to front, select single, start single move
  const newIdx = promoteToFront(idx);
  selectOnly(newIdx);
  const item = state.images[newIdx];
  pushHistory();
  state.drag = {
    mode: "move",
    offX: x - item.x,
    offY: y - item.y,
  };
  render();
}

function onPointerMove(e) {
  const { x, y } = toCanvasCoords(e.clientX, e.clientY);

  // hover cursor
  if (!state.drag) {
    let cursor = "default";
    if (state.sel.length === 1) {
      const item = state.images[state.selected];
      const h = hitTestHandles(x, y, item);
      if (h === "rotate") cursor = "grab";
      else if (h && h.startsWith("scale")) cursor = "nwse-resize";
      else if (pointInImage(x, y, item)) cursor = "move";
    }
    if (cursor === "default" && pickImage(x, y) !== -1) cursor = "move";
    cvs.style.cursor = cursor;
    return;
  }

  if (state.selected < 0) return;
  const item = state.images[state.selected];

  if (state.drag.mode === "move-multi") {
    const dx = x - state.drag.startX;
    const dy = y - state.drag.startY;
    for (const s of state.drag.starts) {
      const im = s.im;
      if (!im) continue;
      im.x = s.x + dx;
      im.y = s.y + dy;
      if (s.clip && im.clip) {
        im.clip.x = s.clip.x + dx;
        im.clip.y = s.clip.y + dy;
      }
    }
    render();
    return;
  }

  if (state.drag.mode === "move") {
    const nx = x - state.drag.offX;
    const ny = y - state.drag.offY;
    if (item.clip) {
      item.clip.x += nx - item.x;
      item.clip.y += ny - item.y;
    }
    item.x = nx;
    item.y = ny;
  } else if (state.drag.mode === "rotate") {
    const angle = Math.atan2(y - item.y, x - item.x);
    let next = state.drag.startRot + (angle - state.drag.startAngle);
    // snap to 15deg with shift
    if (e.shiftKey) {
      const step = Math.PI / 12;
      next = Math.round(next / step) * step;
    }
    item.rot = next;
  } else if (state.drag.mode === "scale") {
    const dx = x - item.x, dy = y - item.y;
    const d = Math.hypot(dx, dy);
    let s = state.drag.startScale * (d / state.drag.startDist);
    s = Math.max(0.05, Math.min(s, 10));
    item.scale = s;
  }
  render();
}

function onPointerUp(e) {
  state.drag = null;
  try { cvs.releasePointerCapture(e.pointerId); } catch (_) {}
}

function onWheel(e) {
  if (state.selected < 0) return;
  if (!e.ctrlKey && !e.metaKey && !e.altKey) {
    const { x, y } = toCanvasCoords(e.clientX, e.clientY);
    if (!pointInImage(x, y, state.images[state.selected])) return;
  }
  e.preventDefault();
  wheelGesture();
  const factor = e.deltaY < 0 ? 1.05 : 1 / 1.05;
  for (const i of state.sel) {
    const item = state.images[i];
    if (item) item.scale = Math.max(0.05, Math.min(10, item.scale * factor));
  }
  render();
}

cvs.addEventListener("pointerdown", onPointerDown);
cvs.addEventListener("pointermove", onPointerMove);
cvs.addEventListener("pointerup", onPointerUp);
cvs.addEventListener("pointercancel", onPointerUp);
cvs.addEventListener("wheel", onWheel, { passive: false });

/* ---------- Drag & Drop ---------- */
function onDragOver(e) { e.preventDefault(); stage.classList.add("drop-active"); }
function onDragLeave(e) {
  if (e.target === document.body || e.target === stage) stage.classList.remove("drop-active");
}
async function onDrop(e) {
  e.preventDefault();
  stage.classList.remove("drop-active");
  const files = [...(e.dataTransfer?.files || [])].filter(isImageFile);
  for (const f of files) {
    await addImageFile(f, { x: e.clientX, y: e.clientY });
  }
}
window.addEventListener("dragover", onDragOver);
window.addEventListener("dragleave", onDragLeave);
window.addEventListener("drop", onDrop);

/* ---------- Paste ---------- */
window.addEventListener("paste", async (e) => {
  const items = e.clipboardData?.items;
  if (!items) return;
  // collect first: DataTransferItems become unusable after the first await
  const files = [];
  for (const it of items) {
    if (it.kind !== "file") continue;
    const file = it.getAsFile();
    if (file && isImageFile(file)) files.push(file);
  }
  for (const f of files) await addImageFile(f);
});

/* ---------- File picker ---------- */
document.getElementById("btn-add").addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", async () => {
  for (const f of fileInput.files) await addImageFile(f);
  fileInput.value = "";
});

/* ---------- Frame controls (global) ---------- */
function setFrame(kind) {
  if (state.frame === kind) return;
  pushHistory();
  state.frame = kind;
  updateFrameButtons();
  render();
}
function updateFrameButtons() {
  document.getElementById("frame-none").classList.toggle("is-on", state.frame === "none");
  document.getElementById("frame-white").classList.toggle("is-on", state.frame === "white");
  document.getElementById("frame-color").classList.toggle("is-on", state.frame === "custom");
}
document.getElementById("frame-none").addEventListener("click", () => setFrame("none"));
document.getElementById("frame-white").addEventListener("click", () => setFrame("white"));

const fcBtn = document.getElementById("frame-color");
const fcInput = document.getElementById("frame-color-input");
const fcSwatch = document.getElementById("frame-color-swatch");
fcBtn.addEventListener("click", () => {
  fcInput.value = state.frameColor;
  fcInput.click();
});
fcInput.addEventListener("input", () => {
  applyCustomFrame(fcInput.value);
});
function applyCustomFrame(color) {
  if (state.frame === "custom" && state.frameColor === color) return;
  pushHistory();
  state.frame = "custom";
  state.frameColor = color;
  fcSwatch.style.background = color;
  updateFrameButtons();
  render();
}

/* frame size popover */
const popFrame = document.getElementById("pop-frame-size");
const fsBtn = document.getElementById("frame-size");
const fsRange = document.getElementById("frame-size-range");
const fsVal = document.getElementById("frame-size-val");
fsRange.value = state.frameSize;
fsVal.textContent = state.frameSize;
fsBtn.addEventListener("click", (e) => togglePopover(popFrame, fsBtn));
fsRange.addEventListener("input", () => {
  sliderGesture();
  state.frameSize = parseInt(fsRange.value, 10);
  fsVal.textContent = state.frameSize;
  render();
});

/* size popover: scales every selected image relative to its size when opened */
const popSize = document.getElementById("pop-size");
const sizeBtn = document.getElementById("btn-size");
const sizeRange = document.getElementById("size-range");
const sizeVal = document.getElementById("size-val");
let sizeBase = null; // Map<item, scale at popover open>
function resetSizeSlider() {
  sizeBase = new Map();
  for (const i of state.sel) {
    const im = state.images[i];
    if (im) sizeBase.set(im, im.scale);
  }
  sizeRange.value = 100;
  sizeVal.textContent = "100%";
}
sizeBtn.addEventListener("click", () => {
  if (state.sel.length === 0) {
    toast("先に画像を選択してください");
    return;
  }
  resetSizeSlider();
  togglePopover(popSize, sizeBtn);
});
sizeRange.addEventListener("input", () => {
  if (!sizeBase) resetSizeSlider();
  const pct = parseInt(sizeRange.value, 10);
  sizeVal.textContent = pct + "%";
  sliderGesture();
  for (const i of state.sel) {
    const im = state.images[i];
    if (!im) continue;
    // images added to the selection after opening scale from their current size
    if (!sizeBase.has(im)) sizeBase.set(im, im.scale);
    im.scale = Math.max(0.05, Math.min(10, sizeBase.get(im) * pct / 100));
  }
  render();
});

/* ---------- Rotate / Front / Delete ---------- */
document.getElementById("btn-rotate").addEventListener("click", () => {
  if (state.sel.length === 0) return;
  pushHistory();
  for (const i of state.sel) state.images[i].rot += Math.PI / 2;
  render();
});
document.getElementById("btn-delete").addEventListener("click", () => {
  if (state.sel.length === 0) return;
  pushHistory();
  const toRemove = new Set(state.sel);
  state.images = state.images.filter((_, i) => !toRemove.has(i));
  clearSelection();
  render();
});
document.getElementById("btn-clear").addEventListener("click", () => {
  if (state.images.length === 0) return;
  if (confirm("全ての画像を削除しますか？")) {
    pushHistory();
    state.images = [];
    clearSelection();
    render();
  }
});

/* keyboard */
window.addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !e.shiftKey && (e.key === "z" || e.key === "Z")) {
    e.preventDefault();
    undo();
    return;
  }
  if (mod && ((e.key === "y" || e.key === "Y") || (e.shiftKey && (e.key === "z" || e.key === "Z")))) {
    e.preventDefault();
    redoOp();
    return;
  }
  if ((e.key === "Delete" || e.key === "Backspace") && state.sel.length) {
    pushHistory();
    const toRemove = new Set(state.sel);
    state.images = state.images.filter((_, i) => !toRemove.has(i));
    clearSelection();
    render();
  } else if (e.key === "Escape") {
    clearSelection();
    render();
  } else if (e.key === "[" && state.sel.length) {
    pushHistory();
    for (const i of state.sel) state.images[i].rot -= Math.PI / 36;
    render();
  } else if (e.key === "]" && state.sel.length) {
    pushHistory();
    for (const i of state.sel) state.images[i].rot += Math.PI / 36;
    render();
  } else if ((e.key === "t" || e.key === "T") && state.sel.length >= 2) {
    alignHorizontal();
  } else if (e.key === ";" && state.sel.length >= 2) {
    alignVertical();
  } else if (e.key === "a" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    state.sel = state.images.map((_, i) => i);
    syncPrimary();
    render();
  }
});

function alignHorizontal() {
  if (state.sel.length < 2) return;
  pushHistory();
  const items = [...state.sel].sort((a, b) => state.images[a].x - state.images[b].x).map(i => state.images[i]);
  const xs = items.map(im => im.x);
  const ys = items.map(im => im.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const avgY = ys.reduce((a, b) => a + b, 0) / ys.length;
  const step = (maxX - minX) / (items.length - 1);
  for (let i = 0; i < items.length; i++) {
    const nx = minX + step * i;
    const ny = avgY;
    if (items[i].clip) {
      items[i].clip.x += nx - items[i].x;
      items[i].clip.y += ny - items[i].y;
    }
    items[i].x = nx;
    items[i].y = ny;
  }
  render();
}

function alignVertical() {
  if (state.sel.length < 2) return;
  pushHistory();
  const items = [...state.sel].sort((a, b) => state.images[a].y - state.images[b].y).map(i => state.images[i]);
  const xs = items.map(im => im.x);
  const ys = items.map(im => im.y);
  const avgX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const step = (maxY - minY) / (items.length - 1);
  for (let i = 0; i < items.length; i++) {
    const nx = avgX;
    const ny = minY + step * i;
    if (items[i].clip) {
      items[i].clip.x += nx - items[i].x;
      items[i].clip.y += ny - items[i].y;
    }
    items[i].x = nx;
    items[i].y = ny;
  }
  render();
}

/* ---------- Layouts ---------- */
function applyLayout(n) {
  const all = state.images;
  if (all.length === 0) {
    toast("先に画像を追加してください");
    return;
  }
  const count = Math.min(n, all.length);
  if (count < 2) {
    toast(`このレイアウトには画像が ${n} 枚必要です`);
    return;
  }
  if (count < n) toast(`画像が ${n} 枚に満たないため ${count} 枚で配置しました`);
  pushHistory();
  const picks = all.slice(-count);

  const W = state.canvasW, H = state.canvasH;
  const pad = Math.min(W, H) * 0.04;
  const slots = computeSlots(count, W, H, pad);

  for (let i = 0; i < count; i++) {
    const s = slots[i];
    const im = picks[i];
    const fs = state.frame === "none" ? 0 : state.frameSize;
    const innerW = Math.max(1, s.w - fs * 2);
    const innerH = Math.max(1, s.h - fs * 2);
    // cover scaling so the photo fills its slot; clip removes overflow
    const sc = Math.max(innerW / im.w, innerH / im.h);
    im.x = s.x + s.w / 2;
    im.y = s.y + s.h / 2;
    im.scale = sc;
    im.rot = 0;
    im.clip = { x: s.x, y: s.y, w: s.w, h: s.h };
  }
  // Move picks to the top of the z-order, others stay behind
  const others = all.filter(im => !picks.includes(im));
  state.images = [...others, ...picks];
  clearSelection();
  render();
}

function computeSlots(n, W, H, p) {
  // returns array of {x,y,w,h}
  if (n === 2) {
    // side by side if landscape, stacked otherwise
    if (W >= H) {
      const w = (W - p * 3) / 2;
      const h = H - p * 2;
      return [
        { x: p, y: p, w, h },
        { x: p * 2 + w, y: p, w, h },
      ];
    } else {
      const w = W - p * 2;
      const h = (H - p * 3) / 2;
      return [
        { x: p, y: p, w, h },
        { x: p, y: p * 2 + h, w, h },
      ];
    }
  }
  if (n === 3) {
    // one big left, two stacked right (or top/bottom for portrait)
    if (W >= H) {
      const wl = (W - p * 3) * 0.58;
      const wr = (W - p * 3) - wl;
      const hr = (H - p * 3) / 2;
      return [
        { x: p, y: p, w: wl, h: H - p * 2 },
        { x: p * 2 + wl, y: p, w: wr, h: hr },
        { x: p * 2 + wl, y: p * 2 + hr, w: wr, h: hr },
      ];
    } else {
      const ht = (H - p * 3) * 0.58;
      const hb = (H - p * 3) - ht;
      const wb = (W - p * 3) / 2;
      return [
        { x: p, y: p, w: W - p * 2, h: ht },
        { x: p, y: p * 2 + ht, w: wb, h: hb },
        { x: p * 2 + wb, y: p * 2 + ht, w: wb, h: hb },
      ];
    }
  }
  if (n === 4) {
    // 2x2 grid
    const w = (W - p * 3) / 2;
    const h = (H - p * 3) / 2;
    return [
      { x: p, y: p, w, h },
      { x: p * 2 + w, y: p, w, h },
      { x: p, y: p * 2 + h, w, h },
      { x: p * 2 + w, y: p * 2 + h, w, h },
    ];
  }
  if (n === 5) {
    // big left, 2x2 right
    if (W >= H) {
      const wl = (W - p * 3) * 0.55;
      const wr = (W - p * 3) - wl;
      const wrh = (wr - p) / 2;
      const hh = (H - p * 3) / 2;
      return [
        { x: p, y: p, w: wl, h: H - p * 2 },
        { x: p * 2 + wl, y: p, w: wrh, h: hh },
        { x: p * 3 + wl + wrh, y: p, w: wrh, h: hh },
        { x: p * 2 + wl, y: p * 2 + hh, w: wrh, h: hh },
        { x: p * 3 + wl + wrh, y: p * 2 + hh, w: wrh, h: hh },
      ];
    } else {
      const ht = (H - p * 3) * 0.55;
      const hb = (H - p * 3) - ht;
      const hbh = (hb - p) / 2;
      const ww = (W - p * 3) / 2;
      return [
        { x: p, y: p, w: W - p * 2, h: ht },
        { x: p, y: p * 2 + ht, w: ww, h: hbh },
        { x: p * 2 + ww, y: p * 2 + ht, w: ww, h: hbh },
        { x: p, y: p * 3 + ht + hbh, w: ww, h: hbh },
        { x: p * 2 + ww, y: p * 3 + ht + hbh, w: ww, h: hbh },
      ];
    }
  }
  return [];
}

for (const n of [2, 3, 4, 5]) {
  document.getElementById(`layout-${n}`).addEventListener("click", () => applyLayout(n));
}

/* ---------- Scatter (バラマキ) ---------- */
function scatter() {
  const n = state.images.length;
  if (n === 0) {
    toast("先に画像を追加してください");
    return;
  }
  pushHistory();
  const W = state.canvasW, H = state.canvasH;
  const short = Math.min(W, H);

  // Even coverage: split canvas into a grid sized roughly to canvas aspect, then
  // place one image per cell with a small jitter inside the cell.
  const aspect = W / H;
  let cols = Math.max(1, Math.round(Math.sqrt(n * aspect)));
  let rows = Math.ceil(n / cols);
  while (cols * rows < n) cols++;
  const cellW = W / cols;
  const cellH = H / rows;

  // shuffled cell indices so the assignment is random but coverage is uniform
  const cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push({ r, c });
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }

  // size so a tile occupies roughly the cell, with some variation
  const baseTarget = Math.min(cellW, cellH) * 1.05;

  for (let i = 0; i < n; i++) {
    const im = state.images[i];
    const cell = cells[i];
    const cx = (cell.c + 0.5) * cellW;
    const cy = (cell.r + 0.5) * cellH;
    // jitter up to ~22% of the cell so tiles don't sit on a visible grid
    const jx = (Math.random() - 0.5) * cellW * 0.44;
    const jy = (Math.random() - 0.5) * cellH * 0.44;
    im.clip = null;
    im.x = cx + jx;
    im.y = cy + jy;
    im.rot = (Math.random() - 0.5) * (Math.PI / 180) * 40; // ±20°
    const target = baseTarget * (0.85 + Math.random() * 0.25); // 85–110%
    im.scale = target / Math.max(im.w, im.h);
  }

  // randomize z-order for a chaotic stack
  for (let i = state.images.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [state.images[i], state.images[j]] = [state.images[j], state.images[i]];
  }
  clearSelection();
  render();
}
document.getElementById("btn-scatter").addEventListener("click", scatter);

/* ---------- Background / Aspect popovers ---------- */
function togglePopover(pop, anchor) {
  // close others
  document.querySelectorAll(".popover.show").forEach(p => { if (p !== pop) p.classList.remove("show"); });
  if (pop.classList.contains("show")) {
    pop.classList.remove("show");
    return;
  }
  const r = anchor.getBoundingClientRect();
  pop.classList.add("show");
  const pr = pop.getBoundingClientRect();
  // anchor below for top toolbar, above for bottom toolbar
  const inBottom = anchor.closest(".toolbar.bottom");
  let top;
  if (inBottom) top = r.top - pr.height - 10;
  else top = r.bottom + 10;
  let left = r.left + r.width / 2 - pr.width / 2;
  left = Math.max(8, Math.min(window.innerWidth - pr.width - 8, left));
  pop.style.top = top + "px";
  pop.style.left = left + "px";
}
window.addEventListener("click", (e) => {
  if (e.target.closest(".popover") || e.target.closest("#frame-size") ||
      e.target.closest("#btn-size") ||
      e.target.closest("#btn-bg") || e.target.closest("#btn-aspect")) return;
  document.querySelectorAll(".popover.show").forEach(p => p.classList.remove("show"));
  sizeBase = null;
});

const popBg = document.getElementById("pop-bg");
const bgBtn = document.getElementById("btn-bg");
bgBtn.addEventListener("click", () => togglePopover(popBg, bgBtn));
function setBg(color) {
  if (state.bg === color) return;
  pushHistory();
  state.bg = color;
  render();
}
document.getElementById("bg-transparent").addEventListener("click", () => setBg("transparent"));
document.getElementById("bg-white").addEventListener("click", () => setBg("#ffffff"));
document.getElementById("bg-black").addEventListener("click", () => setBg("#1d1d1f"));
document.getElementById("bg-gray").addEventListener("click", () => setBg("#e5e5ea"));
document.getElementById("bg-cream").addEventListener("click", () => setBg("#f6f1e7"));
const bgCustom = document.getElementById("bg-custom");
document.getElementById("bg-pick").addEventListener("click", () => bgCustom.click());
bgCustom.addEventListener("input", () => setBg(bgCustom.value));

const popAspect = document.getElementById("pop-aspect");
const aspectBtn = document.getElementById("btn-aspect");
aspectBtn.addEventListener("click", () => togglePopover(popAspect, aspectBtn));
popAspect.querySelectorAll("[data-aspect]").forEach(b => {
  b.addEventListener("click", () => {
    if (state.aspect !== b.dataset.aspect) pushHistory();
    setAspect(b.dataset.aspect);
    popAspect.classList.remove("show");
  });
});

/* ---------- Export ---------- */
function renderForExport() {
  // re-render without selection / handles, and without checkerboard
  const prev = state.sel;
  state.sel = [];
  syncPrimary();
  render(true);
  state.sel = prev;
  syncPrimary();
}

async function copyToClipboard() {
  try {
    renderForExport();
    const blob = await new Promise(res => cvs.toBlob(res, "image/png"));
    if (!blob) throw new Error("blob");
    if (!navigator.clipboard || !window.ClipboardItem) {
      throw new Error("Clipboard API not supported");
    }
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    toast("クリップボードにコピーしました");
  } catch (err) {
    console.error(err);
    toast("コピーできませんでした");
  } finally {
    render();
  }
}

function download() {
  renderForExport();
  const a = document.createElement("a");
  const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
  a.download = `collage-${stamp}.png`;
  a.href = cvs.toDataURL("image/png");
  document.body.appendChild(a);
  a.click();
  a.remove();
  render();
  toast("ダウンロードを開始しました");
}

document.getElementById("btn-copy").addEventListener("click", copyToClipboard);
document.getElementById("btn-download").addEventListener("click", download);

/* ---------- Toast ---------- */
let toastTimer = null;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 1600);
}

/* ---------- Init ---------- */
window.addEventListener("resize", () => { resizeCanvas(); render(); });
setAspect("4:3");
updateFrameButtons();
render();
