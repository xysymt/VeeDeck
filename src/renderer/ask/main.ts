import { ALL_PINGS, type PingId } from '../../shared/pings';
import { applyTheme, cachedTheme, normalizeAccent, resolveDark, type ThemeState } from '../theme';

// 首次绘制前先套用上次主题缓存（真正主题由 initTheme / onTheme 校准）
applyTheme(cachedTheme());

export {};

/** 主进程 /api 设置里跟截图助手相关的字段（拿到的是完整 Settings 对象，保存时整对象回写） */
type PwSettings = {
  askEnabled?: boolean;
  askSignals?: string[];
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  /** 主题相关（旧主进程无字段→light/blue） */
  themeMode?: string;
  accentColor?: string;
  [k: string]: unknown;
};

/** 流式增量事件: phase=start 开始; delta 的 content/reasoning 是增量片段; done/error 结束 */
type StreamEv = { phase: 'start' | 'delta' | 'done' | 'error'; content?: string; reasoning?: string };
/** analyze / retry 的共同返回 */
type AskResult = {
  ok: boolean;
  msg: string;
  html?: string;
  replyCount?: number;
  historyUsed?: number;
  convId?: string;
};

declare global {
  interface Window {
    pwAsk: {
      onImage: (cb: (dataUrl: string, convId: string | null) => void) => void;
      onBrowse: (cb: (convId: string | null) => void) => void;
      onStatus: (cb: (text: string) => void) => void;
      onThink: (cb: (text: string) => void) => void;
      /** 流式增量（主进程/预加载若未实现则 undefined） */
      onStream?: (cb: (ev: StreamEv) => void) => void;
      /** 历史列表更新（自动标题写入后主进程推送；未实现则不监听） */
      onConvsUpdated?: (cb: () => void) => void;
      /** 模型/触发设置（窗口内「模型设置」面板用；未实现则整个入口隐藏） */
      getSettings?: () => Promise<PwSettings | null>;
      saveSettings?: (s: PwSettings) => Promise<PwSettings | null>;
      testKey?: (cfg: { baseUrl: string; model: string; apiKey: string }) => Promise<{ ok: boolean; msg: string }>;
      analyze: (convId: string | null, question: string, images?: string[]) => Promise<AskResult>;
      /** 重新生成最后一轮回答（可选） */
      retry?: (convId: string | null) => Promise<AskResult>;
      cancel: () => Promise<boolean>;
      hasKey: () => Promise<boolean>;
      listConvs: (query?: string) => Promise<HistItem[]>;
      /** 重命名会话（可选） */
      renameConv?: (id: string, title: string) => Promise<boolean>;
      getConv: (id: string) => Promise<{
        id: string;
        title: string;
        time: number;
        thumb: string;
        img: string;
        turns: { q: string; a: string; html?: string; images?: string[]; time: number }[];
      } | null>;
      removeConv: (id: string) => Promise<boolean>;
      openConv: (id: string) => Promise<{
        id: string;
        img: string;
        turns: { q: string; a: string; html?: string; images?: string[]; time: number }[];
      } | null>;
      newConv: () => Promise<{ id: string }>;
      clearConvs: () => Promise<boolean>;
      /** 应用元信息: 版本号 + 当前实际生效的唤出快捷键展示串（未实现则保持通用文案） */
      meta?: () => Promise<AppMeta | null>;
      /** 主题变化广播（未实现则只依赖初始主题） */
      onTheme?: (cb: (t: ThemeState) => void) => void;
    };
  }
}

/** app:meta 的返回结构（字段由主进程 trigger.ts.ts 生成，渲染层只取现成字符串） */
type TriggerInfo = {
  kind: 'key' | 'mouse';
  effectiveKey: string;
  holdPhrase: string;
  shotPhrase: string;
  inputHint: string;
  fallback: boolean;
};
type AppMeta = { version: string; trigger: TriggerInfo; theme?: ThemeState };

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const shot = $<HTMLImageElement>('shot');
const input = $<HTMLTextAreaElement>('input');
const status = $('status');
const statusPill = $('statusPill');
const btn = $<HTMLButtonElement>('btn-ask');
const sizeEl = $('size');
const hintText = $('hintText');
const scroll = $('scroll');
const turnsEl = $('turns');
const attachmentsEl = $('attachments');
const fileInput = $<HTMLInputElement>('file-input');
const btnImg = $<HTMLButtonElement>('btn-img');
const lightbox = $('lightbox');
const lightboxImg = $<HTMLImageElement>('lightboxImg');
const histList = $('histList');
const histEmpty = $('histEmpty');
const histSearch = $<HTMLInputElement>('histSearch');
const btnHistNew = $<HTMLButtonElement>('btn-hist-new');
const btnHistClear = $<HTMLButtonElement>('btn-hist-clear');
const btnExport = $<HTMLButtonElement>('btn-export');
const btnOpenSettings = $<HTMLButtonElement>('btn-open-settings');
const keyWarn = $('keyWarn');
const btnGoSetup = $<HTMLButtonElement>('btn-gosetup');
// 模型设置弹层
const modelPanel = $('modelPanel');
const modelMask = $('modelMask');
const btnModelClose = $<HTMLButtonElement>('btn-model-close');
const btnModelDone = $<HTMLButtonElement>('btn-model-done');
const modelHint = $('model-hint');
const swAsk = $<HTMLInputElement>('sw-ask');
const sigChipsEl = $('sigChips');
const sigHintEl = $('sigHint');
const apiPresetSel = $<HTMLSelectElement>('api-preset');
const apiBase = $<HTMLInputElement>('api-base');
const apiModel = $<HTMLInputElement>('api-model');
const apiKeyInput = $<HTMLInputElement>('api-key');
const btnEye = $<HTMLButtonElement>('btn-eye');
const btnTest = $<HTMLButtonElement>('btn-test');
const keyHint = $('key-hint');

function openLightbox(src: string): void {
  if (!src) return;
  lightboxImg.src = src;
  lightbox.hidden = false;
}
function closeLightbox(): void {
  lightbox.hidden = true;
  lightboxImg.removeAttribute('src');
}

const MAX_ATTACH = 4;
/** 待发送的附图 (data:image/...;base64,...) */
let attachments: string[] = [];

let busy = false;
let seq = 0;
/** 当前会话 id / 标题（导出 Markdown、重新生成、重命名后刷新用） */
let activeConvId: string | null = null;
let activeTitle = '';
/** 历史搜索关键字（空 = 显示全部；传给 listConvs(query) 由主进程过滤） */
let histQuery = '';
/** 并发刷新保护：只认最后一次请求的结果 */
let histSeq = 0;

interface Turn {
  root: HTMLElement;
  /** 这一轮的问题原文（导出 Markdown / 重新生成时用） */
  q: string;
  userMsg: HTMLElement;
  userText: HTMLElement;
  thinkBox: HTMLElement;
  thinkState: HTMLElement;
  steps: HTMLElement;
  think: HTMLElement;
  answerWrap: HTMLElement;
  out: HTMLElement;
  actions: HTMLElement;
  btnCopy: HTMLButtonElement;
  btnRegen: HTMLButtonElement;
  metaHint: HTMLElement;
  /** 该轮回答的纯文本（复制 / 导出 / 重新生成用） */
  answerText: string;
  /** 正在流式接收增量（此时 out 里的文本是纯文本增量） */
  streaming: boolean;
}

let current: Turn | null = null;
/**
 * 正在流式/思考中的那一轮（跨会话切换保留）：切到别的会话时它照样在后台收流式，
 * 切回原会话时把它的 DOM 重新挂回对话流（见 openHistory）。
 */
let inflight: { convId: string | null; turn: Turn; kind: 'ask' | 'regen' } | null = null;
/** DOM 节点 → Turn 对象（turnsEl 被清空时旧节点自然失效） */
const turnMap = new WeakMap<HTMLElement, Turn>();

function turnOf(root: Element | null): Turn | null {
  if (!root) return null;
  return turnMap.get(root as HTMLElement) ?? null;
}

const HINT_IDLE = 'Ctrl + Enter 发送 · 可粘贴/拖入图片 · Esc 收起思考过程';

function setStatus(text: string, state: 'idle' | 'busy' | 'ok' | 'err' = 'idle'): void {
  status.textContent = text;
  statusPill.dataset.state = state;
}

function scrollToBottom(): void {
  scroll.scrollTop = scroll.scrollHeight;
}

function mk<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function renderAtt(): void {
  attachmentsEl.innerHTML = '';
  attachments.forEach((src, i) => {
    const d = mk('div', 'att');
    const img = mk('img');
    img.src = src;
    const x = mk('button', '', '×');
    x.title = '移除';
    x.addEventListener('click', () => {
      attachments.splice(i, 1);
      renderAtt();
    });
    d.append(img, x);
    attachmentsEl.append(d);
  });
}

function clearAtt(): void {
  attachments = [];
  renderAtt();
}

/** 读取选中的/粘贴的/拖入的图片文件 → dataURL 附件（最多 4 张） */
function addFiles(files: File[]): void {
  for (const f of files) {
    if (attachments.length >= MAX_ATTACH) break;
    if (!f.type.startsWith('image/')) continue;
    if (f.size > 12 * 1024 * 1024) continue;
    const r = new FileReader();
    r.onload = () => {
      if (typeof r.result !== 'string' || attachments.length >= MAX_ATTACH) return;
      attachments.push(r.result);
      renderAtt();
    };
    r.readAsDataURL(f);
  }
}

/** 给回答区里的代码块加右上角「复制」轻按钮（幂等：已有按钮的不重复加） */
function decorateCode(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('pre').forEach((pre) => {
    if (pre.dataset.copy === '1') return;
    pre.dataset.copy = '1';
    const btn = mk('button', 'code-copy', '复制');
    btn.type = 'button';
    btn.title = '复制代码';
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const code = pre.querySelector('code');
      const text = (code ? code.textContent : pre.textContent) || '';
      const ok = await copyText(text);
      flashBtn(btn, ok ? '已复制' : '复制失败', ok ? 'done' : 'err');
    });
    pre.append(btn);
  });
}

/** 新建一轮显示块：你的提问 → 思考过程 → 结果（追加在对话流末尾，保留之前的轮次） */
function createTurn(q: string, imgs: string[] = []): Turn {
  const root = mk('div', 'turn');

  const userMsg = mk('div', 'user-msg');
  if (!q && !imgs.length) userMsg.classList.add('empty');
  const userText = mk('span', 'user-text', q || (imgs.length ? '（见附图）' : '（留空，由 AI 自行判断）'));
  const body = mk('div', 'user-body');
  body.append(userText);
  if (imgs.length) {
    const imgsEl = mk('div', 'user-imgs');
    for (const src of imgs) {
      const im = mk('img');
      im.src = src;
      im.title = '双击看大图';
      im.addEventListener('dblclick', () => openLightbox(src));
      imgsEl.append(im);
    }
    body.append(imgsEl);
  }
  userMsg.append(body);

  const thinkBox = mk('section', 'think');
  thinkBox.dataset.busy = '1';
  const thinkHead = mk('div', 'think-head');
  const sum = mk('span', 'sum-title');
  sum.append(mk('i', 'chev'), document.createTextNode('思考过程'));
  const thinkState = mk('span', 'think-state', '思考中…');
  thinkHead.append(sum, thinkState);
  thinkHead.addEventListener('click', () => thinkBox.classList.toggle('collapsed'));
  const thinkBody = mk('div', 'think-body');
  const steps = mk('pre', 'steps');
  const think = mk('pre', 'think-text');
  thinkBody.append(steps, think);
  thinkBox.append(thinkHead, thinkBody);

  const answerWrap = mk('section', 'answer');
  answerWrap.style.display = 'none'; // 先只显示思考，结果出来再显示
  const answerHead = mk('div', 'answer-head');
  const metaHint = mk('span', 'hint');
  answerHead.append(metaHint);
  const out = mk('div', 'out plain', '正在分析…');

  // 回答下方的操作条：复制 / （最后一轮）重新生成
  const actions = mk('div', 'turn-actions');
  const btnCopy = mk('button', 'act-btn act-copy', '复制');
  btnCopy.type = 'button';
  btnCopy.title = '复制这条回答的纯文本';
  const btnRegen = mk('button', 'act-btn act-regen', '重新生成');
  btnRegen.type = 'button';
  btnRegen.title = '按这一轮的问题重新生成回答';
  actions.append(btnCopy, btnRegen);

  answerWrap.append(answerHead, out, actions);

  root.append(userMsg, thinkBox, answerWrap);
  turnsEl.append(root);

  const turn: Turn = {
    root,
    q,
    userMsg,
    userText,
    thinkBox,
    thinkState,
    steps,
    think,
    answerWrap,
    out,
    actions,
    btnCopy,
    btnRegen,
    metaHint,
    answerText: '',
    streaming: false,
  };
  turnMap.set(root, turn);

  btnCopy.addEventListener('click', async () => {
    const text = turn.answerText || turn.out.textContent || '';
    if (!text.trim()) return;
    const ok = await copyText(text);
    flashBtn(btnCopy, ok ? '已复制' : '复制失败', ok ? 'done' : 'err');
  });
  btnRegen.addEventListener('click', () => void regenerate(turn));
  actions.hidden = true;
  return turn;
}

/** 按钮短暂反馈文案，1.2s 后恢复 */
function flashBtn(b: HTMLButtonElement, text: string, cls: 'done' | 'err'): void {
  if (!b.dataset.label) b.dataset.label = b.textContent || '';
  b.textContent = text;
  b.classList.remove('done', 'err');
  b.classList.add(cls);
  window.setTimeout(() => {
    b.textContent = b.dataset.label || '';
    b.classList.remove('done', 'err');
  }, 1200);
}

/** 写剪贴板：优先 navigator.clipboard，失败回退 execCommand（webview / 失焦场景） */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 回退 */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function plainFromHtml(html: string): string {
  if (!html) return '';
  const d = document.createElement('div');
  d.innerHTML = html;
  return (d.textContent || '').trim();
}

/** 对话流里当前渲染的所有轮次（按 DOM 顺序） */
function listTurns(): Turn[] {
  return Array.from(turnsEl.querySelectorAll<HTMLElement>('.turn'))
    .map((el) => turnOf(el))
    .filter((t): t is Turn => Boolean(t));
}

/** 同步每轮操作条的可见性：有回答文字才给复制；只有最后一轮且主进程支持 retry 才给重新生成 */
function syncActions(): void {
  const roots = Array.from(turnsEl.querySelectorAll<HTMLElement>('.turn'));
  const lastRoot = roots[roots.length - 1] ?? null;
  for (const r of roots) {
    const t = turnOf(r);
    if (!t) continue;
    const hasText = Boolean(t.answerText.trim());
    const isLast = r === lastRoot;
    const canRegen =
      isLast && hasText && Boolean(activeConvId) && typeof window.pwAsk.retry === 'function';
    t.btnCopy.hidden = !hasText;
    t.btnRegen.hidden = !canRegen;
    t.btnRegen.disabled = busy || t.streaming;
    t.actions.hidden = !hasText && !canRegen;
  }
}

/** 把 analyze / retry 的最终结果渲染到某一轮（Markdown/KaTeX 由主进程预渲染成 html） */
function applyAnswer(turn: Turn, r: AskResult): void {
  turn.streaming = false;
  turn.thinkBox.dataset.busy = '0';
  turn.thinkBox.classList.add('done');
  if (r.ok) {
    const bits: string[] = [];
    if (r.historyUsed) bits.push(`已带上下文 ${r.historyUsed} 轮`);
    if (r.replyCount) bits.push(`回应 ${r.replyCount} 个信号`);
    setStatus('完成' + (bits.length ? ' · ' + bits.join(' · ') : ''), 'ok');
    turn.metaHint.textContent = bits.join(' · ');
    turn.thinkState.textContent = '已完成';
    turn.answerText = r.msg || plainFromHtml(r.html || '');
    keyMissing = false; // 能正常拿到回答 → Key 没问题
    applyKeyWarn();
    if (r.html) {
      turn.out.className = 'out md';
      turn.out.innerHTML = r.html; // 主进程已用 marked + KaTeX 渲染成 HTML
      decorateCode(turn.out);
    } else {
      turn.out.className = 'out plain';
      turn.out.textContent = r.msg;
    }
  } else {
    setStatus('失败', 'err');
    turn.thinkState.textContent = '已停止';
    turn.answerText = '';
    turn.out.className = 'out plain';
    turn.out.textContent = '请求失败：\n\n' + r.msg;
    // 报错里带 API Key 问题 → 直接把「去设置模型…」摆出来，别让用户猜
    if (canModelPanel && /api[\s_-]*key|未设置|未配置/i.test(r.msg || '')) {
      keyMissing = true;
      applyKeyWarn();
    }
  }
  turn.answerWrap.style.display = '';
  syncActions();
  // 结果接在思考后面：滚到本轮结果开头，思考仍在上面可回看
  scroll.scrollTo({ top: Math.max(0, turn.answerWrap.offsetTop - 8), behavior: 'smooth' });
}

function appendThink(turn: Turn, kind: 'step' | 'think', text: string): void {
  const t = (text || '').trim();
  if (!t) return;
  turn.thinkBox.classList.remove('collapsed');
  const target = kind === 'step' ? turn.steps : turn.think;
  target.textContent = target.textContent ? target.textContent + '\n' + t : t;
  if (turn === current) scrollToBottom();
}

async function run(): Promise<void> {
  const q = input.value.trim();
  input.value = ''; // 发送后清空输入框
  autoGrow();
  const imgs = attachments.slice();
  clearAtt();
  const mySeq = ++seq;
  const myConv = activeConvId; // 这条提问属于哪个会话(发送时定死, 中途切会话也不影响)
  busy = true;

  const placeholder = document.getElementById('placeholder');
  if (placeholder) placeholder.remove();

  const turn = createTurn(q, imgs);
  current = turn;
  inflight = { convId: myConv, turn, kind: 'ask' };
  syncActions();
  scrollToBottom();

  btn.disabled = false; // 保持可点：点一下 = 中断旧请求并用当前输入重发
  btn.textContent = '分析中…';
  hintText.textContent = '分析中 · 再点「分析」可中断并用当前输入重发';
  setStatus('正在请求 AI…', 'busy');

  const r = await window.pwAsk.analyze(myConv, q, imgs);
  if (inflight && inflight.turn === turn) {
    if (inflight.convId === null && r.convId) inflight.convId = r.convId;
    inflight = null;
  }
  if (mySeq !== seq) return; // 已被新的分析顶替：丢弃旧结果

  busy = false;
  const switched = myConv !== null && myConv !== activeConvId;
  if (myConv === null && activeConvId === null && r.convId) activeConvId = r.convId;
  if (switched) {
    // 等待回答期间用户已切到别的会话: 结果已写进 myConv, 这里别画到当前会话里
    btn.textContent = '分析';
    hintText.textContent = HINT_IDLE;
    void refreshHistory();
    return;
  }
  btn.textContent = '分析';
  hintText.textContent = HINT_IDLE;
  applyAnswer(turn, r);
  void refreshHistory();
}

// ------------------------------ 流式增量 (pwAsk.onStream) ------------------------------
/** 只往「当前回合」的答案区追加纯文本；最终仍由 applyAnswer 用 html 重绘 */
function applyStream(ev: StreamEv): void {
  const turn = inflight ? inflight.turn : current;
  if (!turn || !ev) return;
  const visible = turn === current; // 用户是否正看着这一轮（看别的会话时只后台更新 DOM，不动状态栏/滚动）
  if (ev.phase === 'start') {
    turn.streaming = true;
    turn.out.className = 'out plain';
    turn.out.textContent = '';
    turn.answerWrap.style.display = '';
    turn.thinkBox.dataset.busy = '1';
    turn.thinkState.textContent = '生成中…';
    if (visible) {
      setStatus('生成中…', 'busy');
      syncActions();
    }
    return;
  }
  if (ev.phase === 'delta') {
    if (!turn.streaming) {
      // 没收到 start 也接受 delta（更稳）
      turn.streaming = true;
      turn.out.className = 'out plain';
      turn.out.textContent = '';
      turn.answerWrap.style.display = '';
      turn.thinkBox.dataset.busy = '1';
      if (visible) {
        setStatus('生成中…', 'busy');
        syncActions();
      }
    }
    if (ev.content) {
      turn.out.textContent = (turn.out.textContent || '') + ev.content; // 保留换行(plain = pre-wrap)
      turn.answerText = turn.out.textContent;
    }
    // ev.reasoning 忽略: 主进程同时推 ask:think(整段思考)，这里再拼会重复
    if (visible) scrollToBottom(); // 自动滚到底
    return;
  }
  if (ev.phase === 'done') {
    turn.streaming = false;
    turn.thinkState.textContent = '整理结果…';
    if (visible) syncActions();
    return;
  }
  if (ev.phase === 'error') {
    turn.streaming = false;
    turn.answerText = turn.out.textContent || '';
    turn.thinkState.textContent = '已停止';
    if (visible) syncActions();
  }
}

// ------------------------------ 重新生成最后一轮 ------------------------------
async function regenerate(turn: Turn): Promise<void> {
  if (typeof window.pwAsk.retry !== 'function') return;
  if (busy || !activeConvId) return;
  if (turn !== turnOf(turnsEl.querySelector('.turn:last-child'))) return; // 只允许最后一轮
  const myConv = activeConvId;
  const mySeq = ++seq;
  busy = true;
  current = turn;
  inflight = { convId: myConv, turn, kind: 'regen' };
  turn.streaming = false;
  turn.answerText = '';
  turn.out.className = 'out plain';
  turn.out.textContent = '正在重新生成…';
  turn.metaHint.textContent = '';
  turn.answerWrap.style.display = '';
  turn.thinkBox.dataset.busy = '1';
  turn.thinkBox.classList.remove('done');
  turn.thinkState.textContent = '重新生成中…';
  btn.textContent = '分析中…';
  hintText.textContent = '重新生成中 · 再点「分析」可中断并用当前输入重发';
  setStatus('正在重新生成…', 'busy');
  syncActions();
  scrollToBottom();

  let r: AskResult;
  try {
    r = await window.pwAsk.retry(myConv);
  } catch (e: any) {
    r = { ok: false, msg: (e && e.message) || String(e) };
  }
  if (inflight && inflight.turn === turn) inflight = null;
  if (mySeq !== seq) return; // 已被新的请求顶替
  busy = false;
  btn.textContent = '分析';
  hintText.textContent = HINT_IDLE;
  if (activeConvId !== myConv) {
    void refreshHistory();
    return;
  }
  applyAnswer(turn, r);
  void refreshHistory();
}

// agent 每一步的进度（裁剪放大 / 联网搜索 / 反 ping …）
window.pwAsk.onStatus((t: string) => {
  const turn = inflight ? inflight.turn : current;
  if (!turn) return;
  appendThink(turn, 'step', '› ' + t);
  turn.thinkBox.dataset.busy = '1';
  turn.thinkState.textContent = '执行中…';
});

// 模型的思考过程（reasoning）
window.pwAsk.onThink((t: string) => {
  const turn = inflight ? inflight.turn : current;
  if (!turn) return;
  const prev = turn.think.textContent;
  turn.think.textContent = prev ? prev + '\n\n' + t.trim() : t.trim();
  turn.thinkBox.classList.remove('collapsed');
  if (turn === current) {
    setStatus('思考中…', 'busy');
    scrollToBottom();
  }
});

// 流式增量（主进程/预加载实现了才挂；否则整段降级为原来的等结果）
if (typeof window.pwAsk.onStream === 'function') {
  window.pwAsk.onStream((ev: StreamEv) => applyStream(ev));
}

// 自动标题写入后刷新历史列表（预加载实现了才挂）
if (typeof window.pwAsk.onConvsUpdated === 'function') {
  window.pwAsk.onConvsUpdated(() => {
    void refreshHistory();
  });
}

// ------------------------------ 模型 / 触发设置面板（窗口内弹层） ------------------------------
/** 预加载是否提供模型设置接口（没有就整个入口不显示，旧 preload 下不报错） */
const canModelPanel =
  typeof window.pwAsk.getSettings === 'function' && typeof window.pwAsk.saveSettings === 'function';

/** 打开面板时从主进程取回的完整 Settings 对象（保存时整对象回写，不能丢 wheel 等字段） */
let mSettings: PwSettings | null = null;
let mSaveTimer = 0;
/** 是否没配 API Key（控制底部「去设置模型…」提示条） */
let keyMissing = false;

function applyKeyWarn(): void {
  keyWarn.hidden = !(canModelPanel && keyMissing);
}

/** 归一化「哪些信号会截屏问 AI」：字段缺失/非法 → 默认只选 missing；用户全不选(空数组)保留空 */
function normAskSignals(raw: unknown): string[] {
  const valid = new Set<string>(ALL_PINGS.map((p) => p.id as string));
  const arr = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string' && valid.has(x)) : null;
  if (!arr) return ['missing'];
  const picked = new Set(arr);
  return ALL_PINGS.map((p) => p.id as string).filter((id) => picked.has(id));
}

function curSignals(): string[] {
  return Array.isArray(mSettings?.askSignals) ? (mSettings!.askSignals as string[]) : [];
}

/** 渲染弹层里的信号多选 chips */
function renderChips(): void {
  const cur = new Set<string>(curSignals());
  sigChipsEl.innerHTML = '';
  for (const p of ALL_PINGS) {
    const on = cur.has(p.id);
    const b = mk('button', 'sig-chip' + (on ? ' on' : ''));
    b.type = 'button';
    b.dataset.ping = p.id;
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.title = p.nameEn;
    const dot = mk('i', 'sig-dot');
    dot.style.background = p.color;
    b.append(dot, document.createTextNode(p.name));
    b.addEventListener('click', () => toggleAskSignal(p.id));
    sigChipsEl.append(b);
  }
  const n = cur.size;
  sigHintEl.textContent = n ? `已选 ${n} 个` : '未选（不会自动截屏）';
}

function toggleAskSignal(id: PingId): void {
  if (!mSettings) return;
  const cur = new Set<string>(curSignals());
  if (cur.has(id)) cur.delete(id);
  else cur.add(id);
  mSettings.askSignals = ALL_PINGS.map((p) => p.id as string).filter((x) => cur.has(x));
  renderChips();
  scheduleModelSave();
}

/** 「服务商预设」下拉的数据: base=OpenAI 兼容的 /v1 地址, model=默认模型(可手改) */
interface ApiPreset {
  id: string;
  label: string;
  base: string;
  model: string;
  note: string;
  key?: string;
}
const API_PRESETS: ApiPreset[] = [
  { id: 'deepseek', label: 'DeepSeek 官方', base: 'https://api.deepseek.com/v1', model: 'deepseek-flash', note: 'DeepSeek 官方：填你自己的 sk- Key（模型名以官方文档为准，可改）' },
  { id: 'openai', label: 'OpenAI', base: 'https://api.openai.com/v1', model: 'gpt-4o-mini', note: 'OpenAI 官方：填 sk- 开头的 Key（需选支持看图的模型，如 gpt-4o / gpt-4.1）' },
  { id: 'gemini', label: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai/', model: 'gemini-2.0-flash', note: 'Google Gemini（OpenAI 兼容端点）：填 Gemini API Key' },
  { id: 'grok', label: 'xAI Grok', base: 'https://api.x.ai/v1', model: 'grok-2-vision-1212', note: 'xAI Grok：填 xAI 的 API Key（vision 模型支持看图）' },
  { id: 'openrouter', label: 'OpenRouter（聚合）', base: 'https://openrouter.ai/api/v1', model: 'google/gemini-2.5-flash', note: 'OpenRouter：一个 key 调多家模型；模型名如 openai/gpt-4o-mini、anthropic/claude-… 可在其官网查' },
  { id: 'mistral', label: 'Mistral', base: 'https://api.mistral.ai/v1', model: 'pixtral-12b-2409', note: 'Mistral 官方：填 Mistral API Key（pixtral 支持看图）' },
  { id: 'zhipu', label: '智谱 GLM', base: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4v-flash', note: '智谱 AI：glm-4v-flash 免费且支持看图；Key 在 bigmodel.cn 控制台获取' },
  { id: 'qwen', label: '通义千问（阿里云）', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-vl-max', note: '阿里云 DashScope 兼容模式：填 DashScope API Key（qwen-vl 系列支持看图）' },
  { id: 'kimi', label: 'Kimi（月之暗面）', base: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k-vision-preview', note: 'Moonshot Kimi：填 moonshot 平台的 API Key（vision 模型支持看图）' },
  { id: 'doubao', label: '豆包（火山方舟）', base: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-1-5-vision-pro-32k', note: '字节火山方舟 Ark：Key 在火山控制台获取；也可填你的接入点 ID（ep-…）作为模型' },
  { id: 'ernie', label: '文心（百度千帆）', base: 'https://qianfan.baidubce.com/v2', model: 'ernie-4.5-turbo-vl', note: '百度智能云千帆 v2（OpenAI 兼容）：填千帆 API Key（带 -vl 的模型支持看图）' },
  { id: 'hunyuan', label: '腾讯混元', base: 'https://api.hunyuan.cloud.tencent.com/v1', model: 'hunyuan-vision', note: '腾讯混元：填腾讯云 API Key（hunyuan-vision 支持看图）' },
  { id: 'siliconflow', label: '硅基流动 SiliconFlow', base: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-VL-72B-Instruct', note: '硅基流动：国内聚合开源模型，填其 API Key' },
  { id: 'ollama', label: '本地 Ollama', base: 'http://127.0.0.1:11434/v1', model: 'qwen2.5vl:7b', key: 'ollama', note: '本地 Ollama：先 ollama pull 一个看图模型（如 qwen2.5vl:7b / llava）；Key 随便填（不校验）' },
  { id: 'magpie', label: '本机 Magpie 网关', base: 'http://127.0.0.1:3425/v1', model: 'auto/deepseek-v4.1-flash', key: 'magpie', note: '本机 Magpie 聚合网关（OpenAI 兼容，需 Magpie 在运行）' },
  { id: 'custom', label: '自定义（手动填写）', base: '', model: '', note: '' },
];

const KEY_HINT_DEFAULT =
  '从上面选一个服务商会自动填好 Base URL 和模型；选「自定义」可手动填任何 OpenAI 兼容服务。Key 只保存在本机 config.json，不会上传。';
const CUSTOM_NOTE = '自定义：手动填写 Base URL 和模型名（任何 OpenAI 兼容服务）';

function setKeyHint(text: string, color = ''): void {
  keyHint.textContent = text;
  keyHint.style.color = color;
}

function initPresetOptions(): void {
  if (apiPresetSel.options.length) return;
  for (const pr of API_PRESETS) {
    const o = mk('option');
    o.value = pr.id;
    o.textContent = pr.label;
    apiPresetSel.append(o);
  }
}

function findPreset(): string {
  const b = apiBase.value.trim().replace(/\/+$/, '');
  const m = apiModel.value.trim();
  for (const pr of API_PRESETS) {
    if (!pr.base) continue;
    if (b === pr.base.replace(/\/+$/, '') && m === pr.model) return pr.id;
  }
  return 'custom';
}

/** 手改 Base URL / 模型后，下拉自动切回「自定义」 */
function syncPreset(): void {
  initPresetOptions();
  const id = findPreset();
  if (id !== apiPresetSel.value) {
    apiPresetSel.value = id;
    if (id === 'custom') setKeyHint(CUSTOM_NOTE);
  }
}

/** 改动即时保存（150ms 防抖），整对象回写 Settings */
function scheduleModelSave(): void {
  if (!mSettings) return;
  modelHint.textContent = '已保存';
  if (mSaveTimer) window.clearTimeout(mSaveTimer);
  mSaveTimer = window.setTimeout(() => {
    mSaveTimer = 0;
    void flushModelSave();
  }, 150);
}

async function flushModelSave(): Promise<void> {
  if (!mSettings) return;
  const local = mSettings;
  let saved: PwSettings | null = null;
  try {
    saved = (await window.pwAsk.saveSettings?.(local)) ?? null;
  } catch {
    /* 保存失败: 保留本地值，不打断输入 */
  }
  if (saved && typeof saved === 'object') {
    // 主进程返回归一化后的完整对象；缺失字段用本地值兜住，别把选择弄丢
    const merged: PwSettings = { ...local, ...saved };
    merged.askSignals = normAskSignals((saved as PwSettings).askSignals ?? local.askSignals);
    mSettings = merged;
  }
  keyMissing = !String(mSettings.apiKey || '').trim();
  applyKeyWarn();
  void refreshMeta();
}

function fillModelForm(): void {
  if (!mSettings) return;
  swAsk.checked = Boolean(mSettings.askEnabled);
  renderChips();
  apiBase.value = String(mSettings.baseUrl || '');
  apiModel.value = String(mSettings.model || '');
  apiKeyInput.value = String(mSettings.apiKey || '');
  apiKeyInput.type = 'password';
  btnEye.textContent = '显示';
  setKeyHint(KEY_HINT_DEFAULT);
  syncPreset();
}

async function openModelPanel(): Promise<void> {
  if (!canModelPanel) return;
  modelPanel.hidden = false;
  modelHint.textContent = '读取设置…';
  initPresetOptions();
  let s: PwSettings | null = null;
  try {
    s = (await window.pwAsk.getSettings?.()) ?? null;
  } catch {
    s = null;
  }
  if (!s || typeof s !== 'object') {
    modelHint.textContent = '读取设置失败';
    return;
  }
  mSettings = { ...s, askSignals: normAskSignals(s.askSignals) };
  fillModelForm();
  modelHint.textContent = '改动即时保存';
}

function closeModelPanel(): void {
  if (modelPanel.hidden) return;
  if (mSaveTimer) {
    window.clearTimeout(mSaveTimer);
    mSaveTimer = 0;
    void flushModelSave(); // 关之前把还没落盘的改动立刻保存
  }
  modelPanel.hidden = true;
}

if (canModelPanel) {
  btnOpenSettings.hidden = false;
  btnOpenSettings.addEventListener('click', () => void openModelPanel());
  btnGoSetup.addEventListener('click', () => void openModelPanel());
  btnModelClose.addEventListener('click', closeModelPanel);
  btnModelDone.addEventListener('click', closeModelPanel);
  modelMask.addEventListener('click', closeModelPanel);

  swAsk.addEventListener('change', () => {
    if (!mSettings) return;
    mSettings.askEnabled = swAsk.checked;
    scheduleModelSave();
  });
  apiBase.addEventListener('input', () => {
    if (!mSettings) return;
    mSettings.baseUrl = apiBase.value.trim();
    syncPreset();
    scheduleModelSave();
  });
  apiModel.addEventListener('input', () => {
    if (!mSettings) return;
    mSettings.model = apiModel.value.trim();
    syncPreset();
    scheduleModelSave();
  });
  apiKeyInput.addEventListener('input', () => {
    if (!mSettings) return;
    mSettings.apiKey = apiKeyInput.value.trim();
    scheduleModelSave();
  });
  btnEye.addEventListener('click', () => {
    const show = apiKeyInput.type === 'password';
    apiKeyInput.type = show ? 'text' : 'password';
    btnEye.textContent = show ? '隐藏' : '显示';
  });
  apiPresetSel.addEventListener('change', () => {
    const pr = API_PRESETS.find((x) => x.id === apiPresetSel.value);
    if (!pr || pr.id === 'custom') {
      setKeyHint(CUSTOM_NOTE);
      apiBase.focus();
      return;
    }
    if (!mSettings) return;
    apiBase.value = pr.base;
    apiModel.value = pr.model;
    mSettings.baseUrl = pr.base;
    mSettings.model = pr.model;
    if (pr.key && !apiKeyInput.value.trim()) {
      apiKeyInput.value = pr.key;
      mSettings.apiKey = pr.key;
    }
    setKeyHint(pr.note);
    scheduleModelSave();
  });
  btnTest.addEventListener('click', async () => {
    if (typeof window.pwAsk.testKey !== 'function') {
      setKeyHint('当前版本不支持测试连接', '#ff9c48');
      return;
    }
    const cfg = {
      baseUrl: apiBase.value.trim(),
      model: apiModel.value.trim(),
      apiKey: apiKeyInput.value.trim(),
    };
    if (!cfg.apiKey) {
      setKeyHint('请先填写 API Key', '#ff9c48');
      return;
    }
    btnTest.disabled = true;
    btnTest.textContent = '测试中…';
    setKeyHint('正在连接 ' + (cfg.baseUrl || '…') + ' …');
    let r: { ok: boolean; msg: string };
    try {
      r = await window.pwAsk.testKey(cfg);
    } catch (e: any) {
      r = { ok: false, msg: (e && e.message) || String(e) };
    }
    setKeyHint((r.ok ? '✓ ' : '✗ ') + r.msg, r.ok ? '#6ccb5f' : '#ff9c48');
    btnTest.disabled = false;
    btnTest.textContent = '测试连接';
  });
}

/** 没配 API Key 时在底部显示「去设置模型…」提示条（hasKey 不可用/查询失败时不提示） */
async function refreshKeyState(): Promise<void> {
  if (!canModelPanel || typeof window.pwAsk.hasKey !== 'function') return;
  try {
    keyMissing = !(await window.pwAsk.hasKey());
  } catch {
    return;
  }
  applyKeyWarn();
}

void refreshKeyState();
// 在别处配好 Key 后再点回助手窗口 → 重新判断，提示自动消失
window.addEventListener('focus', () => void refreshKeyState());

window.pwAsk.onImage((dataUrl: string, convId?: string | null) => {
  if (!dataUrl) return;
  // 新截图 = 新会话：清掉上一张图的对话流
  turnsEl.innerHTML = '';
  current = null;
  shot.src = dataUrl;
  shot.onload = () => {
    sizeEl.textContent = `已截取 ${shot.naturalWidth} × ${shot.naturalHeight}`;
  };
  setStatus('等待分析…', 'idle');
  activeConvId = convId ?? null; // 主进程刚为这张截图建好的会话
  seq++; // 作废之前会话里还在进行的请求
  inflight = null;
  busy = false;
  setTimeout(() => void run(), 200);
});

// 从设置/托盘"整理历史对话"打开: 不截图不调 AI, 还原当前会话(或空状态), 左侧历史列表可整理
window.pwAsk.onBrowse((convId: string | null) => {
  if (convId) {
    void openHistory(convId);
    return;
  }
  activeConvId = null;
  current = null;
  seq++;
  busy = false;
  btn.textContent = '分析';
  setPlaceholder('browse');
  shot.removeAttribute('src');
  sizeEl.textContent = '未截图';
  setStatus('就绪', 'idle');
  void refreshHistory();
});

// 点击「分析」：空闲时直接分析；正在分析时 = 中断旧请求并用当前输入重新发送
btn.addEventListener('click', async () => {
  if (busy) {
    if (current) {
      current.streaming = false;
      current.thinkState.textContent = '已中断';
    }
    try {
      await window.pwAsk.cancel();
    } catch {
      /* ignore */
    }
    busy = false;
  }
  void run();
});

input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    btn.click(); // 与点「分析」同逻辑
  }
});

/** textarea 随内容自适应高度（28~160px），清空时回到单行 */
function autoGrow(): void {
  input.style.height = 'auto';
  input.style.height = `${Math.max(28, Math.min(160, input.scrollHeight))}px`;
}
input.addEventListener('input', autoGrow);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (histMenu) {
      closeHistMenu();
      return;
    }
    if (!lightbox.hidden) {
      closeLightbox();
      return;
    }
    if (!modelPanel.hidden) {
      closeModelPanel();
      return;
    }
    if (current) current.thinkBox.classList.add('collapsed');
  }
});

void refreshHistory();

// 双击截图缩略图看大图; 点空白/按 Esc 关闭
shot.title = '双击看大图';
shot.addEventListener('dblclick', () => openLightbox(shot.src));
lightbox.addEventListener('click', closeLightbox);

// ------------------------------ 历史对话 ------------------------------
type HistItem = { id: string; title: string; time: number; thumb: string; count: number };

function fmtTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (d.toDateString() === now.toDateString()) return '今天 ' + hm;
  return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

/** 标题就地变输入框（Enter / 失焦保存，Esc 取消） */
function startRename(titleEl: HTMLElement, it: HistItem): void {
  if (typeof window.pwAsk.renameConv !== 'function') return;
  const inp = document.createElement('input');
  inp.className = 'hist-ren-input';
  inp.value = it.title || '';
  inp.placeholder = '对话标题';
  inp.maxLength = 40; // 与主进程 convs.renameConv 的 40 字截断一致
  inp.addEventListener('click', (e) => e.stopPropagation());
  inp.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      void finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      void finish(false);
    }
  });
  inp.addEventListener('blur', () => void finish(true));

  let done = false;
  async function finish(save: boolean): Promise<void> {
    if (done) return;
    done = true;
    const v = inp.value.trim();
    if (save && v && v !== (it.title || '')) {
      try {
        await window.pwAsk.renameConv?.(it.id, v);
      } catch {
        /* ignore */
      }
      it.title = v;
      if (it.id === activeConvId) activeTitle = v;
    }
    await refreshHistory();
  }

  titleEl.replaceWith(inp);
  inp.focus();
  inp.select();
}

/** 删除一条历史对话；删的是当前会话则清空 activeConvId */
async function deleteHist(it: HistItem): Promise<void> {
  await window.pwAsk.removeConv(it.id);
  if (activeConvId === it.id) activeConvId = null;
  await refreshHistory();
}

/** 历史行右键菜单（全局唯一，动态挂在 body 下） */
let histMenu: HTMLElement | null = null;
let histMenuCleanup: (() => void) | null = null;

function closeHistMenu(): void {
  histMenuCleanup?.();
  histMenuCleanup = null;
  histMenu?.remove();
  histMenu = null;
}

/** 在鼠标位置弹出菜单：重命名 / 删除；自动 clamp 不溢出窗口 */
function openHistMenu(
  x: number,
  y: number,
  it: HistItem,
  titleEl: HTMLElement,
  canRename: boolean,
): void {
  closeHistMenu(); // 同时只允许一个
  const menu = mk('div', 'hist-menu');
  menu.setAttribute('role', 'menu');

  const addItem = (label: string, cls: string, fn: () => void): void => {
    const b = mk('button', 'hist-menu-item' + (cls ? ' ' + cls : ''), label);
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    // 用 mousedown 触发并阻止冒泡：避免 document 的关闭逻辑先跑掉
    b.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeHistMenu();
      fn();
    });
    menu.append(b);
  };

  if (canRename) addItem('重命名', '', () => startRename(titleEl, it));
  addItem('删除', 'danger', () => void deleteHist(it));

  document.body.append(menu);
  histMenu = menu;

  // 贴鼠标位置，再按视口尺寸收边
  const r = menu.getBoundingClientRect();
  const pad = 6;
  const left = Math.max(pad, Math.min(x, window.innerWidth - r.width - pad));
  const top = Math.max(pad, Math.min(y, window.innerHeight - r.height - pad));
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;

  // 点击/右键菜单外、滚动、失焦、缩放都关闭
  const onDocDown = (e: MouseEvent): void => {
    if (histMenu && e.target instanceof Node && histMenu.contains(e.target)) return;
    closeHistMenu();
  };
  const onDocCtx = (e: MouseEvent): void => {
    if (histMenu && e.target instanceof Node && histMenu.contains(e.target)) return;
    closeHistMenu();
  };
  const onScroll = (): void => closeHistMenu();
  const cleanups: (() => void)[] = [];
  const on = <K extends keyof WindowEventMap>(
    target: Window | Document,
    type: K | string,
    fn: EventListener,
    opts?: boolean | AddEventListenerOptions,
  ): void => {
    target.addEventListener(type, fn, opts);
    cleanups.push(() => target.removeEventListener(type, fn, opts));
  };
  on(document, 'mousedown', onDocDown as EventListener, true);
  on(document, 'contextmenu', onDocCtx as EventListener, true);
  on(document, 'scroll', onScroll as EventListener, true);
  on(document, 'wheel', onScroll as EventListener, true);
  on(window, 'blur', onScroll as EventListener);
  on(window, 'resize', onScroll as EventListener);
  histMenuCleanup = () => cleanups.forEach((f) => f());
}

async function refreshHistory(): Promise<void> {
  closeHistMenu(); // 列表重建，旧菜单（绑着旧节点）一并关闭
  const myHistSeq = ++histSeq;
  const q = histQuery.trim();
  let items: HistItem[] = [];
  try {
    items = q ? await window.pwAsk.listConvs(q) : await window.pwAsk.listConvs();
  } catch {
    items = [];
  }
  if (myHistSeq !== histSeq) return; // 有更新的搜索/刷新在跑，丢旧结果
  histList.innerHTML = '';
  histEmpty.style.display = items.length ? 'none' : '';
  histEmpty.textContent = items.length ? '' : q ? `没有匹配「${q}」的历史对话` : '还没有历史记录';
  const act = items.find((x) => x.id === activeConvId);
  if (act) activeTitle = act.title || '新对话';
  const canRename = typeof window.pwAsk.renameConv === 'function';
  for (const it of items) {
    const row = mk('div', 'hist-item');
    if (it.id === activeConvId) row.classList.add('active');
    if (it.thumb) {
      const im = mk('img');
      im.src = it.thumb;
      row.append(im);
    } else {
      row.append(mk('div', 'hist-noimg'));
    }
    const meta = mk('div', 'hist-meta');
    const title = mk('div', 'hist-title', it.title || '新对话');
    title.title = it.title || '新对话';
    const sub = mk('div', 'hist-sub', `${fmtTime(it.time)} · ${it.count} 条`);
    meta.append(title, sub);
    row.append(meta);
    // 行内不再显示改名/删除按钮；右键弹菜单
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openHistMenu(e.clientX, e.clientY, it, title, canRename);
    });
    row.addEventListener('click', () => void openHistory(it.id));
    histList.append(row);
  }
}

// 搜索历史：input 即调 listConvs(query) 重渲染；清空后显示全部
histSearch.addEventListener('input', () => {
  histQuery = histSearch.value;
  void refreshHistory();
});

/** 用历史记录还原对话流（只读回看；可继续在底部追问） */
async function openHistory(id: string): Promise<void> {
  const c = await window.pwAsk.openConv(id);
  if (!c) return;
  activeConvId = id;
  current = null;
  busy = false;
  btn.textContent = '分析';
  turnsEl.innerHTML = '';
  if (c.img) {
    shot.src = c.img;
    shot.onload = () => {
      sizeEl.textContent = `已截取 ${shot.naturalWidth} × ${shot.naturalHeight}`;
    };
  } else {
    shot.removeAttribute('src');
    sizeEl.textContent = '未截图（纯文字对话）';
  }
  for (const t of c.turns) {
    const turn = createTurn(t.q === '（自动分析）' ? '' : t.q, t.images || []);
    turn.q = t.q || '';
    turn.answerText = t.a || plainFromHtml(t.html || '');
    turn.thinkBox.dataset.busy = '0';
    turn.thinkBox.classList.add('done', 'collapsed');
    turn.thinkState.textContent = '历史记录';
    if (t.html) {
      turn.out.className = 'out md';
      turn.out.innerHTML = t.html;
      decorateCode(turn.out);
    } else {
      turn.out.className = 'out plain';
      turn.out.textContent = t.a || '';
    }
    turn.answerWrap.style.display = '';
  }
  // 这条会话还有请求在跑（切走时发起的）：把那一轮接回对话流，继续显示思考和流式
  const live = inflight && inflight.convId === id ? inflight : null;
  if (live) {
    if (live.kind === 'regen') {
      // 重新生成是对最后一轮的原地替换：把刚渲染出来的那一轮旧内容换掉
      const lastRoot = turnsEl.lastElementChild;
      if (lastRoot && lastRoot !== live.turn.root) lastRoot.remove();
    }
    turnsEl.append(live.turn.root);
    current = live.turn;
    busy = true;
    btn.textContent = '分析中…';
    hintText.textContent = '分析中 · 再点「分析」可中断并用当前输入重发';
  }
  syncActions();
  setStatus(live ? '生成中…' : '历史对话', live ? 'busy' : 'idle');
  scroll.scrollTop = 0;
  await refreshHistory();
}

// ------------------------------ 唤出键文案（app:meta 下发，不在渲染层拼键名） ------------------------------
type PhKind = 'browse' | 'new' | 'cleared';
let shotPhrase = '';
let phKind: PhKind | null = null;

function phText(kind: PhKind): string {
  const tail = shotPhrase ? `。截新图：${shotPhrase}` : '';
  if (kind === 'browse') return `选左侧的历史对话可以回看/整理；直接输入问题也能开新对话${tail}`;
  if (kind === 'cleared') return `已清空历史。直接输入问题开始新对话${tail}`;
  return `新对话：直接输入问题（可纯文字；也可粘贴/拖入图片）${tail}`;
}

function setPlaceholder(kind: PhKind): void {
  phKind = kind;
  turnsEl.innerHTML = `<div class="placeholder" id="placeholder">${phText(kind)}</div>`;
}

function applyMeta(m: AppMeta | null): void {
  if (m && m.theme && typeof m.theme === 'object') applyThemeState(m.theme);
  const t = m?.trigger;
  if (!t || !t.shotPhrase) return;
  shotPhrase = t.shotPhrase;
  btnHistNew.title = `新建对话（${shotPhrase}）`;
  const ph = document.getElementById('placeholder');
  if (ph && phKind) ph.textContent = phText(phKind);
}

/** 应用主题状态（主进程广播 / meta.theme 已解析 dark；缺 dark 时按 mode 解析） */
function applyThemeState(t: ThemeState | null | undefined): void {
  if (!t || typeof t !== 'object') return;
  const dark = typeof t.dark === 'boolean' ? t.dark : resolveDark(t.mode);
  applyTheme({ dark, accent: normalizeAccent(t.accent) });
}

/** 初始主题：meta.theme 优先；旧主进程没有 theme 时用 getSettings 的 themeMode/accentColor 计算；再兜底 light+blue */
async function initTheme(): Promise<void> {
  try {
    const m = await window.pwAsk.meta?.();
    if (m && m.theme) {
      applyThemeState(m.theme);
      return;
    }
  } catch {
    /* ignore */
  }
  try {
    const s = await window.pwAsk.getSettings?.();
    if (s) {
      applyTheme({ dark: resolveDark(s.themeMode), accent: normalizeAccent(s.accentColor) });
      return;
    }
  } catch {
    /* ignore */
  }
  applyTheme({ dark: false, accent: 'blue' });
}

async function refreshMeta(): Promise<void> {
  try {
    applyMeta((await window.pwAsk.meta?.()) ?? null);
  } catch {
    /* 主进程未实现或失败: 保持通用文案 */
  }
}

btnHistNew.addEventListener('click', async () => {
  // 新对话不需要截图: 直接开一个空会话, 可以纯文字提问或贴图
  const r = await window.pwAsk.newConv();
  activeConvId = r?.id ?? null;
  activeTitle = '';
  current = null;
  busy = false;
  btn.textContent = '分析';
  setPlaceholder('new');
  shot.removeAttribute('src');
  sizeEl.textContent = '未截图';
  setStatus('等待提问…', 'idle');
  await refreshHistory();
});

btnHistClear.addEventListener('click', async () => {
  inflight = null;
  seq++;
  try {
    await window.pwAsk.cancel();
  } catch {
    /* ignore */
  }
  await window.pwAsk.clearConvs();
  activeConvId = null;
  activeTitle = '';
  current = null;
  busy = false;
  btn.textContent = '分析';
  setPlaceholder('cleared');
  shot.removeAttribute('src');
  sizeEl.textContent = '未截图';
  setStatus('等待提问…', 'idle');
  await refreshHistory();
});

// ------------------------------ 导出 Markdown ------------------------------
function buildMarkdown(): string {
  const ts = listTurns();
  if (!ts.length) return '';
  const lines: string[] = [];
  lines.push(`# ${activeTitle || '截图助手对话'}`, '');
  ts.forEach((t, i) => {
    const q = (t.q || '').trim() || '（自动分析）';
    const a = (t.answerText || t.out.textContent || '').trim();
    lines.push(`## 第 ${i + 1} 轮`, '');
    lines.push('**你**：' + q, '');
    lines.push('**回答**：', '', a || '（无）', '');
  });
  return lines.join('\n').trim() + '\n';
}

btnExport.addEventListener('click', async () => {
  const md = buildMarkdown();
  if (!md) {
    flashBtn(btnExport, '没有对话可导出', 'err');
    setStatus('当前没有可导出的对话', 'err');
    return;
  }
  const ok = await copyText(md);
  flashBtn(btnExport, ok ? '已复制 MD' : '复制失败', ok ? 'done' : 'err');
  setStatus(ok ? '已复制 Markdown 到剪贴板' : '复制 Markdown 失败', ok ? 'ok' : 'err');
});

// ------------------------------ 图片输入: 按钮选文件 / Ctrl+V 粘贴 / 拖拽 ------------------------------
btnImg.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  addFiles(Array.from(fileInput.files || []));
  fileInput.value = '';
});

function imagesFrom(dt: DataTransfer | null): File[] {
  const out: File[] = [];
  if (!dt) return out;
  for (const it of Array.from(dt.items || [])) {
    if (it.kind === 'file' && it.type.startsWith('image/')) {
      const f = it.getAsFile();
      if (f) out.push(f);
    }
  }
  if (!out.length && dt.files) {
    for (const f of Array.from(dt.files)) if (f.type.startsWith('image/')) out.push(f);
  }
  return out;
}

document.addEventListener('paste', (e) => {
  const files = imagesFrom(e.clipboardData);
  if (!files.length) return;
  e.preventDefault(); // 有图片时不把路径/文件名塞进输入框
  addFiles(files);
});

document.addEventListener('dragover', (e) => {
  if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault();
});
document.addEventListener('drop', (e) => {
  const files = imagesFrom(e.dataTransfer);
  if (!files.length) return;
  e.preventDefault();
  addFiles(files);
});

// 唤出键/版本文案：启动时取一次；从设置页改完快捷键回到本窗口(focus)时再取一次，不重启即刷新
window.pwAsk.onTheme?.((t) => applyThemeState(t));
void initTheme();
void refreshMeta();
window.addEventListener('focus', () => void refreshMeta());
