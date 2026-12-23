/** 框选截图窗口渲染层：冻结画面 + 拖拽选区 + 尺寸角标；左键完成、右键/Esc 取消 */
export {};

declare global {
  interface Window {
    pwSnip: {
      onImage: (cb: (p: { dataUrl: string }) => void) => void;
      done: (rect: { x: number; y: number; w: number; h: number }) => void;
      cancel: () => void;
    };
  }
}

const shot = document.getElementById('shot') as HTMLImageElement;
const sel = document.getElementById('sel') as HTMLElement;
const crossX = document.getElementById('crossX') as HTMLElement;
const crossY = document.getElementById('crossY') as HTMLElement;
const hint = document.getElementById('hint') as HTMLElement;
const sizeEl = document.getElementById('size') as HTMLElement;

const MIN_SEL = 8; // 小于 8px 视为误点，不完成
let ready = false;
let dragging = false;
let sx = 0;
let sy = 0;
let rect = { x: 0, y: 0, w: 0, h: 0 };

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(v, hi));

function rectFrom(x0: number, y0: number, x1: number, y1: number): { x: number; y: number; w: number; h: number } {
  const x = clamp(Math.round(Math.min(x0, x1)), 0, window.innerWidth);
  const y = clamp(Math.round(Math.min(y0, y1)), 0, window.innerHeight);
  const r = clamp(Math.round(Math.max(x0, x1)), 0, window.innerWidth);
  const b = clamp(Math.round(Math.max(y0, y1)), 0, window.innerHeight);
  return { x, y, w: Math.max(0, r - x), h: Math.max(0, b - y) };
}

function paint(r: { x: number; y: number; w: number; h: number }): void {
  sel.hidden = false;
  document.body.classList.add('has-sel');
  sel.classList.toggle('tiny', r.w < 30 || r.h < 30);
  sel.style.left = `${r.x}px`;
  sel.style.top = `${r.y}px`;
  sel.style.width = `${r.w}px`;
  sel.style.height = `${r.h}px`;
  sizeEl.hidden = false;
  sizeEl.textContent = `${r.w} × ${r.h}`;
  const sw = sizeEl.offsetWidth || 80;
  const sh = sizeEl.offsetHeight || 24;
  const left = clamp(r.x, 8, Math.max(8, window.innerWidth - sw - 8));
  // 角标优先放选区上方；贴顶时放选区下方（clamp 视口内）
  const top = r.y >= sh + 14 ? r.y - sh - 8 : clamp(r.y + r.h + 8, 8, Math.max(8, window.innerHeight - sh - 8));
  sizeEl.style.left = `${Math.round(left)}px`;
  sizeEl.style.top = `${Math.round(top)}px`;
}

function moveCross(x: number, y: number): void {
  // 拖拽选区时隐藏十字准星（避免线条穿过选区画面）
  if (dragging) {
    crossX.hidden = true;
    crossY.hidden = true;
    return;
  }
  crossX.hidden = false;
  crossY.hidden = false;
  crossX.style.top = `${Math.round(y)}px`;
  crossY.style.left = `${Math.round(x)}px`;
  crossX.style.left = '0px';
  crossY.style.top = '0px';
}

function resetSelection(): void {
  rect = { x: 0, y: 0, w: 0, h: 0 };
  sel.hidden = true;
  sel.classList.remove('tiny');
  document.body.classList.remove('has-sel');
  sizeEl.hidden = true;
  hint.hidden = false;
  crossX.hidden = true;
  crossY.hidden = true;
}

window.pwSnip.onImage((p) => {
  const url = String(p?.dataUrl ?? '');
  if (!url) return;
  shot.src = url;
  shot.style.visibility = 'visible';
  ready = true;
});

window.addEventListener('mousemove', (e) => {
  if (!ready) return;
  moveCross(e.clientX, e.clientY);
  if (!dragging) return;
  rect = rectFrom(sx, sy, e.clientX, e.clientY);
  paint(rect);
});

window.addEventListener('mousedown', (e) => {
  if (!ready || e.button !== 0) return;
  e.preventDefault();
  dragging = true;
  crossX.hidden = true;
  crossY.hidden = true;
  sx = e.clientX;
  sy = e.clientY;
  rect = rectFrom(sx, sy, sx, sy);
  hint.hidden = true;
  paint(rect);
});

window.addEventListener('mouseup', (e) => {
  if (!ready || e.button !== 0 || !dragging) return;
  dragging = false;
  rect = rectFrom(sx, sy, e.clientX, e.clientY);
  if (rect.w < MIN_SEL || rect.h < MIN_SEL) {
    resetSelection();
    return;
  }
  paint(rect);
  // 保持选区显示，主进程收到后销毁窗口并裁剪
  window.pwSnip.done({ x: rect.x, y: rect.y, w: rect.w, h: rect.h });
});

function cancel(): void {
  window.pwSnip.cancel();
}

window.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  cancel();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    cancel();
  }
});
