/**
 * 自定义信号注册表：读写 userData/custom-pings.json（格式 { version: 1, pings: CustomPing[] }），
 * 并把「内置 13 个 + 自定义」统一成 PingDef 给主进程/渲染层用。
 *
 * 注意：本文件不 import settings.ts（settings.ts 要用 isKnownPingId 做校验），避免循环依赖。
 */
import { app } from 'electron';
import fs from 'fs';
import path from 'path';
import { ALL_PINGS, pingById, type CustomPing, type PingDef } from '../shared/pings';

const MAX_CUSTOM_PINGS = 32;
const MAX_NAME_LEN = 16;
const MAX_ICON_LEN = 900000;
const MAX_SOUND_LEN = 3000000;
const ID_RE = /^custom:[a-z0-9]{4,24}$/i;
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const FALLBACK_COLOR = '#2e8bff';
const FALLBACK_ICON = 'generic_ping';

let cache: CustomPing[] | null = null;

function file(): string {
  return path.join(app.getPath('userData'), 'custom-pings.json');
}

/** 单个自定义信号的归一化；不合法返回 null（丢弃） */
function normalizeOne(raw: unknown): CustomPing | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id.trim() : '';
  if (!ID_RE.test(id)) return null;
  const name = typeof r.name === 'string' ? [...r.name.trim()].slice(0, MAX_NAME_LEN).join('') : '';
  if (!name) return null;
  const color = typeof r.color === 'string' && COLOR_RE.test(r.color) ? r.color.toLowerCase() : FALLBACK_COLOR;
  const iconRaw = typeof r.icon === 'string' ? r.icon : '';
  const icon = iconRaw.startsWith('data:image/') && iconRaw.length <= MAX_ICON_LEN ? iconRaw : FALLBACK_ICON;
  let sound = '';
  if (typeof r.sound === 'string' && r.sound) {
    const s = r.sound;
    if (s.startsWith('data:audio/') && s.length <= MAX_SOUND_LEN) sound = s;
    // 其它情况（含 data: 但非 audio、超长、内置名）一律静音
  }
  return sound ? { id, name, color, icon, sound } : { id, name, color, icon };
}

/** 归一化整个自定义信号列表：最多 32 条、id 不重复（先到先得）、非法条目丢弃 */
export function normalizeCustomPings(list: unknown): CustomPing[] {
  if (!Array.isArray(list)) return [];
  const out: CustomPing[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (out.length >= MAX_CUSTOM_PINGS) break;
    const p = normalizeOne(item);
    if (!p) continue;
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out;
}

function readFromDisk(): CustomPing[] {
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf-8'));
    const pings = raw && typeof raw === 'object' ? (raw as any).pings : raw;
    return normalizeCustomPings(pings);
  } catch {
    return [];
  }
}

function writeToDisk(list: CustomPing[]): void {
  try {
    const dir = path.dirname(file());
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file(), JSON.stringify({ version: 1, pings: list }, null, 2), 'utf-8');
  } catch (e) {
    console.error('[pingsRegistry] 保存失败', e);
  }
}

/** 当前自定义信号列表（返回拷贝，外部改不到缓存） */
export function getCustomPings(): CustomPing[] {
  if (!cache) cache = readFromDisk();
  return cache.map((c) => ({ ...c }));
}

/** 归一化 + 写文件 + 更新缓存，返回保存后的列表（拷贝） */
export function saveCustomPings(list: unknown): CustomPing[] {
  const normalized = normalizeCustomPings(list);
  cache = normalized;
  writeToDisk(normalized);
  return normalized.map((c) => ({ ...c }));
}

function customToDef(c: CustomPing): PingDef {
  return {
    id: c.id,
    name: c.name,
    nameEn: c.name,
    icon: c.icon,
    art: [c.icon],
    sound: c.sound || '',
    color: c.color,
    custom: true,
  };
}

/** 已知信号 id：内置 13 个 或 当前自定义信号 */
export function isKnownPingId(id: string): boolean {
  if (typeof id !== 'string' || !id) return false;
  if (pingById(id)) return true;
  return getCustomPings().some((c) => c.id === id);
}

/** 内置优先，再查自定义 */
export function getPingDef(id: string): PingDef | undefined {
  const builtin = pingById(id);
  if (builtin) return builtin;
  const c = getCustomPings().find((x) => x.id === id);
  return c ? customToDef(c) : undefined;
}

/** 内置 13 个 + 自定义（顺序固定：先内置后自定义） */
export function allPingDefs(): PingDef[] {
  return [...ALL_PINGS, ...getCustomPings().map(customToDef)];
}
