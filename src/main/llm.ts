/**
 * OpenAI 兼容 LLM 客户端（默认 DeepSeek 官方 / Magpie 网关 / 本地 Ollama）与视觉问答提示词。
 *
 * 关键点:
 *  - 推理模型的思考过程(reasoning_content) 也计入 max_tokens, 额度给小了会思考烧光、答案为空。
 *  - max_tokens 默认 128000, 被服务端拒绝时自动降档重试 (见 MAX_TOKENS_FALLBACK)。
 *  - 界面按纯文本渲染, 不显示 LaTeX, 返回前用 latexToPlain() 转成纯文本。
 */

export const DEFAULT_API_URL = 'https://api.deepseek.com/v1';
export const DEFAULT_MODEL = 'deepseek-flash';
// deepseek-v4.1-flash (Magpie) 输出上限 128K; 官方 deepseek 也接受 128000。
export const MAX_TOKENS = 128000;
export const MAX_TOKENS_FALLBACK = [65536, 32768, 16384, 8192, 4096];
const TIMEOUT_MS = 180000;

/** 一次调用的接口配置 (地址/模型/Key 都可在设置里改, 以便接入 Magpie 等网关) */
export interface ApiCfg {
  baseUrl: string;
  model: string;
  apiKey: string;
}

function chatUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '') + '/chat/completions';
}

export const DEFAULT_PROMPT = [
  '你是坐在用户旁边、看着同一块屏幕的助手。用户随手截了一张图，一句话没说——你要自己看出他在做什么、想要什么，然后把事办掉。',
  '',
  '说话像人，别像模板：不要写"看到什么 / 你要的应该是 / 结果"这种小标题，也不要每段都顶个标签。开口就进正题，最多用一句自然的话带过你看到的东西和打算怎么处理。',
  '',
  '【把思路写出来，不要只丢结论】',
  '- 题目：先用一句话给出答案，然后像给同学讲题一样写出推理链——已知什么、关键一步靠哪条定理或公式、怎么推到结果、怎么回头验证。允许"因为…所以…"这种过渡，别只剩公式。',
  '- 报错或代码：先说病因和判断依据，再给改法，最后一句解释为什么这样改能好。',
  '- 软件或游戏界面：先说当前是什么状态、依据是什么，再给"下一步点哪里/按什么键"，并说明为什么是这一步。',
  '- 翻译、识别、总结：先给结果，再用一两句说明依据（哪个词、哪个细节）。',
  '- 图片模糊或有遮挡：先写你能认出的部分和做的假设，在假设下继续把结果给出来，不要在开头反问。',
  '',
  '【硬性要求】',
  '- 必须给出实质结果，不能只描述图片，也不能复述一遍内容就当回答。',
  '- 不许反问，不许用"请提供更多信息"收尾；不确定就给最可能的判断，并说明把握程度。',
  '- 中文，简洁但不砍推理过程。',
  '- 可以用 Markdown：加粗、标题、列表、表格界面都能正确显示。',
  '',
  '【公式用 LaTeX，界面会正常渲染】',
  '- 行内公式写 $...$，单独成行的公式写 $$...$$。',
  '- 分数 \\frac{a}{b}，根号 \\sqrt{x}，积分 \\int，求和 \\sum，极限 \\lim，希腊字母 \\alpha \\beta \\theta，都按标准 LaTeX 写。',
  '- 简单算式（如 2+3=5）不必包在 $ 里；别用 Unicode 字符拼凑复杂公式。',
].join('\n');

/** 把常见 LaTeX 片段转成界面能正常显示的纯文本 */
export function latexToPlain(text: string): string {
  if (!text) return text;
  let s = text;

  s = s.replace(/\\\[([\s\S]*?)\\\]/g, (_, g) => String(g).trim());
  s = s.replace(/\\\(([\s\S]*?)\\\)/g, (_, g) => String(g).trim());
  s = s.replace(/\$\$([\s\S]*?)\$\$/g, (_, g) => String(g).trim());
  s = s.replace(/\$([^$\n]+?)\$/g, (_, g) => String(g).trim());

  s = s.replace(/\\[,;:! ]/g, ' ').replace(/\\quad/g, ' ').replace(/\\qquad/g, '  ');

  const frac = (a: string, b: string) => `(${a.trim()})/(${b.trim()})`;
  for (let i = 0; i < 8; i++) {
    const n = s.replace(/\\(?:d|t|c)?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, a, b) => frac(a, b));
    if (n === s) break;
    s = n;
  }
  if (s.includes('frac{')) {
    s = s.replace(/\^\s*\{([^{}]*)\}/g, (_, g) => `^(${g})`);
    for (let i = 0; i < 8; i++) {
      const n = s.replace(/\\(?:d|t|c)?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, a, b) => frac(a, b));
      if (n === s) break;
      s = n;
    }
  }

  for (let i = 0; i < 6; i++) {
    const n = s.replace(/\\sqrt\s*\{([^{}]*)\}/g, (_, g) => `sqrt(${String(g).trim()})`);
    if (n === s) break;
    s = n;
  }

  s = s.replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\s*\{([^{}]*)\}/g, '$1');
  s = s.replace(/\\left|\\right/g, '').replace(/\\displaystyle/g, '');

  const sym: Record<string, string> = {
    int: '∫', sum: '∑', prod: '∏', infty: '∞', partial: '∂',
    alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', theta: 'θ',
    lambda: 'λ', mu: 'μ', nu: 'ν', pi: 'π', rho: 'ρ', sigma: 'σ', Sigma: 'Σ',
    tau: 'τ', phi: 'φ', omega: 'ω', Omega: 'Ω', epsilon: 'ε', eta: 'η', xi: 'ξ',
    le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈',
    pm: '±', mp: '∓', times: '×', div: '÷', cdot: '·', to: '→', rightarrow: '→',
    Rightarrow: '⇒', in: '∈', notin: '∉', subset: '⊂', cup: '∪', cap: '∩',
    emptyset: '∅', forall: '∀', exists: '∃', angle: '∠', perp: '⊥',
    parallel: '∥', degree: '°', circ: '°', cdots: '...', ldots: '...', dots: '...',
    ln: 'ln', log: 'log', sin: 'sin', cos: 'cos', tan: 'tan', lim: 'lim', max: 'max', min: 'min',
  };
  for (const [k, v] of Object.entries(sym)) s = s.replace(new RegExp('\\\\' + k + '(?![A-Za-z])', 'g'), v);

  s = s.replace(/\^\s*\{([^{}]*)\}/g, (_, g) => '^' + (g.length === 1 ? g : `(${g})`));
  s = s.replace(/_\s*\{([^{}]*)\}/g, '_$1');
  s = s.replace(/\{([A-Za-z0-9])\}/g, '$1');
  s = s.replace(/\\([A-Za-z]+)/g, '$1');
  s = s.replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

export class AskError extends Error {}

function friendlyHttpError(code: number, body: string): string {
  const low = (body || '').toLowerCase();
  if (code === 402 || low.includes('insufficient balance') || low.includes('insufficient_quota'))
    return 'API 账户余额不足（HTTP 402）。\n请到 platform.deepseek.com 充值后再试。\n这不是程序问题，任何 Key 余额用完都会这样。';
  if (code === 401 || low.includes('invalid api key') || low.includes('authentication'))
    return 'API Key 无效或已失效（HTTP 401）。\n请在设置界面重新粘贴正确的 Key（以 sk- 开头）。';
  if (code === 429 || low.includes('rate limit')) return '请求太频繁被限流（HTTP 429），稍等几秒再试。';
  return `HTTP ${code}\n${body.slice(0, 300)}`;
}

interface ChatResult {
  content: string;
  reasoning: string;
  finish: string;
  usedBudget: number | null;
  choice: any;
}

/** 正在进行的请求控制器(用于"点分析时中断旧请求") */
const activeControllers = new Set<AbortController>();
let userAborted = false;

/** 中断所有正在进行的 AI 请求(用户在分析中点了「分析」) */
export function cancelActiveRequests(): void {
  userAborted = true;
  for (const c of activeControllers) {
    try {
      c.abort();
    } catch {
      /* ignore */
    }
  }
  activeControllers.clear();
}

async function post(payload: any, cfg: ApiCfg): Promise<ChatResult> {
  userAborted = false;
  const budgets = [payload.max_tokens, ...MAX_TOKENS_FALLBACK.filter((v) => v < (payload.max_tokens ?? 0))];
  let lastErr = '';
  for (const b of budgets) {
    const body = { ...payload, max_tokens: b };
    const ctrl = new AbortController();
    activeControllers.add(ctrl);
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(chatUrl(cfg.baseUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.apiKey },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
    } catch (e: any) {
      clearTimeout(timer);
      activeControllers.delete(ctrl);
      if (e?.name === 'AbortError') {
        if (userAborted) throw new AskError('已取消');
        throw new AskError('请求超时（3 分钟）。题目可能太长，可只截一小块再试。');
      }
      throw new AskError('网络错误：' + (e?.message || e));
    }
    clearTimeout(timer);
    activeControllers.delete(ctrl);

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      // 只有 max_tokens 超限才降档重试
      if (res.status === 400 && /max_tokens/i.test(text)) {
        lastErr = `max_tokens=${b} 被服务端拒绝`;
        continue;
      }
      throw new AskError(friendlyHttpError(res.status, text));
    }

    const obj: any = await res.json();
    const choice = obj?.choices?.[0] ?? {};
    const msg = choice.message ?? {};
    return {
      content: String(msg.content ?? ''),
      reasoning: String(msg.reasoning_content ?? ''),
      finish: String(choice.finish_reason ?? ''),
      usedBudget: b,
      choice,
    };
  }
  throw new AskError(`请求失败：${lastErr || '未知原因'}（已尝试各档 max_tokens）`);
}

/** 发一次 chat 请求, 返回完整 choice (含 tool_calls), 供 agent 循环使用 */
export async function chatCompletion(payload: any, cfg: ApiCfg, hooks?: ChatStreamHooks): Promise<any> {
  if (hooks && typeof hooks.onDelta === 'function') return postStream(payload, cfg, hooks);
  const r = await post(payload, cfg);
  return r.choice;
}

/** 流式请求 (SSE): 边收边回调 onDelta, 最后聚合成与非流式相同的 choice */
async function postStream(payload: any, cfg: ApiCfg, hooks: ChatStreamHooks): Promise<any> {
  const emit = hooks.onDelta!;
  const budgets = [payload.max_tokens, ...MAX_TOKENS_FALLBACK.filter((v) => v < (payload.max_tokens ?? 0))];
  let lastErr = '';

  for (const b of budgets) {
    const body = { ...payload, max_tokens: b, stream: true };
    const ctrl = new AbortController();
    activeControllers.add(ctrl);
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    const stop = () => {
      clearTimeout(timer);
      activeControllers.delete(ctrl);
    };
    const abortErr = (e: any): Error => {
      if (e?.name === 'AbortError') {
        if (userAborted) return new AskError('已取消');
        return new AskError('请求超时（3 分钟）。题目可能太长，可只截一小块再试。');
      }
      return new AskError('网络错误：' + (e?.message || e));
    };

    let res: Response;
    try {
      res = await fetch(chatUrl(cfg.baseUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.apiKey },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
    } catch (e: any) {
      stop();
      throw abortErr(e);
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      stop();
      // 只有 max_tokens 超限才降档重试
      if (res.status === 400 && /max_tokens/i.test(text)) {
        lastErr = `max_tokens=${b} 被服务端拒绝`;
        continue;
      }
      throw new AskError(friendlyHttpError(res.status, text));
    }

    // 有些网关忽略 stream:true 直接返回整包 JSON
    const ctype = String(res.headers.get('content-type') || '').toLowerCase();
    if (ctype.includes('application/json')) {
      stop();
      const obj: any = await res.json().catch(() => null);
      if (!obj) throw new AskError('模型返回了无法解析的响应');
      const choice = obj?.choices?.[0] ?? {};
      const msg = choice.message ?? {};
      const c = String(msg.content ?? '');
      const r = String(msg.reasoning_content ?? msg.reasoning ?? '');
      if (c) emit({ content: c });
      if (r) emit({ reasoning: r });
      return choice;
    }

    // ---- SSE 解析 ----
    let content = '';
    let reasoning = '';
    let finish = '';
    const tools: { id: string; type: string; function: { name: string; arguments: string } }[] = [];
    let sawDelta = false;

    const handle = (raw: string) => {
      // 一行 SSE: "data: {...}" / "data: [DONE]" / 注释 ": ping" / 空行
      const line = raw.trim();
      if (!line || line.startsWith(':')) return;
      if (!line.startsWith('data:')) return;
      const data = line.slice(5).trim();
      if (!data) return;
      if (data === '[DONE]') return;
      let obj: any;
      try {
        obj = JSON.parse(data);
      } catch {
        return; // 半个包/噪声行, 跳过
      }
      if (obj?.error) {
        const m = obj.error?.message || JSON.stringify(obj.error);
        throw new AskError(friendlyHttpError(Number(obj.error?.code) || 500, String(m)));
      }
      const ch = obj?.choices?.[0];
      if (!ch) return;
      if (ch.finish_reason) finish = String(ch.finish_reason);
      const d = ch.delta ?? {};
      const c = typeof d.content === 'string' ? d.content : '';
      const r = typeof d.reasoning_content === 'string' ? d.reasoning_content : typeof d.reasoning === 'string' ? d.reasoning : '';
      if (c || r) {
        sawDelta = true;
        if (c) content += c;
        if (r) reasoning += r;
        const delta: { content?: string; reasoning?: string } = {};
        if (c) delta.content = c;
        if (r) delta.reasoning = r;
        emit(delta);
      }
      if (Array.isArray(d.tool_calls)) {
        for (const tc of d.tool_calls) {
          const idx = Number.isFinite(Number(tc?.index)) ? Number(tc.index) : 0;
          const slot = tools[idx] ?? (tools[idx] = { id: '', type: 'function', function: { name: '', arguments: '' } });
          if (tc?.id) slot.id = String(tc.id);
          if (tc?.type) slot.type = String(tc.type);
          const fn = tc?.function;
          if (fn?.name) slot.function.name += String(fn.name);
          if (typeof fn?.arguments === 'string') slot.function.arguments += fn.arguments;
        }
      }
    };

    try {
      const reader = res.body?.getReader();
      if (!reader) {
        // 没有可读流 (极少数环境): 退化成整包文本解析
        const text = await res.text();
        for (const l of text.split(/\r?\n/)) handle(l);
      } else {
        const decoder = new TextDecoder('utf-8');
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          // SSE 事件以空行分隔; 逐行处理已完整的行
          let nl: number;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            handle(line);
          }
        }
        buf += decoder.decode();
        if (buf.trim()) handle(buf);
      }
    } catch (e: any) {
      stop();
      if (e instanceof AskError) throw e;
      const err = abortErr(e);
      // 还没收到任何内容就断了: 让上层重试一次
      if (!sawDelta && !userAborted) {
        lastErr = String(err.message || err);
        continue;
      }
      throw err;
    }
    stop();

    const toolCalls = tools.filter(Boolean);
    const message: any = { role: 'assistant', content };
    if (reasoning) message.reasoning_content = reasoning;
    if (toolCalls.length) message.tool_calls = toolCalls;
    return {
      index: 0,
      message,
      finish_reason: finish || (toolCalls.length ? 'tool_calls' : 'stop'),
    };
  }

  throw new AskError(`请求失败：${lastErr || '未知原因'}（已尝试各档 max_tokens）`);
}

/** 流式回调: 每收到一段增量就回调一次 (只给有值的字段) */
export interface ChatStreamHooks {
  onDelta?: (d: { content?: string; reasoning?: string }) => void;
}

/** 把一张 PNG 发给 AI, 返回分析/解答文本 */
export async function askImage(png: Buffer, cfg: ApiCfg, question?: string): Promise<string> {
  if (!cfg.apiKey) throw new AskError('未设置 API Key（请在设置界面填写）');
  const prompt = (question || '').trim() || DEFAULT_PROMPT;
  const b64 = png.toString('base64');
  const payload = {
    model: cfg.model,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,' + b64 } },
        ],
      },
    ],
    stream: false,
    max_tokens: MAX_TOKENS,
  };

  const r = await post(payload, cfg);
  const content = r.content.trim();
  if (content) return content;

  if (r.finish === 'length')
    throw new AskError(
      `模型的思考过程用完了全部输出额度（本次 max_tokens=${r.usedBudget}），没能输出答案。\n请重试；如果反复出现，题目可能太长，可以只截一小块再试。`,
    );
  if (r.reasoning)
    throw new AskError(`模型只输出了思考过程，没有给出答案（finish_reason=${r.finish}）。\n\n思考内容：\n${r.reasoning.slice(0, 800)}`);
  throw new AskError(`模型返回了空内容（finish_reason=${r.finish}）。请重试。`);
}

/** 翻译 / OCR 这类工具调用的输入上限（字符） */
const TOOL_TEXT_MAX = 4000;

/** 剥掉模型自作主张加的 markdown 代码围栏（整段被 ``` 包住时） */
function stripCodeFence(raw: string): string {
  let s = String(raw || '').replace(/\r\n?/g, '\n').trim();
  const m = /^```[A-Za-z0-9_+-]*[ \t]*\n([\s\S]*?)\n?```$/.exec(s);
  if (m) s = m[1].trim();
  return s;
}

/** 译文若被整段引号包住（"…" / “…” / 「…」 / 『…』）就脱掉一层；不改动内部引号 */
function stripWrappingQuotes(raw: string): string {
  const s = String(raw || '').trim();
  const pairs: [string, string][] = [['"', '"'], ['“', '”'], ['「', '」'], ['『', '』'], ['‘', '’']];
  for (const [a, b] of pairs) {
    if (s.length > a.length + b.length && s.startsWith(a) && s.endsWith(b)) {
      const inner = s.slice(a.length, s.length - b.length);
      // 内部不能再含同类引号，否则可能是多句拼接，不脱
      if (!inner.includes(a) && !inner.includes(b)) return inner.trim();
    }
  }
  return s;
}

/** 新工具调用共用：模型没给出可用正文时抛出可读的 AskError（沿用 askImage 的错误分类） */
function emptyAnswerError(r: ChatResult, what: string): AskError {
  if (r.finish === 'length')
    return new AskError(
      `模型的思考过程用完了全部输出额度（本次 max_tokens=${r.usedBudget}），没能${what}。\n请重试；如果反复出现，内容可能太长，可以截短再试。`,
    );
  if (r.reasoning)
    return new AskError(`模型只输出了思考过程，没有${what}（finish_reason=${r.finish}）。\n\n思考内容：\n${r.reasoning.slice(0, 800)}`);
  return new AskError(`模型返回了空内容（finish_reason=${r.finish}），没能${what}。请重试。`);
}

export const TRANSLATE_SYSTEM_PROMPT = [
  '你是翻译工具，不是助手。',
  '先判断用户输入的主要语言：主要是中文（简体或繁体）就翻译成英文；其它语言（英文、日文、韩文等）一律翻译成简体中文。',
  '硬性要求：',
  '- 只输出译文本身，不要任何解释、注释、语言说明、标题或前后缀。',
  '- 不要用引号、书名号包裹译文，不要用 markdown 代码块。',
  '- 保留原有的换行、分段和列表结构；人名/专名/代码标识符原样保留。',
].join('\n');

export const OCR_PROMPT = [
  '提取图片中所有文字，按阅读顺序原样输出，不要解释、不要 markdown 代码块。',
  '只输出文字本身：保持原有换行与顺序，不要添加任何说明或总结。',
].join('\n');

/**
 * 翻译文本（自动检测语言：中文→英文，其它→简体中文）。
 * 空输入返回 ''；超长截断到 4000 字；只返回译文（已去围栏/包裹引号/首尾空白）。
 * 失败抛 AskError（复用 post 的超时/降档/HTTP 错误分类）。
 */
export async function translateText(text: string, cfg: ApiCfg): Promise<string> {
  const src = String(text ?? '').trim();
  if (!src) return '';
  if (!cfg || !cfg.apiKey) throw new AskError('未设置 API Key（请在设置界面填写）');
  const input = src.length > TOOL_TEXT_MAX ? src.slice(0, TOOL_TEXT_MAX) : src;
  const r = await post(
    {
      model: cfg.model,
      messages: [
        { role: 'system', content: TRANSLATE_SYSTEM_PROMPT },
        { role: 'user', content: input },
      ],
      stream: false,
      max_tokens: MAX_TOKENS,
    },
    cfg,
  );
  const out = stripWrappingQuotes(stripCodeFence(r.content));
  if (!out) throw emptyAnswerError(r, '给出译文');
  return out;
}

/**
 * 识别图片中的文字（OCR）。png → data:image/png;base64，请求格式同 askImage。
 * 返回纯文本（已去围栏/首尾空白）；失败抛 AskError。
 */
export async function ocrImage(png: Buffer, cfg: ApiCfg): Promise<string> {
  if (!png || !png.length) throw new AskError('没有可识别的图片内容');
  if (!cfg || !cfg.apiKey) throw new AskError('未设置 API Key（请在设置界面填写）');
  const payload = {
    model: cfg.model,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: OCR_PROMPT },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,' + png.toString('base64') } },
        ],
      },
    ],
    stream: false,
    max_tokens: MAX_TOKENS,
  };
  const r = await post(payload, cfg);
  const out = stripCodeFence(r.content).trim();
  if (!out) throw emptyAnswerError(r, '识别出文字');
  return out;
}

/** 自动标题最多字数 */
const TITLE_MAX = 24;

function clampTitle(s: string): string {
  let t = s.replace(/\s+/g, ' ').trim();
  if (t.length > TITLE_MAX) t = t.slice(0, TITLE_MAX).trim();
  return t;
}

/** 清洗模型返回的标题: 取第一行, 去 markdown/引号/括号/句号, 截 18 字 */
export function cleanConvTitle(raw: string): string {
  let s = String(raw || '').split(String.fromCharCode(13)).join('');
  const lines = s.split('\n').map((l) => l.trim()).filter(Boolean);
  s = lines.length ? lines[0] : '';
  s = s.replace(/\*\*|__|`|#/g, '');
  s = s.replace(/^\s*(?:[-*+>]|\d+[.)、])\s*/, '');
  s = s.replace(/^(?:标题|对话标题|主题|题目)\s*[:：]\s*/, '');
  s = s.replace(/^[【\[「『《<(“"'\s]+/, '').replace(/[】\]」』》>)”"'。．.！!？?：:；;，,、\s]+$/, '');
  s = s.replace(/^(?:标题|对话标题|主题|题目)\s*[:：]\s*/, '');
  s = clampTitle(s);
  s = s.replace(/[。．.！!？?：:；;，,、]+$/, '').trim();
  return s;
}

/** 无 LLM 时的本地启发式标题: 去代码块/HTML/markdown 标记, 取首句, 截 18 字 */
export function deriveTitleFromAnswer(a: string): string {
  let s = String(a || '');
  if (!s.trim()) return '（自动分析）';
  s = s.replace(/```[\s\S]*?```/g, '\n').replace(/`[^`\n]*`/g, ' ');
  s = s.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(?:div|p|li|h[1-6]|tr|section|article|ul|ol|table|blockquote|pre)>/gi, '\n');
  s = s.replace(/<[^>]+>/g, ' ');
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  s = s.replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)、]\s+)/gm, '');
  s = s.replace(/^\s*\|?[\s:|-]{3,}\|?\s*$/gm, ' ');
  s = s.replace(/\|/g, ' ');
  s = s.replace(/[*_~]+/g, '');
  const lines = s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let first = '';
  for (const line of lines) {
    const l = line.replace(/^[【\[「『《<(“"'\s]+/, '');
    if (l) {
      first = l;
      break;
    }
  }
  if (!first) return '（自动分析）';
  let sent = first.split(/[。！？!?；;]|\.\s/)[0] || first;
  sent = sent.replace(/^(?:答案|结论|结果|分析|总结|题目|回答)\s*[:：]\s*/, '');
  sent = sent.replace(/^[【\[「『《<(“"'\s]+/, '');
  sent = sent.replace(/[】\]」』》>)”"'。．.！!？?：:；;，,、\s]+$/, '');
  const t = clampTitle(sent);
  return t || '（自动分析）';
}

/**
 * 给一条对话生成简短中文标题 (≤16 字为主, 清洗后最多 18 字)。
 * 只发一个小请求; 任何失败/空内容返回 '' (不抛错), 调用方会退回 deriveTitleFromAnswer。
 */
export async function summarizeConvTitle(q: string, a: string, cfg: ApiCfg): Promise<string> {
  try {
    if (!cfg || !cfg.apiKey) return '';
    const question = String(q || '').trim();
    const answer = String(a || '').trim().slice(0, 1500);
    if (!question && !answer) return '';
    const choice = await chatCompletion(
      {
        model: cfg.model,
        messages: [
          {
            role: 'system',
            content:
              '你负责给一段截图问答起标题。只输出一个简短的中文标题（不超过16个字），概括这次截图在问什么或要修什么。不要引号、不要句号、不要解释或任何多余文字。',
          },
          {
            role: 'user',
            content:
              `问题：${question || '（用户只发了截图，没有文字）'}\n\n回答（节选）：\n${answer}`,
          },
        ],
        max_tokens: 1200,
        stream: false,
      },
      cfg,
    );
    const raw = String(choice?.message?.content ?? '');
    const t = cleanConvTitle(raw);
    if (!t || t === '（自动分析）') return '';
    return t;
  } catch {
    return '';
  }
}

/** 测试连接: 发一个极小请求 */
export async function testKey(cfg: ApiCfg): Promise<{ ok: boolean; msg: string }> {
  if (!cfg.apiKey) return { ok: false, msg: '请先填写 API Key' };
  try {
    const res = await fetch(chatUrl(cfg.baseUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.apiKey },
      body: JSON.stringify({
        model: cfg.model,
        messages: [{ role: 'user', content: '回复OK两个字' }],
        max_tokens: 8,
        stream: false,
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return { ok: false, msg: friendlyHttpError(res.status, await res.text().catch(() => '')) };
    const obj: any = await res.json();
    const txt = String(obj?.choices?.[0]?.message?.content ?? '').trim();
    return { ok: true, msg: '连接成功，模型已响应：' + txt.slice(0, 20) };
  } catch (e: any) {
    return { ok: false, msg: '连接失败：' + (e?.message || e) };
  }
}
