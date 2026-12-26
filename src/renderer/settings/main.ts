import {
  ALL_PINGS,
  DEFAULT_WHEEL,
  DEFAULT_WHEEL_2,
  WHEEL_PAGES,
  WHEEL_SLOTS,
  iconSrc,
  type CustomPing,
  type PingId,
} from '../../shared/pings';
import {
  ACTIONS,
  actionById,
  actionOfSlot,
  actionSlot,
} from '../../shared/actions';
import {
  ACCENTS,
  applyTheme,
  cachedTheme,
  normalizeAccent,
  normalizeMode,
  resolveDark,
  type AccentId,
  type ThemeMode,
  type ThemeState,
} from '../theme';

// 首次绘制前先套用上次主题缓存，避免启动闪白/闪黑（随后 init() 用 settings/meta 校准）
applyTheme(cachedTheme());
// 界面语言（i18n）
import { setLang, installI18n } from './i18n';

declare global {
  interface Window {
    pwSettings: {
      get: () => Promise<Settings>;
      save: (s: Settings) => Promise<Settings>;
      reset: () => Promise<Settings>;
      /** 让内嵌的截图助手页面刷新为当前会话（主进程未实现时忽略） */
      browseAsk?: () => Promise<boolean>;
      /** 应用元信息: 版本号 + 当前实际生效的唤出快捷键展示串 + 已解析主题（主进程未实现时忽略） */
      meta?: () => Promise<AppMeta | null>;
      /** 自定义信号列表（主进程未实现时忽略） */
      listCustomPings?: () => Promise<CustomPing[]>;
      /** 保存自定义信号；返回归一化后的 custom + 清理引用后的 settings */
      saveCustomPings?: (list: CustomPing[]) => Promise<{ custom: CustomPing[]; settings: Settings }>;
      /** 主题变化广播（主进程未实现时忽略） */
      onTheme?: (cb: (t: ThemeState) => void) => void;
      /** 表情列表（主进程未实现时忽略） */
      listEmotes?: () => Promise<EmoteDef[] | null>;
      /** 保存表情，返回归一化后的 { emotes } */
      saveEmotes?: (list: EmoteDef[]) => Promise<{ emotes: EmoteDef[] } | null>;
      /** 检查更新：查 GitHub Releases 最新版（主进程未实现时忽略） */
      checkUpdate?: () => Promise<UpdateInfo | null>;
      /** 用系统浏览器打开 GitHub 链接（主进程只放行 https://github.com/） */
      openExternal?: (url: string) => Promise<boolean>;
      /** 导出 / 导入设置（主进程弹文件对话框） */
      exportSettings?: () => Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }>;
      importSettings?: () => Promise<{ ok: boolean; canceled?: boolean; settings?: Settings; customPings?: CustomPing[]; error?: string }>;
      /** 配置写入失败通知 */
      onSaveFailed?: (cb: (msg: string) => void) => void;
    };
  }
}

/** app:checkUpdate 的返回结构 */
interface UpdateInfo {
  ok: boolean;
  current: string;
  latest?: string;
  hasUpdate?: boolean;
  name?: string;
  url?: string;
  error?: string;
}

/** app:meta 的返回结构（字段由主进程 trigger.ts 生成，渲染层只取现成字符串，不自己拼键名） */
interface TriggerInfo {
  kind: 'key' | 'mouse';
  effectiveKey: string;
  holdPhrase: string;
  menuLine: string;
  shotPhrase: string;
  inputHint: string;
  fallback: boolean;
}
interface AppMeta {
  version: string;
  trigger: TriggerInfo;
  /** 已解析主题：main 解析 mode → dark（旧主进程无此字段时兜底 light+blue） */
  theme?: ThemeState;
}

export interface QuickKey {
  ping: PingId;
  key: string;
}

/** 表情定义（userData/emotes.json；主进程归一化）+ 设置页草稿状态 */
export interface EmoteDef {
  id: string;
  name: string;
  icon: string;
  sound?: string;
  durationMs: number;
}

interface Settings {
  /** 两页轮盘：wheelPages[0] 常用 / wheelPages[1] 战术 */
  wheelPages: PingId[][];
  center: PingId;
  sound: boolean;
  tick: boolean;
  pingSizePx: number;
  pingDurationS: number;
  triggerKey: string;
  volume: number;
  pauseFullscreen: boolean;
  autoLaunch: boolean;
  swallowTrigger: boolean;
  quickKeys: QuickKey[];
  repeatKey: string;
  deadZoneCenter: boolean;
  onboarded: boolean;
  /** 主题模式 / 主题色（旧主进程无此字段时兜底 'light' / 'blue'） */
  themeMode: ThemeMode;
  accentColor: string;
  /** 快捷语（快捷语动作的选项，最多 8 条，每条 1~40 字） */
  quickPhrases: string[];
  /** 轮盘整体尺寸 px（300~900，默认 576） */
  wheelSizePx: number;
  /** 打开转盘时默认页：first 第1页 / second 第2页 / last 上次停留页 */
  wheelOpenPage: WheelOpenPage;
  /** 界面语言（zh / en，默认 zh） */
  lang?: 'zh' | 'en';
}
type WheelOpenPage = 'first' | 'second' | 'last';
const OPEN_PAGE_DEFAULT: WheelOpenPage = 'first';
function normalizeOpenPage(v: unknown): WheelOpenPage {
  return v === 'first' || v === 'second' || v === 'last' ? v : OPEN_PAGE_DEFAULT;
}

const DIRS = ['上', '右上', '右', '右下', '下', '左下', '左', '左上'];
const PAGE_NAMES = ['第 1 页 · 常用', '第 2 页 · 工具'];
const MAX_ICON_LEN = 900000;
const MAX_SOUND_LEN = 3000000;
const MAX_QUICK_KEYS = 12;
const HOTKEY_DEFAULT = 'Alt+V';
const REPEAT_DEFAULT = 'Ctrl+Alt+R';
const PHRASE_DEFAULT = ['GG', '小心 gank', '打野在哪', '集合打团', '我去做视野', '谢谢'];
const MAX_PHRASES = 8;
const MAX_PHRASE_LEN = 40;
const WHEEL_SIZE_DEFAULT = 576;
const WHEEL_SIZE_MIN = 300;
const WHEEL_SIZE_MAX = 900;
const MAX_EMOTES = 8;
const MAX_EMOTE_ICON = 600000;
const MAX_EMOTE_SOUND = 600000;
const EMOTE_DUR_MIN = 0.8;
const EMOTE_DUR_MAX = 5;
const EMOTE_DUR_DEFAULT = 1.8;

let settings: Settings;
let customPings: CustomPing[] = [];
let currentPage = 0;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/** 内置 + 自定义信号（槽位下拉/中心/快捷发信号共用） */
interface Chip {
  id: PingId;
  name: string;
  color: string;
  icon: string;
  sound: string;
  custom?: boolean;
}
function chips(): Chip[] {
  const builtin: Chip[] = ALL_PINGS.map((p) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    icon: p.icon,
    sound: p.sound,
  }));
  const mine: Chip[] = customPings.map((c) => ({
    id: c.id,
    name: c.name,
    color: c.color || '#2e8bff',
    icon: c.icon,
    sound: c.sound || '',
    custom: true,
  }));
  return [...builtin, ...mine];
}

function esc(s: string): string {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] || ch));
}

function optionsHtml(selected: PingId): string {
  return chips()
    .map((p) => {
      const id = esc(p.id);
      const label = `${esc(p.name)}${p.custom ? '（自定义）' : ''}`;
      return `<option value="${id}"${p.id === selected ? ' selected' : ''}>${label}</option>`;
    })
    .join('');
}

/** 槽位下拉：信号（内置+自定义）+ 动作（`act:<id>`，14 个）两组 optgroup */
function slotOptionsHtml(selected: PingId): string {
  const sig = chips()
    .map((p) => {
      const id = esc(p.id);
      const label = `${esc(p.name)}${p.custom ? '（自定义）' : ''}`;
      return `<option value="${id}"${p.id === selected ? ' selected' : ''}>${label}</option>`;
    })
    .join('');
  const acts = ACTIONS.map((a) => {
    const id = actionSlot(a.id);
    return `<option value="${esc(id)}"${id === selected ? ' selected' : ''}>${esc(a.name)}</option>`;
  }).join('');
  return `<optgroup label="信号">${sig}</optgroup><optgroup label="动作">${acts}</optgroup>`;
}

/** 槽位图标：动作取内联 SVG data URL，信号取图标名解析 */
function slotIcon(id: PingId): string {
  const a = actionOfSlot(id);
  if (a) {
    const def = actionById(a);
    return iconSrc(def ? def.icon : 'generic_ping');
  }
  const c = chips().find((x) => x.id === id);
  return iconSrc(c ? c.icon : 'generic_ping');
}

function defaultPage(page: number): PingId[] {
  return [...(page === 0 ? DEFAULT_WHEEL : DEFAULT_WHEEL_2)];
}

/** 当前页的 8 个槽位 id（缺失/长度不对时按默认页兜底） */
function currentIds(): PingId[] {
  const pg = Array.isArray(settings.wheelPages) ? settings.wheelPages[currentPage] : undefined;
  const def = defaultPage(currentPage);
  if (Array.isArray(pg) && pg.length) {
    return Array.from({ length: WHEEL_SLOTS }, (_, i) => (typeof pg[i] === 'string' ? pg[i] : def[i]));
  }
  return def;
}

function setPageIds(ids: PingId[]): void {
  if (!Array.isArray(settings.wheelPages)) settings.wheelPages = [[...DEFAULT_WHEEL], [...DEFAULT_WHEEL_2]];
  while (settings.wheelPages.length < WHEEL_PAGES) settings.wheelPages.push([...DEFAULT_WHEEL_2]);
  settings.wheelPages[currentPage] = ids;
}

// ---------------- 轮盘布局：页签 + 槽位 + 拖拽交换 ----------------
let dragFrom = -1;

function renderSlots(): void {
  const wrap = $('slots');
  wrap.innerHTML = '';
  const ids = currentIds();
  ids.forEach((id, i) => {
    const div = document.createElement('div');
    div.className = 'slot';
    div.dataset.slot = String(i);
    div.innerHTML = `
      <span class="slot-grip" draggable="true" title="拖到另一个槽位交换">⋮⋮</span>
      <span class="dir">${DIRS[i] || ''}</span>
      <img alt="" />
      <select data-slot="${i}">${slotOptionsHtml(id)}</select>`;
    div.querySelector('img')!.src = slotIcon(id);
    if (actionOfSlot(id)) div.classList.add('slot-action');

    const grip = div.querySelector<HTMLElement>('.slot-grip')!;
    grip.addEventListener('dragstart', (e) => {
      dragFrom = i;
      div.classList.add('dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(i));
      }
    });
    grip.addEventListener('dragend', () => {
      dragFrom = -1;
      wrap.querySelectorAll('.slot').forEach((s) => s.classList.remove('dragging', 'dragover'));
    });
    div.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      if (dragFrom >= 0 && dragFrom !== i) div.classList.add('dragover');
    });
    div.addEventListener('dragleave', () => div.classList.remove('dragover'));
    div.addEventListener('drop', (e) => {
      e.preventDefault();
      let from = dragFrom;
      const dt = e.dataTransfer ? e.dataTransfer.getData('text/plain') : '';
      if (from < 0 && dt !== '' && dt != null) from = Number(dt);
      div.classList.remove('dragover');
      if (!Number.isInteger(from) || from < 0 || from === i) return;
      swapPageSlots(from, i);
    });

    wrap.appendChild(div);
  });

  // 中心
  const cs = $<HTMLSelectElement>('center-select');
  cs.innerHTML = optionsHtml(settings.center);
  cs.onchange = () => setCenter(cs.value as PingId);

  wrap.querySelectorAll<HTMLSelectElement>('select[data-slot]').forEach((sel) => {
    sel.addEventListener('change', () => setSlot(Number(sel.dataset.slot), sel.value as PingId));
  });

  // 页签高亮
  document.querySelectorAll<HTMLButtonElement>('#page-tabs .ptab').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.page) === currentPage);
  });
}

function bindPageTabs(): void {
  document.querySelectorAll<HTMLButtonElement>('#page-tabs .ptab').forEach((b) => {
    const p = Number(b.dataset.page) || 0;
    b.textContent = PAGE_NAMES[p] || `第 ${p + 1} 页`;
    b.addEventListener('click', () => {
      if (p === currentPage) return;
      currentPage = p;
      renderSlots();
    });
  });
  // 打开转盘默认页快捷切换
  document.querySelectorAll<HTMLButtonElement>('#open-page-tabs .ptab').forEach((b) => {
    b.addEventListener('click', () => {
      const v = normalizeOpenPage(b.dataset.open);
      if (v === settings.wheelOpenPage) return;
      settings.wheelOpenPage = v;
      renderOpenPage();
      commit();
    });
  });
}

function renderOpenPage(): void {
  const cur = normalizeOpenPage(settings.wheelOpenPage);
  document.querySelectorAll<HTMLButtonElement>('#open-page-tabs .ptab').forEach((b) => {
    b.classList.toggle('active', normalizeOpenPage(b.dataset.open) === cur);
  });
}

/** 把 id 放进当前页第 i 个槽, 若已在当前页别处则交换; 若等于中心则与中心交换 */
function setSlot(i: number, id: PingId): void {
  const ids = currentIds();
  const cur = ids[i];
  if (id === cur) return;
  const j = ids.indexOf(id);
  if (j >= 0) {
    ids[j] = cur; // 页内交换, 保证不重复
  } else if (id === settings.center) {
    settings.center = cur;
  }
  ids[i] = id;
  setPageIds(ids);
  commit();
  renderSlots();
}

function setCenter(id: PingId): void {
  if (actionOfSlot(id)) return; // 中心只能是信号（动作需经扇区二级轮盘）
  if (id === settings.center) return;
  const ids = currentIds();
  const j = ids.indexOf(id);
  if (j >= 0) {
    ids[j] = settings.center; // 与当前页轮盘上已有的交换
    setPageIds(ids);
  }
  settings.center = id;
  commit();
  renderSlots();
}

/** 拖拽交换当前页两个槽位的信号 */
function swapPageSlots(a: number, b: number): void {
  if (a === b || a < 0 || b < 0) return;
  const ids = currentIds();
  if (a >= ids.length || b >= ids.length) return;
  [ids[a], ids[b]] = [ids[b], ids[a]];
  setPageIds(ids);
  commit();
  renderSlots();
}

// ---------------- 保存 ----------------
let saveTimer: any = null;

function snapshotKeyFields(): string {
  return JSON.stringify({
    pages: settings.wheelPages,
    center: settings.center,
    quick: settings.quickKeys,
    repeat: settings.repeatKey,
    themeMode: settings.themeMode,
    accentColor: settings.accentColor,
    phrases: settings.quickPhrases,
    wheelSize: settings.wheelSizePx,
    openPage: settings.wheelOpenPage,
  });
}

/** 采用主进程保存返回的 settings：旧版主进程缺少新字段时保留本地值/兜底默认（不清空快捷语/尺寸） */
function adoptSaved(next: Settings): void {
  const prevPhrases = settings ? settings.quickPhrases : undefined;
  const prevSize = settings ? settings.wheelSizePx : undefined;
  const prevMode = settings ? settings.themeMode : undefined;
  const prevAccent = settings ? settings.accentColor : undefined;
  const prevOpenPage = settings ? settings.wheelOpenPage : undefined;
  const prevLang = settings ? settings.lang : undefined;
  settings = next;
  if (settings.lang !== 'en' && settings.lang !== 'zh') settings.lang = prevLang === 'en' ? 'en' : 'zh';
  if (!['first', 'second', 'last'].includes(settings.wheelOpenPage as string)) {
    settings.wheelOpenPage = normalizeOpenPage(prevOpenPage);
  }
  if (!Array.isArray(settings.quickPhrases)) settings.quickPhrases = Array.isArray(prevPhrases) ? prevPhrases : [...PHRASE_DEFAULT];
  if (!Number.isFinite(Number(settings.wheelSizePx))) settings.wheelSizePx = clampWheelSize(prevSize);
  if (!['light', 'dark', 'system'].includes(settings.themeMode as string)) settings.themeMode = normalizeMode(prevMode);
  if (typeof settings.accentColor !== 'string' || !settings.accentColor) settings.accentColor = normalizeAccent(prevAccent);
}

function commit(): void {
  $('hint').textContent = '已保存';
  triggerInfo = null; // 保存完成前按键名先按刚录的值显示，拿到 meta 后以实际生效键为准
  recShow();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const before = snapshotKeyFields();
    try {
      // 整份 settings 原样回写(截图助手相关的字段由主进程保留)
      const saved = await window.pwSettings.save(settings);
      if (saved && typeof saved === 'object') adoptSaved(saved);
    } catch {
      /* ignore */
    }
    // 主进程可能归一化（去重/丢弃非法键/回退页签）→ 拿回 settings 后重绘相关区域
    const after = snapshotKeyFields();
    recShow();
    renderQuickSelect();
    renderQuickList();
    if (before !== after) renderSlots();
    applyThemeFromSettings(); // 主进程归一化后的 themeMode/accentColor 为准重绘
    renderOpenPage();
    syncWheelSize();
    reconcilePhrases(); // 主进程丢弃空行/超长后同步备忘（不打断正在输入）
    const m = await refreshMeta();
    if (m?.trigger?.fallback) {
      $('hint').textContent = `该键不可用，已回退 ${prettyHotkey(m.trigger.effectiveKey)}`;
    }
  }, 150);
}

// ---------------- 开关 / 音量 ----------------
const TOGGLE_MAP: Array<[string, keyof Settings]> = [
  ['sw-sound', 'sound'],
  ['sw-tick', 'tick'],
  ['sw-pausefs', 'pauseFullscreen'],
  ['sw-autolaunch', 'autoLaunch'],
  ['sw-swallow', 'swallowTrigger'],
  ['sw-deadzone', 'deadZoneCenter'],
];

function syncToggles(): void {
  for (const [id, key] of TOGGLE_MAP) {
    const el = $<HTMLInputElement>(id);
    if (el) el.checked = Boolean(settings[key]);
  }
}

function syncVolume(): void {
  const vol = $<HTMLInputElement>('vol-range');
  const v = Number.isFinite(settings.volume) ? settings.volume : 100;
  vol.value = String(v);
  vol.style.setProperty('--vol', vol.value + '%');
  $('vol-val').textContent = vol.value + '%';
}

function bindToggles(): void {
  syncToggles();
  syncVolume();
  for (const [id, key] of TOGGLE_MAP) {
    const el = $<HTMLInputElement>(id);
    if (!el) continue;
    el.addEventListener('change', () => {
      (settings as unknown as Record<string, unknown>)[key] = el.checked;
      commit();
    });
  }
  // 音量
  const vol = $<HTMLInputElement>('vol-range');
  const volVal = $('vol-val');
  vol.addEventListener('input', () => {
    volVal.textContent = vol.value + '%';
    vol.style.setProperty('--vol', vol.value + '%');
    settings.volume = Number(vol.value) || 0;
    commit();
  });
}

// ---------------- 快捷键录制（唤出 / 重发上一个信号 / 快捷发信号） ----------------
type RecKind = 'trigger' | 'repeat' | 'quick';
let recKind: RecKind | null = null;
let quickDraftKey = '';
let btnHotkey: HTMLButtonElement | null = null;
let btnRepeat: HTMLButtonElement | null = null;
let btnQuickRec: HTMLButtonElement | null = null;

/** 最近一次 app:meta 的 trigger；null = 待刷新（保存后重新取） */
let triggerInfo: TriggerInfo | null = null;

/** 展示用键名：单字母大写；Meta→Win；Mouse4/5→鼠标侧键 4/5（与托盘/主进程措辞一致） */
function prettyHotkey(s: string, fallback: string = HOTKEY_DEFAULT): string {
  return String(s || fallback)
    .split('+')
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => (t.length === 1 ? t.toUpperCase() : t))
    .map((t) => {
      if (t === 'Meta') return 'Win';
      const m = /^mouse([45])$/i.exec(t);
      return m ? `鼠标侧键 ${m[1]}` : t;
    })
    .join(' + ');
}

/** 刷新三个快捷键按钮的显示（录制中显示占位文案） */
function recShow(): void {
  if (btnHotkey) {
    const key = triggerInfo ? triggerInfo.effectiveKey : settings.triggerKey || HOTKEY_DEFAULT;
    btnHotkey.textContent = recKind === 'trigger' ? '请按下新快捷键…' : prettyHotkey(key);
    btnHotkey.classList.toggle('listening', recKind === 'trigger');
  }
  if (btnRepeat) {
    btnRepeat.textContent =
      recKind === 'repeat' ? '请按下新快捷键…' : prettyHotkey(settings.repeatKey || REPEAT_DEFAULT, REPEAT_DEFAULT);
    btnRepeat.classList.toggle('listening', recKind === 'repeat');
  }
  if (btnQuickRec) {
    btnQuickRec.textContent =
      recKind === 'quick' ? '请按下快捷键…' : quickDraftKey ? prettyHotkey(quickDraftKey) : '录制快捷键';
    btnQuickRec.classList.toggle('listening', recKind === 'quick');
  }
}

function pickRecKey(key: string): void {
  const k = recKind;
  recKind = null;
  if (k === 'trigger') {
    settings.triggerKey = key;
    commit();
  } else if (k === 'repeat') {
    settings.repeatKey = key;
    commit();
  } else if (k === 'quick') {
    quickDraftKey = key;
  }
  recShow();
}

/** 浏览器 e.code → 存储用 token (KeyV→V, Digit1→1, F8→F8, ArrowUp→Up ...) */
function codeToToken(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  const map: Record<string, string> = {
    Space: 'Space', Enter: 'Enter', Escape: 'Escape', Tab: 'Tab', Backspace: 'Backspace',
    ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
    Delete: 'Delete', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
    Semicolon: ';', Equal: '=', Comma: ',', Minus: '-', Period: '.', Slash: '/', Backquote: '`',
    BracketLeft: '[', Backslash: '\\', BracketRight: ']', Quote: "'",
  };
  return map[code] || null;
}

function bindRecorders(): void {
  btnHotkey = $<HTMLButtonElement>('btn-hotkey');
  btnRepeat = $<HTMLButtonElement>('btn-repeatkey');
  btnQuickRec = $<HTMLButtonElement>('btn-quick-record');

  const bindBtn = (btn: HTMLButtonElement, kind: RecKind): void => {
    btn.addEventListener('click', () => {
      recKind = recKind === kind ? null : kind;
      recShow();
    });
    // 录制: 鼠标侧键也能录 (DOM: button 3 = 后退键 -> Mouse4, 4 = 前进键 -> Mouse5)
    btn.addEventListener(
      'mousedown',
      (e) => {
        if (recKind !== kind) return;
        if (e.button !== 3 && e.button !== 4) return;
        e.preventDefault();
        e.stopPropagation();
        pickRecKey('Mouse' + (e.button + 1));
      },
      true,
    );
  };
  bindBtn(btnHotkey, 'trigger');
  bindBtn(btnRepeat, 'repeat');
  bindBtn(btnQuickRec, 'quick');

  $('btn-hotkey-reset').addEventListener('click', () => {
    if (recKind === 'trigger') recKind = null;
    settings.triggerKey = HOTKEY_DEFAULT;
    recShow();
    commit();
  });
  $('btn-repeatkey-reset').addEventListener('click', () => {
    if (recKind === 'repeat') recKind = null;
    settings.repeatKey = REPEAT_DEFAULT;
    recShow();
    commit();
  });

  // 录制: 按下任意组合键; 只按修饰键时继续等待; Esc(无修饰)取消
  window.addEventListener(
    'keydown',
    (e) => {
      if (!recKind) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        recKind = null;
        recShow();
        return;
      }
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
      const tok = codeToToken(e.code);
      if (!tok) return;
      const mods: string[] = [];
      if (e.ctrlKey) mods.push('Ctrl');
      if (e.altKey) mods.push('Alt');
      if (e.shiftKey) mods.push('Shift');
      if (e.metaKey) mods.push('Meta');
      pickRecKey([...mods, tok].join('+'));
    },
    true,
  );
  recShow();
}

// ---------------- 快捷发信号列表 ----------------
function renderQuickSelect(): void {
  const sel = $<HTMLSelectElement>('quick-ping-select');
  const prev = sel.value;
  const pick = chips().some((c) => c.id === prev) ? prev : settings.center;
  sel.innerHTML = optionsHtml(pick as PingId);
}

function renderQuickList(): void {
  const wrap = $('quick-list');
  wrap.innerHTML = '';
  const list = Array.isArray(settings.quickKeys) ? settings.quickKeys : [];
  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'qk-empty';
    empty.textContent = '还没有快捷发信号';
    wrap.appendChild(empty);
    return;
  }
  list.forEach((q, i) => {
    const c = chips().find((x) => x.id === q.ping);
    const row = document.createElement('div');
    row.className = 'qk-item';
    row.dataset.key = q.key;
    row.innerHTML = `<img class="qk-ico" alt="" /><span class="qk-name"></span><span class="keycap qk-key"></span><button class="ghost qk-del" type="button">删除</button>`;
    const img = row.querySelector<HTMLImageElement>('.qk-ico')!;
    img.src = c ? iconSrc(c.icon) : iconSrc('generic_ping');
    row.querySelector('.qk-name')!.textContent = c ? c.name : String(q.ping);
    row.querySelector('.qk-key')!.textContent = prettyHotkey(q.key);
    row.querySelector('.qk-del')!.addEventListener('click', () => {
      settings.quickKeys = (settings.quickKeys || []).filter((_, j) => j !== i);
      renderQuickList();
      commit();
    });
    wrap.appendChild(row);
  });
}

function bindQuickForm(): void {
  $('btn-quick-add').addEventListener('click', () => addQuickKey());
}

function addQuickKey(): void {
  const key = quickDraftKey.trim();
  if (!key) {
    $('hint').textContent = '请先录制快捷键';
    return;
  }
  const sel = $<HTMLSelectElement>('quick-ping-select');
  const ping = sel.value;
  if (!ping) {
    $('hint').textContent = '请选择信号';
    return;
  }
  if ((settings.quickKeys || []).length >= MAX_QUICK_KEYS) {
    $('hint').textContent = `最多 ${MAX_QUICK_KEYS} 条快捷信号`;
    return;
  }
  settings.quickKeys = [...(settings.quickKeys || []), { ping: ping as PingId, key }];
  quickDraftKey = '';
  if (recKind === 'quick') recKind = null;
  recShow();
  renderQuickList();
  commit();
}

// ---------------- 自定义信号（列表 + 编辑器） ----------------
interface CustomDraft {
  id: string | null;
  name: string;
  color: string;
  icon: string;
  sound: string;
}
let draft: CustomDraft = { id: null, name: '', color: '#2e8bff', icon: '', sound: '' };

function customHint(msg: string): void {
  const el = document.getElementById('custom-hint');
  if (el) el.textContent = msg;
}

function renderDraftPreview(): void {
  const img = $<HTMLImageElement>('custom-preview');
  const empty = $('custom-preview-empty');
  if (draft.icon) {
    img.src = iconSrc(draft.icon);
    img.hidden = false;
    empty.hidden = true;
  } else {
    img.removeAttribute('src');
    img.hidden = true;
    empty.hidden = false;
  }
}

function resetEditor(): void {
  draft = { id: null, name: '', color: '#2e8bff', icon: '', sound: '' };
  $<HTMLInputElement>('custom-name').value = '';
  $<HTMLInputElement>('custom-color').value = '#2e8bff';
  $<HTMLInputElement>('custom-icon-file').value = '';
  $<HTMLInputElement>('custom-sound-file').value = '';
  renderDraftPreview();
  customHint('');
}

function startEditCustom(c: CustomPing): void {
  const color = /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : '#2e8bff';
  draft = { id: c.id, name: c.name, color, icon: c.icon, sound: c.sound || '' };
  $<HTMLInputElement>('custom-name').value = c.name;
  $<HTMLInputElement>('custom-color').value = color;
  $<HTMLInputElement>('custom-icon-file').value = '';
  $<HTMLInputElement>('custom-sound-file').value = '';
  renderDraftPreview();
  customHint(`正在编辑「${c.name}」`);
}

function renderCustomList(): void {
  const wrap = $('custom-list');
  wrap.innerHTML = '';
  if (!customPings.length) {
    const empty = document.createElement('div');
    empty.className = 'custom-empty';
    empty.textContent = '还没有自定义信号';
    wrap.appendChild(empty);
    return;
  }
  customPings.forEach((c) => {
    const row = document.createElement('div');
    row.className = 'custom-item';
    row.dataset.id = c.id;
    row.innerHTML = `<img class="custom-ico" alt="" /><span class="custom-name"></span><span class="custom-color"></span><span class="custom-meta"></span><button class="ghost custom-edit" type="button">编辑</button><button class="ghost custom-del" type="button">删除</button>`;
    row.querySelector<HTMLImageElement>('.custom-ico')!.src = iconSrc(c.icon);
    row.querySelector('.custom-name')!.textContent = c.name;
    const sw = row.querySelector<HTMLElement>('.custom-color')!;
    sw.style.background = /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : '#2e8bff';
    row.querySelector('.custom-meta')!.textContent = c.sound ? '带音效' : '无声';
    row.querySelector('.custom-edit')!.addEventListener('click', () => startEditCustom(c));
    row.querySelector('.custom-del')!.addEventListener('click', () => void deleteCustom(c.id));
    wrap.appendChild(row);
  });
}

function newCustomId(): string {
  let rnd = '';
  for (let i = 0; i < 3; i++) rnd += 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)];
  return 'custom:' + Date.now().toString(36) + rnd;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(file);
  });
}

/** 调主进程保存自定义信号；成功后采用返回的 custom + settings 并重绘全部相关区域 */
async function persistCustom(list: CustomPing[], okMsg: string): Promise<boolean> {
  const fn = window.pwSettings.saveCustomPings;
  if (typeof fn !== 'function') {
    customHint('当前版本不支持自定义信号');
    return false;
  }
  try {
    const res = await fn(list);
    if (!res) {
      customHint('保存失败');
      return false;
    }
    customPings = Array.isArray(res.custom) ? res.custom : [];
    if (res.settings && typeof res.settings === 'object') adoptSaved(res.settings);
    renderCustomList();
    renderSlots();
    renderQuickSelect();
    renderQuickList();
    recShow();
    syncToggles();
    syncVolume();
    $('hint').textContent = okMsg;
    customHint('');
    return true;
  } catch {
    customHint('保存失败');
    return false;
  }
}

async function saveCustomDraft(): Promise<void> {
  const nameEl = $<HTMLInputElement>('custom-name');
  const colorEl = $<HTMLInputElement>('custom-color');
  const name = nameEl.value.trim().slice(0, 16);
  if (!name) {
    customHint('请填写信号名字（1~16 字）');
    return;
  }
  if (!draft.icon) {
    customHint('请选择图标文件');
    return;
  }
  if (/^data:/.test(draft.icon) && draft.icon.length > MAX_ICON_LEN) {
    customHint(`图标 dataURL 超过 ${MAX_ICON_LEN} 字符`);
    return;
  }
  if (draft.sound && /^data:/.test(draft.sound) && draft.sound.length > MAX_SOUND_LEN) {
    customHint(`音效 dataURL 超过 ${MAX_SOUND_LEN} 字符`);
    return;
  }
  const color = /^#[0-9a-f]{6}$/i.test(colorEl.value) ? colorEl.value : '#2e8bff';
  const item: CustomPing = {
    id: draft.id || newCustomId(),
    name,
    color,
    icon: draft.icon,
    ...(draft.sound ? { sound: draft.sound } : {}),
  };
  const list = draft.id ? customPings.map((c) => (c.id === draft.id ? item : c)) : [...customPings, item];
  const ok = await persistCustom(list, '已保存自定义信号');
  if (ok) {
    resetEditor();
    $('hint').textContent = '已保存自定义信号';
  }
}

async function deleteCustom(id: string): Promise<void> {
  const c = customPings.find((x) => x.id === id);
  const list = customPings.filter((x) => x.id !== id);
  const ok = await persistCustom(list, `已删除自定义信号「${c ? c.name : id}」`);
  if (ok && draft.id === id) resetEditor();
}

function bindCustomEditor(): void {
  $('btn-custom-new').addEventListener('click', () => resetEditor());
  $('btn-custom-save').addEventListener('click', () => void saveCustomDraft());
  $('btn-custom-sound-clear').addEventListener('click', () => {
    draft.sound = '';
    $<HTMLInputElement>('custom-sound-file').value = '';
    customHint('已清除音效（点「保存信号」生效）');
  });

  const iconInp = $<HTMLInputElement>('custom-icon-file');
  iconInp.addEventListener('change', async () => {
    const f = iconInp.files && iconInp.files[0];
    if (!f) return;
    try {
      const url = await fileToDataUrl(f);
      if (!/^data:image\//.test(url)) {
        customHint('图标必须是图片文件');
        iconInp.value = '';
        return;
      }
      if (url.length > MAX_ICON_LEN) {
        customHint(`图标文件过大（dataURL 超过 ${MAX_ICON_LEN} 字符）`);
        iconInp.value = '';
        return;
      }
      draft.icon = url;
      renderDraftPreview();
      customHint('已选择图标（点「保存信号」生效）');
    } catch {
      customHint('读取图标文件失败');
    }
  });

  const soundInp = $<HTMLInputElement>('custom-sound-file');
  soundInp.addEventListener('change', async () => {
    const f = soundInp.files && soundInp.files[0];
    if (!f) return;
    try {
      const url = await fileToDataUrl(f);
      if (!/^data:audio\//.test(url)) {
        customHint('音效必须是音频文件');
        soundInp.value = '';
        return;
      }
      if (url.length > MAX_SOUND_LEN) {
        customHint(`音效文件过大（dataURL 超过 ${MAX_SOUND_LEN} 字符）`);
        soundInp.value = '';
        return;
      }
      draft.sound = url;
      customHint('已选择音效（点「保存信号」生效）');
    } catch {
      customHint('读取音效文件失败');
    }
  });
}

// ---------------- 轮盘尺寸 / 快捷语 / 表情 ----------------
function clampWheelSize(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return WHEEL_SIZE_DEFAULT;
  return Math.max(WHEEL_SIZE_MIN, Math.min(WHEEL_SIZE_MAX, Math.round(n)));
}

function pctOf(v: number, min: number, max: number): number {
  return Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100));
}

/** 效果页：轮盘尺寸滑条（300~900 px，自绘细轨） */
function syncWheelSize(): void {
  const r = document.getElementById('wheel-size-range') as HTMLInputElement | null;
  const val = document.getElementById('wheel-size-val');
  if (!r || !val) return;
  const v = clampWheelSize(settings.wheelSizePx);
  r.value = String(v);
  r.style.setProperty('--fill', `${pctOf(v, WHEEL_SIZE_MIN, WHEEL_SIZE_MAX).toFixed(1)}%`);
  val.textContent = `${v} px`;
}

function bindWheelSize(): void {
  const r = document.getElementById('wheel-size-range') as HTMLInputElement | null;
  if (!r) return;
  r.addEventListener('input', () => {
    const v = clampWheelSize(r.value);
    r.style.setProperty('--fill', `${pctOf(v, WHEEL_SIZE_MIN, WHEEL_SIZE_MAX).toFixed(1)}%`);
    const val = document.getElementById('wheel-size-val');
    if (val) val.textContent = `${v} px`;
    settings.wheelSizePx = v;
    commit();
  });
}

/** 效果页：快捷语（最多 8 条，每条 1~40 字；输入即保存，主进程归一化后回来对齐） */
function phraseMeta(note = ''): void {
  const list = Array.isArray(settings.quickPhrases) ? settings.quickPhrases : [];
  const valid = list.filter((s) => String(s ?? '').trim()).length;
  const hintEl = document.getElementById('phrase-hint');
  if (hintEl) hintEl.textContent = note || `有效 ${valid} 条 / 上限 ${MAX_PHRASES} 条；空行与首尾空白保存时自动清理`;
  const btn = document.getElementById('btn-phrase-add') as HTMLButtonElement | null;
  if (btn) btn.disabled = list.length >= MAX_PHRASES;
}

function renderPhrases(): void {
  const wrap = document.getElementById('phrase-list');
  if (!wrap) return;
  const list = Array.isArray(settings.quickPhrases) ? settings.quickPhrases : [];
  wrap.innerHTML = '';
  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'custom-empty';
    empty.textContent = '还没有快捷语';
    wrap.appendChild(empty);
  }
  list.forEach((text, i) => {
    const row = document.createElement('div');
    row.className = 'phrase-row';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'phrase-input';
    inp.maxLength = MAX_PHRASE_LEN;
    inp.value = String(text ?? '');
    inp.placeholder = `快捷语 ${i + 1}（1~${MAX_PHRASE_LEN} 字）`;
    inp.setAttribute('aria-label', `快捷语 ${i + 1}`);
    inp.addEventListener('input', () => {
      if (!Array.isArray(settings.quickPhrases)) settings.quickPhrases = [];
      settings.quickPhrases[i] = inp.value;
      phraseMeta();
      commit();
    });
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'ghost btn-sm phrase-del';
    del.textContent = '删除';
    del.addEventListener('click', () => {
      settings.quickPhrases = (settings.quickPhrases || []).filter((_, j) => j !== i);
      renderPhrases();
      phraseMeta('已删除一条');
      commit();
    });
    row.append(inp, del);
    wrap.appendChild(row);
  });
  phraseMeta();
}

function bindPhrases(): void {
  const add = document.getElementById('btn-phrase-add') as HTMLButtonElement | null;
  add?.addEventListener('click', () => {
    if (!Array.isArray(settings.quickPhrases)) settings.quickPhrases = [...PHRASE_DEFAULT];
    if (settings.quickPhrases.length >= MAX_PHRASES) {
      phraseMeta(`最多 ${MAX_PHRASES} 条快捷语`);
      return;
    }
    settings.quickPhrases.push('');
    renderPhrases();
    phraseMeta('已添加一条，填写后自动保存');
    const inputs = document.querySelectorAll<HTMLInputElement>('#phrase-list .phrase-input');
    inputs[inputs.length - 1]?.focus();
  });
}

/** 保存返回后与主进程归一化结果对齐：内容一致时保留本地空行结构（不打断输入），否则以返回为准重绘 */
function reconcilePhrases(): void {
  const wrap = document.getElementById('phrase-list');
  if (!wrap) return;
  const saved = Array.isArray(settings.quickPhrases) ? settings.quickPhrases : [];
  const inputs = Array.from(wrap.querySelectorAll<HTMLInputElement>('.phrase-input'));
  const domNonEmpty = inputs.map((i) => i.value.trim()).filter(Boolean);
  if (domNonEmpty.join('\u0001') === saved.join('\u0001')) {
    let k = 0;
    settings.quickPhrases = inputs.map((inp) => {
      const t = inp.value.trim();
      if (!t) return '';
      const v = saved[k] ?? t;
      k += 1;
      return v;
    });
    inputs.forEach((inp, i) => {
      if (document.activeElement !== inp && inp.value !== settings.quickPhrases[i]) inp.value = settings.quickPhrases[i];
    });
    phraseMeta();
    return;
  }
  settings.quickPhrases = saved.slice();
  renderPhrases();
}

let emotes: EmoteDef[] = [];
let emoteDraft: { icon: string; sound: string; durationMs: number } = { icon: '', sound: '', durationMs: EMOTE_DUR_DEFAULT };

const EMOTE_HINT_DEFAULT = '图标必选（图片 ≤ 600KB）；音效可选（≤ 600KB）';

function emoteHint(msg: string): void {
  const el = document.getElementById('emote-hint');
  if (el) el.textContent = msg;
}

function emotePreview(): void {
  const img = document.getElementById('emote-preview') as HTMLImageElement | null;
  const empty = document.getElementById('emote-preview-empty');
  if (!img || !empty) return;
  if (emoteDraft.icon) {
    img.src = emoteDraft.icon;
    img.hidden = false;
    empty.hidden = true;
  } else {
    img.removeAttribute('src');
    img.hidden = true;
    empty.hidden = false;
  }
}

function syncEmoteDuration(): void {
  const r = document.getElementById('emote-duration') as HTMLInputElement | null;
  const val = document.getElementById('emote-duration-val');
  if (!r) return;
  const sec = Math.max(EMOTE_DUR_MIN, Math.min(EMOTE_DUR_MAX, Number(r.value) || EMOTE_DUR_DEFAULT));
  r.style.setProperty('--fill', `${pctOf(sec, EMOTE_DUR_MIN, EMOTE_DUR_MAX).toFixed(1)}%`);
  if (val) val.textContent = `${sec.toFixed(1)} s`;
}

function resetEmoteDraft(): void {
  emoteDraft = { icon: '', sound: '', durationMs: EMOTE_DUR_DEFAULT };
  const name = document.getElementById('emote-name') as HTMLInputElement | null;
  if (name) name.value = '';
  const icon = document.getElementById('emote-icon-file') as HTMLInputElement | null;
  if (icon) icon.value = '';
  const snd = document.getElementById('emote-sound-file') as HTMLInputElement | null;
  if (snd) snd.value = '';
  const dur = document.getElementById('emote-duration') as HTMLInputElement | null;
  if (dur) dur.value = String(EMOTE_DUR_DEFAULT);
  syncEmoteDuration();
  emotePreview();
  emoteHint(EMOTE_HINT_DEFAULT);
}

function renderEmotes(): void {
  const wrap = document.getElementById('emote-list');
  if (!wrap) return;
  wrap.innerHTML = '';
  if (!emotes.length) {
    const empty = document.createElement('div');
    empty.className = 'custom-empty';
    empty.textContent = '还没有表情';
    wrap.appendChild(empty);
    return;
  }
  emotes.forEach((e) => {
    const row = document.createElement('div');
    row.className = 'emote-item';
    row.dataset.id = e.id;
    row.innerHTML =
      '<img class="emote-ico" alt="" /><div class="emote-meta"><div class="emote-name"></div><div class="emote-sub"></div></div>' +
      '<button class="ghost btn-sm emote-play" type="button">预览</button><button class="ghost btn-sm emote-del" type="button">删除</button>';
    const ico = row.querySelector<HTMLImageElement>('.emote-ico')!;
    ico.src = /^data:image\//.test(e.icon || '') ? e.icon : iconSrc(e.icon || 'generic_ping');
    row.querySelector('.emote-name')!.textContent = e.name;
    const ms = Math.max(400, Math.min(5000, Number(e.durationMs) || 1800));
    row.querySelector('.emote-sub')!.textContent = `${(ms / 1000).toFixed(1)} 秒 · ${e.sound ? '带音效' : '无声'}`;
    row.querySelector('.emote-play')!.addEventListener('click', () => {
      // 列表内预览：缩放淡入动画 + 有音效时试听
      try {
        ico.animate(
          [{ transform: 'scale(.7)', opacity: 0.4 }, { transform: 'scale(1.12)', opacity: 1, offset: 0.45 }, { transform: 'scale(1)', opacity: 1 }],
          { duration: Math.min(ms, 2000), easing: 'cubic-bezier(.22,.9,.3,1)' },
        );
      } catch {
        /* ignore */
      }
      if (e.sound) {
        try {
          const a = new Audio(e.sound);
          a.volume = 0.8;
          void a.play().catch(() => {});
        } catch {
          /* ignore */
        }
      }
    });
    row.querySelector('.emote-del')!.addEventListener('click', () => void removeEmote(e.id));
    wrap.appendChild(row);
  });
}

async function persistEmotes(list: EmoteDef[], okMsg: string): Promise<boolean> {
  const fn = window.pwSettings.saveEmotes;
  if (typeof fn !== 'function') {
    emoteHint('当前版本不支持表情管理');
    return false;
  }
  try {
    const res = await fn(list);
    if (!res) {
      emoteHint('保存失败');
      return false;
    }
    emotes = Array.isArray(res.emotes) ? res.emotes : [];
    renderEmotes();
    $('hint').textContent = okMsg;
    return true;
  } catch {
    emoteHint('保存失败');
    return false;
  }
}

async function removeEmote(id: string): Promise<void> {
  const ok = await persistEmotes(emotes.filter((e) => e.id !== id), '已删除表情');
  if (ok) emoteHint(EMOTE_HINT_DEFAULT);
}

async function loadEmotes(): Promise<void> {
  try {
    const list = await window.pwSettings.listEmotes?.();
    emotes = Array.isArray(list) ? list : [];
  } catch {
    emotes = [];
  }
  renderEmotes();
}

function newEmoteId(): string {
  let rnd = '';
  for (let i = 0; i < 6; i++) rnd += 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)];
  return 'emote:' + rnd;
}

async function addEmote(): Promise<void> {
  const nameEl = document.getElementById('emote-name') as HTMLInputElement | null;
  const name = String(nameEl?.value ?? '').trim().slice(0, 8);
  if (!name) {
    emoteHint('请填写表情名称（1~8 字）');
    return;
  }
  if (!emoteDraft.icon) {
    emoteHint('请选择表情图标（图片）');
    return;
  }
  if (/^data:/.test(emoteDraft.icon) && emoteDraft.icon.length > MAX_EMOTE_ICON) {
    emoteHint(`图标文件过大（dataURL 超过 ${MAX_EMOTE_ICON} 字符）`);
    return;
  }
  if (emotes.length >= MAX_EMOTES) {
    emoteHint(`最多 ${MAX_EMOTES} 个表情`);
    return;
  }
  const sec = Math.max(EMOTE_DUR_MIN, Math.min(EMOTE_DUR_MAX, Number(emoteDraft.durationMs) || EMOTE_DUR_DEFAULT));
  const def: EmoteDef = { id: newEmoteId(), name, icon: emoteDraft.icon, durationMs: Math.round(sec * 1000) };
  if (emoteDraft.sound) def.sound = emoteDraft.sound;
  const ok = await persistEmotes([...emotes, def], '已添加表情');
  if (ok) {
    if (nameEl) nameEl.value = '';
    resetEmoteDraft();
    emoteHint('已添加，可继续添加下一个');
  }
}

function bindEmotes(): void {
  const iconInp = document.getElementById('emote-icon-file') as HTMLInputElement | null;
  iconInp?.addEventListener('change', async () => {
    const f = iconInp.files && iconInp.files[0];
    if (!f) return;
    try {
      const url = await fileToDataUrl(f);
      if (!/^data:image\//.test(url)) {
        emoteHint('图标必须是图片文件');
        iconInp.value = '';
        return;
      }
      if (url.length > MAX_EMOTE_ICON) {
        emoteHint(`图标文件过大（dataURL 超过 ${MAX_EMOTE_ICON} 字符）`);
        iconInp.value = '';
        return;
      }
      emoteDraft.icon = url;
      emotePreview();
      emoteHint('已选择图标（点「添加表情」生效）');
    } catch {
      emoteHint('读取图标文件失败');
    }
  });
  const sndInp = document.getElementById('emote-sound-file') as HTMLInputElement | null;
  sndInp?.addEventListener('change', async () => {
    const f = sndInp.files && sndInp.files[0];
    if (!f) return;
    try {
      const url = await fileToDataUrl(f);
      if (!/^data:audio\//.test(url)) {
        emoteHint('音效必须是音频文件');
        sndInp.value = '';
        return;
      }
      if (url.length > MAX_EMOTE_SOUND) {
        emoteHint(`音效文件过大（dataURL 超过 ${MAX_EMOTE_SOUND} 字符）`);
        sndInp.value = '';
        return;
      }
      emoteDraft.sound = url;
      emoteHint('已选择音效（点「添加表情」生效）');
    } catch {
      emoteHint('读取音效文件失败');
    }
  });
  document.getElementById('btn-emote-sound-clear')?.addEventListener('click', () => {
    emoteDraft.sound = '';
    if (sndInp) sndInp.value = '';
    emoteHint('已清除音效');
  });
  const dur = document.getElementById('emote-duration') as HTMLInputElement | null;
  dur?.addEventListener('input', () => {
    const sec = Math.max(EMOTE_DUR_MIN, Math.min(EMOTE_DUR_MAX, Number(dur.value) || EMOTE_DUR_DEFAULT));
    emoteDraft.durationMs = sec;
    syncEmoteDuration();
  });
  document.getElementById('btn-emote-add')?.addEventListener('click', () => void addEmote());
}

// ---------------- 主题 / 外观页 ----------------
interface ThemeModeItem {
  id: ThemeMode;
  label: string;
  sub: string;
}
const THEME_MODES: ThemeModeItem[] = [
  { id: 'light', label: '浅色', sub: '明亮干净的白色界面' },
  { id: 'dark', label: '深色', sub: '低亮度深灰界面，夜间更舒适' },
  { id: 'system', label: '跟随系统', sub: '随 Windows 的浅色 / 深色设置' },
];
const mqDark: MediaQueryList | null = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
let themeNow: { dark: boolean; accent: AccentId } = { dark: false, accent: 'blue' };

/** 设置里的 mode/accent → 实际 theme（system 按系统解析；主进程广播的 dark 优先） */
function applyThemeFromSettings(): void {
  const accent = normalizeAccent(settings.accentColor);
  const dark = resolveDark(settings.themeMode, mqDark);
  themeNow = { dark, accent };
  applyTheme(themeNow);
  renderAppearance();
}

/** 主进程广播 / app:meta.theme：直接采用已解析的 dark */
function setTheme(t: ThemeState | null | undefined): void {
  if (!t || typeof t !== 'object') return;
  const accent = normalizeAccent(t.accent);
  const dark = typeof t.dark === 'boolean' ? t.dark : resolveDark(t.mode, mqDark);
  themeNow = { dark, accent };
  applyTheme(themeNow);
  renderAppearance();
}

/** 外观页：主题模式卡（带迷你界面预览）+ 主题色色板；选中态由 themeNow/settings 决定 */
function renderAppearance(): void {
  const modesEl = document.getElementById('theme-modes');
  const accEl = document.getElementById('accent-list');
  if (!modesEl || !accEl) return;
  const langEl = document.getElementById('lang-tabs');
  if (langEl) {
    const cur = settings.lang === 'en' ? 'en' : 'zh';
    langEl.querySelectorAll<HTMLElement>('.ptab').forEach((b) => b.classList.toggle('active', b.dataset.lang === cur));
  }
  const mode = normalizeMode(settings.themeMode);
  const accent = normalizeAccent(settings.accentColor);
  // 迷你界面小样（一般卡片 / 系统卡拆成左右两个小样）
  const mini =
    '<span class="mp-side"><i></i><i></i><i></i></span>' +
    '<span class="mp-main"><span class="mp-title"></span><span class="mp-panel"><span class="mp-line"></span><span class="mp-line short"></span><span class="mp-pill"></span></span></span>';
  modesEl.innerHTML = THEME_MODES.map((m) => {
    const on = m.id === mode;
    const mp =
      m.id === 'system'
        ? `<span class="mp mp-sys"><span class="mp-half mp-light">${mini}</span><span class="mp-half mp-dark">${mini}</span></span>`
        : `<span class="mp ${m.id === 'light' ? 'mp-light' : 'mp-dark'}">${mini}</span>`;
    return (
      `<button type="button" class="mode-card${on ? ' on' : ''}" data-mode="${m.id}" aria-pressed="${on ? 'true' : 'false'}">` +
      `${mp}` +
      `<span class="mode-meta"><span class="mode-name">${m.label}</span><span class="mode-sub">${m.sub}</span></span>` +
      `</button>`
    );
  }).join('');
  accEl.innerHTML = ACCENTS.map((a) => {
    const on = a.id === accent;
    return (
      `<button type="button" class="accent-item${on ? ' on' : ''}" data-accent="${a.id}" aria-pressed="${on ? 'true' : 'false'}">` +
      `<span class="accent-dot" style="background:${a.swatch}"></span><span class="accent-name">${a.label}</span>` +
      `</button>`
    );
  }).join('');
}

function bindAppearance(): void {
  const modesEl = document.getElementById('theme-modes');
  const accEl = document.getElementById('accent-list');
  const langEl = document.getElementById('lang-tabs');
  langEl?.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.ptab');
    if (!b) return;
    const l = b.dataset.lang === 'en' ? 'en' : 'zh';
    if (l === (settings.lang === 'en' ? 'en' : 'zh')) return;
    settings.lang = l;
    clearTimeout(saveTimer);
    try {
      const saved = await window.pwSettings.save(settings);
      if (saved && typeof saved === 'object') adoptSaved(saved);
    } catch {
      /* ignore */
    }
    location.reload();
  });
  // 导出 / 导入设置（关于页）
  $('btn-export-settings')?.addEventListener('click', async () => {
    const st = $('backup-status');
    try {
      const r = await window.pwSettings.exportSettings?.();
      if (!r) return;
      if (r.canceled) return;
      if (st) st.textContent = r.ok ? `已导出：${r.path || ''}` : `导出失败：${r.error || ''}`;
    } catch (err: any) {
      if (st) st.textContent = '导出失败：' + String(err?.message || err);
    }
  });
  $('btn-import-settings')?.addEventListener('click', async () => {
    const st = $('backup-status');
    try {
      const r = await window.pwSettings.importSettings?.();
      if (!r) return;
      if (r.canceled) return;
      if (!r.ok) {
        if (st) st.textContent = `导入失败：${r.error || ''}`;
        return;
      }
      if (r.settings) adoptSaved(r.settings);
      if (Array.isArray(r.customPings)) customPings = r.customPings;
      renderAll();
      applyThemeFromSettings();
      $('hint').textContent = '已导入设置';
      if (st) st.textContent = '已导入';
      location.reload();
    } catch (err: any) {
      if (st) st.textContent = '导入失败：' + String(err?.message || err);
    }
  });
  // 配置写入失败时提示（主进程发送 settings:saveFailed）
  window.pwSettings.onSaveFailed?.((msg) => {
    $('hint').textContent = `保存失败：无法写入 config.json${msg ? '（' + msg + '）' : ''}`;
  });
  // 事件委托：renderAppearance 重绘 innerHTML 后监听仍有效
  modesEl?.addEventListener('click', (e) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>('.mode-card');
    if (!card) return;
    const m = normalizeMode(card.dataset.mode);
    if (m === normalizeMode(settings.themeMode)) return;
    settings.themeMode = m;
    applyThemeFromSettings();
    commit();
  });
  accEl?.addEventListener('click', (e) => {
    const item = (e.target as HTMLElement).closest<HTMLElement>('.accent-item');
    if (!item) return;
    const a = normalizeAccent(item.dataset.accent);
    if (a === normalizeAccent(settings.accentColor)) return;
    settings.accentColor = a;
    applyThemeFromSettings();
    commit();
  });
  // 跟随系统时，系统切换深浅色立即刷新（标题栏与其它窗口由主进程广播同步）
  mqDark?.addEventListener?.('change', () => {
    if (settings && settings.themeMode === 'system') applyThemeFromSettings();
  });
}

// ---------------- 首次引导浮层 ----------------
function showOnboardIfNeeded(): void {
  const ob = document.getElementById('onboard');
  if (!ob) return;
  // 只在明确 onboarded === false 时显示（老主进程未返回该字段时不打扰）
  ob.hidden = !(settings.onboarded === false);
}

function bindOnboard(): void {
  $('btn-onboard-start').addEventListener('click', async () => {
    const ob = document.getElementById('onboard');
    if (ob) ob.hidden = true;
    settings.onboarded = true;
    clearTimeout(saveTimer);
    try {
      const saved = await window.pwSettings.save(settings);
      if (saved && typeof saved === 'object') adoptSaved(saved);
    } catch {
      /* ignore */
    }
    $('hint').textContent = '已开始使用';
  });
}

// ---------------- 检查更新 ----------------
/** 「前往下载」按钮要打开的 Release 页面（只在有新版时赋值） */
let updateUrl = '';

function setUpdateStatus(text: string, color?: string): void {
  const el = document.getElementById('update-status');
  if (!el) return;
  el.textContent = text;
  el.style.color = color || '';
}

function bindUpdate(): void {
  const btn = document.getElementById('btn-check-update') as HTMLButtonElement | null;
  const go = document.getElementById('btn-update-go') as HTMLButtonElement | null;
  if (!btn) return;
  btn.addEventListener('click', async () => {
    if (typeof window.pwSettings.checkUpdate !== 'function') {
      setUpdateStatus('当前版本不支持检查更新', '#f59e0b');
      return;
    }
    btn.disabled = true;
    if (go) go.hidden = true;
    setUpdateStatus('正在检查…');
    try {
      const r = await window.pwSettings.checkUpdate();
      if (!r || !r.ok) {
        setUpdateStatus('检查失败：' + (r?.error || '网络不可用'), '#ef4444');
      } else if (r.hasUpdate) {
        updateUrl = r.url || '';
        setUpdateStatus(`发现新版本 v${r.latest}（当前 v${r.current}）`, '#22c55e');
        if (go) go.hidden = !updateUrl;
      } else {
        setUpdateStatus(`已是最新版本 v${r.current}`, '#22c55e');
      }
    } catch (e: any) {
      setUpdateStatus('检查失败：' + String(e?.message || e), '#ef4444');
    } finally {
      btn.disabled = false;
    }
  });
  go?.addEventListener('click', () => {
    if (!updateUrl) return;
    void window.pwSettings.openExternal?.(updateUrl);
  });
}

// ---------------- app:meta ----------------
/** 把 app:meta 的结果写进设置页：版本行、轮盘说明、关于、快捷键按钮、引导文案 */
function applyMeta(m: AppMeta | null): void {
  if (!m || typeof m !== 'object') return;
  if (m.version) {
    const ver = document.getElementById('ver');
    if (ver) ver.textContent = `v${m.version} · Electron`;
    const aboutVer = document.getElementById('about-ver');
    if (aboutVer) aboutVer.textContent = `v${m.version}`;
  }
  if (m.theme && typeof m.theme === 'object') setTheme(m.theme);
  const t = m.trigger;
  if (!t) return;
  triggerInfo = t;
  const en = settings?.lang === 'en';
  const holdLine = document.getElementById('wheel-hold-line');
  if (holdLine) holdLine.textContent = en ? `${t.menuLine}${t.inputHint ? '; ' + t.inputHint : ''}.` : `${t.menuLine}${t.inputHint ? '；' + t.inputHint : ''}。`;
  const aboutLine = document.getElementById('about-hold-line');
  if (aboutLine) {
    aboutLine.textContent = en
      ? `${t.holdPhrase} to open the wheel; release without moving to fire the center ping; "Enemy Missing" auto-screenshots and hands it to the AI assistant`
      : `${t.holdPhrase} 呼出转盘；打开后不移动直接松开，发出中心信号；「敌人消失」自动截屏交给 AI 助手`;
  }
  const step1 = document.getElementById('ob-step1');
  if (step1) {
    const phrase = en
      ? String(t.holdPhrase || HOTKEY_DEFAULT).replace(/^Hold\s*/, '') || HOTKEY_DEFAULT
      : String(t.holdPhrase || HOTKEY_DEFAULT).replace(/^按住\s*/, '') || HOTKEY_DEFAULT;
    step1.textContent = en ? `Hold "${phrase}" to open the wheel` : `按住「${phrase}」呼出转盘`;
  }
  recShow();
}

async function refreshMeta(): Promise<AppMeta | null> {
  try {
    const m = (await window.pwSettings.meta?.()) ?? null;
    applyMeta(m);
    return m;
  } catch {
    return null;
  }
}

// 内嵌的截图助手 <webview>: 第一次切到「截图助手」才加载(不拖慢设置启动)
let askViewInited = false;
function ensureAskView(): void {
  if (askViewInited) return;
  const v = document.getElementById('askView') as HTMLElement | null;
  if (!v) return;
  askViewInited = true;
  v.setAttribute('preload', new URL('../../preload/ask.js', location.href).href);
  v.setAttribute('src', new URL('../ask/index.html', location.href).href);
}

/** 设置页 5 个分区；「截图助手」只内嵌对话页(模型/API 配置在助手窗口的「模型设置」弹层里) */
const SECTION_IDS = ['wheel', 'effect', 'ask', 'appearance', 'about'];

function bindNav(): void {
  const navs = document.querySelectorAll<HTMLAnchorElement>('.nav');
  const show = (sec: string) => {
    if (!SECTION_IDS.includes(sec)) return;
    navs.forEach((n) => n.classList.toggle('active', n.dataset.sec === sec));
    document.querySelectorAll<HTMLElement>('.sec').forEach((s) => {
      s.classList.toggle('active', s.id === 'sec-' + sec);
    });
    document.body.dataset.sec = sec;
    document.querySelector('.content')!.scrollTop = 0;
    if (sec === 'ask') {
      ensureAskView();
      // 让内嵌页面刷新为当前会话(独立助手窗口里产生的对话也能看到)
      void window.pwSettings.browseAsk?.();
    }
  };
  navs.forEach((n) => n.addEventListener('click', () => show(n.dataset.sec!)));
  show('wheel');
}

/** 主进程未返回新字段时的本地兜底（正式归一化在主进程） */
function normalizeLocal(): void {
  if (!Array.isArray(settings.wheelPages) || !settings.wheelPages.length) {
    settings.wheelPages = [[...DEFAULT_WHEEL], [...DEFAULT_WHEEL_2]];
  }
  while (settings.wheelPages.length < WHEEL_PAGES) settings.wheelPages.push([...DEFAULT_WHEEL_2]);
  if (!Array.isArray(settings.quickKeys)) settings.quickKeys = [];
  if (typeof settings.repeatKey !== 'string' || !settings.repeatKey) settings.repeatKey = REPEAT_DEFAULT;
  if (typeof settings.deadZoneCenter !== 'boolean') settings.deadZoneCenter = false;
  if (!settings.center) settings.center = 'generic';
  settings.themeMode = normalizeMode(settings.themeMode);
  settings.accentColor = normalizeAccent(settings.accentColor);
  if (!Array.isArray(settings.quickPhrases)) {
    settings.quickPhrases = [...PHRASE_DEFAULT];
  } else {
    settings.quickPhrases = settings.quickPhrases
      .map((s) => String(s ?? '').trim().slice(0, MAX_PHRASE_LEN))
      .filter(Boolean)
      .slice(0, MAX_PHRASES);
  }
  settings.wheelSizePx = clampWheelSize(settings.wheelSizePx);
  settings.wheelOpenPage = normalizeOpenPage(settings.wheelOpenPage);
  settings.lang = settings.lang === 'en' ? 'en' : 'zh';
}

function renderAll(): void {
  renderSlots();
  renderOpenPage();
  renderCustomList();
  renderQuickSelect();
  renderQuickList();
  syncToggles();
  syncVolume();
  syncWheelSize();
  renderPhrases();
  showOnboardIfNeeded();
  recShow();
  renderAppearance();
}

async function init(): Promise<void> {
  settings = await window.pwSettings.get();
  normalizeLocal();
  setLang(settings.lang === 'en' ? 'en' : 'zh');
  installI18n();
  // 主题兜底：旧主进程 / 旧 mock 无 themeMode/accentColor → light + blue；随后由 meta.theme 校准
  applyThemeFromSettings();
  window.pwSettings.onTheme?.((t) => setTheme(t));
  try {
    const list = await window.pwSettings.listCustomPings?.();
    customPings = Array.isArray(list) ? list : [];
  } catch {
    customPings = [];
  }
  bindNav();
  bindPageTabs();
  bindRecorders();
  bindQuickForm();
  bindToggles();
  bindWheelSize();
  bindPhrases();
  bindCustomEditor();
  bindOnboard();
  bindAppearance();
  bindEmotes();
  bindUpdate();
  resetEditor();
  resetEmoteDraft();
  renderAll();
  void loadEmotes();

  $('btn-reset').addEventListener('click', async () => {
    settings = await window.pwSettings.reset();
    normalizeLocal();
    currentPage = 0;
    applyThemeFromSettings(); // 主题回默认 light + blue
    // 自定义列表不重置（单独 userData 文件）；其余全部重绘
    syncToggles();
    syncVolume();
    renderAll();
    resetEditor();
    $('hint').textContent = '已恢复默认';
    void refreshMeta();
  });
  $('btn-done').addEventListener('click', () => window.close());
  const m0 = await refreshMeta();
  if (!m0?.theme) applyThemeFromSettings(); // 旧主进程：以 settings 字段兜底（无字段→light+blue）
}

init();
