import { DEFAULT_WHEEL, pingById, TICK_SOUND, iconSrc, soundSrc, type PingDef } from '../../shared/pings';
import { actionById, actionOfSlot } from '../../shared/actions';
import { Wheel } from './wheel';
import { spawnPing } from './pingEffect';

declare global {
  interface Window {
    pw: { on: (channel: string, cb: (payload: any) => void) => void };
  }
}

const pingLayer = document.getElementById('pings') as HTMLElement;
const fxLayer = document.getElementById('fx') as HTMLElement;
const svg = document.getElementById('wheel') as unknown as SVGSVGElement;
const pageLabel = document.getElementById('pageLabel') as HTMLElement;
const wheelTip = document.getElementById('wheelTip') as HTMLElement;
const toastEl = document.getElementById('toast') as HTMLElement;
const toastText = document.getElementById('toastText') as HTMLElement;
const toastDot = document.getElementById('toastDot') as HTMLElement;
const toastImg = document.getElementById('toastImg') as HTMLImageElement;
const toastSub = document.getElementById('toastSub') as HTMLElement;
const zoomEl = document.getElementById('zoom') as HTMLElement;
const zoomImg = document.getElementById('zoomImg') as HTMLImageElement;

/** 轮盘扇区项：普通信号（PingDef）或动作（`act:<id>`，icon 为 data URL，action:true） */
interface OverlayItem {
  id: string;
  name?: string;
  icon: string;
  action?: boolean;
}

interface OverlaySettings {
  pages: OverlayItem[][];
  center: PingDef;
  pingSizePx: number;
  pingDurationS: number;
  sound: boolean;
  tick: boolean;
  volume: number; // 0~100
  /** 轮盘整体尺寸（px，300~900，默认 576；旧主进程无此字段按 576） */
  wheelSizePx?: number;
}

const WHEEL_BASE = 576;
/** 轮盘缩放 k = wheelSizePx / 576（同时用于死区半径与页码标签纵向偏移） */
let wheelK = 1;

function clampWheelSize(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return WHEEL_BASE;
  return Math.max(300, Math.min(900, Math.round(n)));
}

let settings: OverlaySettings = {
  pages: [[], []],
  center: pingById('generic')!,
  pingSizePx: 110,
  pingDurationS: 3.2,
  sound: true,
  tick: true,
  volume: 100,
  wheelSizePx: WHEEL_BASE,
};

/** 当前页（wheel:open / wheel:page 切换） */
let currentPage = 0;

// 音效缓存 (避免每次播放都新建 Audio 造成延迟/卡顿)；key 用 soundSrc 解析后的 URL
const cache = new Map<string, HTMLAudioElement>();
function baseAudio(name: string): HTMLAudioElement | null {
  const src = soundSrc(name);
  if (!src) return null;
  let a = cache.get(src);
  if (!a) {
    a = new Audio(src);
    a.preload = 'auto';
    cache.set(src, a);
  }
  return a;
}
function playSound(name: string, vol = 1): void {
  if (!settings.sound) return;
  try {
    const base = baseAudio(name);
    if (!base) return;
    const a = base.cloneNode(true) as HTMLAudioElement;
    const maxVol = Math.max(0, Math.min(100, Number(settings.volume))) / 100;
    a.volume = Math.max(0, Math.min(1, vol * maxVol));
    void a.play().catch(() => {});
  } catch {
    /* ignore */
  }
}

const wheel = new Wheel(
  svg,
  'PING',
  iconSrc('generic_ping'),
  (slice: number) => {
    if (settings.tick) playSound(TICK_SOUND, 0.5);
    showWheelTip(slice);
  },
  () => wheelK,
);

interface SliceInfo {
  key: string;
  icon: string;
  /** 动作槽：图标下方常显功能名；信号槽不显示（undefined） */
  label?: string;
  /** 悬停提示：动作「名称 · 说明」，信号「名称」 */
  hint: string;
}
let currentItems: SliceInfo[] = [];

/** 某页的轮盘扇区项：信号（PingDef：id/name/icon）或动作（act:<id>：name/icon/action+desc 来自 shared/actions） */
function itemsOf(page: number): SliceInfo[] {
  const list = settings.pages[page] || [];
  const items = list.map((p): SliceInfo => {
    const id = String(p?.id ?? '');
    const icon = iconSrc(String(p?.icon ?? ''));
    const act = p?.action ? actionById(actionOfSlot(id) ?? '') : undefined;
    if (act) {
      const name = String(p?.name || act.name);
      return {
        key: id,
        icon,
        label: name,
        hint: `${name} · ${act.desc}${act.submenu ? ' · 松开进入二级选项' : ''}`,
      };
    }
    const name = String(p?.name ?? '') || pingById(id)?.name || '';
    return { key: id, icon, hint: name };
  });
  currentItems = items;
  return items;
}

/** 显示悬停功能提示（动作 = 名称 + 说明；信号 = 名称）；二级小轮盘/无高亮/无文字时隐藏 */
function showWheelTip(slice: number): void {
  if (submenuActive || slice < 0 || !wheel.isOpen) {
    wheelTip.hidden = true;
    return;
  }
  const hint = currentItems[slice]?.hint || '';
  if (!hint) {
    wheelTip.hidden = true;
    return;
  }
  wheelTip.textContent = hint;
  wheelTip.hidden = false;
  const w = wheelTip.offsetWidth || 140;
  const h = wheelTip.offsetHeight || 30;
  const left = Math.max(8, Math.min(wheel.originX - w / 2, window.innerWidth - w - 8));
  // 放在页码标签下方；若下方放不下则放页码上方；都不行再贴底（不与页码重叠）
  const labelH = pageLabel.hidden ? 0 : pageLabel.offsetHeight || 30;
  const labelTop = Math.max(8, Math.min(wheel.originY + 218 * wheelK, window.innerHeight - labelH - 8));
  let top = labelTop + labelH + 8;
  if (top + h > window.innerHeight - 8) {
    const above = labelTop - h - 8;
    top = above >= 8 ? above : Math.max(8, window.innerHeight - h - 8);
  }
  top = Math.max(8, Math.min(top, window.innerHeight - h - 8));
  wheelTip.style.left = `${Math.round(left)}px`;
  wheelTip.style.top = `${Math.round(top)}px`;
}
function hideWheelTip(): void {
  wheelTip.hidden = true;
}
/** 切页/改设置后：光标不动也刷新当前扇区的提示 */
function refreshWheelTip(): void {
  showWheelTip(wheel.hotIndex);
}

function pageCount(): number {
  return Math.max(1, settings.pages.length);
}

/** 应用轮盘缩放（--k 作用在 #wheel 的 scale；死区/页码随 k 适配；功能名小字反向补偿保持可读） */
function applyWheelScale(): void {
  wheelK = clampWheelSize(settings.wheelSizePx) / WHEEL_BASE;
  svg.style.setProperty('--k', String(wheelK));
  // 屏幕有效字号约 11px：k 小则 SVG 内字号放大（上限 16，避免小轮盘字号占比过大），k 大则缩小（下限 8）
  svg.style.setProperty('--fs-item', `${Math.min(16, Math.max(8, 11 / wheelK)).toFixed(2)}px`);
}

/** 页码标签：轮盘下方显示「第 N 页 / 共 M 页」，纵向偏移随轮盘缩放，按实测宽高收边不溢出窗口 */
function showPageLabel(x: number, y: number): void {
  const n = pageCount();
  pageLabel.textContent = `第 ${currentPage + 1} 页 / 共 ${n} 页`;
  pageLabel.hidden = false;
  const w = pageLabel.offsetWidth || 96;
  const h = pageLabel.offsetHeight || 30;
  const left = Math.max(8, Math.min(x - w / 2, window.innerWidth - w - 8));
  const top = Math.max(8, Math.min(y + 218 * wheelK, window.innerHeight - h - 8));
  pageLabel.style.left = `${Math.round(left)}px`;
  pageLabel.style.top = `${Math.round(top)}px`;
}

/** 二级小轮盘状态复位（wheel:open / wheel:close 时回主模式） */
let submenuActive = false;
function resetSubmenu(): void {
  submenuActive = false;
  wheel.setLabels(null);
}

// ---------------- toast（只显示最新；底部居中玻璃胶囊） ----------------
let toastTimer: number | null = null;
let toastAnchor: { x: number; y: number } | null = null;
/** 预览卡锚定在松手点上方（夹在视口内）；图片加载完成后会再调一次 */
function placeAnchoredToast(): void {
  if (!toastAnchor) return;
  const w = toastEl.offsetWidth || 340;
  const h = toastEl.offsetHeight || 240;
  const left = Math.max(8, Math.min(toastAnchor.x - w / 2, window.innerWidth - w - 8));
  const top = Math.max(8, Math.min(toastAnchor.y - h - 26, window.innerHeight - h - 8));
  toastEl.style.left = `${Math.round(left)}px`;
  toastEl.style.top = `${Math.round(top)}px`;
}
function showToast(p: { text?: string; color?: string; ms?: number; img?: string; sub?: string; x?: number; y?: number }): void {
  const text = String(p?.text ?? '').trim();
  if (!text) return;
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
    toastTimer = null;
  }
  toastText.textContent = text;
  if (p.color) {
    toastDot.hidden = false;
    toastDot.style.background = String(p.color);
  } else {
    toastDot.hidden = true;
    toastDot.style.background = '';
  }
  // 截图预览（可选）
  const img = String(p?.img ?? '');
  if (img) {
    toastImg.src = img;
    toastImg.hidden = false;
    toastEl.classList.add('has-img');
  } else {
    toastImg.removeAttribute('src');
    toastImg.hidden = true;
    toastEl.classList.remove('has-img');
  }
  const sub = String(p?.sub ?? '');
  if (sub) {
    toastSub.textContent = sub;
    toastSub.hidden = false;
  } else {
    toastSub.textContent = '';
    toastSub.hidden = true;
  }
  // 有图 + 锚点（轮盘松手处）：预览卡出现在该点上方，夹在视口内；否则底部居中
  const ax = Number(p?.x);
  const ay = Number(p?.y);
  toastEl.style.left = '';
  toastEl.style.top = '';
  toastEl.hidden = false;
  toastAnchor = img && Number.isFinite(ax) && Number.isFinite(ay) ? { x: ax, y: ay } : null;
  toastImg.onload = () => placeAnchoredToast(); // 图片加载后高度才准，再定位一次
  placeAnchoredToast();
  toastEl.classList.remove('in');
  void toastEl.offsetWidth; // 重新触发进入过渡
  toastEl.classList.add('in');
  const ms = Number.isFinite(Number(p.ms)) && Number(p.ms) > 0 ? Number(p.ms) : 2000;
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('in');
    toastEl.hidden = true;
    toastTimer = null;
  }, ms);
}

// ---------------- 放大镜面板（360×240，光标右下 18px，clamp 屏幕内） ----------------
const ZOOM_W = 360;
const ZOOM_H = 240;
function showZoom(p: { img?: string; x?: number; y?: number }): void {
  const img = String(p?.img ?? '');
  if (!img) return;
  zoomImg.src = img;
  zoomEl.hidden = false;
  const x = Number.isFinite(Number(p?.x)) ? Number(p.x) : 0;
  const y = Number.isFinite(Number(p?.y)) ? Number(p.y) : 0;
  const left = Math.min(Math.max(8, x + 18), Math.max(8, window.innerWidth - ZOOM_W - 8));
  const top = Math.min(Math.max(8, y + 18), Math.max(8, window.innerHeight - ZOOM_H - 8));
  zoomEl.style.left = `${Math.round(left)}px`;
  zoomEl.style.top = `${Math.round(top)}px`;
}
function hideZoom(): void {
  zoomEl.hidden = true;
  zoomImg.removeAttribute('src');
}

// ---------------- 表情动画（放大淡入 → 上浮淡出 + 可选音效） ----------------
function spawnEmote(p: { icon?: string; name?: string; sound?: string; x?: number; y?: number; durationMs?: number }): void {
  const icon = String(p?.icon ?? '');
  if (!icon) return;
  const raw = Number(p?.durationMs);
  const ms = Number.isFinite(raw) && raw > 0 ? Math.max(400, Math.min(10000, Math.round(raw))) : 1800;
  const root = document.createElement('div');
  root.className = 'emote';
  root.style.left = `${Number(p?.x) || 0}px`;
  root.style.top = `${Number(p?.y) || 0}px`;
  root.style.setProperty('--dur', `${ms}ms`);
  const art = document.createElement('div');
  art.className = 'emote-art';
  const img = document.createElement('img');
  img.alt = '';
  img.src = icon;
  art.append(img);
  root.append(art);
  if (p?.name) {
    const nm = document.createElement('div');
    nm.className = 'emote-name';
    nm.textContent = String(p.name);
    root.append(nm);
  }
  fxLayer.append(root);
  setTimeout(() => root.remove(), ms + 160);
  if (p?.sound) playSound(String(p.sound), 1);
}

// 开发/截图调试用: 加 ?dev=1 时暴露截图辅助 (仅调试, 不影响正式运行)
if (location.search.includes('dev')) {
  settings.pages = [DEFAULT_WHEEL.map((id) => pingById(id)!), []];
  applyWheelScale();
  wheel.setItems(itemsOf(0));
  (window as any).__shot = (slice: number, page = 0) => {
    currentPage = page;
    resetSubmenu();
    wheel.setItems(itemsOf(page));
    const cx = 300;
    const cy = 300;
    wheel.open(cx, cy);
    hideWheelTip();
    showPageLabel(cx, cy);
    if (slice >= 0) {
      const mid = -90 + slice * 45;
      const r = 200 * wheelK;
      wheel.move(cx + r * Math.cos((mid * Math.PI) / 180), cy + r * Math.sin((mid * Math.PI) / 180));
    }
  };
  (window as any).__page = (page: number) => {
    currentPage = page;
    wheel.setItems(itemsOf(page));
    refreshWheelTip();
  };
  (window as any).__sub = (title: string, labels: string[]) => {
    submenuActive = true;
    wheel.setLabels(labels);
    wheel.setCenterTitle(title);
  };
  (window as any).__wheel = wheel;
}

function applySettings(s: OverlaySettings): void {
  settings = { ...settings, ...s };
  applyWheelScale();
  wheel.setItems(itemsOf(currentPage));
  refreshWheelTip();
}

window.pw.on('overlay:settings', (s: OverlaySettings) => applySettings(s));
window.pw.on('wheel:open', (p: { x: number; y: number; page?: number }) => {
  currentPage = Number.isInteger(p?.page) ? (p.page as number) : 0;
  resetSubmenu();
  wheel.setItems(itemsOf(currentPage));
  wheel.open(p.x, p.y);
  hideWheelTip();
  showPageLabel(p.x, p.y);
});
window.pw.on('wheel:page', (p: { page: number }) => {
  currentPage = Number.isInteger(p?.page) ? p.page : 0;
  wheel.setItems(itemsOf(currentPage));
  refreshWheelTip();
  // 轮盘打开时才显示页码（关闭状态主进程不会发 wheel:page，这里兜底）
  if (wheel.isOpen && !submenuActive) showPageLabel(wheel.originX, wheel.originY);
});
window.pw.on('wheel:move', (p: { x: number; y: number }) => wheel.move(p.x, p.y));
// 二级小轮盘：切子模式（扇区显示文字标签，中心显示动作名；页码隐藏）；热点仍由 wheel:move 驱动
window.pw.on('wheel:submenu', (p: { title?: string; items?: { key?: string; label?: string }[] }) => {
  const items = Array.isArray(p?.items) ? p.items : [];
  submenuActive = true;
  wheel.setLabels(items.map((it) => String(it?.label ?? '')));
  wheel.setCenterTitle(String(p?.title ?? ''));
  pageLabel.hidden = true;
  hideWheelTip();
});
window.pw.on('wheel:close', () => {
  wheel.close();
  pageLabel.hidden = true;
  hideWheelTip();
  resetSubmenu();
});
window.pw.on('ping:spawn', (p: { def: PingDef; x: number; y: number; tag?: string }) => {
  const def = p?.def;
  if (!def) return;
  spawnPing(pingLayer, def, p.x, p.y, {
    sizePx: settings.pingSizePx,
    durationS: settings.pingDurationS,
    tag: p.tag,
  });
  // 空 sound 表示静音（自定义信号可选无声）
  if (def.sound) playSound(def.sound, 1);
});
window.pw.on('toast:show', (p: { text?: string; color?: string; ms?: number }) => showToast(p));
window.pw.on('zoom:frame', (p: { img?: string; x?: number; y?: number }) => showZoom(p));
window.pw.on('zoom:close', () => hideZoom());
window.pw.on('emote:spawn', (p: { icon?: string; name?: string; sound?: string; x?: number; y?: number; durationMs?: number }) => spawnEmote(p));
