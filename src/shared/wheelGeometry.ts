export const WHEEL = { innerR: 86, outerR: 188, extR: 288, iconR: 137, iconSize: 48 } as const;

/**
 * 鼠标相对轮盘中心的偏移落在哪个扇区。
 * 屏幕坐标 (y 向下)。返回 -1 表示死区 (中心), 否则 0..7, 0 = 正上, 顺时针。
 * 每个扇区 45°, 以正方向为中心。
 */
export function pickSlice(dx: number, dy: number, deadZone: number = WHEEL.innerR): number {
  if (Math.hypot(dx, dy) < deadZone) return -1;
  const deg = ((Math.atan2(dy, dx) * 180) / Math.PI + 90 + 22.5 + 360) % 360;
  return Math.floor(deg / 45) % 8;
}
