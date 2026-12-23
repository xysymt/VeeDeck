import { FALLBACK_TEXTURE, iconSrc, type PingDef } from '../../shared/pings';

export const MAX_PINGS = 60;

export interface PingFxOptions {
  sizePx: number;
  durationS: number;
  /** 可选小标签(反 ping 时显示 AI/短说明), 像游戏里 ping 带玩家名 */
  tag?: string;
}

function img(name: string, cls = ''): HTMLImageElement {
  const el = document.createElement('img');
  if (cls) el.className = cls;
  el.src = iconSrc(name);
  el.onerror = () => {
    el.onerror = null;
    el.src = iconSrc(FALLBACK_TEXTURE);
  };
  return el;
}

const div = (cls: string): HTMLDivElement => {
  const d = document.createElement('div');
  d.className = cls;
  return d;
};

/** 在 (x, y) 播一个标记动画, 结束后移除；每个信号都带文字气泡（信号名 + 可选 · tag） */
export function spawnPing(layer: HTMLElement, def: PingDef, x: number, y: number, opts: PingFxOptions): void {
  const root = div('ping');
  root.style.left = `${x}px`;
  root.style.top = `${y}px`;
  root.style.setProperty('--c', def.color);
  root.style.setProperty('--size', `${opts.sizePx}px`);
  root.style.setProperty('--dur', `${opts.durationS}s`);
  root.append(div('ground'), div('ring'), div('ring r2'), div('ring r3'));

  const art = div('art');
  const arts = def.art && def.art.length ? def.art : [FALLBACK_TEXTURE];
  if (arts.length === 2) {
    const clash = div('clash');
    clash.append(img(arts[0], 'a1'), img(arts[1], 'a2'));
    art.append(clash, div('flash'));
  } else {
    const pop = div('pop');
    pop.append(img(arts[0]));
    art.append(pop);
  }
  root.append(art);

  // 文字气泡：信号名 +（有 tag 时）「 · tag」；反 ping 时即「信号名 · AI 短标签」
  const bubble = opts.tag ? `${def.name} · ${opts.tag}` : def.name;
  if (bubble) {
    const tag = div('tag');
    tag.textContent = bubble;
    root.append(tag);
  }

  while (layer.childElementCount >= MAX_PINGS) layer.firstElementChild?.remove();
  layer.append(root);
  setTimeout(() => root.remove(), opts.durationS * 1000 + 150);
}
