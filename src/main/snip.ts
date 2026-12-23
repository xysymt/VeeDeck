/**
 * 框选截图（snip）：
 * - 先 GDI 抓整块显示器画面做「冻结底图」，新建一个覆盖该显示器的无边框置顶窗口（preload/snip.js + renderer/snip）
 * - 渲染层拖拽选区 → `snip:done { x, y, w, h }`（窗口内 CSS/DIP 坐标）；右键/Esc → `snip:cancel`
 * - 主进程用 nativeImage.crop 从冻结底图裁出选区（按 物理像素/显示 DIP 比例换算），不重新抓屏
 *   避免把框选窗口自己截进去，也避免窗口隐藏/重绘的闪烁。
 * - 结果：{ png, x, y, w, h }，其中 x/y 是选区中心（显示器本地 DIP 坐标，给预览卡锚点用），w/h 为 DIP 尺寸。
 * - 任何退出路径（选区完成/取消/窗口被关/加载失败/超时/渲染进程崩溃/显示器分辨率变化）都只结算一次并销毁窗口。
 */
import { BrowserWindow, ipcMain, nativeImage, screen, type Display } from 'electron';
import path from 'path';
import { captureScreenRect } from './screenCapture';

export interface SnipResult {
  png: Buffer;
  /** 选区中心（显示器本地 DIP） */
  x: number;
  y: number;
  /** 选区尺寸（DIP） */
  w: number;
  h: number;
}

/** 页面加载超时（超时视为失败并把 pending resolve(null)） */
const SNIP_LOAD_TIMEOUT_MS = 8000;

interface PendingSnip {
  win: BrowserWindow | null;
  resolve: (r: SnipResult | null) => void;
  full: Buffer;
  display: Display;
  onMetrics: () => void;
  loadTimer: NodeJS.Timeout | null;
}

/** 当前未完成的框选（为空表示没有框选窗） */
let pending: PendingSnip | null = null;
/** 框选「准备期」：从决定框选（藏覆盖层 + 等一帧）到窗口真正弹出的这段时间也算框选进行中 */
let holds = 0;

/** 进入框选准备期（与 endSnipHold 成对调用，可嵌套） */
export function beginSnipHold(): void {
  holds++;
}

/** 结束框选准备期 */
export function endSnipHold(): void {
  holds = Math.max(0, holds - 1);
}

/** 框选是否进行中（准备期或选区窗已弹出）——期间屏蔽热键/抓屏/toast、不抬覆盖层 */
export function isSnipActive(): boolean {
  return pending != null || holds > 0;
}

/** 取消当前框选（resolve(null) + 关窗）；没有活动框选返回 false */
export function cancelSnip(reason?: string): boolean {
  if (!pending) return false;
  if (reason) {
    try {
      // eslint-disable-next-line no-console
      console.log('[snip] cancel:', reason);
    } catch {
      /* ignore */
    }
  }
  finish(null);
  return true;
}

/**
 * 把窗口内 CSS/DIP 选区换算成冻结底图（物理像素）裁剪矩形并夹紧到画面内；非法输入返回 null。
 * 用「左右/上下边各自换算再相减」避免浮点比例（如 1.25/1.5）下的宽度累计误差。
 */
export function mapSnipRect(
  fullW: number,
  fullH: number,
  dipW: number,
  dipH: number,
  rect: any,
): { x: number; y: number; w: number; h: number } | null {
  if (!rect || typeof rect !== 'object') return null;
  if (!(fullW > 0 && fullH > 0 && dipW > 0 && dipH > 0)) return null;
  const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
  const rx0 = n(rect.x);
  const ry0 = n(rect.y);
  const rw = n(rect.w);
  const rh = n(rect.h);
  if (!Number.isFinite(rx0) || !Number.isFinite(ry0) || !Number.isFinite(rw) || !Number.isFinite(rh)) return null;
  // 先在 DIP 空间夹到显示器范围内
  const x0 = Math.max(0, Math.min(dipW, rx0));
  const y0 = Math.max(0, Math.min(dipH, ry0));
  const x1 = Math.max(x0, Math.min(dipW, rx0 + Math.max(0, rw)));
  const y1 = Math.max(y0, Math.min(dipH, ry0 + Math.max(0, rh)));
  // 再按 物理像素/显示 DIP 的实际比例（而不是 scaleFactor 名义值）映射
  const toPx = (v: number, dip: number, full: number): number => Math.round((v * full) / dip);
  const px0 = Math.max(0, Math.min(fullW - 1, toPx(x0, dipW, fullW)));
  const py0 = Math.max(0, Math.min(fullH - 1, toPx(y0, dipH, fullH)));
  const px1 = Math.min(fullW, Math.max(px0 + 1, toPx(x1, dipW, fullW)));
  const py1 = Math.min(fullH, Math.max(py0 + 1, toPx(y1, dipH, fullH)));
  return { x: px0, y: py0, w: px1 - px0, h: py1 - py0 };
}

/** 清掉 pending 的定时器/监听/窗口（不 resolve） */
function cleanup(p: PendingSnip | null): void {
  if (!p) return;
  if (p.loadTimer) {
    clearTimeout(p.loadTimer);
    p.loadTimer = null;
  }
  try {
    screen.removeListener('display-metrics-changed', p.onMetrics);
    screen.removeListener('display-removed', p.onMetrics);
  } catch {
    /* ignore */
  }
  const w = p.win;
  p.win = null;
  if (w && !w.isDestroyed()) {
    try {
      w.destroy();
    } catch {
      /* ignore */
    }
  }
}

/** 唯一结算入口：清 pending、关窗、resolve 一次（重复调用安全） */
function finish(rect: any): void {
  const p = pending;
  if (!p) return;
  pending = null;
  // 窗口实际内容尺寸（CSS/DIP）：非整数缩放(1.25/1.5)下可能比 display.bounds 多 1 DIP（DPI 取整），
  // 渲染层坐标是相对内容区的，必须用实际内容尺寸换算，否则右侧会有 1~2px 偏差。
  let cbW = 0;
  let cbH = 0;
  try {
    if (p.win && !p.win.isDestroyed()) {
      const cb = p.win.getContentBounds();
      cbW = cb.width;
      cbH = cb.height;
    }
  } catch {
    /* ignore */
  }
  cleanup(p);
  try {
    if (!rect || typeof rect !== 'object') {
      p.resolve(null);
      return;
    }
    const img = nativeImage.createFromBuffer(p.full);
    const full = img.getSize();
    const bw = p.display.bounds.width;
    const bh = p.display.bounds.height;
    const cw = cbW > 0 ? cbW : bw;
    const ch = cbH > 0 ? cbH : bh;
    const r = mapSnipRect(full.width, full.height, cw, ch, rect);
    if (!r) {
      p.resolve(null);
      return;
    }
    const png = img.crop({ x: r.x, y: r.y, width: r.w, height: r.h }).toPNG();
    if (!png || !png.length) {
      p.resolve(null);
      return;
    }
    const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    // 结果换算回显示器本地 DIP（内容坐标 * display/内容 比例）
    const kx = bw / cw;
    const ky = bh / ch;
    const cx = Math.max(0, Math.min(bw, (n(rect.x) + n(rect.w) / 2) * kx));
    const cy = Math.max(0, Math.min(bh, (n(rect.y) + n(rect.h) / 2) * ky));
    p.resolve({ png, x: cx, y: cy, w: Math.max(1, Math.round(n(rect.w) * kx)), h: Math.max(1, Math.round(n(rect.h) * ky)) });
  } catch {
    p.resolve(null);
  }
}

/** 注册 IPC：只接受当前框选窗口 webContents 的消息（其它 webContents 伪造会被忽略） */
export function registerSnipIpc(): void {
  const isCurrent = (sender: Electron.WebContents): boolean =>
    !!pending && !!pending.win && !pending.win.isDestroyed() && sender === pending.win.webContents;
  ipcMain.on('snip:done', (e, rect: any) => {
    if (!isCurrent(e.sender)) return;
    finish(rect);
  });
  ipcMain.on('snip:cancel', (e) => {
    if (!isCurrent(e.sender)) return;
    finish(null);
  });
}

/** 打开框选截图窗口；用户框选后返回裁剪结果，取消/失败返回 null */
export async function openSnip(displayId: number): Promise<SnipResult | null> {
  // 清掉上一个未完成的框选（旧调用 resolve(null)）
  finish(null);

  const disp = screen.getAllDisplays().find((d) => d.id === displayId) ?? screen.getPrimaryDisplay();
  const phys = screen.dipToScreenRect(null, disp.bounds);
  const full = captureScreenRect(phys.x, phys.y, phys.width, phys.height);
  if (!full) return null;

  return new Promise<SnipResult | null>((resolve) => {
    let win: BrowserWindow;
    try {
      win = new BrowserWindow({
        x: disp.bounds.x,
        y: disp.bounds.y,
        width: disp.bounds.width,
        height: disp.bounds.height,
        useContentSize: true,
        frame: false,
        show: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        hasShadow: false,
        backgroundColor: '#000000',
        webPreferences: {
          preload: path.join(__dirname, '../preload/snip.js'),
          contextIsolation: true,
          sandbox: false,
          backgroundThrottling: false,
        },
      });
    } catch {
      resolve(null);
      return;
    }
    const onMetrics = (): void => {
      // 框选期间显示器分辨率/缩放/移除变化：冻结底图已与当前画面不符 -> 取消
      if (pending === p) finish(null);
    };
    const p: PendingSnip = { win, resolve, full, display: disp, onMetrics, loadTimer: null };
    pending = p;
    try {
      win.setAlwaysOnTop(true, 'screen-saver');
    } catch {
      /* ignore */
    }
    // 页面载入超时：视为失败，resolve(null) 并关窗
    p.loadTimer = setTimeout(() => {
      if (pending === p) finish(null);
    }, SNIP_LOAD_TIMEOUT_MS);
    // 窗口被关闭（Alt+F4 / 任务管理器关闭等）：resolve(null)
    win.on('closed', () => {
      if (pending === p) finish(null);
    });
    // 渲染进程崩溃：resolve(null)
    win.webContents.once('render-process-gone', () => {
      if (pending === p) finish(null);
    });
    screen.on('display-metrics-changed', onMetrics);
    screen.on('display-removed', onMetrics);
    win.webContents.once('did-finish-load', () => {
      if (pending !== p || win.isDestroyed()) return;
      if (p.loadTimer) {
        clearTimeout(p.loadTimer);
        p.loadTimer = null;
      }
      try {
        const img = nativeImage.createFromBuffer(full);
        win.webContents.send('snip:image', { dataUrl: img.toDataURL() });
      } catch {
        /* ignore */
      }
      if (!win.isDestroyed()) {
        win.show();
        win.focus();
        try {
          win.moveTop();
        } catch {
          /* ignore */
        }
      }
    });
    void win.loadFile(path.join(__dirname, '../renderer/snip/index.html')).catch(() => {
      if (pending === p) finish(null);
    });
  });
}
