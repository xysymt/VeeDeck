/**
 * 轮盘「动作」执行器（14 个动作）+ 二级小轮盘选项 + 定时（ward/timer）+ 剪贴板历史 + 放大镜。
 *
 * 与主进程(index.ts)解耦：需要的窗口/截图/会话能力通过 initWheelActions(ctx) 注入。
 * 纯校验函数（normalizeTimers / normalizeClipHistory / colorRefToHex / formatRemaining / formatNoteLine）可直接单测。
 */
import { app, clipboard, nativeImage, Notification, screen } from 'electron';
import fs from 'fs';
import path from 'path';
import { type ActionId } from '../shared/actions';
import { type ApiCfg, translateText, ocrImage } from './llm';
import type { Settings } from './settings';
import { getEmotes } from './emotesRegistry';
import type { SnipResult } from './snip';
import { captureScreenRect } from './screenCapture';

export interface SubOption {
  key: string;
  label: string;
  icon?: string;
}
export interface ToastOpts {
  color?: string;
  ms?: number;
  /** 截图预览（dataURL）：有图时 toast 变为预览卡（图片 + 文字 + 副标题） */
  img?: string;
  /** 副标题（如保存的完整路径） */
  sub?: string;
  /** 锚点（DIP，轮盘位置）：有图时预览卡出现在该点上方，不传则底部居中 */
  x?: number;
  y?: number;
}
export interface TimerRec {
  id: string;
  kind: 'ward' | 'timer';
  minutes: number;
  /** 触发时间 epoch ms */
  fireAt: number;
  createdAt: number;
  displayId: number;
  /** 相对该 display 的本地 DIP 坐标（到点截屏位置） */
  x: number;
  y: number;
}
export interface ActionPoint {
  displayId: number;
  localX: number;
  localY: number;
}
export interface TimerInfo {
  id: string;
  kind: 'ward' | 'timer';
  label: string;
  remaining: string;
  remainingMs: number;
}

export interface ActionCtx {
  getSettings(): Settings;
  apiCfg(): ApiCfg;
  capture(displayId: number, localX: number, localY: number): Promise<Buffer | null>;
  /** 框选截图（冻结画面拖拽选区 → 裁剪好的 PNG + 选区中心/尺寸 DIP）；取消返回 null */
  snip(displayId: number): Promise<SnipResult | null>;
  recordShot(png: Buffer, opts?: { newConv?: boolean }): string | null;
  openAsk(opts?: { auto?: boolean }): void;
  openAskNew(): void;
  wardAnalyze(rec: TimerRec, png: Buffer): Promise<void>;
  overlaySend(displayId: number, channel: string, payload: any): void;
  overlayRaise(displayId: number, holdMs?: number): void;
  overlayLowerIn(displayId: number, ms: number): void;
  /** 放大镜期间把覆盖层窗口排除出截屏（避免画面里套画面）；结束恢复 */
  overlaySetCaptureExcluded(displayId: number, on: boolean): void;
  toast(displayId: number, text: string, opts?: ToastOpts): void;
  logLine(...a: any[]): void;
  trayRebuild(): void;
}

let ctx: ActionCtx | null = null;

/** 主进程启动时注入上下文并开启剪贴板监听 / 恢复定时 */
export function initWheelActions(c: ActionCtx): void {
  ctx = c;
  startClipWatch();
  restoreTimers();
}

// ------------------------------------------------------------------ 纯工具
export function formatRemaining(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** COLORREF 0x00BBGGRR -> '#rrggbb' */
export function colorRefToHex(ref: number): string {
  const r = ref & 0xff;
  const g = (ref >> 8) & 0xff;
  const b = (ref >> 16) & 0xff;
  const h = (n: number) => n.toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** BGRA 三个通道 -> '#rrggbb'（nativeImage.toBitmap 的字节序） */
export function pixelBgraToHex(b: number, g: number, r: number): string {
  const h = (n: number) => n.toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

export function truncate(s: string, n: number): string {
  const arr = [...String(s ?? '')];
  if (arr.length <= n) return arr.join('');
  return arr.slice(0, Math.max(1, n - 1)).join('') + '…';
}

/** 便签行：- [YYYY-MM-DD HH:mm] text */
export function formatNoteLine(text: string, d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `- [${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}] ${text}`;
}

// ------------------------------------------------------------------ 定时（ward / timer）持久化
let timers: TimerRec[] = [];
let timersLoaded = false;
const timerHandles = new Map<string, NodeJS.Timeout>();
export const MAX_TIMERS = 16;

/** 归一化定时列表（接受数组或 { timers }）；非法条目丢弃 */
export function normalizeTimers(v: unknown): TimerRec[] {
  const list = Array.isArray(v) ? v : v && typeof v === 'object' ? (v as any).timers : null;
  if (!Array.isArray(list)) return [];
  const out: TimerRec[] = [];
  const seen = new Set<string>();
  for (const it of list) {
    if (out.length >= MAX_TIMERS) break;
    if (!it || typeof it !== 'object') continue;
    const r = it as any;
    const id = typeof r.id === 'string' ? r.id.trim() : '';
    const kind = r.kind === 'ward' || r.kind === 'timer' ? r.kind : null;
    const minutes = Number(r.minutes);
    const fireAt = Number(r.fireAt);
    const createdAt = Number(r.createdAt);
    const displayId = Number(r.displayId);
    const x = Number(r.x);
    const y = Number(r.y);
    if (!id || !kind) continue;
    if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 600) continue;
    if (!Number.isFinite(fireAt) || fireAt <= 0 || !Number.isFinite(createdAt)) continue;
    if (!Number.isFinite(displayId) || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, kind, minutes: Math.round(minutes), fireAt, createdAt, displayId, x, y });
  }
  return out;
}

function timersFile(): string {
  return path.join(app.getPath('userData'), 'timers.json');
}
function persistTimers(): void {
  try {
    const dir = path.dirname(timersFile());
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(timersFile(), JSON.stringify({ version: 1, timers }, null, 2), 'utf-8');
  } catch (e) {
    ctx?.logLine('定时保存失败:', String(e));
  }
}

function notify(title: string, body: string): void {
  try {
    if (Notification?.isSupported?.()) new Notification({ title, body }).show();
  } catch {
    /* 忽略：无通知权限等 */
  }
}

function scheduleTimer(rec: TimerRec): void {
  const old = timerHandles.get(rec.id);
  if (old) clearTimeout(old);
  const delay = Math.max(0, rec.fireAt - Date.now());
  const h = setTimeout(() => {
    void fireTimer(rec.id, 'auto');
  }, Math.min(delay, 0x7ffffffe));
  timerHandles.set(rec.id, h);
}

function restoreTimers(): void {
  if (timersLoaded) return;
  timersLoaded = true;
  try {
    timers = normalizeTimers(JSON.parse(fs.readFileSync(timersFile(), 'utf-8')));
  } catch {
    timers = [];
  }
  const now = Date.now();
  const due = timers.filter((t) => t.fireAt <= now);
  const live = timers.filter((t) => t.fireAt > now);
  timers = live;
  if (due.length) {
    persistTimers();
    const desc = due.map((t) => `${t.kind === 'ward' ? '定时提醒' : '计时器'} ${t.minutes} 分钟`).join('、');
    notify('错过的提醒', `${due.length} 个定时已过期：${desc}`);
    ctx?.logLine('错过的提醒:', due.map((t) => `${t.id}(${t.kind},${t.minutes}m)`).join(', '));
  }
  for (const t of live) scheduleTimer(t);
  if (due.length || live.length) ctx?.trayRebuild();
}

export function addTimer(kind: 'ward' | 'timer', minutes: number, at: ActionPoint): TimerRec {
  const now = Date.now();
  const rec: TimerRec = {
    id: `t:${now.toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`,
    kind,
    minutes,
    fireAt: now + minutes * 60000,
    createdAt: now,
    displayId: at.displayId,
    x: at.localX,
    y: at.localY,
  };
  timers = [...timers, rec];
  timersLoaded = true;
  persistTimers();
  scheduleTimer(rec);
  ctx?.trayRebuild();
  return rec;
}

export function getTimerItems(): TimerInfo[] {
  const now = Date.now();
  return timers
    .slice()
    .sort((a, b) => a.fireAt - b.fireAt)
    .map((t) => ({
      id: t.id,
      kind: t.kind,
      label: t.kind === 'ward' ? '定时提醒' : '计时器',
      remaining: formatRemaining(t.fireAt - now),
      remainingMs: Math.max(0, t.fireAt - now),
    }));
}

export function cancelTimer(id: string): void {
  const h = timerHandles.get(id);
  if (h) clearTimeout(h);
  timerHandles.delete(id);
  const before = timers.length;
  timers = timers.filter((t) => t.id !== id);
  if (timers.length !== before) {
    persistTimers();
    ctx?.logLine('取消定时:', id);
    ctx?.trayRebuild();
  }
}

/** 立即查看（手动触发）：移除定时并执行它的效果 */
export function viewTimer(id: string): void {
  void fireTimer(id, 'manual');
}

export async function fireTimer(id: string, trigger: 'auto' | 'manual' = 'auto'): Promise<void> {
  const h = timerHandles.get(id);
  if (h) clearTimeout(h);
  timerHandles.delete(id);
  const rec = timers.find((t) => t.id === id);
  if (!rec) return;
  timers = timers.filter((t) => t.id !== id);
  persistTimers();
  ctx?.trayRebuild();
  await runTimerEffect(rec, trigger);
}

async function runTimerEffect(rec: TimerRec, trigger: 'auto' | 'manual'): Promise<void> {
  const c = ctx;
  const isWard = rec.kind === 'ward';
  const label = isWard ? '定时提醒' : '计时器';
  const title = trigger === 'auto' ? `${label}到点` : label;
  const body = isWard ? `${rec.minutes} 分钟前标记的位置，已截屏回看` : `${rec.minutes} 分钟计时结束`;
  notify(title, body);
  c?.logLine(label, trigger === 'auto' ? '到点' : '立即查看', '|', rec.minutes, '分钟');
  if (!isWard) {
    c?.toast(rec.displayId, `时间到（${rec.minutes} 分钟）`, { color: '#f59e0b', ms: 3000 });
    return;
  }
  const png = await c?.capture(rec.displayId, rec.x, rec.y);
  const hasAi = !!c?.getSettings().apiKey;
  if (!png) {
    c?.toast(rec.displayId, '定时回看：截屏失败', { color: '#ef4444', ms: 2600 });
    return;
  }
  c?.toast(rec.displayId, `定时回看：${rec.minutes} 分钟前的位置`, { color: '#3b82f6', ms: 2200 });
  if (hasAi && c?.wardAnalyze) {
    await c.wardAnalyze(rec, png);
  } else if (c) {
    // 未配置 AI：截屏存成新会话并打开截图助手
    c.recordShot(png, { newConv: true });
    c.openAsk({ auto: false });
  }
}

// ------------------------------------------------------------------ 剪贴板历史
export const CLIP_MAX = 20;
let clipItems: string[] = [];
let clipLoaded = false;
let clipTimer: NodeJS.Timeout | null = null;
let clipLastText = '';

/** 归一化剪贴板历史（数组或 { items }）：非空字符串、去重，最多 CLIP_MAX 条 */
export function normalizeClipHistory(v: unknown): string[] {
  const list = Array.isArray(v) ? v : v && typeof v === 'object' ? (v as any).items : null;
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const it of list) {
    if (out.length >= CLIP_MAX) break;
    if (typeof it !== 'string') continue;
    const t = it.trim().slice(0, 2000);
    if (!t || out.includes(t)) continue;
    out.push(t);
  }
  return out;
}

function clipFile(): string {
  return path.join(app.getPath('userData'), 'clipboard-history.json');
}
function loadClip(): void {
  if (clipLoaded) return;
  clipLoaded = true;
  try {
    clipItems = normalizeClipHistory(JSON.parse(fs.readFileSync(clipFile(), 'utf-8')));
  } catch {
    clipItems = [];
  }
}
function persistClip(): void {
  try {
    const dir = path.dirname(clipFile());
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(clipFile(), JSON.stringify({ version: 1, items: clipItems }, null, 2), 'utf-8');
  } catch {
    /* ignore */
  }
}
export function getClipHistory(): string[] {
  loadClip();
  return [...clipItems];
}
export function recordClip(text: string): void {
  loadClip();
  const t = String(text ?? '').trim().slice(0, 2000);
  if (!t) return;
  if (clipItems[0] === t) return;
  clipItems = [t, ...clipItems.filter((x) => x !== t)].slice(0, CLIP_MAX);
  persistClip();
}
export function startClipWatch(): void {
  if (clipTimer) return;
  loadClip();
  try {
    clipLastText = clipboard.readText() || '';
  } catch {
    clipLastText = '';
  }
  clipTimer = setInterval(() => {
    let text = '';
    try {
      text = clipboard.readText() || '';
    } catch {
      return;
    }
    if (!text || text === clipLastText) return;
    clipLastText = text;
    recordClip(text);
  }, 700);
  try {
    (clipTimer as any).unref?.();
  } catch {
    /* ignore */
  }
}
export function stopClipWatch(): void {
  if (clipTimer) {
    clearInterval(clipTimer);
    clipTimer = null;
  }
}

// ------------------------------------------------------------------ 二级小轮盘选项
export interface Submenu {
  title: string;
  options: SubOption[];
  /** 子项为 0 时的 toast 提示 */
  emptyText: string;
}

export function submenuOf(action: ActionId): Submenu {
  const s = ctx?.getSettings();
  switch (action) {
    case 'shot':
      return {
        title: '截屏',
        emptyText: '',
        options: [
          { key: 'copy', label: '复制到剪贴板' },
          { key: 'ask', label: '问 AI 分析' },
          { key: 'save', label: '保存为图片' },
        ],
      };
    case 'ward':
      return {
        title: '定时提醒',
        emptyText: '',
        options: [15, 30, 60].map((m) => ({ key: String(m), label: `${m} 分钟后提醒` })),
      };
    case 'timer':
      return {
        title: '计时器',
        emptyText: '',
        options: [5, 15, 25].map((m) => ({ key: String(m), label: `${m} 分钟计时` })),
      };
    case 'phrase': {
      const list = (s?.quickPhrases ?? []).slice(0, 8);
      return {
        title: '快捷语',
        emptyText: '还没有快捷语（设置 → 效果 里添加）',
        options: list.map((p, i) => ({ key: String(i), label: truncate(p, 12) })),
      };
    }
    case 'clip': {
      const list = getClipHistory().slice(0, 8);
      return {
        title: '剪贴板历史',
        emptyText: '剪贴板历史是空的',
        options: list.map((t, i) => ({ key: String(i), label: truncate(t.replace(/\s+/g, ' '), 12) })),
      };
    }
    case 'media':
      return {
        title: '媒体控制',
        emptyText: '',
        options: [
          { key: 'play', label: '播放 / 暂停' },
          { key: 'prev', label: '上一首' },
          { key: 'next', label: '下一首' },
        ],
      };
    case 'assistant':
      return {
        title: '截图助手',
        emptyText: '',
        options: [
          { key: 'new', label: '新对话' },
          { key: 'history', label: '历史对话' },
        ],
      };
    case 'emote': {
      const list = getEmotes().slice(0, 8);
      return {
        title: '表情',
        emptyText: '还没有表情（设置 → 外观 里添加）',
        options: list.map((e) => ({ key: e.id, label: truncate(e.name, 8), icon: e.icon })),
      };
    }
    default:
      return { title: '', emptyText: '', options: [] };
  }
}

// ------------------------------------------------------------------ 系统键 / 取色 / 放大镜
const VK_MEDIA_NEXT_TRACK = 0xb0;
const VK_MEDIA_PREV_TRACK = 0xb1;
const VK_MEDIA_PLAY_PAUSE = 0xb3;
const VK_VOLUME_MUTE = 0xad;

let kbdApi: any = null;
function sendVk(vk: number): boolean {
  try {
    if (!kbdApi) {
      const koffi = require('koffi');
      const user32 = koffi.load('user32.dll');
      kbdApi = {
        keybd_event: user32.func('void __stdcall keybd_event(uint8 bVk, uint8 bScan, uint32 dwFlags, uintptr_t dwExtraInfo)'),
      };
    }
    kbdApi.keybd_event(vk, 0, 0, 0);
    kbdApi.keybd_event(vk, 0, 2, 0);
    return true;
  } catch (e) {
    ctx?.logLine('键注入失败:', String(e));
    return false;
  }
}
/** 供自测/诊断用：直接发一个 VK 键（按下+抬起） */
export function sendVkForTest(vk: number): boolean {
  return sendVk(vk);
}
export const VK = {
  MUTE: VK_VOLUME_MUTE,
  PLAY_PAUSE: VK_MEDIA_PLAY_PAUSE,
  PREV: VK_MEDIA_PREV_TRACK,
  NEXT: VK_MEDIA_NEXT_TRACK,
} as const;

let cursorApi: any = null;
function getCursorPhysical(): { x: number; y: number } | null {
  try {
    if (!cursorApi) {
      const koffi = require('koffi');
      const user32 = koffi.load('user32.dll');
      const POINT = koffi.struct('PwCursorPoint', { x: 'int32', y: 'int32' });
      cursorApi = { koffi, POINT, GetCursorPos: user32.func('int __stdcall GetCursorPos(void* p)') };
    }
    const buf = Buffer.alloc(cursorApi.koffi.sizeof(cursorApi.POINT));
    if (!cursorApi.GetCursorPos(buf)) return null;
    const pt = cursorApi.koffi.decode(buf, cursorApi.POINT);
    return { x: pt.x, y: pt.y };
  } catch {
    return null;
  }
}

/** 读取屏幕物理坐标 (x,y) 处 1 像素颜色 '#rrggbb'（GDI 抓 1x1 再读位图） */
export function readPixelAt(x: number, y: number): string | null {
  try {
    const png = captureScreenRect(Math.round(x), Math.round(y), 1, 1);
    if (!png) return null;
    const img = nativeImage.createFromBuffer(png);
    if (img.isEmpty()) return null;
    const bmp = img.toBitmap(); // BGRA
    if (!bmp || bmp.length < 4) return null;
    return pixelBgraToHex(bmp[0], bmp[1], bmp[2]);
  } catch {
    return null;
  }
}

/** 取光标处 1 像素颜色 '#rrggbb'（物理像素坐标由 GetCursorPos 提供） */
export function readPixelAtCursor(): string | null {
  const pc = getCursorPhysical();
  if (!pc) return null;
  return readPixelAt(pc.x, pc.y);
}

const ZOOM_MS = 6000;
const ZOOM_SRC_W = 120;
const ZOOM_SRC_H = 80;
const ZOOM_OUT_W = 360;
const ZOOM_OUT_H = 240;
let zoomActive = false;
let zoomTimer: NodeJS.Timeout | null = null;
let zoomDisplayId = 0;
let zoomStartedAt = 0;

function zoomFrame(): void {
  if (!zoomActive || !ctx) return;
  const pc = getCursorPhysical();
  if (!pc) return;
  const cur = screen.getCursorScreenPoint();
  const disp = screen.getDisplayNearestPoint(cur);
  const scale = disp.scaleFactor || 1;
  const w = Math.max(1, Math.round(ZOOM_SRC_W * scale));
  const h = Math.max(1, Math.round(ZOOM_SRC_H * scale));
  const png = captureScreenRect(Math.round(pc.x - w / 2), Math.round(pc.y - h / 2), w, h);
  if (!png) return;
  try {
    const img = nativeImage.createFromBuffer(png).resize({ width: ZOOM_OUT_W, height: ZOOM_OUT_H });
    if (img.isEmpty()) return;
    const url = 'data:image/png;base64,' + img.toPNG().toString('base64');
    ctx.overlaySend(disp.id, 'zoom:frame', { img: url, x: cur.x - disp.bounds.x, y: cur.y - disp.bounds.y });
  } catch {
    /* ignore */
  }
}

export function startZoom(at: ActionPoint): void {
  if (!ctx) return;
  stopZoom(false);
  const disp = screen.getAllDisplays().find((x) => x.id === at.displayId) ?? screen.getPrimaryDisplay();
  zoomDisplayId = disp.id;
  zoomActive = true;
  zoomStartedAt = Date.now();
  ctx.overlayRaise(zoomDisplayId, ZOOM_MS + 800);
  ctx.overlaySetCaptureExcluded(zoomDisplayId, true);
  zoomFrame();
  zoomTimer = setInterval(() => {
    if (!zoomActive) return;
    if (Date.now() - zoomStartedAt >= ZOOM_MS) {
      stopZoom(true);
      return;
    }
    zoomFrame();
  }, 33);
  ctx.logLine('放大镜开始 display=', zoomDisplayId);
}

export function stopZoom(sendClose = true): void {
  if (!zoomActive) return;
  zoomActive = false;
  if (zoomTimer) {
    clearInterval(zoomTimer);
    zoomTimer = null;
  }
  const id = zoomDisplayId;
  ctx?.overlaySetCaptureExcluded(id, false);
  if (sendClose) ctx?.overlaySend(id, 'zoom:close', {});
  ctx?.overlayLowerIn(id, sendClose ? 300 : 0);
  ctx?.logLine('放大镜结束');
}

export function isZoomActive(): boolean {
  return zoomActive;
}

// ------------------------------------------------------------------ 便签
function notesFile(): string {
  return path.join(app.getPath('userData'), 'notes.md');
}
function appendNote(text: string): boolean {
  try {
    const line = formatNoteLine(text.replace(/\r?\n+/g, ' ').trim());
    const f = notesFile();
    const dir = path.dirname(f);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(f, line + '\n', 'utf-8');
    return true;
  } catch {
    return false;
  }
}

/** 保存截图到 图片/VeeDeck/ping-YYYYMMDD-HHmmss.png；同秒重名自动加 -2/-3…（wx 独占创建，不覆盖） */
export function saveShotPng(png: Buffer): { rel: string; full: string } | null {
  try {
    const dir = path.join(app.getPath('pictures'), 'VeeDeck');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    const base = `ping-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    let name = '';
    for (let i = 1; i <= 999; i++) {
      const cand = i === 1 ? `${base}.png` : `${base}-${i}.png`;
      try {
        fs.writeFileSync(path.join(dir, cand), png, { flag: 'wx' });
        name = cand;
        break;
      } catch (e: any) {
        if (e?.code !== 'EEXIST') throw e;
      }
    }
    if (!name) return null;
    return { rel: `图片/VeeDeck/${name}`, full: path.join(dir, name) };
  } catch {
    return null;
  }
}

function pngDataUrl(png: Buffer): string {
  return 'data:image/png;base64,' + png.toString('base64');
}

// ------------------------------------------------------------------ 动作执行
export async function runAction(action: ActionId, opt: string | undefined, at: ActionPoint): Promise<void> {
  const c = ctx;
  if (!c) return;
  const s = c.getSettings();
  const { displayId, localX, localY } = at;
  const hasAi = !!s.apiKey;
  c.logLine('动作:', action, opt || '', '@ display', displayId, Math.round(localX), Math.round(localY));

  switch (action) {
    case 'shot': {
      // 先让用户框选屏幕区域（冻结画面 + 拖拽选区；右键/Esc 取消）
      const got = await c.snip(displayId);
      if (!got) {
        c.logLine('截图已取消（未选择区域）');
        c.toast(displayId, '已取消截图', { color: '#f59e0b', ms: 1400 });
        return;
      }
      const { png } = got;
      const dim = `${got.w}×${got.h}`;
      c.logLine('框选截图:', dim, '@', Math.round(got.x), Math.round(got.y), '|', opt || 'ask');
      if (opt === 'copy') {
        clipboard.writeImage(nativeImage.createFromBuffer(png));
        // 预览卡：缩略图 + 「已复制到剪贴板 · Ctrl+V 粘贴」，锚定在框选区域中心上方
        c.toast(displayId, `截图已复制到剪贴板（${dim}） · Ctrl+V 粘贴`, {
          color: '#22c55e', ms: 2800, img: pngDataUrl(png), x: got.x, y: got.y,
        });
      } else if (opt === 'save') {
        const saved = saveShotPng(png);
        if (saved) {
          c.logLine('截图已保存:', saved.full);
          c.toast(displayId, `截图已保存（${dim}）`, {
            color: '#22c55e', ms: 3600, img: pngDataUrl(png), sub: saved.full, x: got.x, y: got.y,
          });
        } else {
          c.toast(displayId, '保存截图失败', { color: '#ef4444', ms: 2600 });
        }
      } else {
        // ask（默认）：新会话 + 打开截图助手自动分析
        const cid = c.recordShot(png);
        c.logLine('动作截屏 -> 问 AI, 会话', cid, '| 框选', dim);
        c.openAsk();
      }
      return;
    }
    case 'ward': {
      const m = Math.round(Number(opt));
      if (!Number.isFinite(m) || m <= 0) return;
      const rec = addTimer('ward', m, at);
      c.logLine('定时提醒已设置:', m, '分钟 | id=', rec.id);
      c.toast(displayId, `定时提醒已设置: ${m} 分钟后`, { color: '#f59e0b' });
      return;
    }
    case 'timer': {
      const m = Math.round(Number(opt));
      if (!Number.isFinite(m) || m <= 0) return;
      const rec = addTimer('timer', m, at);
      c.logLine('计时器已开始:', m, '分钟 | id=', rec.id);
      c.toast(displayId, `计时器已开始: ${m} 分钟`, { color: '#f59e0b' });
      return;
    }
    case 'phrase': {
      const idx = Number(opt);
      const text = (s.quickPhrases ?? [])[idx];
      if (!text) {
        c.toast(displayId, '没有这条快捷语', { color: '#f59e0b' });
        return;
      }
      clipboard.writeText(text);
      c.toast(displayId, `已复制: ${truncate(text, 24)}`, { color: '#22c55e' });
      return;
    }
    case 'clip': {
      const idx = Number(opt);
      const text = getClipHistory()[idx];
      if (!text) {
        c.toast(displayId, '这条剪贴板历史已不存在', { color: '#f59e0b' });
        return;
      }
      clipboard.writeText(text);
      c.toast(displayId, `已复制: ${truncate(text.replace(/\s+/g, ' '), 24)}`, { color: '#22c55e' });
      return;
    }
    case 'media': {
      const map: Record<string, { vk: number; label: string }> = {
        play: { vk: VK_MEDIA_PLAY_PAUSE, label: '播放 / 暂停' },
        prev: { vk: VK_MEDIA_PREV_TRACK, label: '上一首' },
        next: { vk: VK_MEDIA_NEXT_TRACK, label: '下一首' },
      };
      const m = map[opt || 'play'] || map.play;
      const ok = sendVk(m.vk);
      c.toast(displayId, ok ? `媒体: ${m.label}` : '媒体键发送失败', { color: ok ? '#3b82f6' : '#ef4444' });
      return;
    }
    case 'assistant': {
      if (opt === 'new') c.openAskNew();
      else c.openAsk({ auto: false });
      return;
    }
    case 'mute': {
      const ok = sendVk(VK_VOLUME_MUTE);
      c.toast(displayId, ok ? '已切换系统静音' : '静音键发送失败', { color: ok ? '#3b82f6' : '#ef4444' });
      return;
    }
    case 'ocr': {
      if (!hasAi) {
        c.toast(displayId, '未配置 API Key（截图助手右上角「模型设置」）', { color: '#f59e0b' });
        return;
      }
      const got = await c.snip(displayId);
      if (!got) {
        c.toast(displayId, '已取消 OCR', { color: '#f59e0b', ms: 1400 });
        return;
      }
      c.logLine('OCR 框选:', `${got.w}×${got.h}`);
      try {
        const text = ((await ocrImage(got.png, c.apiCfg())) || '').trim();
        if (!text) {
          c.toast(displayId, '没有识别到文字', { color: '#f59e0b' });
          return;
        }
        clipboard.writeText(text);
        c.toast(displayId, `OCR: ${truncate(text.replace(/\s+/g, ' '), 40)}`, { color: '#3b82f6', ms: 2600 });
      } catch (e: any) {
        c.toast(displayId, `OCR 失败: ${truncate(e?.message || String(e), 40)}`, { color: '#ef4444', ms: 3000 });
      }
      return;
    }
    case 'picker': {
      const hex = readPixelAtCursor();
      if (!hex) {
        c.toast(displayId, '取色失败', { color: '#ef4444' });
        return;
      }
      clipboard.writeText(hex);
      c.logLine('取色:', hex);
      c.toast(displayId, `取色 ${hex}`, { color: hex, ms: 2600 });
      return;
    }
    case 'zoom':
      startZoom(at);
      return;
    case 'note': {
      const text = (clipboard.readText() || '').trim();
      if (!text) {
        c.toast(displayId, '剪贴板没有文字，无法记便签', { color: '#f59e0b' });
        return;
      }
      const ok = appendNote(text);
      c.toast(displayId, ok ? `已记入便签: ${truncate(text.replace(/\s+/g, ' '), 24)}` : '便签写入失败', { color: ok ? '#22c55e' : '#ef4444' });
      return;
    }
    case 'translate': {
      if (!hasAi) {
        c.toast(displayId, '未配置 API Key（截图助手右上角「模型设置」）', { color: '#f59e0b' });
        return;
      }
      const text = (clipboard.readText() || '').trim();
      if (!text) {
        c.toast(displayId, '剪贴板没有文字', { color: '#f59e0b' });
        return;
      }
      try {
        const out = ((await translateText(text, c.apiCfg())) || '').trim();
        if (!out) {
          c.toast(displayId, '翻译结果为空', { color: '#f59e0b' });
          return;
        }
        clipboard.writeText(out);
        c.toast(displayId, `译文: ${truncate(out.replace(/\s+/g, ' '), 40)}`, { color: '#3b82f6', ms: 2600 });
      } catch (e: any) {
        c.toast(displayId, `翻译失败: ${truncate(e?.message || String(e), 40)}`, { color: '#ef4444', ms: 3000 });
      }
      return;
    }
    case 'emote': {
      const e = getEmotes().find((x) => x.id === opt);
      if (!e) {
        c.toast(displayId, '这个表情已不存在', { color: '#f59e0b' });
        return;
      }
      c.overlayRaise(displayId, e.durationMs + 800);
      c.overlaySend(displayId, 'emote:spawn', {
        icon: e.icon,
        name: e.name,
        sound: e.sound || undefined,
        x: localX,
        y: localY,
        durationMs: e.durationMs,
      });
      c.logLine('表情:', e.name, '|', e.durationMs + 'ms');
      return;
    }
    default:
      return;
  }
}
