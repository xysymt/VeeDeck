import { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, net, screen, shell, dialog, Notification } from 'electron';
import fs from 'fs';
import path from 'path';
import { pickSlice, WHEEL } from '../shared/wheelGeometry';
import { DEFAULT_CLICK_PING, WHEEL_PAGES, type PingId } from '../shared/pings';
import { actionById, actionOfSlot, type ActionId } from '../shared/actions';
import { openSnip, registerSnipIpc, isSnipActive, cancelSnip, beginSnipHold, endSnipHold, type SnipResult } from './snip';
import { logLine, fgClass, isTypingContext } from './log';
import { parseTrigger, modsMatch, type TriggerSpec, type QuickSpec } from './hotkeySpec';
import {
  buildOverlays,
  overlayFor,
  overlaySend as sendOverlay,
  raiseOverlay,
  lowerOverlays,
  lowerOverlaysIn,
  pushSettingsToOverlays,
  initOverlayHost,
  toast,
} from './overlayHost';
import { captureRegion, getLastCapture, setLastCapture } from './capture';
import {
  loadSettings,
  saveSettings,
  normalizeSettings,
  cleanupPingRefs,
  DEFAULT_REPEAT_KEY,
  type Settings,
  DEFAULT_SETTINGS,
} from './settings';
import {
  initWheelActions,
  runAction,
  submenuOf,
  getTimerItems,
  cancelTimer,
  viewTimer,
  isZoomActive,
  stopZoom,
  type ActionCtx,
  type SubOption,
  type TimerRec,
} from './wheelActions';
import { getEmotes, saveEmotes } from './emotesRegistry';
import {
  applyTheme,
  applyWindowTheme,
  broadcastTheme,
  themeState,
  windowBg,
  setThemeWindowProvider,
} from './windowTheme';
import { getPingDef, getCustomPings, saveCustomPings } from './pingsRegistry';
import { testKey, cancelActiveRequests, summarizeConvTitle, deriveTitleFromAnswer } from './llm';
import { runAgent, type Reply } from './agent';
import { imeGetOpenStatus, imeSetOpenStatus, imeWindow } from './ime';
import { isFullscreenForeground, fullscreenDebug } from './fullscreen';
import { installSwallowHook, uninstallSwallowHook, lastHookError } from './swallowHook';
import { renderRich } from './markdown';
import { formatTrigger, formatCanonical, type TriggerMeta } from './trigger';
import { buildTrayTemplate, trayTooltip } from './trayMenu';
import {
  startConv,
  addTurn,
  listConvs,
  getConv,
  removeConv,
  attachShot,
  clearConvs,
  convsInfo,
  renameConv,
  updateLastTurn,
  type ConvTurn,
} from './conversations';

const DRAG_THRESHOLD_PX = 8;

// uiohook 容错加载 (打包后原生模块若加载失败, 不能让整个程序崩掉)
// uiohook 的键码不是 Windows VK 码: UiohookKey.V = 47 (不是 0x56/86)
const V_KEYCODE = 47; // 'V'
const Q_KEYCODE = 16; // 'Q'
const TAB_KEYCODE = 15; // 'Tab'（轮盘打开时切页）
/** 固定热键: Ctrl+Alt+Q = 打开/唤出截图助手(不呼出转盘、不截屏; 后续版本再做可配置) */
const ASK_HOTKEY_MODS = { alt: true, ctrl: true, shift: false, meta: false };
/** 修饰键的 uiohook 键码(左右各一), 松开任意一个就允许下次触发 */
const MOD_KEYCODES = [29, 3613, 56, 3640]; // Ctrl / CtrlRight / Alt / AltRight
/** Ctrl+Alt+Q 按住不连发: 触发后置 true, Q(或修饰键)松开才复位 */
let askHotkeyHeld = false;

// ---- 可自定义的唤出快捷键 (默认 Alt+V)；配置串的解析/匹配见 hotkeySpec.ts ----
let uiohookKeys: any = null; // uiohook 键码表 (启动加载 uiohook 时赋值)
let triggerSpec: TriggerSpec | null = null;
/** 当前实际生效快捷键的展示串（托盘/工具提示/日志/app:meta/runAgent 共用） */
let triggerView: TriggerMeta = formatTrigger('Alt+V');
/** 暂停/恢复快捷键(固定 Ctrl+Alt+P) */
let pauseSpec: TriggerSpec | null = null;

// ---- 独立发信号热键(quickKeys) 与「重发上一个信号」(repeatKey) ----
let quickSpecs: QuickSpec[] = [];
let repeatSpec: TriggerSpec | null = null;
let repeatHeld = false;
/** 最近一次发出的信号(重发上一个信号用) */
let lastPingId: PingId | null = null;
/** 同信号 250ms 内去重 */
let lastEmit: { id: PingId; at: number } | null = null;


/** 按当前设置决定是否安装"吞键"钩子 */
function getSwallowError(): string {
  return lastHookError || '未知';
}
function applySwallowHook(): void {
  const spec = triggerSpec;
  const want = Boolean(settings?.swallowTrigger) && !!spec && spec.kind === 'key' && !!spec.swallow && !!spec.vk;
  if (!want) {
    uninstallSwallowHook();
    return;
  }
  const ok = installSwallowHook({
    spec: () =>
      triggerSpec && triggerSpec.kind === 'key' && triggerSpec.vk
        ? {
            vk: triggerSpec.vk,
            alt: triggerSpec.alt,
            ctrl: triggerSpec.ctrl,
            shift: triggerSpec.shift,
            meta: triggerSpec.meta,
            swallow: Boolean(triggerSpec.swallow),
          }
        : null,
    enabled: () => enabled,
    onTrigger: () => {
      // 按住触发键自动连发：轮盘已开 / 框选进行中时静默忽略（不刷日志）
      if (wheelState || isSnipActive()) return;
      logLine('快捷键(吞键钩子) -> 打开转盘');
      openWheel(true);
    },
  });
  logLine(
    '吞键钩子',
    ok ? '已安装(触发键不会透传给前台应用)' : '安装失败, 回退为监听模式(触发键会透传)',
    ok ? '' : '原因: ' + getSwallowError(),
  );
}

function refreshTrigger(): void {
  const raw = String(settings?.triggerKey || DEFAULT_SETTINGS.triggerKey || '').trim() || DEFAULT_SETTINGS.triggerKey;
  triggerSpec = parseTrigger(uiohookKeys, raw);
  triggerView = triggerSpec ? formatTrigger(raw, settings?.lang === 'en' ? 'en' : 'zh') : formatCanonical(null, settings?.lang === 'en' ? 'en' : 'zh');
  if (!triggerSpec) triggerSpec = parseTrigger(uiohookKeys, 'Alt+V');
  pauseSpec = parseTrigger(uiohookKeys, 'Ctrl+Alt+P');
  // 独立发信号热键与重发热键（settings 校验已保证合法；这里解析成 uiohook 键码）
  quickSpecs = [];
  for (const q of settings?.quickKeys ?? []) {
    const sp = parseTrigger(uiohookKeys, q.key);
    if (!sp) continue;
    quickSpecs.push({ ...sp, ping: q.ping, held: false });
  }
  repeatSpec = parseTrigger(uiohookKeys, settings?.repeatKey || DEFAULT_REPEAT_KEY) ?? parseTrigger(uiohookKeys, DEFAULT_REPEAT_KEY);
  repeatHeld = false;
  if (quickSpecs.length) {
    logLine('独立热键 =', quickSpecs.map((q) => `${q.name || 'Mouse' + q.code}->${q.ping}`).join(', '), '| 重发 =', settings?.repeatKey || DEFAULT_REPEAT_KEY);
  }
  trayRebuild?.(); // 快捷键/暂停文案变了，重建托盘菜单和工具提示
  logLine(
    '唤出快捷键 =',
    triggerView.effectiveKey,
    triggerView.fallback ? `(原配置 "${raw}" 无效, 已回退 Alt+V)` : '(已生效)',
    '|',
    triggerView.menuLine,
  );
}
let uIOhook: any = null;

process.on('uncaughtException', (e: any) => logLine('UNCAUGHT', e?.stack || e));
process.on('unhandledRejection', (e: any) => logLine('REJECTION', (e && e.stack) || e));

// 固定 userData 目录: 便携版每次解压到不同临时目录, 若 userData 也随之变化,
// requestSingleInstanceLock 就无法共享锁 -> 会开出多个实例。这里强制统一。
try {
  const os = require('os');
  const roaming = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  app.setPath('userData', path.join(roaming, 'VeeDeck'));
} catch {
  /* ignore */
}

let settings: Settings;
let tray: Tray | null = null;
let trayRebuild: (() => void) | null = null;
let settingsWin: BrowserWindow | null = null;
let askWin: BrowserWindow | null = null;
let enabled = true;

interface WheelState {
  displayId: number;
  ox: number; // 全局 DIP
  oy: number;
  /** 当前页 0..WHEEL_PAGES-1（滚轮翻页） */
  page: number;
  /** main = 主轮盘；sub = 动作的二级小轮盘（左键确认 / 右键 Esc 取消 / 滚轮不翻页） */
  mode: 'main' | 'sub';
  sub?: { action: ActionId; options: SubOption[] };
}
let wheelState: WheelState | null = null;
/** 上次停在的轮盘页（wheelOpenPage='last' 用；进程内记忆） */
let lastWheelPage = 0;
let pollTimer: NodeJS.Timeout | null = null;
let lastCapturePng: Buffer | null = null;
let currentConvId: string | null = null;
/** 会话 id -> 截图原始 PNG（本轮进程的截图；旧会话从 conversations.json 还原 JPEG） */
const convPngs = new Map<string, Buffer>();

/** 会话的多轮上下文：直接由这个会话自己的 turns 生成（最近 4 轮），不会串到别的会话 */
function historyOfConv(convId: string): { role: 'user' | 'assistant'; content: string }[] {
  const c = getConv(convId);
  const out: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const t of (c?.turns ?? []).slice(-4)) {
    out.push({ role: 'user', content: t.q });
    out.push({ role: 'assistant', content: (t.a || '').slice(0, 4000) });
  }
  return out;
}

/** 会话对应的截图 PNG：优先用捕获时的原图；否则从保存的 JPEG 还原 */
function pngOfConv(convId: string): Buffer | null {
  const hit = convPngs.get(convId);
  if (hit) return hit;
  const c = getConv(convId);
  if (!c?.img) return null;
  try {
    const b64 = c.img.replace(/^data:image\/[a-z]+;base64,/, '');
    const png = nativeImage.createFromBuffer(Buffer.from(b64, 'base64')).toPNG();
    convPngs.set(convId, png);
    return png;
  } catch {
    return null;
  }
}
let imeWasOpen: boolean | null = null; // 打开转盘前输入法是否开着(松手恢复)
let imeWin: any = null; // 打开时那个窗口的 IME 句柄, 松手只恢复它

/** 轮盘缩放系数 k = wheelSizePx / 576（与 overlay 的 scale(k) 一致；死区/阈值按它缩放） */
function wheelScale(): number {
  const px = Number(settings?.wheelSizePx);
  const v = Number.isFinite(px) ? Math.max(300, Math.min(900, px)) : 576;
  return v / 576;
}

// ------------------------------------------------------------------ 触发/轮盘
function ourWindowFocused(): boolean {
  if (settingsWin && !settingsWin.isDestroyed() && settingsWin.isFocused()) return true;
  if (askWin && !askWin.isDestroyed() && askWin.isFocused()) return true;
  return false;
}

function onKeyDown(ev: any) {
  const keycode = ev?.keycode;

  // 0. 框选截图进行中：忽略其它全局热键；Esc 取消框选（框选窗失焦时也能取消）
  if (isSnipActive()) {
    if (keycode === (uiohookKeys?.Escape ?? 1)) cancelSnip('Esc');
    return;
  }

  // 0b. 放大镜进行中：任意按键结束放大镜（本次按键不再触发其它热键）
  if (isZoomActive()) {
    stopZoom();
    return;
  }

  // 1. 轮盘打开期间(主轮盘/二级小轮盘)按 Esc = 取消(不发信号)
  if (wheelState && keycode === (uiohookKeys?.Escape ?? 1)) {
    cancelWheel('Esc');
    return;
  }
  // 1b. 二级小轮盘期间不响应其它键
  if (wheelState && wheelState.mode === 'sub') return;
  // 1c. 轮盘打开期间按 Tab 切页（同滚轮；二级小轮盘在上面已 return）
  if (wheelState && keycode === TAB_KEYCODE) {
    cycleWheelPage('Tab');
    return;
  }

  // 2. 截图助手热键: Ctrl+Alt+Q (固定) —— 只打开/唤出助手窗口(不截屏、不调 AI); 暂停状态下也能用, 放在 enabled 检查之前
  if (keycode === Q_KEYCODE && modsMatch(ev, ASK_HOTKEY_MODS)) {
    if (askHotkeyHeld) return; // 按住不放: keydown 自动重复不连发
    askHotkeyHeld = true;
    logLine('热键 Ctrl+Alt+Q -> 打开截图助手');
    openAskWindow({ auto: false });
    return;
  }

  // 3. 暂停/恢复: Ctrl+Alt+P (固定) —— 暂停状态下也要能按它恢复, 所以放在 enabled 检查之前
  if (pauseSpec && keycode === pauseSpec.code && modsMatch(ev, pauseSpec)) {
    togglePause();
    return;
  }

  // 4.
  if (!enabled) return;
  // 轮盘打开期间(除 Esc 外)不再响应其它键盘热键(触发键/独立热键/重发)
  if (wheelState) return;

  // 5. 触发键命中带修饰组合 → 开轮盘(force)
  const trig = triggerSpec;
  if (trig && trig.kind === 'key') {
    const trigMatch = keycode === trig.code && modsMatch(ev, trig);
    const hasMod = trig.alt || trig.ctrl || trig.shift || trig.meta;
    const force = trigMatch && hasMod;
    if (force) {
      openWheel(true);
      return;
    }
  }

  // 6. 独立发信号热键(键盘组合): 不用开轮盘, 直接在当前光标发信号; 按住不连发
  //    放在普通 V 分支之前，这样绑到 V 结尾的组合键(如 Ctrl+Shift+V)也能生效
  for (const spec of quickSpecs) {
    if (spec.kind !== 'key') continue;
    if (keycode !== spec.code || !modsMatch(ev, spec)) continue;
    if (spec.held) return; // 还按着: 自动重复的 keydown 不连发, 也不再往下走
    spec.held = true;
    logLine('独立热键(' + (spec.name || spec.code) + ') -> 发信号', spec.ping);
    firePingAtCursor(spec.ping);
    return;
  }

  // 7. 重发上一个信号
  if (repeatSpec && repeatSpec.kind === 'key' && keycode === repeatSpec.code && modsMatch(ev, repeatSpec)) {
    if (repeatHeld) return;
    repeatHeld = true;
    if (lastPingId) {
      logLine('重发上一个信号 ->', lastPingId);
      firePingAtCursor(lastPingId);
    }
    return;
  }

  // 8. 普通 V(以及单键 V 触发) → 开轮盘
  if (keycode === V_KEYCODE) {
    openWheel(false);
    return;
  }
}

/** 开轮盘(键盘/鼠标触发都走这里) */
function openWheel(force: boolean): void {
  if (!enabled) return;
  if (isSnipActive()) return; // 框选截图进行中：不弹轮盘（吞键钩子直调也拦住）
  if (wheelState) return; // 已按下未松开
  if (!force && isTypingContext()) {
    logLine('V 跳过(输入场景) fg=', fgClass());
    return; // 普通 V 在输入场景不弹, 让 V 正常输入
  }
  if (!force && ourWindowFocused()) return; // 在输入框里打字, 不抢 V
  if (settings.pauseFullscreen) {
    const dbg = fullscreenDebug();
    if (isFullscreenForeground()) {
      logLine('全屏应用, 跳过弹转盘 |', dbg);
      return;
    }
    logLine('全屏检查(不弹?) |', dbg);
  }

  const p = screen.getCursorScreenPoint();
  const disp = screen.getDisplayNearestPoint(p);
  const startPage =
    settings.wheelOpenPage === 'second'
      ? 1 % WHEEL_PAGES
      : settings.wheelOpenPage === 'last'
        ? ((lastWheelPage % WHEEL_PAGES) + WHEEL_PAGES) % WHEEL_PAGES
        : 0;
  wheelState = { displayId: disp.id, ox: p.x, oy: p.y, page: startPage, mode: 'main' };
  lastWheelPage = startPage;
  lastWheelPageAt = 0;

  // 打开转盘期间临时关闭输入法(避免按住 V 弹拼音候选); 聊天框等输入场景上面已 return, 不会动输入法
  imeWin = imeWindow();
  imeWasOpen = imeGetOpenStatus(imeWin);
  if (imeWasOpen) {
    imeSetOpenStatus(false, imeWin);
    logLine('输入法 已临时关闭');
  }

  const w = overlayFor(disp.id);
  if (w) {
    raiseOverlay(w); // 临时置顶(显示完/松手后自动放下, 不挡任务栏)
  }
  w?.webContents.send('wheel:open', { x: p.x - disp.bounds.x, y: p.y - disp.bounds.y, page: startPage });
  logLine(force ? `快捷键(${triggerView.effectiveKey}) -> 打开转盘 @` : 'V down -> 打开转盘 @', disp.id, p.x, p.y, '| overlay=', Boolean(w), '| page=', startPage + 1);
  startPolling();
}

// ---- 翻页: 轮盘打开期间滚轮 / Tab 切页（滚轮 150ms 内连续滚动只翻一次） ----
const WHEEL_PAGE_DEBOUNCE_MS = 150;
let lastWheelPageAt = 0;
/** 切到下一页（主轮盘模式才生效；二级小轮盘不翻页），记录 lastWheelPage */
function cycleWheelPage(reason: string): void {
  const st = wheelState;
  if (!st) return;
  if (st.mode === 'sub') return; // 二级小轮盘: 不翻页
  st.page = (st.page + 1) % WHEEL_PAGES;
  lastWheelPage = st.page;
  sendOverlay(st.displayId, 'wheel:page', { page: st.page });
  logLine('轮盘翻页(' + reason + ') -> 第', st.page + 1, '页');
}
function onMouseWheel(e: any): void {
  if (isSnipActive()) return;
  const st = wheelState;
  if (!st) return;
  if (st.mode === 'sub') return; // 二级小轮盘: 滚轮不翻页
  const dir = Number(e?.direction);
  // 只认竖向滚轮(direction=VERTICAL=3)；横向(HORIZONTAL=4)不翻页
  const vertical = dir === 3 || (dir !== 4 && (Number(e?.rotation) || 0) !== 0);
  if (!vertical) return;
  const now = Date.now();
  if (now - lastWheelPageAt < WHEEL_PAGE_DEBOUNCE_MS) return;
  lastWheelPageAt = now;
  cycleWheelPage('滚轮');
}

/** 暂停/恢复整个程序(还保留托盘/设置) */
function togglePause(): void {
  enabled = !enabled;
  logLine(enabled ? '已恢复(取消暂停)' : '已暂停(静默, 不响应快捷键)');
  trayRebuild?.();
}

/** 鼠标按下: 轮盘打开时右键取消 / 中键截图问 AI; 否则触发键(侧键)或独立热键(鼠标侧键) */
function onMouseDown(ev: any): void {
  const button = Number(ev?.button);

  // 框选截图进行中：忽略鼠标热键（框选内右键取消由渲染层/contextmenu 处理）
  if (isSnipActive()) return;

  // 放大镜进行中：任意鼠标按键结束放大镜
  if (isZoomActive()) {
    stopZoom();
    return;
  }

  // 轮盘打开期间
  if (wheelState) {
    const st = wheelState;
    // 二级小轮盘: 左键确认当前 slice（死区内忽略）/ 右键取消 / 其它键不响应
    if (st.mode === 'sub' && st.sub) {
      if (button === 2) {
        cancelWheel('右键');
        return;
      }
      if (button !== 1) return;
      const p = screen.getCursorScreenPoint();
      const dx = p.x - st.ox;
      const dy = p.y - st.oy;
      const slice = pickSlice(dx, dy, WHEEL.innerR * wheelScale());
      if (slice < 0) return; // 死区内忽略
      const opt = st.sub.options[slice];
      if (!opt) return;
      const action = st.sub.action;
      const d = screen.getAllDisplays().find((x) => x.id === st.displayId);
      const local = { x: st.ox - (d ? d.bounds.x : 0), y: st.oy - (d ? d.bounds.y : 0) };
      closeWheelVisual(st);
      logLine('二级轮盘确认:', action, '->', opt.key, opt.label);
      void runAction(action, opt.key, { displayId: st.displayId, localX: local.x, localY: local.y });
      return;
    }
    // 主轮盘: 右键取消 / 中键截图问 AI; 其它鼠标键不触发任何事
    if (button === 2) cancelWheel('右键');
    else if (button === 3) void middleAsk('轮盘中键');
    return;
  }
  if (!enabled) return;

  const trig = triggerSpec;
  if (trig && trig.kind === 'mouse') {
    logLine('mousedown 收到 button=', ev?.button, '| trig=', trig.code);
    if (button === trig.code && modsMatch(ev, trig)) {
      logLine('鼠标触发(Mouse' + trig.code + ')');
      openWheel(true);
      return;
    }
  }

  // 独立热键(鼠标侧键): mousedown 即发一次(不做 held)
  for (const spec of quickSpecs) {
    if (spec.kind !== 'mouse') continue;
    if (button !== spec.code || !modsMatch(ev, spec)) continue;
    logLine('独立热键(Mouse' + spec.code + ') -> 发信号', spec.ping);
    firePingAtCursor(spec.ping);
    return;
  }

  // 重发上一个信号(鼠标侧键)
  if (repeatSpec && repeatSpec.kind === 'mouse' && button === repeatSpec.code && modsMatch(ev, repeatSpec)) {
    if (lastPingId) {
      logLine('重发上一个信号(Mouse' + repeatSpec.code + ') ->', lastPingId);
      firePingAtCursor(lastPingId);
    }
    return;
  }
}

/** 鼠标触发松开 -> 结束选择 */
function onMouseUp(ev: any): void {
  if (isSnipActive()) return; // 框选截图进行中: 忽略（含确认框选动作后松开的那一下）
  if (wheelState && wheelState.mode === 'sub') return; // 二级轮盘: 松手不结束
  const trig = triggerSpec;
  if (!trig || trig.kind !== 'mouse') return;
  if (Number(ev?.button) !== trig.code) return;
  restoreIme();
  void finishWheel();
}

function restoreIme(): void {
  // 松手立刻恢复输入法(在截屏/弹窗之前, 不让输入法一直是关的)
  if (imeWasOpen !== null) {
    if (imeWasOpen) {
      imeSetOpenStatus(true, imeWin);
      logLine('输入法 已恢复');
    }
    imeWasOpen = null;
    imeWin = null;
  }
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(() => {
    if (!wheelState) return;
    const p = screen.getCursorScreenPoint();
    const w = overlayFor(wheelState.displayId);
    const d = screen.getAllDisplays().find((x) => x.id === wheelState!.displayId);
    if (!w || w.isDestroyed() || !d) return;
    w.webContents.send('wheel:move', { x: p.x - d.bounds.x, y: p.y - d.bounds.y });
  }, 16);
}
function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

async function onKeyUp(keycode: number) {
  // 框选截图进行中：不处理轮盘/热键（吞掉本次松开）
  if (isSnipActive()) return;
  // Ctrl+Alt+Q 的连发去重复位: Q 或任一 Ctrl/Alt 松开就允许下次触发
  if (keycode === Q_KEYCODE || MOD_KEYCODES.includes(keycode)) askHotkeyHeld = false;
  // 独立热键/重发键的「按住」标记复位
  for (const spec of quickSpecs) {
    if (spec.kind === 'key' && spec.code === keycode) spec.held = false;
  }
  if (repeatSpec && repeatSpec.kind === 'key' && keycode === repeatSpec.code) repeatHeld = false;
  // 二级小轮盘期间松手(触发键/鼠标侧键)不结束轮盘
  if (wheelState && wheelState.mode === 'sub') return;
  const trig = triggerSpec;
  const isTrigKey = !!trig && trig.kind === 'key' && keycode === trig.code;
  if (!isTrigKey && keycode !== V_KEYCODE) return;
  restoreIme();
  await finishWheel();
}

/** 取消转盘(不发信号): Esc / 右键 */
function cancelWheel(reason: string): void {
  const st = wheelState;
  if (!st) return;
  wheelState = null;
  stopPolling();
  restoreIme();
  sendOverlay(st.displayId, 'wheel:close');
  logLine('取消转盘:', reason);
  lowerOverlaysIn(250);
}

/**
 * 统一发信号(轮盘松手 / 独立热键 / 重发 都走这里):
 * - 同信号 250ms 内去重；记录 lastPingId(重发上一个信号用)
 * - 命中 askSignals(且开启 AI、有 key)时: 先 captureRegion 截屏 -> 强制抬覆盖层(hold) -> spawnPing -> 记新会话 -> 打开助手
 * - 否则: 抬覆盖层(hold) -> spawnPing
 */
async function firePing(id: PingId, displayId: number, localX: number, localY: number): Promise<void> {
  const def = getPingDef(id) ?? getPingDef(DEFAULT_CLICK_PING)!;
  const now = Date.now();
  if (lastEmit && lastEmit.id === def.id && now - lastEmit.at < 250) {
    logLine('重复信号(250ms 内) 忽略', def.id);
    return;
  }
  lastEmit = { id: def.id, at: now };
  lastPingId = def.id;

  const holdMs = (settings.pingDurationS + 1.2) * 1000;
  const needShot = settings.askEnabled && !!settings.apiKey && settings.askSignals.includes(def.id);
  if (needShot) {
    // 先截屏(此时轮盘已关、标记还没出现 -> 截图干净), 截完再放信号动画
    const t0 = Date.now();
    const png = await captureRegion(displayId, localX, localY);
    logLine('截屏耗时', Date.now() - t0, 'ms');
    const w = overlayFor(displayId);
    if (w) raiseOverlay(w, holdMs);
    spawnPing(displayId, def.id, localX, localY);
    if (png) {
      const cid = recordShotConv(png);
      logLine('信号截屏 -> 新会话', cid, '| 信号=', def.id);
      openAskWindow();
    }
  } else {
    const w = overlayFor(displayId);
    if (w) raiseOverlay(w, holdMs);
    spawnPing(displayId, def.id, localX, localY);
  }
}

/** 在当前光标处直接发信号(独立热键 / 重发上一个信号) */
function firePingAtCursor(id: PingId): void {
  const p = screen.getCursorScreenPoint();
  const d = screen.getDisplayNearestPoint(p);
  const local = { x: p.x - d.bounds.x, y: p.y - d.bounds.y };
  void firePing(id, d.id, local.x, local.y);
}

/** 轮盘中键: 取消轮盘并让用户框选区域, 走「自动分析」流程(记新会话 + 打开截图助手自动分析) */
async function middleAsk(reason: string): Promise<void> {
  const st = wheelState;
  if (!st) return;
  const displayId = st.displayId;
  cancelWheel('中键问AI');
  const got = await snipHeld(displayId);
  if (!got) {
    logLine(reason, '-> 取消框选, 只关闭轮盘');
    return;
  }
  const cid = recordShotConv(got.png);
  logLine('轮盘中键 -> 框选问 AI', cid, '|', `${got.w}×${got.h}`);
  openAskWindow();
}

/** 关闭轮盘视觉（清 state、停轮询、恢复输入法、发 wheel:close、250ms 后自动降下覆盖层） */
function closeWheelVisual(st: WheelState): void {
  wheelState = null;
  stopPolling();
  restoreIme();
  sendOverlay(st.displayId, 'wheel:close');
  lowerOverlaysIn(250);
}

/** 结束转盘选择（触发键/鼠标侧键松开）：信号→发信号；动作→进入二级小轮盘或直接执行 */
async function finishWheel(): Promise<void> {
  const st = wheelState;
  if (!st) return;
  if (st.mode === 'sub') return; // 二级小轮盘期间松手不处理

  const w = overlayFor(st.displayId);
  const p = screen.getCursorScreenPoint();
  const dx = p.x - st.ox;
  const dy = p.y - st.oy;
  const dist = Math.hypot(dx, dy);
  const k = wheelScale();

  let chosen: PingId | null = null;
  if (dist < DRAG_THRESHOLD_PX) {
    chosen = settings.center || DEFAULT_CLICK_PING;
  } else {
    const slice = pickSlice(dx, dy, WHEEL.innerR * k);
    if (slice >= 0) {
      const page = settings.wheelPages[st.page] ?? settings.wheelPages[0] ?? [];
      chosen = page[slice] ?? null;
    } else {
      // 中心死区松手: 按设置 取消不发(默认) 或 发中心信号
      chosen = settings.deadZoneCenter ? settings.center || DEFAULT_CLICK_PING : null;
    }
  }
  if (!chosen) {
    closeWheelVisual(st);
    return;
  }

  const d = screen.getAllDisplays().find((x) => x.id === st.displayId);
  const local = { x: st.ox - (d ? d.bounds.x : 0), y: st.oy - (d ? d.bounds.y : 0) };

  const actId = actionOfSlot(chosen);
  if (actId) {
    const def = actionById(actId);
    if (def?.submenu) {
      const sm = submenuOf(actId);
      if (sm.options.length) {
        // 进入二级小轮盘: 不关轮盘, 保持 state 与 16ms 轮询(overlay 继续收 wheel:move)
        st.mode = 'sub';
        st.sub = { action: actId, options: sm.options };
        if (w && !w.isDestroyed()) {
          w.webContents.send('wheel:submenu', {
            title: sm.title || def.name,
            items: sm.options.map((o) => ({ key: o.key, label: o.label })),
          });
        }
        logLine('二级轮盘:', def.name, '|', sm.options.map((o) => o.label).join(' / '));
        return;
      }
      // 子项为 0: 不进二级, 直接 toast 提示并关轮盘
      closeWheelVisual(st);
      toast(st.displayId, sm.emptyText || `${def.name}: 暂无可选项`, { color: '#f59e0b' });
      return;
    }
    // 无子菜单的动作: 关轮盘后直接执行
    closeWheelVisual(st);
    void runAction(actId, undefined, { displayId: st.displayId, localX: local.x, localY: local.y });
    return;
  }

  // 信号
  closeWheelVisual(st);
  await firePing(chosen, st.displayId, local.x, local.y);
}

function spawnPing(displayId: number, id: PingId, x: number, y: number, tag?: string) {
  const def = getPingDef(id) ?? getPingDef(DEFAULT_CLICK_PING)!;
  const w = overlayFor(displayId);
  w?.webContents.send('ping:spawn', { def, x, y, tag });
}

/** 把模型"反 ping"的信号显示到屏幕上（真图标+真音效+小标签，和用户自己 ping 一样） */
function showReplies(replies: Reply[]) {
  const cap = getLastCapture();
  if (!cap || !replies.length) return;
  const disp = screen.getAllDisplays().find((x) => x.id === cap.displayId);
  const win = overlayFor(cap.displayId);
  if (!disp || !win) return;
  const holdMs = (settings.pingDurationS + 1.6) * 1000 + replies.length * 250;
  raiseOverlay(win, holdMs);
  setTimeout(() => !win.isDestroyed() && win.moveTop(), 500);
  replies.slice(0, 4).forEach((r, i) => {
    // 位置: 给了截图像素就用它, 否则用截图中心
    const px = Math.max(0, Math.min(cap.imgW, r.x == null ? cap.imgW / 2 : r.x));
    const py = Math.max(0, Math.min(cap.imgH, r.y == null ? cap.imgH / 2 : r.y));
    const localX = cap.cx - disp.bounds.x - cap.imgW / cap.ppd / 2 + px / cap.ppd;
    const localY = cap.cy - disp.bounds.y - cap.imgH / cap.ppd / 2 + py / cap.ppd;
    const tag = (r.caption || 'AI').slice(0, 20);
    // 依次错开 250ms, 免得几个信号叠在一起
    setTimeout(() => {
      spawnPing(cap.displayId, (r.signal as PingId) || 'generic', localX, localY, tag);
      logLine('反 ping', r.signal, '@', Math.round(localX), Math.round(localY), tag);
    }, i * 250);
  });
}

// ------------------------------------------------------------------ 截图 + AI 助手
/** 把一张 PNG 记成一次历史会话(缩略图 + 整图 JPEG), 返回会话 id; 失败返回 null。forceNew=true 强制新开会话 */
function recordShotConv(png: Buffer, forceNew = false): string | null {
  lastCapturePng = png;
  let thumbUrl = '';
  let fullUrl = '';
  try {
    const im = nativeImage.createFromBuffer(png);
    const sz = im.getSize();
    // 极端宽高比时 resize 可能报错: 给个保底尺寸
    thumbUrl = 'data:image/jpeg;base64,' + im.resize({ width: Math.min(240, Math.max(1, sz.width)) }).toJPEG(72).toString('base64');
    fullUrl =
      'data:image/jpeg;base64,' +
      im.resize({ width: Math.min(sz.width, 1400) }).toJPEG(80).toString('base64');
  } catch {
    /* ignore */
  }
  // 刚点了「新对话」还没内容的话, 直接把这张截图挂到那个新会话上(forceNew 时不复用)
  let cid = forceNew ? null : currentConvId;
  if (!(cid && attachShot(cid, thumbUrl, fullUrl))) {
    cid = startConv(thumbUrl, fullUrl).id;
  }
  currentConvId = cid;
  convPngs.set(cid, png);
  return cid;
}

/** 把助手窗口"抬到最前"一下就恢复普通层级 —— 不要一直置顶 */
function presentAsk(): void {
  if (!askWin || askWin.isDestroyed()) return;
  askWin.setAlwaysOnTop(true, 'screen-saver');
  askWin.show();
  askWin.moveTop();
  askWin.focus();
  setTimeout(() => {
    if (askWin && !askWin.isDestroyed()) askWin.setAlwaysOnTop(false); // 之后可被其它窗口盖住/切走
  }, 1200);
}

/**
 * 打开截图助手窗口。
 * auto=true: 新截图后调用 -> 把截图发过去并自动开始分析(原有行为)。
 * auto=false: 从设置/托盘"整理历史对话"打开 -> 不截图、不调 AI，只显示当前会话和历史列表。
 */
function openAskWindow(opts?: { auto?: boolean }) {
  const auto = opts?.auto !== false;
  if (askWin && !askWin.isDestroyed()) {
    presentAsk();
    if (auto) {
      askWin.webContents.send(
        'ask:image',
        lastCapturePng ? 'data:image/png;base64,' + lastCapturePng.toString('base64') : '',
        currentConvId,
      );
    } else {
      askWin.webContents.send('ask:browse', currentConvId);
    }
    return;
  }
  askWin = new BrowserWindow({
    width: 960,
    height: 680,
    title: '截图助手',
    backgroundColor: windowBg(themeState().dark),
    alwaysOnTop: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/ask.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  applyWindowTheme(askWin, themeState().dark);
  askWin.loadFile(path.join(__dirname, '../renderer/ask/index.html'));
  askWin.once('ready-to-show', () => {
    applyWindowTheme(askWin, themeState().dark);
    presentAsk();
  });
  askWin.webContents.on('did-finish-load', () => {
    presentAsk();
    if (auto) {
      askWin?.webContents.send(
        'ask:image',
        lastCapturePng ? 'data:image/png;base64,' + lastCapturePng.toString('base64') : '',
        currentConvId,
      );
    } else {
      askWin?.webContents.send('ask:browse', currentConvId);
    }
  });
  askWin.on('closed', () => {
    askWin = null;
  });
}

// ------------------------------------------------------------------ 设置窗口
/** 设置窗口里内嵌的截图助手 <webview> 的 webContents(用于推 ask:browse) */
let askViewWc: Electron.WebContents | null = null;

/** 打开/聚焦设置窗口(托盘「设置…」/ 双击 / second-instance) */
function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 980,
    minHeight: 700,
    title: 'VeeDeck 设置',
    backgroundColor: windowBg(themeState().dark),
    webPreferences: {
      preload: path.join(__dirname, '../preload/settings.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true, // 设置里的「截图助手」用 <webview> 内嵌截图助手页面(历史对话/继续追问)
    },
  });
  applyWindowTheme(settingsWin, themeState().dark);
  settingsWin.once('ready-to-show', () => applyWindowTheme(settingsWin, themeState().dark));
  settingsWin.loadFile(path.join(__dirname, '../renderer/settings/index.html'));
  // 内嵌的 <webview> 就绪后, 把当前会话推给它(同另开窗口时的 ask:browse)
  settingsWin.webContents.on('did-attach-webview', (_e, wc) => {
    askViewWc = wc;
    wc.on('destroyed', () => {
      if (askViewWc === wc) askViewWc = null;
    });
    wc.on('did-finish-load', () => {
      if (!wc.isDestroyed()) wc.send('ask:browse', currentConvId);
    });
  });
  settingsWin.on('closed', () => {
    settingsWin = null;
    askViewWc = null;
  });
}

// ------------------------------------------------------------------ 动作上下文（14 个动作 / 定时 / 放大镜）
/** 新对话 + 打开截图助手（动作 assistant → new） */
function openAskNewConv(): void {
  const cur = currentConvId ? getConv(currentConvId) : null;
  if (!cur || cur.turns.length || cur.img) {
    const c = startConv('');
    currentConvId = c.id;
  }
  openAskWindow({ auto: false });
}

/** 定时提醒(ward)到点：新会话 + 把「定时回看（N 分钟前标记的位置）」交给 AI 自动分析，然后打开助手窗口显示 */
async function wardAnalyze(rec: TimerRec, png: Buffer): Promise<void> {
  const q = `定时回看（${rec.minutes} 分钟前标记的位置）`;
  const cid = recordShotConv(png, true);
  if (!cid) {
    logLine('定时回看: 建会话失败');
    return;
  }
  const reps: Reply[] = [];
  try {
    const text = await runAgent(
      png,
      apiCfg(),
      q,
      (t: string) => logLine('定时回看:', String(t).slice(0, 120)),
      reps,
      undefined,
      [],
      [],
      { promptPhrase: triggerView.promptPhrase },
    );
    if (reps.length) showReplies(reps);
    const html = renderRich(text);
    addTurn(cid, { q, a: text.slice(0, 20000), html, time: Date.now() });
    const cur = getConv(cid);
    if (cur && isPlaceholderTitle(cur.title)) void autoTitleConv(cid, q, text);
    logLine('定时回看分析完成 conv=', cid);
  } catch (e: any) {
    logLine('定时回看分析失败:', e?.message || e);
  }
  openAskWindow({ auto: false });
}

// 放大镜: 把覆盖层窗口暂时排除出截屏(WDA_EXCLUDEFROMCAPTURE)，否则放大源区域里会出现面板自身（画中画）
let affinityApi: any = null;
function setOverlayCaptureExcluded(displayId: number, on: boolean): void {
  const w = overlayFor(displayId);
  if (!w || w.isDestroyed()) return;
  try {
    if (!affinityApi) {
      const koffi = require('koffi');
      const user32 = koffi.load('user32.dll');
      affinityApi = {
        SetWindowDisplayAffinity: user32.func('int __stdcall SetWindowDisplayAffinity(uintptr_t hwnd, uint32 aff)'),
      };
    }
    const buf = w.getNativeWindowHandle();
    const hwnd = buf.length >= 8 ? buf.readBigUInt64LE(0) : BigInt(buf.readUInt32LE(0));
    const ok = affinityApi.SetWindowDisplayAffinity(hwnd, on ? 0x11 : 0x0);
    logLine('覆盖层 capture-excluded', on ? 'ON' : 'OFF', 'ret=', ok);
  } catch (e: any) {
    logLine('SetWindowDisplayAffinity 失败:', String(e?.message || e));
  }
}

/**
 * 框选截图（带准备期）：先立刻藏掉覆盖层并等一帧合成，再抓全屏冻结底图，
 * 否则刚关掉的轮盘（正在 50ms 淡出）会被冻进框选画面里（用户会看到“转盘还在这”）。
 * beginSnipHold 覆盖「等待 90ms + 整个框选过程」：期间热键不响应、覆盖层不抬升、toast 不弹。
 */
async function snipHeld(displayId: number): Promise<SnipResult | null> {
  beginSnipHold();
  try {
    lowerOverlays();
    await new Promise((r) => setTimeout(r, 90));
    return await openSnip(displayId);
  } finally {
    endSnipHold();
  }
}

function buildActionCtx(): ActionCtx {
  return {
    getSettings: () => settings,
    snip: (displayId) => snipHeld(displayId),
    apiCfg: () => apiCfg(),
    capture: (displayId, localX, localY) => captureRegion(displayId, localX, localY),
    recordShot: (png, opts) => recordShotConv(png, !!opts?.newConv),
    openAsk: (opts) => openAskWindow(opts),
    openAskNew: () => openAskNewConv(),
    wardAnalyze: (rec, png) => wardAnalyze(rec, png),
    overlaySend: (displayId, channel, payload) => sendOverlay(displayId, channel, payload),
    overlayRaise: (displayId, holdMs) => {
      const w = overlayFor(displayId);
      if (w) raiseOverlay(w, holdMs);
    },
    overlayLowerIn: (_displayId, ms) => lowerOverlaysIn(ms),
    overlaySetCaptureExcluded: (displayId, on) => setOverlayCaptureExcluded(displayId, on),
    toast: (displayId, text, opts) => toast(displayId, text, opts),
    logLine: (...a) => logLine(...a),
    trayRebuild: () => trayRebuild?.(),
  };
}

// ------------------------------------------------------------------ 托盘
function buildTray() {
  const iconPath = path.join(__dirname, '../../build/icon.png');
  let img = nativeImage.createFromPath(iconPath);
  if (img.isEmpty()) img = nativeImage.createEmpty();
  tray = new Tray(img.resize({ width: 16, height: 16 }));
  const rebuild = () => {
    if (!tray) return;
    const timers = getTimerItems();
    tray.setToolTip(trayTooltip(triggerView, enabled, timers));
    tray.setContextMenu(
      Menu.buildFromTemplate(
        buildTrayTemplate({
          version: app.getVersion(),
          enabled,
          trigger: triggerView,
          lang: settings?.lang === 'en' ? 'en' : 'zh',
          update: pendingUpdate,
          actions: {
            openAsk: () => openAskWindow({ auto: false }),
            openSettings: () => openSettings(),
            togglePause: () => togglePause(),
            quit: () => app.quit(),
            viewTimer: (id: string) => viewTimer(id),
            cancelTimer: (id: string) => cancelTimer(id),
            openUpdate: () => {
              if (pendingUpdate?.url) void shell.openExternal(pendingUpdate.url);
            },
          },
          timers,
        }),
      ),
    );
  };
  trayRebuild = rebuild;
  rebuild();
  tray.on('double-click', () => openSettings());
}

// ------------------------------------------------------------------ IPC
function apiCfg() {
  return { baseUrl: settings.baseUrl, model: settings.model, apiKey: settings.apiKey };
}

/** 流式输出事件 (main -> 渲染层 'ask:stream'); delta 时 content/reasoning 是本次增量片段 */
export interface StreamEvent {
  phase: 'start' | 'delta' | 'done' | 'error';
  content?: string;
  reasoning?: string;
}

/** 把 runAgent 的 hooks.onStream 接到发起请求的那个渲染进程(截图助手窗口) */
function streamHooks(sender: Electron.WebContents) {
  let errored = false;
  const hooks = {
    promptPhrase: triggerView.promptPhrase,
    onStream: (ev: StreamEvent) => {
      if (ev.phase === 'error') errored = true;
      if (sender.isDestroyed()) return;
      try {
        sender.send('ask:stream', ev);
      } catch {
        /* 渲染进程已销毁 */
      }
    },
  };
  /** runAgent 抛错但没发过 error 事件时补发一条(带原因) */
  const emitError = (msg: string) => {
    if (!errored) hooks.onStream({ phase: 'error', content: msg });
  };
  return { hooks, emitError };
}

/** 版本号比较：a>b 返回 1，a<b 返回 -1（按 . 分段数字比，非数字段按 0 处理） */
function cmpVersion(a: string, b: string): number {
  const norm = (v: string): number[] =>
    String(v || '')
      .replace(/^v/i, '')
      .split('.')
      .map((s) => parseInt(s, 10) || 0);
  const A = norm(a);
  const B = norm(b);
  const n = Math.max(A.length, B.length);
  for (let i = 0; i < n; i++) {
    const x = A[i] ?? 0;
    const y = B[i] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

/** 发现的新版本（托盘菜单单列一项显示） */
let pendingUpdate: { latest: string; url: string } | null = null;

/** 启动后静默检查更新：一天最多一次；有新版本则记录并重建托盘 */
async function autoCheckUpdate(): Promise<void> {
  try {
    const statePath = path.join(app.getPath('userData'), 'update-check.json');
    let last = 0;
    try {
      last = Number(JSON.parse(fs.readFileSync(statePath, 'utf-8'))?.at) || 0;
    } catch {
      last = 0;
    }
    if (Date.now() - last < 24 * 3600 * 1000) return;
    const r = await checkForUpdate();
    if (!r.ok) return;
    try {
      fs.writeFileSync(statePath, JSON.stringify({ at: Date.now() }), 'utf-8');
    } catch {
      /* ignore */
    }
    if (r.hasUpdate && r.latest) {
      pendingUpdate = { latest: r.latest, url: r.url || '' };
      logLine('自动检查更新: 发现新版本', r.latest);
      trayRebuild?.();
      try {
        new Notification({ title: 'VeeDeck 有新版本', body: `v${r.latest} 已发布，右键托盘图标查看` }).show();
      } catch {
        /* ignore */
      }
    }
  } catch (e: any) {
    logLine('自动检查更新异常:', e?.message || e);
  }
}

/** 查 GitHub Releases 最新版并与当前版本比较 */
async function checkForUpdate(): Promise<{
  ok: boolean;
  current: string;
  latest?: string;
  hasUpdate?: boolean;
  name?: string;
  url?: string;
  error?: string;
}> {
  const current = app.getVersion();
  try {
    const res = await net.fetch('https://api.github.com/repos/huacayan/VeeDeck/releases/latest', {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'VeeDeck' },
    });
    if (!res.ok) {
      logLine('检查更新失败: HTTP', res.status);
      return { ok: false, current, error: `HTTP ${res.status}` };
    }
    const j: any = await res.json();
    const latest = String(j?.tag_name || '').replace(/^v/i, '');
    const hasUpdate = !!latest && cmpVersion(latest, current) > 0;
    logLine('检查更新: 当前', current, '| 最新', latest || '(无)', '| 有新版=', hasUpdate);
    return {
      ok: true,
      current,
      latest,
      hasUpdate,
      name: String(j?.name || ''),
      url: String(j?.html_url || ''),
    };
  } catch (e: any) {
    const msg = String(e?.message || e);
    logLine('检查更新异常:', msg);
    return { ok: false, current, error: msg };
  }
}

function registerIpc() {
  registerSnipIpc();
  // 渲染层（设置页 / ask）共用的应用元信息：版本号 + 当前实际生效快捷键的展示串 + 主题状态
  ipcMain.handle('app:meta', () => ({ version: app.getVersion(), trigger: triggerView, theme: themeState() }));
  // 检查更新：查 GitHub Releases 的最新版（net.fetch 走系统代理，避免直连失败）
  ipcMain.handle('app:checkUpdate', async () => {
    const r = await checkForUpdate();
    if (r.ok && r.hasUpdate && r.latest) {
      pendingUpdate = { latest: r.latest, url: r.url || '' };
      trayRebuild?.();
    }
    return r;
  });
  // 导出设置：选择保存路径并把 config + 自定义信号 + 表情写成一个 JSON
  ipcMain.handle('settings:export', async (e) => {
    try {
      const win = BrowserWindow.fromWebContents(e.sender);
      const opts = {
        title: '导出设置',
        defaultPath: `veedeck-settings-${new Date().toISOString().slice(0, 10)}.json`,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      };
      const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
      if (r.canceled || !r.filePath) return { ok: false, canceled: true };
      const payload = {
        app: 'VeeDeck',
        kind: 'settings-backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        settings,
        customPings: getCustomPings(),
        emotes: getEmotes(),
      };
      fs.writeFileSync(r.filePath, JSON.stringify(payload, null, 2), 'utf-8');
      logLine('设置已导出:', r.filePath);
      return { ok: true, path: r.filePath };
    } catch (err: any) {
      logLine('导出设置失败:', err?.message || err);
      return { ok: false, error: String(err?.message || err) };
    }
  });
  // 导入设置：读取备份 JSON（或单个 config.json）并整体覆盖设置/自定义信号/表情
  ipcMain.handle('settings:import', async (e) => {
    try {
      const win = BrowserWindow.fromWebContents(e.sender);
      const opts = {
        title: '导入设置',
        properties: ['openFile' as const],
        filters: [{ name: 'JSON', extensions: ['json'] }],
      };
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      if (r.canceled || !r.filePaths.length) return { ok: false, canceled: true };
      const raw = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf-8'));
      const src = raw && typeof raw === 'object' ? raw : {};
      if (Array.isArray(src.customPings)) saveCustomPings(src.customPings);
      if (Array.isArray(src.emotes)) saveEmotes(src.emotes);
      settings = normalizeSettings(src.settings ?? src);
      saveSettings(settings);
      refreshTrigger();
      applyAutoLaunch();
      applySwallowHook();
      pushSettingsToOverlays();
      applyTheme(settings.themeMode, settings.accentColor);
      broadcastTheme();
      logLine('设置已导入:', r.filePaths[0], '| 语言=', settings.lang);
      return { ok: true, settings, customPings: getCustomPings(), emotes: getEmotes() };
    } catch (err: any) {
      logLine('导入设置失败:', err?.message || err);
      return { ok: false, error: String(err?.message || err) };
    }
  });
  // 只用系统浏览器打开 GitHub 链接（防止渲染层传入任意协议/域名）
  ipcMain.handle('app:openExternal', (_e, url: unknown) => {
    const u = String(url || '');
    if (!/^https:\/\/github\.com\//i.test(u)) return false;
    void shell.openExternal(u);
    return true;
  });
  ipcMain.handle('settings:get', () => settings);
  ipcMain.handle('settings:save', (e, s: Settings) => {
    // 设置页（主窗口）不管截图助手/模型字段；这些只在助手窗口的「模型设置」面板里改。
    // 设置页刚打开时读的 settings 副本可能已过期（用户在助手窗口填了 Key），
    // 整份回写会把 apiKey/baseUrl/model 等覆盖回旧值 → 这里保留主进程的当前值。
    const fromSettingsWin = !!settingsWin && !settingsWin.isDestroyed() && e.sender === settingsWin.webContents;
    const incoming: any = fromSettingsWin
      ? {
          ...s,
          askEnabled: settings.askEnabled,
          askSignals: settings.askSignals,
          baseUrl: settings.baseUrl,
          model: settings.model,
          apiKey: settings.apiKey,
        }
      : s;
    settings = normalizeSettings(incoming);
    const saved = saveSettings(settings);
    if (!saved.ok) {
      logLine('保存设置失败:', saved.error || '');
      try {
        if (!e.sender.isDestroyed()) e.sender.send('settings:saveFailed', saved.error || '');
      } catch {
        /* ignore */
      }
    }
    refreshTrigger();
    applyAutoLaunch();
    applySwallowHook();
    pushSettingsToOverlays();
    // 主题（明暗/标题栏/窗口背景）即时生效，并广播给所有渲染进程（设置页/ask/内嵌 webview）
    applyTheme(settings.themeMode, settings.accentColor);
    const sent = broadcastTheme();
    logLine('主题已应用:', settings.themeMode, '/', settings.accentColor, '| dark=', themeState().dark, '| 广播', sent, '个渲染进程');
    return settings;
  });
  ipcMain.handle('settings:test', async (_e, cfg: any) =>
    testKey({
      baseUrl: String(cfg?.baseUrl || settings.baseUrl),
      model: String(cfg?.model || settings.model),
      apiKey: String(cfg?.apiKey || '').trim(),
    }),
  );
  ipcMain.handle('settings:reset', () => {
    settings = {
      ...DEFAULT_SETTINGS,
      wheelPages: DEFAULT_SETTINGS.wheelPages.map((p) => [...p]),
      askSignals: [...DEFAULT_SETTINGS.askSignals],
      quickKeys: [],
      quickPhrases: [...DEFAULT_SETTINGS.quickPhrases],
      wheelSizePx: DEFAULT_SETTINGS.wheelSizePx,
      wheelLayoutVersion: DEFAULT_SETTINGS.wheelLayoutVersion,
      // 保留引导已完成状态（重置后不再重弹首次引导）
      onboarded: settings.onboarded,
      // 保留已填的 API Key，其余全部回默认（含 themeMode='light' / accentColor='blue'）
      apiKey: settings.apiKey,
    };
    settings = normalizeSettings(settings);
    const saved = saveSettings(settings);
    if (!saved.ok) logLine('重置后保存设置失败:', saved.error || '');
    refreshTrigger();
    applyAutoLaunch();
    applySwallowHook();
    pushSettingsToOverlays();
    applyTheme(settings.themeMode, settings.accentColor);
    const sent = broadcastTheme();
    logLine('设置已重置 | 主题:', settings.themeMode, '/', settings.accentColor, '| 广播', sent, '个渲染进程');
    return settings;
  });
  // ---- 自定义信号 (userData/custom-pings.json) ----
  ipcMain.handle('pings:list', () => getCustomPings());
  ipcMain.handle('pings:save', (_e, list: unknown) => {
    const custom = saveCustomPings(list);
    // 自定义信号变了: 清理 settings 里已失效的引用(轮盘两页/中心/触发 AI 的信号/独立热键)
    settings = cleanupPingRefs(settings);
    const saved = saveSettings(settings);
    if (!saved.ok) logLine('保存设置失败(自定义信号):', saved.error || '');
    refreshTrigger();
    pushSettingsToOverlays();
    logLine('自定义信号已保存:', custom.length, '条 | 清理失效引用后 quickKeys=', settings.quickKeys.length);
    return { custom, settings };
  });
  // ---- 表情 (userData/emotes.json) ----
  ipcMain.handle('emotes:list', () => getEmotes());
  ipcMain.handle('emotes:save', (_e, list: unknown) => {
    const emotes = saveEmotes(list);
    logLine('表情已保存:', emotes.length, '条');
    return { emotes };
  });
  ipcMain.handle('ask:analyze', async (e, convId: string | null, question: string, images?: string[]) => {
    const sender = e.sender; // 谁发的请求就把状态/思考推回给谁(截图助手窗口的渲染进程)
    const hooks = streamHooks(sender);
    const { emitError } = hooks;
    const onStep = (t: string) => {
      if (!sender.isDestroyed()) sender.send('ask:status', t);
    };
    const onThink = (t: string) => {
      if (!sender.isDestroyed()) sender.send('ask:think', t);
    };
    try {
      const q = (question || '').trim();
      const extra = Array.isArray(images)
        ? images
            .filter((u) => typeof u === 'string' && /^data:image\//i.test(u) && u.length < 12_000_000)
            .slice(0, 4)
        : [];
      // 这次提问属于哪个会话: 以渲染进程传来的 convId 为准(不猜"当前"全局, 防止串会话)
      let cid = convId && getConv(convId) ? convId : currentConvId && getConv(currentConvId) ? currentConvId : null;
      if (!cid) cid = startConv('').id;
      currentConvId = cid;
      const png = pngOfConv(cid);
      if (!png && !q && !extra.length) {
        return { ok: false, msg: '请输入问题，或先截一张图', convId: cid };
      }
      // 新请求打断旧请求(沿用 cancelActiveRequests), 免得两路回答同时写回
      cancelActiveRequests();
      const history = historyOfConv(cid);
      logLine('提问 conv=', cid, '| q=', (q || '(自动分析)').slice(0, 24), '| 截图=', Boolean(png), '| 上下文=', history.length / 2, '轮');
      const reps: Reply[] = [];
      const text = await runAgent(png, apiCfg(), q, onStep, reps, onThink, history, extra, hooks.hooks);
      if (reps.length) showReplies(reps); // 反 ping: 用轮盘信号回你
      const html = renderRich(text);
      // 结果写回发起这次提问的那个会话(即使中途切去了别的会话)
      const beforeTurn = getConv(cid);
      const isFirstTurn = !beforeTurn || beforeTurn.turns.length === 0;
      addTurn(cid, { q: q || '（自动分析）', a: text.slice(0, 20000), html, images: extra, time: Date.now() });
      // 自动分析(占位标题)会话: 首轮回答完成后后台生成标题, 不阻塞本次返回
      const afterTurn = getConv(cid);
      if (isFirstTurn && afterTurn && isPlaceholderTitle(afterTurn.title)) {
        void autoTitleConv(cid, q, text);
      }
      return {
        ok: true,
        msg: text,
        html,
        replyCount: reps.length,
        historyUsed: Math.floor(history.length / 2),
        convId: cid,
      };
    } catch (e: any) {
      const msg = e?.message || String(e);
      emitError(msg);
      return { ok: false, msg, convId };
    }
  });
  /**
   * 重新生成: 用该会话最后一条 turn 的问题/附图 + 不含最后一轮的历史重跑 AI,
   * 完成后替换最后一轮回答(不新增 turn)。返回与 ask:analyze 同形状。
   */
  ipcMain.handle('ask:retry', async (e, convId: string | null) => {
    const sender = e.sender;
    const hooks = streamHooks(sender);
    const { emitError } = hooks;
    const onStep = (t: string) => {
      if (!sender.isDestroyed()) sender.send('ask:status', t);
    };
    const onThink = (t: string) => {
      if (!sender.isDestroyed()) sender.send('ask:think', t);
    };
    try {
      const cid = convId && getConv(convId) ? convId : currentConvId && getConv(currentConvId) ? currentConvId : null;
      if (!cid) return { ok: false, msg: '找不到要重新生成的会话', convId: convId ?? null };
      const c = getConv(cid);
      const turns = c?.turns ?? [];
      if (!turns.length) return { ok: false, msg: '这条会话还没有可重新生成的回答', convId: cid };
      const last = turns[turns.length - 1];
      // 新请求会打断旧请求(沿用 cancelActiveRequests 的机制), 免得两路回答打架
      cancelActiveRequests();
      currentConvId = cid;
      const png = pngOfConv(cid);
      const q = (last.q || '').trim();
      const extra = Array.isArray(last.images)
        ? last.images
            .filter((u) => typeof u === 'string' && /^data:image\//i.test(u) && u.length < 12_000_000)
            .slice(0, 4)
        : [];
      // 不含最后一轮的历史
      const prev = turns.slice(0, -1).slice(-4);
      const history: { role: 'user' | 'assistant'; content: string }[] = [];
      for (const t of prev) {
        history.push({ role: 'user', content: t.q });
        history.push({ role: 'assistant', content: (t.a || '').slice(0, 4000) });
      }
      logLine('重新生成 conv=', cid, '| q=', (q || '(自动分析)').slice(0, 24), '| 截图=', Boolean(png), '| 上下文=', prev.length, '轮');
      const reps: Reply[] = [];
      const text = await runAgent(png, apiCfg(), q, onStep, reps, onThink, history, extra, hooks.hooks);
      if (reps.length) showReplies(reps);
      const html = renderRich(text);
      const patch: Partial<ConvTurn> = { a: text.slice(0, 20000), html, time: Date.now() };
      if (extra.length) patch.images = extra;
      updateLastTurn(cid, patch);
      return {
        ok: true,
        msg: text,
        html,
        replyCount: reps.length,
        historyUsed: prev.length,
        convId: cid,
      };
    } catch (err: any) {
      const msg = err?.message || String(err);
      emitError(msg);
      return { ok: false, msg, convId };
    }
  });
  ipcMain.handle('ask:hasKey', () => Boolean(settings.apiKey));
  /** 从设置页/托盘打开截图助手(只管理历史, 不截图不调 AI) */
  ipcMain.handle('ask:open', () => {
    openAskWindow({ auto: false });
    return true;
  });
  /** 设置页切到「截图助手」tab 时, 让内嵌页面刷新为当前会话 */
  ipcMain.handle('ask:browse', () => {
    if (askViewWc && !askViewWc.isDestroyed()) askViewWc.send('ask:browse', currentConvId);
    return true;
  });
  ipcMain.handle('ask:cancel', () => {
    cancelActiveRequests();
    return true;
  });

  // ---- 历史对话 ----
  ipcMain.handle('convs:list', (_e, query?: string) => listConvs(query));
  ipcMain.handle('convs:rename', (_e, id: string, title: string) => renameConv(id, title));
  ipcMain.handle('convs:get', (_e, id: string) => getConv(id));
  ipcMain.handle('convs:remove', (_e, id: string) => {
    removeConv(id);
    convPngs.delete(id);
    if (currentConvId === id) currentConvId = null;
    return true;
  });
  /** 新开一个空对话(不需要截图): 纯文字/图片问答 */
  ipcMain.handle('convs:info', () => convsInfo());
  ipcMain.handle('convs:clear', () => {
    clearConvs();
    convPngs.clear();
    currentConvId = null;
    return true;
  });
  ipcMain.handle('convs:create', () => {
    // 当前已是空对话就直接复用, 免得点几次 ＋ 生成一堆「新对话」
    const cur = currentConvId ? getConv(currentConvId) : null;
    if (cur && !cur.turns.length && !cur.img) {
      return { id: cur.id };
    }
    const c = startConv('');
    currentConvId = c.id;
    return { id: c.id };
  });
  /** 打开一条历史会话: 把它变成当前会话(可以接着追问) */
  ipcMain.handle('convs:open', (_e, id: string) => {
    const c = getConv(id);
    if (!c) return null;
    currentConvId = c.id;
    return { id: c.id, img: c.img, turns: c.turns };
  });
}

const AUTO_TITLE_PLACEHOLDER = '（自动分析）';

/** 标题是否仍是占位(自动分析/新对话/空) —— 用户手动改过的标题返回 false */
function isPlaceholderTitle(title: string | undefined | null): boolean {
  const s = String(title || '').trim();
  return !s || s === '新对话' || s.includes('自动分析');
}

/** 通知截图助手窗口刷新历史列表(窗口存在才发) */
function notifyConvsUpdated(): void {
  if (askWin && !askWin.isDestroyed()) {
    try {
      askWin.webContents.send('convs:updated');
    } catch {
      /* 渲染进程已销毁 */
    }
  }
}

/**
 * 给一条占位标题的会话生成标题并写回:
 * 先让模型总结(summarizeConvTitle), 失败/空则用本地启发式(deriveTitleFromAnswer)。
 * 写回前复查: 生成期间用户已手动改名或删除则不覆盖。
 */
async function autoTitleConv(cid: string, q: string, a: string): Promise<void> {
  try {
    const c0 = getConv(cid);
    if (!c0 || !isPlaceholderTitle(c0.title)) return;
    let title = '';
    try {
      title = await summarizeConvTitle(q, a, apiCfg());
    } catch {
      title = '';
    }
    if (!title) title = deriveTitleFromAnswer(a);
    if (!title || title === AUTO_TITLE_PLACEHOLDER) return;
    const cur = getConv(cid);
    if (!cur || !isPlaceholderTitle(cur.title)) return; // 已删除 / 用户手动改名
    if (renameConv(cid, title)) {
      logLine('自动标题 conv=', cid, 'title=', title);
      notifyConvsUpdated();
    }
  } catch (e: any) {
    logLine('自动标题失败 conv=', cid, e?.message || e);
  }
}

/** 启动后后台给已有的占位标题旧会话补标题(最多 20 条, 顺序执行) */
async function backfillAutoTitles(): Promise<void> {
  try {
    const targets = listConvs()
      .filter((it) => it.count > 0 && isPlaceholderTitle(it.title))
      .slice(0, 20);
    for (const it of targets) {
      const c = getConv(it.id);
      if (!c || !c.turns.length) continue;
      const last = c.turns[c.turns.length - 1];
      const q = String(last.q || '').trim();
      const realQ = !q || isPlaceholderTitle(q) ? '' : q;
      await autoTitleConv(it.id, realQ, last.a || '');
    }
    if (targets.length) logLine('自动标题补全完成:', targets.length, '条');
  } catch (e: any) {
    logLine('自动标题补全失败:', e?.message || e);
  }
}

/** 开机自启(便携版要指向真实的 exe 路径, 不是 %TEMP% 里的解压副本) */
function applyAutoLaunch(): void {
  try {
    const exePath = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
    app.setLoginItemSettings({ openAtLogin: Boolean(settings?.autoLaunch), path: exePath });
  } catch (e: any) {
    logLine('开机自启设置失败:', e?.message || e);
  }
}

// ------------------------------------------------------------------ 启动
if (!app.requestSingleInstanceLock()) {
  logLine('已有实例在运行, 本实例退出');
  process.exit(0);
} else {
  app.on('second-instance', () => {
    logLine('收到 second-instance, 打开设置');
    openSettings();
  });

  app.whenReady().then(() => {
    settings = loadSettings();
    Menu.setApplicationMenu(null); // 去掉默认的 File/Edit/View... 菜单栏(设置/助手窗口都不显示)
    // 主题：nativeTheme + 窗口背景/标题栏；必须在创建任何窗口之前设好（保证首次打开就是浅色标题栏）
    setThemeWindowProvider(() => [settingsWin, askWin]);
    applyTheme(settings.themeMode, settings.accentColor);
    logLine('启动主题:', settings.themeMode, '/', settings.accentColor, '| dark=', themeState().dark);
    applyAutoLaunch();
    registerIpc();
    initOverlayHost({ getSettings: () => settings });
    buildOverlays();
    buildTray();
    // 动作执行上下文（14 个动作 / 定时 / 放大镜）+ 剪贴板历史监听 + 恢复未到期定时
    initWheelActions(buildActionCtx());
    // 有活跃定时提醒 / 计时器时每秒刷新托盘倒计时
    setInterval(() => {
      try {
        if (getTimerItems().length) trayRebuild?.();
      } catch {
        /* ignore */
      }
    }, 1000);

    // 调试用: VEEDECK_TEST_TRAY=1 启动后弹出托盘右键菜单(配合系统截屏验菜单文案); =paused 先暂停再弹
    if (process.env.VEEDECK_TEST_TRAY) {
      if (process.env.VEEDECK_TEST_TRAY === 'paused') togglePause();
      setTimeout(() => {
        try {
          // 后台进程直接 popUp 会被前台全屏应用挡掉：临时开一个 1x1 置顶透明窗抢前台(仅测试模式)
          const fw = new BrowserWindow({
            x: 0, y: 0, width: 2, height: 2, show: true, frame: false,
            transparent: true, alwaysOnTop: true, skipTaskbar: true,
          });
          fw.setAlwaysOnTop(true, 'screen-saver');
          app.focus({ steal: true });
          setTimeout(() => tray?.popUpContextMenu(), 350);
        } catch {
          tray?.popUpContextMenu();
        }
      }, 1500);
    }

    // 调试用: VEEDECK_TEST_ANNOT=1/2 时, 在主屏画三处测试标注(验证反向标注/层级; 2 会同时打开助手窗口)
    if (process.env.VEEDECK_TEST_ANNOT) {
      const withAsk = process.env.VEEDECK_TEST_ANNOT === '2';
      if (withAsk) setTimeout(() => openAskWindow(), 1200);
      setTimeout(
        () => {
          const d = screen.getPrimaryDisplay();
          setLastCapture({
            displayId: d.id,
            cx: d.bounds.x + d.bounds.width / 2,
            cy: d.bounds.y + d.bounds.height / 2,
            imgW: 900 * d.scaleFactor,
            imgH: 620 * d.scaleFactor,
            ppd: d.scaleFactor,
          });
          showReplies([
            { signal: 'omw', caption: '测试·收到' },
            { signal: 'danger', caption: '测试·先停' },
          ]);
        },
        withAsk ? 4000 : 2500,
      );
    }

    screen.on('display-added', buildOverlays);
    screen.on('display-removed', buildOverlays);
    screen.on('display-metrics-changed', buildOverlays);

    try {
      // 动态 require: 打包后原生模块路径问题可以在运行时捕获, 不影响其它功能
      const mod = require('uiohook-napi');
      uIOhook = mod.uIOhook;
      uiohookKeys = mod.UiohookKey;
      refreshTrigger();
      uIOhook.on('keydown', (e: any) => onKeyDown(e));
      uIOhook.on('keyup', (e: any) => onKeyUp(e.keycode));
      uIOhook.on('mousedown', (e: any) => onMouseDown(e));
      uIOhook.on('mouseup', (e: any) => onMouseUp(e));
      uIOhook.on('wheel', (e: any) => onMouseWheel(e));
      uIOhook.start();
      applySwallowHook(); // 注意: 必须在 uiohook 之后装, 这样钩子链里我们的在前, 才能真的吞掉触发键
      logLine('uiohook 已启动, 监听', triggerView.holdLabel);
    } catch (e: any) {
      logLine('uiohook 启动失败:', e?.stack || String(e));
    }

    logLine('[VeeDeck] 已启动 ——', triggerView.menuLine);
    // 启动后静默检查更新（一天最多一次；VEEDECK_NO_UPDATE_CHECK=1 可关闭）
    if (!process.env.VEEDECK_NO_UPDATE_CHECK) setTimeout(() => void autoCheckUpdate(), 8000);
    // 启动后后台给已有占位标题旧会话补标题(不阻塞启动)
    setTimeout(() => void backfillAutoTitles(), 4000);
    // 首次使用引导: 没看过引导(!onboarded)则自动打开设置窗口(设置页显示 3 步引导浮层); VEEDECK_NO_ONBOARD=1 可关闭
    if (!settings.onboarded && !process.env.VEEDECK_NO_ONBOARD) {
      setTimeout(() => {
        if (!settings.onboarded) openSettings();
      }, 800);
    }
  });

  app.on('window-all-closed', () => {
    // 托盘程序: 关窗口不退出 (有空监听器即可阻止 Electron 默认退出)
  });
  app.on('before-quit', () => {
    try {
      uIOhook.stop();
    } catch {}
  });
}
