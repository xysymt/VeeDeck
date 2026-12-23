/**
 * 把模型输出的 Markdown + LaTeX 渲染成 HTML（主进程内用 katex/marked 生成，渲染进程只负责显示）。
 * 先抽出公式（$...$ / $$...$$ / \(...\) / \[...\]）占位，再跑 Markdown，最后填回 KaTeX HTML。
 */
import { marked } from 'marked';
import katex from 'katex';

const PLACEHOLDER = (i: number) => `@@PWMATH${i}@@`;

function looksLikeMath(inner: string): boolean {
  if (!inner || inner.length > 400) return false;
  if (/[\u4e00-\u9fff]/.test(inner)) return false; // 含中文的多半是 "$5 到 $10" 这类文本
  return true;
}

export function renderRich(text: string): string {
  const maths: string[] = [];
  const stash = (tex: string, display: boolean): string => {
    let html: string;
    try {
      html = katex.renderToString(tex, {
        displayMode: display,
        throwOnError: false,
        strict: 'ignore',
        output: 'html',
      });
    } catch {
      html = ''; // 解析失败就当纯文本保留
    }
    if (!html) return '';
    maths.push(html);
    return PLACEHOLDER(maths.length - 1);
  };

  let s = String(text || '');

  // 段间公式：$$...$$ 与 \[...\]
  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, g) => stash(String(g).trim(), true));
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_, g) => stash(String(g).trim(), true));

  // 行内公式：$...$ 与 \(...\)
  s = s.replace(/(^|[^\\$])\$([^\n$]+?)\$/g, (m, pre: string, g: string) => {
    const inner = String(g).trim();
    if (!looksLikeMath(inner)) return m;
    return pre + stash(inner, false);
  });
  s = s.replace(/\\\(([\s\S]+?)\\\)/g, (_, g) => stash(String(g).trim(), false));

  // 防止模型原样输出 HTML 标签（只转义 <，& 和 > 保留给 Markdown）
  s = s.replace(/</g, '&lt;');

  let html = marked.parse(s, { gfm: true, breaks: true, async: false }) as string;
  html = html.replace(/@@PWMATH(\d+)@@/g, (_, i) => maths[Number(i)] ?? '');
  return html;
}
