/** 用 Windows GDI BitBlt 快速抓屏（约 20~50ms），比 Electron desktopCapturer(~1s) 快得多。 */
import { nativeImage } from 'electron';

let api: any = null;

function getApi(): any {
  if (api) return api;
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  const gdi32 = koffi.load('gdi32.dll');
  const BMI = koffi.struct('BITMAPINFOHEADER_SG', {
    biSize: 'uint32',
    biWidth: 'int32',
    biHeight: 'int32',
    biPlanes: 'uint16',
    biBitCount: 'uint16',
    biCompression: 'uint32',
    biSizeImage: 'uint32',
    biXPelsPerMeter: 'int32',
    biYPelsPerMeter: 'int32',
    biClrUsed: 'uint32',
    biClrImportant: 'uint32',
  });
  api = {
    koffi,
    BMI,
    GetDC: user32.func('void* __stdcall GetDC(void* hWnd)'),
    ReleaseDC: user32.func('int __stdcall ReleaseDC(void* hWnd, void* hDC)'),
    GetSystemMetrics: user32.func('int __stdcall GetSystemMetrics(int nIndex)'),
    CreateCompatibleDC: gdi32.func('void* __stdcall CreateCompatibleDC(void* hdc)'),
    CreateCompatibleBitmap: gdi32.func('void* __stdcall CreateCompatibleBitmap(void* hdc, int w, int h)'),
    SelectObject: gdi32.func('void* __stdcall SelectObject(void* hdc, void* h)'),
    BitBlt: gdi32.func('int __stdcall BitBlt(void* hdcDest, int x, int y, int w, int h, void* hdcSrc, int x1, int y1, uint32 rop)'),
    GetDIBits: gdi32.func('int __stdcall GetDIBits(void* hdc, void* hbm, uint32 start, uint32 cLines, void* lpvBits, void* lpbmi, uint32 usage)'),
    DeleteObject: gdi32.func('int __stdcall DeleteObject(void* h)'),
    DeleteDC: gdi32.func('int __stdcall DeleteDC(void* hdc)'),
  };
  return api;
}

/**
 * 抓取屏幕上一块矩形（物理像素坐标），返回 PNG Buffer；失败返回 null。
 */
export function captureScreenRect(x: number, y: number, w: number, h: number): Buffer | null {
  let screenDC: any = null;
  let memDC: any = null;
  let hbm: any = null;
  let old: any = null;
  try {
    const a = getApi();
    const vx = a.GetSystemMetrics(76); // SM_XVIRTUALSCREEN
    const vy = a.GetSystemMetrics(77); // SM_YVIRTUALSCREEN
    const vw = a.GetSystemMetrics(78);
    const vh = a.GetSystemMetrics(79);
    // 限制在虚拟屏幕范围内
    x = Math.max(vx, Math.min(x, vx + vw - 1));
    y = Math.max(vy, Math.min(y, vy + vh - 1));
    w = Math.max(1, Math.min(w, vx + vw - x));
    h = Math.max(1, Math.min(h, vy + vh - y));

    screenDC = a.GetDC(null);
    if (!screenDC) return null;
    memDC = a.CreateCompatibleDC(screenDC);
    hbm = a.CreateCompatibleBitmap(screenDC, w, h);
    if (!memDC || !hbm) return null;
    old = a.SelectObject(memDC, hbm);

    const SRCCOPY = 0x00cc0020;
    const ok = a.BitBlt(memDC, 0, 0, w, h, screenDC, x, y, SRCCOPY);
    if (!ok) return null;

    // GetDIBits 要求位图未选入 DC, 先恢复旧对象
    a.SelectObject(memDC, old);
    old = null;

    const bmi = Buffer.alloc(40);
    bmi.writeUInt32LE(40, 0);
    bmi.writeInt32LE(w, 4);
    bmi.writeInt32LE(-h, 8); // 负高度 = 自上而下（createFromBitmap 需要 top-down）
    bmi.writeUInt16LE(1, 12);
    bmi.writeUInt16LE(32, 14);
    bmi.writeUInt32LE(0, 16);
    bmi.writeUInt32LE(w * h * 4, 20);

    const bits = Buffer.alloc(w * h * 4);
    const lines = a.GetDIBits(memDC, hbm, 0, h, bits, bmi, 0);
    if (!lines) return null;

    // 直接交给 Electron 的原始位图接口（BMP 它不认，createFromBuffer 只支持 PNG/JPEG）
    const img = nativeImage.createFromBitmap(bits, { width: w, height: h });
    if (img.isEmpty()) return null;
    return img.toPNG();
  } catch {
    return null;
  } finally {
    try {
      const a = api;
      if (a) {
        if (memDC && old) a.SelectObject(memDC, old);
        if (hbm) a.DeleteObject(hbm);
        if (memDC) a.DeleteDC(memDC);
        if (screenDC) a.ReleaseDC(null, screenDC);
      }
    } catch {
      /* ignore */
    }
  }
}
