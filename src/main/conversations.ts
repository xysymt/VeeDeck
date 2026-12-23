import { app } from 'electron';
import path from 'path';
import fs from 'fs';

/** 一次截图会话: 缩略图(已压缩的 dataURL) + 多轮问答 */
export interface ConvTurn {
  q: string;
  a: string;
  html?: string;
  images?: string[];
  time: number;
}
export interface Conversation {
  id: string;
  title: string;
  time: number;
  thumb: string; // data:image/jpeg;base64,... 小缩略图
  img: string; // data:image/jpeg;base64,... 整张截图(点历史可继续追问)
  turns: ConvTurn[];
}

const MAX_CONVS = 40;
let convs: Conversation[] | null = null;

function file(): string {
  return path.join(app.getPath('userData'), 'conversations.json');
}

export function loadConvs(): Conversation[] {
  if (convs) return convs;
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf-8'));
    convs = Array.isArray(raw) ? raw : [];
  } catch {
    convs = [];
  }
  return convs;
}

function persist(): void {
  try {
    const dir = path.dirname(file());
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file(), JSON.stringify(convs ?? []), 'utf-8');
  } catch (e) {
    console.error('[convs] 保存失败', e);
  }
}

/** 新建一次会话(新截图时调用), 返回 id */
export function startConv(thumb: string, img = '', title = ''): Conversation {
  const list = loadConvs();
  const c: Conversation = {
    id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    title: (title || '新对话').slice(0, 40),
    time: Date.now(),
    thumb: thumb || '',
    img: img || '',
    turns: [],
  };
  list.unshift(c);
  if (list.length > MAX_CONVS) list.length = MAX_CONVS;
  persist();
  return c;
}

export function addTurn(id: string, t: ConvTurn): void {
  const c = loadConvs().find((x) => x.id === id);
  if (!c) return;
  c.turns.push(t);
  c.time = Date.now();
  if (!c.title || c.title === '新对话') {
    c.title = (t.q || '（自动分析）').replace(/\s+/g, ' ').slice(0, 30);
  }
  // 保持最新在前
  const list = loadConvs();
  const i = list.indexOf(c);
  if (i > 0) {
    list.splice(i, 1);
    list.unshift(c);
  }
  persist();
}

/** 历史列表(不把整张大图发给渲染进程, 省内存)
 *  query 给定时按标题 + 各轮问答文本做大小写不敏感过滤; undefined/空串返回全部 */
export function listConvs(query?: string): { id: string; title: string; time: number; thumb: string; count: number }[] {
  const q = typeof query === 'string' ? query.trim().toLowerCase() : '';
  const hit = (c: Conversation): boolean => {
    if (!q) return true;
    if ((c.title || '').toLowerCase().includes(q)) return true;
    return (c.turns || []).some(
      (t) => (t.q || '').toLowerCase().includes(q) || (t.a || '').toLowerCase().includes(q),
    );
  };
  return loadConvs()
    .filter(hit)
    .map((c) => ({ id: c.id, title: c.title, time: c.time, thumb: c.thumb, count: c.turns.length }));
}

/** 重命名会话; 找不到返回 false */
export function renameConv(id: string, title: string): boolean {
  const c = loadConvs().find((x) => x.id === id);
  if (!c) return false;
  const t = String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!t) return false;
  c.title = t;
  persist();
  return true;
}

/** 替换最后一轮回答的字段(重新生成用); 没有 turns 返回 false */
export function updateLastTurn(id: string, patch: Partial<ConvTurn>): boolean {
  const c = loadConvs().find((x) => x.id === id);
  if (!c || !c.turns.length) return false;
  const last = c.turns[c.turns.length - 1];
  const next: ConvTurn = { ...last };
  if (typeof patch.a === 'string') next.a = patch.a;
  if (typeof patch.html === 'string') next.html = patch.html;
  if (Array.isArray(patch.images)) next.images = patch.images;
  if (typeof patch.q === 'string' && patch.q.trim()) next.q = patch.q;
  if (Number.isFinite(patch.time)) next.time = Number(patch.time);
  c.turns[c.turns.length - 1] = next;
  c.time = Date.now();
  persist();
  return true;
}


/** 如果这条会话还是空的(没图没问答), 把新截图挂上去, 复用这条会话; 否则返回 false */
export function attachShot(id: string, thumb: string, img: string): boolean {
  const c = loadConvs().find((x) => x.id === id);
  if (!c || c.img || c.turns.length) return false;
  c.thumb = thumb;
  c.img = img;
  c.time = Date.now();
  persist();
  return true;
}


/** 清空全部历史对话 */
export function clearConvs(): void {
  convs = [];
  persist();
}

/** 历史用量: 条数 + conversations.json 文件大小(字节) */
export function convsInfo(): { count: number; bytes: number } {
  let bytes = 0;
  try {
    bytes = fs.statSync(file()).size;
  } catch {
    /* 文件还不存在 */
  }
  return { count: loadConvs().length, bytes };
}

export function getConv(id: string): Conversation | null {
  return loadConvs().find((c) => c.id === id) ?? null;
}

export function removeConv(id: string): void {
  const list = loadConvs();
  const i = list.findIndex((c) => c.id === id);
  if (i >= 0) {
    list.splice(i, 1);
    persist();
  }
}
