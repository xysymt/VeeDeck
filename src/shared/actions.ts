/** 轮盘「动作」槽位：与信号（PingId）共存于 wheelPages 的每个槽位。
 * 槽位值：普通信号 id（如 'danger' / 'custom:xxxx'）或动作 id（'act:<ActionId>'）。
 * 动作图标用内联 SVG data URL（iconSrc 原样透传；不新增素材文件）。
 */
export type ActionId =
  | 'shot'      // 截屏（子菜单：复制 / 问 AI / 保存；选定后框选屏幕区域）
  | 'ocr'       // OCR 取字（截取光标周围区域 → 文字进剪贴板 + 气泡）
  | 'picker'    // 取色器（取光标像素 → hex 进剪贴板 + 气泡）
  | 'zoom'      // 放大镜（跟随光标 ~6s，点击/按键/Esc 结束）
  | 'ward'      // 定时提醒（子菜单：15 / 30 / 60 分钟；到点提醒并截屏回看）
  | 'timer'     // 计时器（子菜单：5 / 15 / 25 分钟；到点通知）
  | 'phrase'    // 快捷语（子菜单：quickPhrases，最多 8 条 → 复制）
  | 'clip'      // 剪贴板历史（子菜单：最近 8 条 → 重新复制）
  | 'media'     // 媒体控制（子菜单：播放暂停 / 上一首 / 下一首）
  | 'translate' // 翻译剪贴板（中↔英，译文进剪贴板 + 气泡）
  | 'note'      // 便签（剪贴板文字记入 notes.md + 气泡）
  | 'emote'     // 表情反应（子菜单：已导入表情 → 动画 + 音效）
  | 'assistant' // 打开截图助手（子菜单：新对话 / 历史对话）
  | 'mute';     // 系统静音切换

export const ACTION_PREFIX = 'act:';

export interface ActionDef {
  id: ActionId;
  name: string;
  desc: string;
  /** 轮盘扇区贴图：data:image/svg+xml;... */
  icon: string;
  /** 是否需要二级轮盘（子项由主进程动态生成） */
  submenu: boolean;
}

const svg = (inner: string): string =>
  'data:image/svg+xml,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`,
  );

const ICON: Record<ActionId, string> = {
  shot: svg('<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><circle cx="12" cy="12" r="3"/>'),
  ocr: svg('<path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2"/><path d="M8 9h8M8 12h8M8 15h5"/>'),
  picker: svg('<path d="M19 5a2.1 2.1 0 0 0-3 0l-7 7-1 4 4-1 7-7a2.1 2.1 0 0 0 0-3z"/><path d="M4 20l3-1"/>'),
  zoom: svg('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.6-4.6"/><path d="M11 8v6M8 11h6"/>'),
  ward: svg('<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>'),
  timer: svg('<path d="M7 4h10M7 20h10M8 4c0 4 3 5 4 6-1 1-4 2-4 6M16 4c0 4-3 5-4 6 1 1 4 2 4 6"/>'),
  phrase: svg('<path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H9l-4 3V6a1 1 0 0 1 1-1z"/><path d="M8 9h8M8 12h5"/>'),
  clip: svg('<rect x="6" y="4" width="12" height="16" rx="2"/><path d="M9 4h6v2H9z"/><path d="M9 11h6M9 14h6"/>'),
  media: svg('<path d="M9 6l9 6-9 6z"/>'),
  translate: svg('<path d="M5 7h8M9 5v2c0 4-2 7-4 8"/><path d="M6 10c1 2 4 4 7 5"/><path d="M13 19l4-9 4 9M14.5 16h5"/>'),
  note: svg('<path d="M6 4h9l4 4v12H6z"/><path d="M14 4v4h4"/><path d="M9 13h6M9 16h4"/>'),
  emote: svg('<circle cx="12" cy="12" r="8"/><path d="M9 10h.01M15 10h.01M8.5 14a4 4 0 0 0 7 0"/>'),
  assistant: svg('<path d="M12 4l1.8 4.2L18 10l-4.2 1.8L12 16l-1.8-4.2L6 10l4.2-1.8z"/>'),
  mute: svg('<path d="M4 10v4h3l4 3V7l-4 3H4z"/><path d="M16 9l4 6M20 9l-4 6"/>'),
};

/** 全部动作（顺序即设置页「动作」分组顺序） */
export const ACTIONS: readonly ActionDef[] = [
  { id: 'shot', name: '截屏', desc: '框选屏幕任意区域：复制 / 问 AI / 保存', icon: ICON.shot, submenu: true },
  { id: 'ward', name: '定时提醒', desc: '15 / 30 / 60 分钟后提醒并截屏回看', icon: ICON.ward, submenu: true },
  { id: 'phrase', name: '快捷语', desc: '选一条预设短句复制到剪贴板', icon: ICON.phrase, submenu: true },
  { id: 'picker', name: '取色器', desc: '取光标处像素颜色，复制 hex', icon: ICON.picker, submenu: false },
  { id: 'media', name: '媒体控制', desc: '播放/暂停、上一首、下一首', icon: ICON.media, submenu: true },
  { id: 'clip', name: '剪贴板历史', desc: '最近 8 条剪贴板文字，选一条重新复制', icon: ICON.clip, submenu: true },
  { id: 'assistant', name: '截图助手', desc: '打开截图助手：新对话 / 历史对话', icon: ICON.assistant, submenu: true },
  { id: 'mute', name: '静音', desc: '切换系统静音', icon: ICON.mute, submenu: false },
  { id: 'ocr', name: 'OCR 取字', desc: '识别光标周围区域文字并复制', icon: ICON.ocr, submenu: false },
  { id: 'zoom', name: '放大镜', desc: '放大光标周围约 6 秒，点击/按键/Esc 结束', icon: ICON.zoom, submenu: false },
  { id: 'note', name: '便签', desc: '把剪贴板文字记入 notes.md', icon: ICON.note, submenu: false },
  { id: 'translate', name: '翻译剪贴板', desc: '中↔英翻译剪贴板文字并复制译文', icon: ICON.translate, submenu: false },
  { id: 'emote', name: '表情', desc: '发送已导入的表情反应（动画 + 音效）', icon: ICON.emote, submenu: true },
  { id: 'timer', name: '计时器', desc: '5 / 15 / 25 分钟倒计时提醒', icon: ICON.timer, submenu: true },
];

export const actionSlot = (id: ActionId): string => `${ACTION_PREFIX}${id}`;
export const isActionSlot = (v: unknown): v is string =>
  typeof v === 'string' && v.startsWith(ACTION_PREFIX);
export const actionOfSlot = (v: unknown): ActionId | null => {
  if (!isActionSlot(v)) return null;
  const id = v.slice(ACTION_PREFIX.length) as ActionId;
  return ACTIONS.some((a) => a.id === id) ? id : null;
};
export const actionById = (id: string): ActionDef | undefined =>
  ACTIONS.find((a) => a.id === id);
