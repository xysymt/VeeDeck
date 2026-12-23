import { nativeImage } from 'electron';
import { ALL_PINGS } from '../shared/pings';
import { DEFAULT_PROMPT, chatCompletion, askImage, type ApiCfg } from './llm';

/** agent 每一步的进度回调 (给界面显示) */
export type StepFn = (text: string) => void;
/** 模型思考过程(reasoning)回调 —— 每步完成后把该步的思考文本交给界面 */
export type ThinkFn = (text: string) => void;

/** 流式事件: 给界面边收边显示 */
export interface AgentStreamEvent {
  phase: 'start' | 'delta' | 'done' | 'error';
  content?: string;
  reasoning?: string;
}
/** 流式回调集合 (可选, 不传则行为与原来完全一致) */
export interface AgentHooks {
  onStream?: (ev: AgentStreamEvent) => void;
  /** 当前生效截图快捷键的短语（如「按 V 或 Alt+V 截图」，来自 trigger.ts），只用于无截图模式的提示词 */
  promptPhrase?: string;
}
/** 增量回调: 透传给 deepseek.chatCompletion */
type DeltaFn = (d: { content?: string; reasoning?: string }) => void;

/** 模型要"反 ping"回来的信号（像游戏里回你一个标） */
export interface Reply {
  signal: string;
  caption?: string;
  x?: number; // 截图像素，缺省=截图中心
  y?: number;
}

const PING_IDS = ALL_PINGS.map((p) => p.id) as string[];
/** 常用别名 -> 本项目的信号 id */
const SIGNAL_ALIAS: Record<string, string> = {
  onmyway: 'omw',
  onmy: 'omw',
  vision: 'needvision',
  need_vision: 'needvision',
  cleared: 'visioncleared',
  vision_cleared: 'visioncleared',
  retreat: 'danger',
  danger: 'danger',
  question: 'missing',
  missing: 'missing',
  assistme: 'assist',
  assist_me: 'assist',
  push: 'push',
  allin: 'allin',
  all_in: 'allin',
  stop: 'getback',
  getback: 'getback',
};

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'delegate_vision',
      description:
        '派「看图子 agent」去看截图：你给它一个明确的问题（要看什么/读哪段字/哪个按钮），它把图里看到的内容读回来。可多次调用；想看清局部就传 x,y,w,h 区域（原截图像素坐标）。',
      parameters: {
        type: 'object',
        properties: {
          task: { type: 'string', description: '让看图子 agent 看什么/读什么（具体点：比如“读左上角报错框的全部文字”“屏上有哪些按钮”）。' },
          x: { type: 'number', description: '可选：区域左上角 x（原截图像素）' },
          y: { type: 'number', description: '可选：区域左上角 y（原截图像素）' },
          w: { type: 'number', description: '可选：区域宽（像素）' },
          h: { type: 'number', description: '可选：区域高（像素）' },
        },
        required: ['task'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delegate_search',
      description: '派「搜索子 agent」联网搜索：给检索词，它去搜并整理出带来源序号的事实要点。用于查资料、版本、价格、报错含义等。',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: '搜索关键词' } },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delegate_review',
      description:
        '派「复核子 agent」检查你的草稿答案：它会对照截图和用户问题，挑出看错图/算错/漏答/没答到点的地方。返回 PASS 或 REVISE: 具体意见。题目/报错/计算类在给出最终答案前应调用一次。',
      parameters: {
        type: 'object',
        properties: { draft: { type: 'string', description: '你要交给用户的草稿答案（完整文本）' } },
        required: ['draft'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'reply_ping',
      description:
        '像游戏里那样用一个轮盘信号回复用户：屏幕上会播放该信号的图标动画和音效，并在旁边显示你的短标签（类似游戏里 ping 带玩家名）。用来表态：收到/明白/加油/等我/需要澄清/完成/不行等。',
      parameters: {
        type: 'object',
        properties: {
          signal: {
            type: 'string',
            enum: PING_IDS,
            description: '信号 id（omw=正在赶来/收到，allin=开始干，assist=帮忙，danger=停下/危险，missing=疑问/敌人消失，needvision=需要视野，visioncleared=视野已清，target=标记目标，generic=普通信号…）',
          },
          caption: { type: 'string', description: '显示在信号旁边的短标签（<=20 字，如"收到""这就查"）' },
          x: { type: 'number', description: '可选：显示的横坐标（原截图像素），缺省为截图中心' },
          y: { type: 'number', description: '可选：显示的纵坐标（原截图像素），缺省为截图中心' },
        },
        required: ['signal'],
      },
    },
  },
] as const;

// ---- 子 agent 的角色提示词 ----
const VISION_PROMPT = [
  '你是「看图子 agent」：只负责把图看清楚、读准确，不负责下结论（结论由主 agent 给）。',
  '主 agent 会给你一张图（可能只是截图中的一块区域放大）和要看的重点。请把与问题相关的事实读出来：',
  '- 文字：原样引述（保留大小写、符号、数字）；看不清的字标 [?]，不要猜成别的字。',
  '- 界面：这是什么软件/页面；关键控件、数值、状态、有没有报错或异常。',
  '- 若问位置：给出该内容在原截图中的近似像素坐标（如“约 (420,180)”）。',
  '- 只说你确实看见的；不要回答题目本身，不要编造。',
  '- 中文，分条，最多 12 行。',
].join('\n');

const SEARCH_PROMPT = [
  '你是「搜索子 agent」：只负责从搜索结果里提炼事实，不负责写完整回答。',
  '你会收到检索词和若干条网页搜索结果摘要。请：',
  '- 只列与检索意图相关的事实要点，每条后面标出来源序号[n]；',
  '- 如果结果都不相关 / 没搜到，直接说「没找到有用结果」；',
  '- 不要编造结果里没有的信息；',
  '- 中文，最多 8 行。',
].join('\n');

const REVIEW_PROMPT = [
  '你是「复核子 agent」：只挑错，不重写。',
  '你会收到用户的问题（可能带截图）和主 agent 的草稿答案。请检查：',
  '1) 是否真的回答了用户问的（有没有跑题、只说思路不给结果）；',
  '2) 有没有与截图不符、读错字、看错控件/数字的地方；',
  '3) 推理链有没有跳步、算错、单位/符号错误；',
  '4) 是否有违反「直接给答案、别用套话」要求的地方。',
  '只输出下面两种格式之一：',
  'PASS',
  'REVISE: 要改的具体点（最多 3 条，每条一行）',
].join('\n');

/** 调一个纯文本子 agent（无工具，一问一答） */
async function callSubAgent(cfg: ApiCfg, system: string, userText: string, maxTokens = 4000): Promise<string> {
  const r = await chatCompletion(
    { model: cfg.model, messages: [{ role: 'system', content: system }, { role: 'user', content: userText }], stream: false, max_tokens: maxTokens },
    cfg,
  );
  const c = String(r?.message?.content ?? '').trim();
  return c || '（子 agent 没有返回内容）';
}

/** 看图子 agent：可带区域(先裁剪放大) */
async function visionAgent(cfg: ApiCfg, png: Buffer, task: string, region?: any): Promise<string> {
  let img = png;
  let note = '';
  if (region && region.w > 0 && region.h > 0 && region.x != null && region.y != null) {
    const r = doCropZoom(png, region);
    if (r.img) {
      img = r.img;
      note = `（以下是原截图区域 x=${region.x} y=${region.y} w=${region.w} h=${region.h} 的放大图）\n`;
    }
  }
  const messages = [
    { role: 'system', content: VISION_PROMPT },
    {
      role: 'user',
      content: [
        { type: 'text', text: note + task },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,' + img.toString('base64') } },
      ],
    },
  ];
  const r = await chatCompletion({ model: cfg.model, messages, stream: false, max_tokens: 4000 }, cfg);
  return String(r?.message?.content ?? '').trim() || '（看图子 agent 没有返回内容）';
}

/** 搜索子 agent：先搜，再让模型整理成带来源的要点 */
async function searchAgent(cfg: ApiCfg, query: string): Promise<string> {
  const raw = await doSearch(query);
  return callSubAgent(cfg, SEARCH_PROMPT, `检索词：${query}\n\n搜索结果摘要：\n${raw}`, 4000);
}

/** 复核子 agent：对照截图/问题挑草稿的错 */
async function reviewAgent(cfg: ApiCfg, png: Buffer | null, question: string, draft: string): Promise<string> {
  const qText = `用户问题：${question || '（用户没写问题，让助手自己判断要做什么）'}\n\n主 agent 的草稿答案：\n${draft}`;
  const content: any[] = [{ type: 'text', text: qText }];
  if (png) content.push({ type: 'image_url', image_url: { url: 'data:image/png;base64,' + png.toString('base64') } });
  const r = await chatCompletion(
    { model: cfg.model, messages: [{ role: 'system', content: REVIEW_PROMPT }, { role: 'user', content }], stream: false, max_tokens: 2000 },
    cfg,
  );
  return String(r?.message?.content ?? '').trim() || 'PASS';
}

/** 裁剪+放大：从原图取一块区域，放大后作为图片返回给模型看 */
function doCropZoom(png: Buffer, a: any): { img?: Buffer; note: string } {
  try {
    const src = nativeImage.createFromBuffer(png);
    const size = src.getSize();
    let x = Math.max(0, Math.round(Number(a.x) || 0));
    let y = Math.max(0, Math.round(Number(a.y) || 0));
    let w = Math.round(Number(a.w) || 0);
    let h = Math.round(Number(a.h) || 0);
    if (w <= 0 || h <= 0) return { note: '裁剪失败：宽高必须大于 0' };
    if (x >= size.width || y >= size.height) return { note: `裁剪失败：坐标超出图片范围（图片 ${size.width}x${size.height}）` };
    w = Math.min(w, size.width - x);
    h = Math.min(h, size.height - y);
    const cropped = src.crop({ x, y, width: w, height: h });
    // 放大到便于识别（不超过原图 4x、宽度不超过 1600）
    const k = Math.min(4, Math.max(1, Math.floor(1600 / Math.max(1, w))));
    const big = k > 1 ? cropped.resize({ width: w * k, height: h * k, quality: 'best' }) : cropped;
    return { img: big.toPNG(), note: `已裁剪区域 x=${x} y=${y} w=${w} h=${h}，放大 ${k} 倍，见下图。` };
  } catch (e: any) {
    return { note: '裁剪失败：' + (e?.message || e) };
  }
}

/** 联网搜索（DuckDuckGo HTML，免费无需 key；失败则把错误返回给模型继续） */
async function doSearch(query: string): Promise<string> {
  try {
    const res = await fetch('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query), {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return `搜索失败：HTTP ${res.status}（可忽略，改用你自己的知识回答）`;
    const html = await res.text();
    const clean = (s: string) =>
      s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
    const titles = [...html.matchAll(/class="result__a"[^>]*>([\s\S]*?)<\/a>/g)].slice(0, 6);
    const snips = [...html.matchAll(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g)].slice(0, 6);
    if (!titles.length) return '没有搜到结果（可忽略，改用你自己的知识回答）';
    return titles
      .map((m, i) => `${i + 1}. ${clean(m[1])}${snips[i] ? ' — ' + clean(snips[i][1]) : ''}`)
      .join('\n');
  } catch (e: any) {
    return '搜索失败：' + (e?.message || e) + '（可忽略，改用你自己的知识回答）';
  }
}

const MAX_STEPS = 10;

/**
 * 跑一个 agent 循环：模型可多次调用工具(裁剪放大/联网搜索)再给最终答案。
 * 若模型不支持工具调用，自动退化为普通一次问答。
 */
export async function runAgent(
  png: Buffer | null,
  cfg: ApiCfg,
  question: string,
  onStep: StepFn,
  replies?: Reply[],
  onThink?: ThinkFn,
  history?: { role: 'user' | 'assistant'; content: string }[],
  extraImages?: string[], // 用户另外附的图片 (data:image/...;base64,...)
  hooks?: AgentHooks, // 流式回调 (可选)
): Promise<string> {
  const onStream = hooks?.onStream;
  const onDelta: DeltaFn | undefined = onStream
    ? (d) => {
        const ev: AgentStreamEvent = { phase: 'delta' };
        if (d.content) ev.content = d.content;
        if (d.reasoning) ev.reasoning = d.reasoning;
        if (ev.content || ev.reasoning) onStream(ev);
      }
    : undefined;
  const streamHooks = onDelta ? { onDelta } : undefined;
  onStream?.({ phase: 'start' });

  try {
    const out = await runAgentLoop(png, cfg, question, onStep, replies, onThink, history, extraImages, streamHooks, hooks?.promptPhrase);
    onStream?.({ phase: 'done' });
    return out;
  } catch (e) {
    onStream?.({ phase: 'error' });
    throw e;
  }
}

/** runAgent 的实际循环体 (拆出来是为了让 hooks 的 start/done/error 包住整个流程) */
async function runAgentLoop(
  png: Buffer | null,
  cfg: ApiCfg,
  question: string,
  onStep: StepFn,
  replies: Reply[] | undefined,
  onThink: ThinkFn | undefined,
  history: { role: 'user' | 'assistant'; content: string }[] | undefined,
  extraImages: string[] | undefined,
  streamHooks: { onDelta: DeltaFn } | undefined,
  promptPhrase?: string,
): Promise<string> {
  const hasShot = !!png;
  const size = png ? nativeImage.createFromBuffer(png).getSize() : { width: 0, height: 0 };

  const system =
    DEFAULT_PROMPT +
    `\n\n【多 agent 协作】你是主 agent，可以调度三个子 agent 分工把一次提问做好：` +
    (hasShot
      ? `\n- delegate_vision(task, x?, y?, w?, h?)：派「看图子 agent」看截图/指定区域，读文字、认界面、找报错（看不清就分区再看，可多次）；` +
        `\n- reply_ping(signal,caption,x?,y?)：用一个轮盘信号回复用户（屏幕会播放该信号的动画+音效，并带上你的短标签）。表态用这个，别只用文字说"收到"。`
      : `\n（本次没有截图，是纯文字问答，可能附带用户贴的图片。）`) +
    `\n- delegate_search(query)：派「搜索子 agent」联网查资料，返回带来源的要点；` +
    `\n- delegate_review(draft)：派「复核子 agent」检查你的草稿答案（对截图/问题挑错），返回 PASS 或 REVISE 意见；` +
    `\n建议流程：先想清楚用户要什么 → 需要读图细节就 delegate_vision（可分区多次）→ 需要外部事实就 delegate_search → 写答案前把草稿交给 delegate_review 复核一次（题目/报错/计算类必做），被 REVISE 就按意见改后再给最终答案；复核 PASS 就直接输出答案。子 agent 的回报只是素材，最终对用户负责的是你。` +
    `\n【多轮对话】可能附带之前的对话(用户问 / 你答)。把之前的回答当作上下文继续：用户说"这个/它/第二步"时指的就是上文，不要重复已说过的内容，也不要推翻自己说对的结论。` +
    (hasShot
      ? `\n原截图尺寸 ${size.width}x${size.height} 像素（delegate_vision 的 x/y/w/h 以此为准）。`
      : `\n【无截图模式】用户没有提供截图，不要假装看到了图。请直接回答问题；若问题离不开图，就告诉用户需要${(promptPhrase || '').trim() || '按截图快捷键截图'}（或把图片拖进输入框）。`);

  const messages: any[] = [{ role: 'system', content: system }];
  for (const h of Array.isArray(history) ? history : []) {
    if (h.role === 'user') messages.push({ role: 'user', content: h.content });
    else messages.push({ role: 'assistant', content: h.content });
  }
  const attached = (extraImages ?? []).filter((u) => typeof u === 'string' && /^data:image\//i.test(u));
  const userText =
    ((question || '').trim() || (hasShot ? '请分析这张截图，判断我想做什么，并直接帮我办好。' : '')) +
    (attached.length ? `\n（用户另外附了 ${attached.length} 张图片，请一并查看。）` : '');
  if (hasShot || attached.length) {
    const userContent: any[] = [{ type: 'text', text: userText }];
    if (hasShot && png) userContent.push({ type: 'image_url', image_url: { url: 'data:image/png;base64,' + png.toString('base64') } });
    for (const u of attached) userContent.push({ type: 'image_url', image_url: { url: u } });
    messages.push({ role: 'user', content: userContent });
  } else {
    messages.push({ role: 'user', content: userText });
  }

  // 无截图时去掉 delegate_vision / reply_ping（没有原图可看、也没法反 ping）
  const tools = TOOLS.filter((t) => hasShot || !['delegate_vision', 'reply_ping'].includes(t.function.name));

  for (let step = 0; step < MAX_STEPS; step++) {
    let choice: any;
    try {
      choice = await chatCompletion(
        { model: cfg.model, messages, tools, tool_choice: 'auto', stream: false, max_tokens: 128000 },
        cfg,
        streamHooks,
      );
    } catch (e: any) {
      const msg = String(e?.message || e);
      // 模型/网关不支持 tools -> 退化为普通问答
      if (/tool|function|unsupported|not support/i.test(msg)) {
        onStep('该模型不支持工具调用，改为直接作答');
        const r = await chatCompletion({ model: cfg.model, messages, stream: false, max_tokens: 128000 }, cfg, streamHooks);
        const c = String(r?.message?.content || '').trim();
        if (c) return c;
        if (png) return askImage(png, cfg, question);
        throw e;
      }
      throw e;
    }

    const message = choice?.message || {};
    // 推理模型的思考过程: 有些网关放 reasoning_content, 有些放 reasoning
    const reasoning = String(message.reasoning_content ?? message.reasoning ?? '').trim();
    if (reasoning && onThink) onThink(reasoning);
    const toolCalls = message.tool_calls;

    if (Array.isArray(toolCalls) && toolCalls.length > 0) {
      messages.push({ role: 'assistant', content: message.content || '', tool_calls: toolCalls });
      for (const call of toolCalls) {
        const name = call?.function?.name;
        let args: any = {};
        try {
          args = JSON.parse(call?.function?.arguments || '{}');
        } catch {
          args = {};
        }
        if (name === 'delegate_vision') {
          if (!png) {
            messages.push({ role: 'tool', tool_call_id: call.id, content: '本次对话没有截图，无法派看图子 agent。请直接作答或用 delegate_search。' });
            continue;
          }
          const task = String(args.task || '').slice(0, 400);
          const regionInfo =
            args.x != null && args.y != null && args.w && args.h ? ` 区域(${args.x},${args.y},${args.w},${args.h})` : '';
          onStep(`看图子 agent：${task.slice(0, 28)}${regionInfo}`);
          try {
            const out = await visionAgent(cfg, png, task, args);
            messages.push({ role: 'tool', tool_call_id: call.id, content: out });
          } catch (e: any) {
            messages.push({ role: 'tool', tool_call_id: call.id, content: '看图子 agent 出错：' + (e?.message || e) });
          }
        } else if (name === 'delegate_search') {
          const query = String(args.query || '').slice(0, 200);
          onStep(`搜索子 agent：${query}`);
          try {
            const out = await searchAgent(cfg, query);
            messages.push({ role: 'tool', tool_call_id: call.id, content: out });
          } catch (e: any) {
            messages.push({ role: 'tool', tool_call_id: call.id, content: '搜索子 agent 出错：' + (e?.message || e) });
          }
        } else if (name === 'delegate_review') {
          const draft = String(args.draft || '').slice(0, 12000);
          onStep('复核子 agent：检查草稿…');
          try {
            const out = await reviewAgent(cfg, png, question, draft);
            messages.push({ role: 'tool', tool_call_id: call.id, content: out });
          } catch (e: any) {
            messages.push({ role: 'tool', tool_call_id: call.id, content: '复核子 agent 出错：' + (e?.message || e) });
          }
        } else if (name === 'reply_ping') {
          const raw = String(args.signal ?? '').trim().toLowerCase();
          const id = SIGNAL_ALIAS[raw] || raw;
          const signal = PING_IDS.includes(id) ? id : 'generic';
          const caption = String(args.caption ?? '').slice(0, 20);
          const rx = args.x == null ? undefined : Math.round(Number(args.x));
          const ry = args.y == null ? undefined : Math.round(Number(args.y));
          replies?.push({ signal, caption: caption || 'AI', x: rx, y: ry });
          onStep(`反 ping：${signal}${caption ? '（' + caption + '）' : ''}`);
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: `已发送信号 ${signal}${caption ? '，标签：' + caption : ''}。用户屏幕上会看到它的动画和音效。`,
          });
        } else {
          messages.push({ role: 'tool', tool_call_id: call.id, content: '未知工具：' + name });
        }
      }
      continue;
    }

    const content = String(message.content || '').trim();
    if (content) return content;
    // 既没工具调用也没内容 -> 继续下一轮（可能只是空响应）
  }

  // 步数用尽：不加工具，强制给最终答案
  onStep('整理最终结果…');
  try {
    const finalChoice = await chatCompletion(
      {
        model: cfg.model,
        messages: [...messages, { role: 'user', content: '请基于以上已经掌握的信息，直接给出最终结果，不要再调用工具。' }],
        stream: false,
        max_tokens: 128000,
      },
      cfg,
      streamHooks,
    );
    const c = String(finalChoice?.message?.content || '').trim();
    const fr = String(finalChoice?.message?.reasoning_content ?? finalChoice?.message?.reasoning ?? '').trim();
    if (fr && onThink) onThink(fr);
    if (c) return c;
  } catch {
    /* ignore */
  }
  throw new Error('推理步骤过多仍未得出结论，请把截图截得小一点或更清楚再试');
}
