/**
 * 覆盖层窗口宿主：每块显示器一个透明全屏窗口（renderer/overlay），负责轮盘/信号/toast 的显示载体。
 * - 平时一律 hide()（Windows 上「非置顶但可见」的透明窗会被画成灰底、挡住桌面和任务栏）
 * - 只在需要时 raiseOverlay() 临时置顶，动画播完自动 lowerOverlays()
 * - 截屏时按引用计数把全部覆盖层 opacity 设 0（hideOverlaysForCapture / restoreOverlaysAfterCapture）
 * - 框选截图进行中（isSnipActive）不抬升、不弹 toast
 * 设置内容通过 initOverlayHost 注入的 getSettings 读取（保持与主进程当前 settings 同步）。
 */
import { BrowserWindow, screen } from 'electron';
import path from 'path';
import { DEFAULT_CLICK_PING, type PingDef, type PingId } from '../shared/pings';
import { actionById, actionOfSlot } from '../shared/actions';
import { DEFAULT_SETTINGS, type Settings } from './settings';
import { getPingDef } from './pingsRegistry';
import { isSnipActive } from './snip';
import { logLine } from './log';

const overlays = new Map<number, BrowserWindow>(); // displayId -> window
let overlayIdleTimer: NodeJS.Timeout | null = null;
// captureRegion 临时把覆盖层透明度设 0 的嵌套计数：期间 raiseOverlay 不抢回 opacity=1，全部结束才恢复
let captureHideDepth = 0;
let getSettings: () => Settings = () => DEFAULT_SETTINGS;

/** 主进程启动时注入当前设置读取器（必须早于 buildOverlays） */
export function initOverlayHost(opts: { getSettings: () => Settings }): void {
  getSettings = opts.getSettings;
}

export type OverlayActionItem = { id: PingId; name: string; icon: string; action: true };

function overlayUrl(): string {
  return path.join(__dirname, '../renderer/overlay/index.html');
}

function createOverlayForDisplay(displayId: number) {
  const d = screen.getAllDisplays().find((x) => x.id === displayId);
  if (!d) return;
  const win = new BrowserWindow({
    x: d.bounds.x,
    y: d.bounds.y,
    width: d.bounds.width,
    height: d.bounds.height,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: false, // 平时不置顶: 否则会盖住自动隐藏的任务栏(鼠标到底部弹不出任务栏)
    focusable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/overlay.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.setIgnoreMouseEvents(true, { forward: true });
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(overlayUrl());
  // 平时保持隐藏: Windows 上 Electron 透明窗在“非置顶且可见”时会被画成不透明灰底, 会盖住桌面/任务栏。
  // 只在需要显示轮盘/信号时 showInactive + 临时置顶, 播完隐藏。
  win.webContents.on('did-finish-load', () => {
    win.webContents.send('overlay:settings', overlaySettings());
  });
  overlays.set(displayId, win);
}

/** 槽位 → overlay 渲染项：信号用 PingDef；动作槽用 { id:'act:<id>', name, icon, action:true } */
export function overlayItemOf(id: PingId): PingDef | OverlayActionItem {
  const actId = actionOfSlot(id);
  if (actId) {
    const a = actionById(actId);
    if (a) return { id, name: a.name, icon: a.icon, action: true };
  }
  return getPingDef(id) ?? getPingDef(DEFAULT_CLICK_PING)!;
}

/** 推给 overlay 的设置快照（两页槽位 + 中心 + 尺寸/时长/音量/勾选项） */
export function overlaySettings() {
  const s = getSettings();
  const defOf = (id: PingId): PingDef => getPingDef(id) ?? getPingDef(DEFAULT_CLICK_PING)!;
  return {
    pages: s.wheelPages.map((page) => page.map((id) => overlayItemOf(id))),
    center: defOf(s.center),
    pingSizePx: s.pingSizePx,
    pingDurationS: s.pingDurationS,
    sound: s.sound,
    tick: s.tick,
    volume: s.volume,
    wheelSizePx: s.wheelSizePx,
  };
}

/** 为每块显示器（重新）创建覆盖层窗口（显示器增减/缩放变化时调用） */
export function buildOverlays() {
  for (const w of overlays.values()) if (!w.isDestroyed()) w.destroy();
  overlays.clear();
  for (const d of screen.getAllDisplays()) createOverlayForDisplay(d.id);
}

/** 取某显示器的覆盖层窗口（没有就按需创建） */
export function overlayFor(displayId: number): BrowserWindow | null {
  let w = overlays.get(displayId);
  if (!w || w.isDestroyed()) {
    createOverlayForDisplay(displayId);
    w = overlays.get(displayId);
  }
  return w ?? null;
}

/** 给某显示器的覆盖层发消息（窗口不存在会按需创建） */
export function overlaySend(displayId: number, channel: string, payload?: unknown): void {
  const w = overlayFor(displayId);
  if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
}

/** 截屏前临时隐藏全部覆盖层（opacity=0，引用计数，可嵌套） */
export function hideOverlaysForCapture(): void {
  captureHideDepth++;
  for (const w of overlays.values()) {
    if (w.isDestroyed()) continue;
    try {
      w.setOpacity(0);
    } catch {
      /* ignore */
    }
  }
}

/** 截屏后恢复覆盖层 opacity=1（仅当没有其它截屏还藏着） */
export function restoreOverlaysAfterCapture(): void {
  captureHideDepth = Math.max(0, captureHideDepth - 1);
  if (captureHideDepth > 0) return;
  for (const w of overlays.values()) {
    if (w.isDestroyed()) continue;
    try {
      w.setOpacity(1);
    } catch {
      /* ignore */
    }
  }
}

/** 把覆盖层抬到最上层(只为显示轮盘/信号)；给了 holdMs 就过一会儿自动放下 */
export function raiseOverlay(win: BrowserWindow, holdMs?: number): void {
  if (win.isDestroyed()) return;
  if (isSnipActive()) {
    logLine('覆盖层 跳过抬升(框选进行中)');
    return;
  }
  try {
    if (captureHideDepth === 0) win.setOpacity(1); // 兜底：之前截屏时可能临时设过 0 透明度；截屏中不抢回
  } catch {
    /* ignore */
  }
  win.setAlwaysOnTop(true, 'screen-saver');
  win.showInactive();
  win.moveTop();
  logLine('覆盖层 临时置顶', holdMs != null ? `(hold ${holdMs}ms)` : '(hold 到松手)');
  if (overlayIdleTimer) {
    clearTimeout(overlayIdleTimer);
    overlayIdleTimer = null;
  }
  if (holdMs != null) {
    overlayIdleTimer = setTimeout(lowerOverlays, holdMs);
  }
}

/** 全部覆盖层取消置顶并隐藏(回到闲置: 不占桌面、不挡任务栏) */
export function lowerOverlays(): void {
  if (overlayIdleTimer) {
    clearTimeout(overlayIdleTimer);
    overlayIdleTimer = null;
  }
  for (const w of overlays.values()) {
    if (w.isDestroyed()) continue;
    w.setAlwaysOnTop(false);
    w.hide();
  }
  logLine('覆盖层 隐藏(让任务栏/桌面可用)');
}

/** 延迟 ms 后降下全部覆盖层（重置之前排的降下定时；ms<=0 立即） */
export function lowerOverlaysIn(ms: number): void {
  if (overlayIdleTimer) clearTimeout(overlayIdleTimer);
  overlayIdleTimer = setTimeout(lowerOverlays, Math.max(0, ms));
}

/** 把当前设置推给所有覆盖层窗口 */
export function pushSettingsToOverlays(): void {
  for (const w of overlays.values()) {
    if (!w.isDestroyed()) w.webContents.send('overlay:settings', overlaySettings());
  }
}

export interface ToastOpts {
  color?: string;
  ms?: number;
  /** 带图时变成截图预览卡：缩略图 dataURL + 副标题 + 锚点（显示器本地 DIP） */
  img?: string;
  sub?: string;
  x?: number;
  y?: number;
}

/** 在覆盖层显示一条 toast 气泡（自动抬覆盖层 + 按时降下；框选进行中跳过） */
export function toast(displayId: number, text: string, opts?: ToastOpts): void {
  const ms = Math.max(400, Number(opts?.ms) || 2000);
  if (isSnipActive()) {
    logLine('toast(框选进行中, 跳过):', text);
    return;
  }
  const w = overlayFor(displayId);
  if (!w || w.isDestroyed()) return;
  raiseOverlay(w, ms + 400);
  if (!w.isDestroyed()) {
    w.webContents.send('toast:show', {
      text,
      color: opts?.color,
      ms,
      ...(opts?.img ? { img: opts.img, sub: opts.sub, x: opts.x, y: opts.y } : {}),
    });
  }
  logLine('toast:', text, ...(opts?.sub ? ['|', opts.sub] : []));
}
