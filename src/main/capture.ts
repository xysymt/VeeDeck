/**
 * 固定区域截屏（900×620 DIP，围绕光标位置）：
 * - 先隐藏覆盖层（opacity=0，引用计数）等 60ms，避免把轮盘/标记/预览卡拍进去
 * - 优先 GDI 快速抓取（~20ms），失败退回 desktopCapturer（~1s）
 * - 多次调用串行排队（captureChain）：避免前一次 finally 恢复 opacity=1 时后一次还在抓屏
 * - 同时记录 lastCapture（截图中心/像素尺寸/每 DIP 像素数），供 AI 反 ping 把截图像素坐标换算回屏幕 DIP
 */
import { desktopCapturer, screen } from 'electron';
import { captureScreenRect } from './screenCapture';
import { hideOverlaysForCapture, restoreOverlaysAfterCapture } from './overlayHost';
import { isSnipActive } from './snip';
import { logLine } from './log';

const SCREENSHOT_W = 900;
const SCREENSHOT_H = 620;

/** 最后一次截图的几何信息：把「截图像素坐标」换算回屏幕 DIP 坐标（反向标注 / AI 反 ping 用） */
export interface CaptureGeom {
  displayId: number;
  cx: number; // 截图中心 (DIP, 全局坐标)
  cy: number;
  imgW: number; // 截图实际像素宽
  imgH: number;
  ppd: number; // 每 DIP 多少像素
}

let lastCapture: CaptureGeom | null = null;

export function getLastCapture(): CaptureGeom | null {
  return lastCapture;
}

/** 仅调试模式（VEEDECK_TEST_ANNOT）直接设置几何信息用 */
export function setLastCapture(g: CaptureGeom | null): void {
  lastCapture = g;
}

// 串行队列：两次截图重叠时排队
let captureChain: Promise<unknown> = Promise.resolve();

/** 在显示器本地坐标 (localX, localY) 周围截 900×620 DIP；失败返回 null */
export async function captureRegion(displayId: number, localX: number, localY: number): Promise<Buffer | null> {
  const run = captureChain.then(() => doCaptureRegion(displayId, localX, localY));
  captureChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function doCaptureRegion(displayId: number, localX: number, localY: number): Promise<Buffer | null> {
  // 框选截图进行中（全屏框选窗盖在屏幕最上层）: 不抓屏，避免把框选窗冻进其它流程的截图
  if (isSnipActive()) {
    logLine('截图跳过(框选进行中)');
    return null;
  }
  // 短暂隐藏覆盖层, 保证截图里没有轮盘/标记/预览卡（引用计数；截屏期间 raiseOverlay 不会把 opacity 抢回 1）
  hideOverlaysForCapture();
  await new Promise((r) => setTimeout(r, 60));

  try {
    const disp = screen.getAllDisplays().find((x) => x.id === displayId) ?? screen.getPrimaryDisplay();
    const scale = disp.scaleFactor;

    // 先试 GDI 快速抓取（~20ms）；失败再退回 desktopCapturer（~1s）
    const absX = (disp.bounds.x + localX) * scale;
    const absY = (disp.bounds.y + localY) * scale;
    const fw = Math.round(SCREENSHOT_W * scale);
    const fh = Math.round(SCREENSHOT_H * scale);
    const fast = captureScreenRect(Math.round(absX - fw / 2), Math.round(absY - fh / 2), fw, fh);
    if (fast) {
      lastCapture = {
        displayId: disp.id,
        cx: disp.bounds.x + localX,
        cy: disp.bounds.y + localY,
        imgW: fw,
        imgH: fh,
        ppd: fw / SCREENSHOT_W,
      };
      return fast;
    }

    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: Math.round(disp.size.width * scale),
        height: Math.round(disp.size.height * scale),
      },
    });
    const src = sources.find((s) => String((s as any).display_id) === String(disp.id)) ?? sources[0];
    if (!src) return null;

    let img = src.thumbnail;
    const size = img.getSize();
    // 用缩略图实际尺寸反推缩放比 (比直接用 scaleFactor 更稳)
    const sx = size.width / disp.size.width;
    const sy = size.height / disp.size.height;
    const px = Math.round(localX * sx);
    const py = Math.round(localY * sy);
    const w = Math.round(SCREENSHOT_W * sx);
    const h = Math.round(SCREENSHOT_H * sy);
    let x = Math.round(px - w / 2);
    let y = Math.round(py - h / 2);
    x = Math.max(0, Math.min(x, Math.max(0, size.width - w)));
    y = Math.max(0, Math.min(y, Math.max(0, size.height - h)));
    const cw = Math.min(w, size.width);
    const ch = Math.min(h, size.height);
    img = img.crop({ x, y, width: cw, height: ch });
    lastCapture = {
      displayId: disp.id,
      cx: disp.bounds.x + localX,
      cy: disp.bounds.y + localY,
      imgW: cw,
      imgH: ch,
      ppd: sx,
    };
    return img.toPNG();
  } finally {
    restoreOverlaysAfterCapture();
  }
}
