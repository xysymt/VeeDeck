/**
 * 表情注册表：读写 userData/emotes.json（格式 { version: 1, emotes: EmoteDef[] }）。
 * 独立模块：不 import settings.ts（避免循环依赖）。
 */
import { app } from 'electron';
import fs from 'fs';
import path from 'path';

export interface EmoteDef {
  id: string; // 'emote:xxxx'
  name: string; // 1~8 字
  icon: string; // data:image/... ≤ 600000 字符
  sound?: string; // data:audio/... ≤ 600000 字符（可选）
  /** 播放时长 ms（800~5000，默认 1800） */
  durationMs: number;
}

export const MAX_EMOTES = 8;
export const EMOTE_ID_RE = /^emote:[a-z0-9]{4,24}$/i;
export const EMOTE_ICON_MAX = 600000;
export const EMOTE_SOUND_MAX = 600000;
export const EMOTE_DEFAULT_MS = 1800;
export const EMOTE_MIN_MS = 800;
export const EMOTE_MAX_MS = 5000;

let cache: EmoteDef[] | null = null;

function file(): string {
  return path.join(app.getPath('userData'), 'emotes.json');
}

/** 单个表情归一化；不合法返回 null（丢弃） */
function normalizeOne(raw: unknown): EmoteDef | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id.trim() : '';
  if (!EMOTE_ID_RE.test(id)) return null;
  const name = typeof r.name === 'string' ? [...r.name.trim()].slice(0, 8).join('') : '';
  if (!name) return null;
  const iconRaw = typeof r.icon === 'string' ? r.icon.trim() : '';
  if (!iconRaw.startsWith('data:image/') || iconRaw.length > EMOTE_ICON_MAX) return null;
  let sound: string | undefined;
  if (typeof r.sound === 'string' && r.sound.trim()) {
    const s = r.sound.trim();
    if (s.startsWith('data:audio/') && s.length <= EMOTE_SOUND_MAX) sound = s;
  }
  let durationMs = Number(r.durationMs);
  if (!Number.isFinite(durationMs)) durationMs = EMOTE_DEFAULT_MS;
  durationMs = Math.max(EMOTE_MIN_MS, Math.min(EMOTE_MAX_MS, Math.round(durationMs)));
  return sound ? { id, name, icon: iconRaw, sound, durationMs } : { id, name, icon: iconRaw, durationMs };
}

/** 归一化整个表情列表：最多 8 条、id 不重复（先到先得）、非法条目丢弃 */
export function normalizeEmotes(list: unknown): EmoteDef[] {
  if (!Array.isArray(list)) return [];
  const out: EmoteDef[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (out.length >= MAX_EMOTES) break;
    const e = normalizeOne(item);
    if (!e) continue;
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    out.push(e);
  }
  return out;
}

function readFromDisk(): EmoteDef[] {
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf-8'));
    const list = raw && typeof raw === 'object' ? (raw as any).emotes : raw;
    return normalizeEmotes(list);
  } catch {
    return [];
  }
}

/** 当前表情列表（返回拷贝） */
export function getEmotes(): EmoteDef[] {
  if (!cache) cache = readFromDisk();
  return cache.map((e) => ({ ...e }));
}

/** 归一化 + 写文件 + 更新缓存，返回保存后的列表（拷贝） */
export function saveEmotes(list: unknown): EmoteDef[] {
  const normalized = normalizeEmotes(list);
  cache = normalized;
  try {
    const dir = path.dirname(file());
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file(), JSON.stringify({ version: 1, emotes: normalized }, null, 2), 'utf-8');
  } catch (e) {
    console.error('[emotesRegistry] 保存失败', e);
  }
  return normalized.map((e) => ({ ...e }));
}

export function getEmote(id: string): EmoteDef | undefined {
  return getEmotes().find((e) => e.id === id);
}
