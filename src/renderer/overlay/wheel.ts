import { WHEEL, pickSlice } from '../../shared/wheelGeometry';
import { WHEEL_SLOTS } from '../../shared/pings';

const NS = 'http://www.w3.org/2000/svg';

function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  parent: Element,
): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag) as SVGElementTagNameMap[K];
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent.append(e);
  return e;
}

const polar = (r: number, deg: number): [number, number] => [
  r * Math.cos((deg * Math.PI) / 180),
  r * Math.sin((deg * Math.PI) / 180),
];

function sector(r0: number, r1: number, a0: number, a1: number): string {
  const [x0, y0] = polar(r0, a0);
  const [x1, y1] = polar(r1, a0);
  const [x2, y2] = polar(r1, a1);
  const [x3, y3] = polar(r0, a1);
  return `M${x0},${y0} L${x1},${y1} A${r1},${r1} 0 0 1 ${x2},${y2} L${x3},${y3} A${r0},${r0} 0 0 0 ${x0},${y0}Z`;
}

export interface WheelItem {
  key: string;
  icon: string;
  /** 主模式图标下方的小字标签（动作槽显示功能名；信号槽可空） */
  label?: string;
}

/** 文字宽度（单位 = 一个汉字宽；ASCII 约 0.56） */
const charUnit = (ch: string): number => (ch.charCodeAt(0) > 0xff ? 1 : 0.56);

/** 贪心按宽换行；在英文单词中间断开时尽量回退到单词起点 */
function wrapUnits(chars: string[], perLine: number, maxLines: number): { lines: string[]; truncated: boolean } {
  const lines: string[] = [];
  let i = 0;
  let truncated = false;
  while (i < chars.length) {
    if (lines.length === maxLines) {
      truncated = true;
      break;
    }
    let w = 0;
    let j = i;
    while (j < chars.length) {
      const u = charUnit(chars[j]);
      if (j > i && w + u > perLine + 1e-6) break;
      w += u;
      j++;
    }
    if (j < chars.length && /[A-Za-z0-9]/.test(chars[j]) && /[A-Za-z0-9]/.test(chars[j - 1])) {
      let k = j - 1;
      while (k > i && /[A-Za-z0-9]/.test(chars[k - 1])) k--;
      if (k > i) j = k;
    }
    const line = chars.slice(i, j).join('').trim();
    if (line) lines.push(line);
    i = j;
  }
  return { lines, truncated };
}

/** 扇区文字换行：≤7 项允许两行（每行约 3.4 字宽）；8 项单行（约 6.3 字宽）；超长截断加 … */
function sliceLines(text: string, singleLine: boolean): string[] {
  const raw = Array.from(String(text ?? '').trim());
  if (!raw.length) return [];
  const maxLines = singleLine ? 1 : 2;
  const perLine = singleLine ? 6.3 : 3.4;
  const first = wrapUnits(raw, perLine, maxLines);
  if (!first.truncated) return first.lines;
  // 超长：预留省略号宽度后按总宽截取；若截在英文单词中间则整词回退
  const budget = perLine * maxLines - 1;
  let w = 0;
  const kept: string[] = [];
  for (const ch of raw) {
    const u = charUnit(ch);
    if (w + u > budget + 1e-6) break;
    kept.push(ch);
    w += u;
  }
  const cutIdx = kept.length;
  if (cutIdx < raw.length && cutIdx > 0 && /[A-Za-z0-9]/.test(raw[cutIdx]) && /[A-Za-z0-9]/.test(raw[cutIdx - 1])) {
    while (kept.length > 0 && /[A-Za-z0-9]/.test(kept[kept.length - 1])) kept.pop();
  }
  while (kept.length && /\s/.test(kept[kept.length - 1])) kept.pop();
  const res = wrapUnits(kept, perLine, maxLines);
  if (!res.lines.length) return ['…'];
  res.lines[res.lines.length - 1] += '…';
  return res.lines;
}

export class Wheel {
  private readonly wedges: SVGPathElement[] = [];
  private readonly icons: SVGImageElement[] = [];
  private readonly labels: SVGTextElement[] = [];
  /** 主模式动作功能名（图标下方小字） */
  private readonly itemLabels: SVGTextElement[] = [];
  private readonly labelX: number[] = [];
  private centerTxt!: SVGTextElement;
  private hot = -1;
  private ox = 0;
  private oy = 0;
  private opened = false;

  constructor(
    private readonly svg: SVGSVGElement,
    private readonly centerLabel: string,
    private readonly centerIcon: string,
    private readonly onHover: (slice: number) => void,
    /** 轮盘缩放（wheelSizePx/576）：死区半径随缩放，保证热点与扇区一致 */
    private readonly getScale: () => number = () => 1,
  ) {
    this.build();
  }

  setItems(items: readonly WheelItem[]): void {
    this.icons.forEach((icon, i) => {
      const item = items[i];
      if (item) icon.setAttribute('href', item.icon);
      else icon.removeAttribute('href');
      const lab = this.itemLabels[i];
      if (lab) lab.textContent = String(item?.label ?? '');
    });
  }

  /** 当前高亮扇区（-1 = 无） */
  get hotIndex(): number {
    return this.hot;
  }

  /** 二级小轮盘：labels=null 回主模式（图标）；数组时第 i 项显示文字标签（无图标） */
  setLabels(labels: readonly (string | null)[] | null): void {
    const sub = Array.isArray(labels);
    this.svg.classList.toggle('submenu', sub);
    const singleLine = sub && labels!.length >= 8;
    this.labels.forEach((txt, i) => {
      txt.textContent = '';
      const raw = sub ? labels![i] : null;
      const lines = raw != null ? sliceLines(raw, singleLine) : [];
      lines.forEach((ln, li) => {
        const ts = document.createElementNS(NS, 'tspan');
        // 每行都要写绝对 x（与扇区中心一致）才能各自居中；只写 dy 会沿用文本起点
        ts.setAttribute('x', String(this.labelX[i] ?? 0));
        ts.setAttribute('dy', li === 0 ? (lines.length > 1 ? '-0.4em' : '0.32em') : '1.15em');
        ts.textContent = ln;
        txt.append(ts);
      });
    });
    if (!sub) this.centerTxt.textContent = this.centerLabel;
  }

  /** 子模式中心标题（动作名） */
  setCenterTitle(title: string): void {
    this.centerTxt.textContent = String(title ?? '');
  }

  get isOpen(): boolean {
    return this.opened;
  }

  /** 最近一次 open 的屏幕坐标（页码标签定位用） */
  get originX(): number {
    return this.ox;
  }
  get originY(): number {
    return this.oy;
  }

  open(x: number, y: number): void {
    this.ox = x;
    this.oy = y;
    this.svg.style.left = `${x}px`;
    this.svg.style.top = `${y}px`;
    this.setHot(-1);
    this.opened = true;
    this.svg.classList.add('open');
  }

  move(x: number, y: number): void {
    if (!this.opened) return;
    const k = Math.max(0.2, Number(this.getScale()) || 1);
    this.setHot(pickSlice(x - this.ox, y - this.oy, WHEEL.innerR * k));
  }

  close(): void {
    if (this.opened) {
      this.opened = false;
      this.svg.classList.remove('open');
      this.setHot(-1);
    }
  }

  private setHot(i: number): void {
    if (i === this.hot) return;
    if (this.hot >= 0) {
      this.wedges[this.hot].setAttribute('fill-opacity', '0');
      this.icons[this.hot].classList.remove('hot');
      this.labels[this.hot]?.classList.remove('hot');
      this.itemLabels[this.hot]?.classList.remove('hot');
    }
    this.hot = i;
    if (i >= 0) {
      this.wedges[i].setAttribute('fill-opacity', '0.55');
      this.icons[i].classList.add('hot');
      this.labels[i]?.classList.add('hot');
      this.itemLabels[i]?.classList.add('hot');
      if (this.opened) this.onHover(i);
    }
  }

  private build(): void {
    const { innerR, outerR, extR, iconR, iconSize } = WHEEL;
    const svg = this.svg;
    const id = `pw-${svg.id}`;
    el('defs', {}, svg).innerHTML = `
      <radialGradient id="${id}-ext" cx="0" cy="0" r="${extR}" gradientUnits="userSpaceOnUse">
        <stop offset="${outerR / extR}" stop-color="#5c6066" stop-opacity=".32"/><stop offset="1" stop-color="#5c6066" stop-opacity="0"/></radialGradient>
      <radialGradient id="${id}-ring" cx="0" cy="0" r="${outerR}" gradientUnits="userSpaceOnUse">
        <stop offset="${innerR / outerR}" stop-color="#23262a"/><stop offset="1" stop-color="#40444a"/></radialGradient>
      <radialGradient id="${id}-hot" cx="0" cy="0" r="${extR}" gradientUnits="userSpaceOnUse">
        <stop offset="${innerR / extR}" stop-color="#6f757c"/><stop offset="${outerR / extR}" stop-color="#828a92"/>
        <stop offset="1" stop-color="#828a92" stop-opacity="0"/></radialGradient>
      <radialGradient id="${id}-core" cx="0" cy="-10" r="${innerR}" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#3a4046"/><stop offset="1" stop-color="#191d22"/></radialGradient>`;

    const slots = [...Array(WHEEL_SLOTS).keys()];
    slots.forEach((i) => {
      const mid = -90 + i * 45;
      if (i % 2 === 0)
        el('path', { d: sector(outerR, extR, mid - 22.5, mid + 22.5), fill: `url(#${id}-ext)` }, svg);
    });
    el('circle', {
      r: (innerR + outerR) / 2,
      fill: 'none',
      stroke: `url(#${id}-ring)`,
      'stroke-width': outerR - innerR,
      opacity: 0.92,
    }, svg);
    slots.forEach((i) => {
      const mid = -90 + i * 45;
      const reach = i % 2 === 0 ? extR : outerR;
      this.wedges.push(
        el('path', {
          d: sector(innerR, reach, mid - 22.5, mid + 22.5),
          fill: `url(#${id}-hot)`,
          'fill-opacity': 0,
          class: 'wedge',
        }, svg),
      );
      const [x0, y0] = polar(innerR, mid - 22.5);
      const [x1, y1] = polar(outerR, mid - 22.5);
      el('line', { x1: x0, y1: y0, x2: x1, y2: y1, stroke: '#a08a5c', 'stroke-opacity': 0.45, 'stroke-width': 1.2 }, svg);
    });
    slots.forEach((i) => {
      const [ix, iy] = polar(iconR, -90 + i * 45);
      this.icons.push(
        el('image', {
          x: ix - iconSize / 2,
          y: iy - iconSize / 2,
          width: iconSize,
          height: iconSize,
          class: 'icon',
        }, svg),
      );
      // 子模式扇区文字（主模式隐藏）
      this.labels.push(
        el('text', { x: ix, y: iy, 'text-anchor': 'middle', class: 'sliceTxt' }, svg),
      );
      // 主模式动作功能名（图标下方小字；信号槽为空）
      this.itemLabels.push(
        el('text', { x: ix, y: iy + iconSize / 2 + 12, 'text-anchor': 'middle', class: 'itemTxt' }, svg),
      );
      this.labelX.push(ix);
    });

    el('circle', { r: innerR + 4, fill: 'none', stroke: '#1a1a1a', 'stroke-width': 6, opacity: 0.6 }, svg);
    el('circle', { r: innerR, fill: `url(#${id}-core)`, stroke: '#c8aa6e', 'stroke-width': 3 }, svg);
    el('circle', { r: innerR - 7, fill: 'none', stroke: '#8a7448', 'stroke-width': 1, opacity: 0.6 }, svg);
    el('image', { href: this.centerIcon, x: -20, y: -58, width: 40, height: 40, class: 'hub' }, svg);
    this.centerTxt = el('text', { x: 0, y: 6, 'text-anchor': 'middle', class: 'centerTxt' }, svg);
    this.centerTxt.textContent = this.centerLabel;
    el('text', { x: 6, y: 50, 'text-anchor': 'middle', class: 'backTxt' }, svg).textContent = 'BACK';
    el('text', { x: 0, y: 34, 'text-anchor': 'middle', class: 'subHint' }, svg).textContent = '左键确认 · 右键取消';
    const mouse = el('g', { opacity: 0.55, transform: 'translate(-26,40)', class: 'mouse' }, svg);
    el('rect', { x: 0, y: 0, width: 11, height: 16, rx: 5.5, fill: 'none', stroke: '#6c7a7c', 'stroke-width': 1.3 }, mouse);
    el('path', { d: 'M5.5,0 V7 H11 V5.5 A5.5,5.5 0 0 0 5.5,0Z', fill: '#6c7a7c' }, mouse);
  }
}
