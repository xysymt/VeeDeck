/**
 * 信号 id。内置 13 个是固定字符串（见 ALL_PINGS），用户自定义信号形如 'custom:xxxx'，
 * 因此这里是 string；内置校验用 isPingId / pingById，含自定义的校验用 pingsRegistry.isKnownPingId。
 */
export type PingId = string;

/** 用户自定义信号（存 userData/custom-pings.json，由 main/pingsRegistry.ts 校验） */
export interface CustomPing {
  id: string; // 形如 'custom:xxxx'
  name: string; // 1~16 字
  color: string; // '#rrggbb'
  icon: string; // data:image/... 或内置贴图名
  sound?: string; // data:audio/... 或空字符串/省略 = 无声
}

export interface PingDef {
  id: PingId;
  /** 显示名 (中文, 设置界面用) */
  name: string;
  /** 英文名 */
  nameEn: string;
  /** 轮盘扇区上的贴图 (assets/textures 下, 不含 .png) */
  icon: string;
  /** 落地标记贴图; 两个 = 全力进攻的两半对撞 */
  art: string[];
  /** 音效 (assets/sounds 下, 不含 .wav) */
  sound: string;
  /** 光环/涟漪颜色 */
  color: string;
  /** 是否用户自定义信号 */
  custom?: boolean;
}

/** 全部信号, 顺序即设置界面里列出的顺序 */
export const ALL_PINGS: readonly PingDef[] = [
  { id: 'danger', name: '撤退', nameEn: 'Retreat', icon: 'veedeck_retreatrender', art: ['veedeck_retreatrender'], sound: 'SRP_12', color: '#ff3b55' },
  { id: 'push', name: '推线', nameEn: 'Push', icon: 'push', art: ['veedeck_pushrender'], sound: 'SRP_9', color: '#35d27a' },
  { id: 'omw', name: '正在赶来', nameEn: 'On My Way', icon: 'omw', art: ['omw'], sound: 'OnMyWay', color: '#2e8bff' },
  { id: 'allin', name: '全力进攻', nameEn: 'All In', icon: 'all_in', art: ['veedeck_allin_render_01', 'veedeck_allin_render_02'], sound: 'SRP_4', color: '#f2b320' },
  { id: 'assist', name: '请求支援', nameEn: 'Assist Me', icon: 'assist_me', art: ['assist_me'], sound: 'ComeHere', color: '#56d43c' },
  { id: 'needvision', name: '需要视野', nameEn: 'Need Vision', icon: 'need_vision', art: ['need_vision'], sound: 'SRP_7', color: '#56d43c' },
  { id: 'missing', name: '敌人消失', nameEn: 'Enemy Missing', icon: 'enemy_missing', art: ['enemy_missing'], sound: 'MIA', color: '#f2c518' },
  { id: 'enemyvision', name: '敌人视野', nameEn: 'Enemy Vision', icon: 'enemy_vision', art: ['veedeck_enemyvisionrender'], sound: 'AreaIsWarded', color: '#ff3b55' },
  { id: 'generic', name: '默认信号', nameEn: 'Generic', icon: 'generic_ping', art: ['veedeck_basicpingrender'], sound: 'Base', color: '#2e8bff' },
  { id: 'bait', name: '诱敌', nameEn: 'Bait', icon: 'veedeck_baitrender', art: ['veedeck_baitrender'], sound: 'SRP_11', color: '#efbc12' },
  { id: 'visioncleared', name: '视野已清', nameEn: 'Vision Cleared', icon: 'vision_cleared', art: ['veedeck_visionclearedrender'], sound: 'SRP_6', color: '#2b80ff' },
  { id: 'target', name: '标记目标', nameEn: 'Target', icon: 'veedeck_targetrender', art: ['veedeck_targetrender'], sound: 'Attack', color: '#f2b320' },
  { id: 'getback', name: '停止', nameEn: 'Get Back', icon: 'veedeck_retreatrender', art: ['veedeck_retreatrender'], sound: 'GetBack', color: '#ff3b55' },
];

/** 原版轮盘: 正上(N)起, 顺时针 */
export const DEFAULT_WHEEL: readonly PingId[] = [
  'danger', 'push', 'omw', 'allin', 'assist', 'needvision', 'missing', 'enemyvision',
];
export const DEFAULT_CLICK_PING: PingId = 'generic';
export const WHEEL_SLOTS = 8;
/**
 * 第 2 页（工具页）默认 8 槽 = 8 个动作（槽位 0 = 正上起顺时针；动作槽是 'act:<ActionId>'）
 * 见 src/shared/actions.ts
 */
export const DEFAULT_WHEEL_2: readonly PingId[] = [
  'act:shot', 'act:ward', 'act:phrase', 'act:picker', 'act:media', 'act:clip', 'act:assistant', 'act:mute',
];
/**
 * 旧版第 2 页（战术：8 个信号）——仅用于迁移：
 * wheelLayoutVersion < 2 且 wheelPages[1] 仍等于它时，加载自动升为新的 DEFAULT_WHEEL_2（工具页）；
 * 用户自定义过的第 2 页不动。
 */
export const LEGACY_DEFAULT_WHEEL_2: readonly PingId[] = [
  'generic', 'bait', 'visioncleared', 'target', 'getback', 'danger', 'push', 'omw',
];
/** 轮盘页数（第 1 页常用 = DEFAULT_WHEEL，第 2 页工具 = DEFAULT_WHEEL_2） */
export const WHEEL_PAGES = 2;
export const TICK_SOUND = 'button';
export const FALLBACK_TEXTURE = 'generic_ping';

export function pingById(id: string): PingDef | undefined {
  return ALL_PINGS.find((p) => p.id === id);
}
export const isPingId = (v: unknown): v is PingId =>
  typeof v === 'string' && pingById(v) !== undefined;
export const pingsFor = (ids: readonly PingId[]): PingDef[] =>
  ids.map((id) => pingById(id) as PingDef);

/** renderer 页面在 dist/renderer/<page>/index.html, 素材在 dist/assets/ 下 */
export const textureUrl = (name: string): string => `../../assets/textures/${name}.png`;
export const soundUrl = (name: string): string => `../../assets/sounds/${name}.wav`;

/** 内置贴图名 → 相对 URL；data:/http(s): 开头直接原样返回 */
export const iconSrc = (icon: string): string => (/^(data:|https?:)/.test(icon) ? icon : textureUrl(icon));
/** 内置音效名 → 相对 URL；data:/http(s): 开头直接原样返回；空串返回 '' */
export const soundSrc = (sound: string): string =>
  !sound ? '' : /^(data:|https?:)/.test(sound) ? sound : soundUrl(sound);

export function allSoundNames(): string[] {
  return [...new Set([...ALL_PINGS.map((p) => p.sound), TICK_SOUND])];
}
export function allTextureNames(): string[] {
  return [...new Set([...ALL_PINGS.flatMap((p) => [p.icon, ...p.art]), FALLBACK_TEXTURE])];
}

/** 把信号放进某个槽, 若该信号已在别的槽则交换 (不会重复) */
export function placeOnSlot<T extends string>(wheel: readonly T[], id: T, slot: number): T[] {
  const from = wheel.indexOf(id);
  if (from >= 0) return swapSlots(wheel, from, slot);
  const next = [...wheel];
  next[slot] = id;
  return next;
}
export function swapSlots<T extends string>(wheel: readonly T[], a: number, b: number): T[] {
  const next = [...wheel];
  [next[a], next[b]] = [next[b], next[a]];
  return next;
}
