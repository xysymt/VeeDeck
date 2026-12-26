/**
 * 设置窗口的运行时 i18n：
 * - 字典按「中文原文 → 英文」映射；规则处理带变量的模板串（用 {} 占位）。
 * - installI18n() 先翻一遍现有 DOM，再用 MutationObserver 自动翻后插入/改写的文本与属性；
 *   已经是英文的文本不会再次命中字典（防循环）。
 * - 语言来自 settings.lang（zh / en），在 init 时 setLang 后调用即可。
 */
export type Lang = 'zh' | 'en';

let lang: Lang = 'zh';

export function setLang(l: Lang): void {
  lang = l;
}

export function getLang(): Lang {
  return lang;
}

const DICT: Record<string, string> = {
  // —— 导航 / 标题
  '轮盘布局': 'Wheel layout',
  '效果': 'Effects',
  '截图助手': 'Screenshot assistant',
  '外观': 'Appearance',
  '关于': 'About',
  '设置': 'Settings',
  'VeeDeck 设置': 'VeeDeck Settings',
  // —— 轮盘布局页
  '点每个方位的下拉框选择信号或动作（动作在「动作」分组，带二级小轮盘），所选信号已在别处时会自动交换、不会重复；拖动槽位左侧手柄可交换槽位，轮盘打开时滚动滚轮或按 Tab 可在两页之间切换。第 2 页为工具页（「截屏」会打开框选界面：复制到剪贴板 / 问 AI / 保存；另有定时提醒、快捷语等），':
    'Pick a ping or action for each direction from the dropdown (actions live in the "Actions" group and open a sub-menu). Picking a ping already used elsewhere swaps them automatically. Drag the handle on the left of a slot to swap slots; scroll or press Tab to switch pages while the wheel is open. Page 2 is the tools page ("Screenshot" opens the region-select overlay: copy to clipboard / ask AI / save; also reminders, quick phrases, etc.).',
  '按住唤出快捷键呼出转盘。': 'Hold the hotkey to open the wheel.',
  '第 1 页': 'Page 1',
  '第 1 页 · 常用': 'Page 1 · Common',
  '第 2 页': 'Page 2',
  '第 2 页 · 工具': 'Page 2 · Tools',
  '第 2 页 · 战术': 'Page 2 · Tactics',
  '打开转盘默认显示': 'Open wheel on page',
  '上次停留页': 'Last page',
  '打开时按 Tab 或滚轮也能随时切页': 'Press Tab or scroll anytime to switch pages',
  '中心（不移动直接松开时发出）': 'Center (fires when released without moving)',
  '自定义信号': 'Custom pings',
  '名字 1~16 字；图标 PNG / JPG / WebP / SVG（dataURL 不超过 900000 字符）；音效可空（空 = 无声，dataURL 不超过 3000000 字符）。':
    'Name 1–16 chars; icon PNG / JPG / WebP / SVG (dataURL ≤ 900000 chars); sound optional (empty = silent, dataURL ≤ 3000000 chars).',
  '名称': 'Name',
  '颜色': 'Color',
  '图标': 'Icon',
  '音效': 'Sound',
  '清除音效': 'Clear sound',
  '新建': 'New',
  '保存信号': 'Save ping',
  '信号名字': 'Ping name',
  '无图标': 'No icon',
  '带音效': 'With sound',
  '无声': 'No sound',
  '还没有自定义信号': 'No custom pings yet',
  '删除': 'Delete',
  '右上': 'Top right',
  '右下': 'Bottom right',
  '左上': 'Top left',
  '左下': 'Bottom left',
  '上': 'Up',
  '下': 'Down',
  '左': 'Left',
  '右': 'Right',
  '轮盘尺寸': 'Wheel size',
  '转盘整体大小（300~900 px）；扇区热点与页码标签同步缩放': 'Overall wheel size (300–900 px); sector hit areas and page label scale with it',
  '快捷打开截图助手：任意界面按 Ctrl + Alt + Q（仅打开助手窗口，不自动截图）': 'Quick-open assistant: Ctrl + Alt + Q anywhere (opens the assistant window only, no auto screenshot)',
  '按住唤出快捷键呼出转盘；打开后不移动直接松开，发出中心信号；「敌人消失」自动截屏交给 AI 助手': 'Hold the hotkey to open the wheel; release without moving to fire the center ping; "Enemy Missing" auto-screenshots and hands it to the AI assistant',
  '按住「Alt+V」呼出转盘': 'Hold "Alt+V" to open the wheel',
  '按 Tab 或滚轮切页': 'Tab or scroll to switch pages',
  '拖到另一个槽位交换': 'Drag to another slot to swap',
  // —— 效果页
  '声音、触发方式与快捷发信号。所有改动即时保存。': 'Sound, trigger and quick pings. All changes save instantly.',
  '信号音效': 'Ping sounds',
  '发出信号时播放游戏原版音效': 'Play the original game sound when a ping is fired',
  '转盘滴答声': 'Wheel tick sound',
  '鼠标划过扇区时的反馈音': 'Feedback tick when hovering a sector',
  '音量': 'Volume',
  '信号音效和转盘滴答声的音量': 'Volume for ping sounds and wheel ticks',
  '全屏应用时不弹转盘': 'Hide wheel over fullscreen apps',
  '前台是全屏游戏 / 播放器时不响应（默认关：游戏里也要用）': 'Ignore while a fullscreen game / player is in front (off by default: needed in games)',
  '开机自启': 'Launch at login',
  '登录后自动在托盘运行': 'Run in tray after sign-in',
  '吞掉触发键': 'Swallow trigger key',
  '开着时触发组合不会透传给前台应用（推荐）；关掉则可能触发前台快捷键':
    'When on, the trigger combo is not passed to the foreground app (recommended); when off it may trigger foreground shortcuts',
  '中心死区松开发中心信号': 'Fire center ping on dead-zone release',
  '关 = 在中心区域松开取消；开 = 也发中心信号（不移动松手始终发中心信号）':
    'Off = releasing in the center cancels; On = also fires the center ping (releasing without moving always fires the center ping)',
  '唤出转盘的快捷键': 'Wheel hotkey',
  '默认 Alt+V（网页 / 聊天里也能用）。点右侧按钮后按下新的组合键，如 Ctrl+Shift+K 或单键 F8。':
    'Default Alt+V (also works in browsers / chat). Click the button and press a new combo, e.g. Ctrl+Shift+K or single key F8.',
  '默认': 'Default',
  '重发上一个信号快捷键': 'Repeat-last-ping shortcut',
  '按下后在当前光标位置重发上一次的信号；默认 Ctrl+Alt+R，可录制组合键或鼠标侧键 4/5。':
    'Repeats the last ping at the cursor position. Default Ctrl+Alt+R; key combos or mouse side buttons 4/5 can be recorded.',
  '打开截图助手快捷键': 'Open assistant shortcut',
  '按下直接打开截图助手窗口（不自动截图、不弹转盘）；固定快捷键，不可修改。':
    'Opens the screenshot assistant window directly (no auto screenshot, no wheel); fixed shortcut, cannot be changed.',
  '固定快捷键（不可改）': 'Fixed shortcut (not editable)',
  '快捷发信号（不用打开轮盘）': 'Quick ping (without opening the wheel)',
  '选一个信号、录一个快捷键（可组合键或鼠标侧键 4/5），之后按键直接在光标处发信号。最多 12 条；重复或无效的键会被丢弃。':
    'Pick a ping and record a shortcut (combo or mouse side button 4/5); pressing it fires that ping at the cursor. Up to 12; duplicates or invalid keys are dropped.',
  '录制快捷键': 'Record shortcut',
  '添加': 'Add',
  '快捷语': 'Quick phrases',
  '轮盘「快捷语」动作的选项（最多 8 条，每条 1~40 字）；选一条即复制到剪贴板并在屏幕底部提示。修改即时保存。':
    'Options for the wheel\'s Quick phrases action (up to 8, 1–40 chars each); selecting one copies it to the clipboard and shows a hint at the bottom. Changes save instantly.',
  '添加一条': 'Add one',
  '还没有快捷语': 'No quick phrases yet',
  '还没有快捷发信号': 'No quick pings yet',
  '还没有表情': 'No emotes yet',
  // —— 截图助手页
  '可直接在这里查看 / 搜索历史对话、提问或整理会话；模型与 API Key 在截图助手窗口右上角「模型设置」里配置。':
    'View / search history, ask questions and organize conversations right here; model and API key are configured in the assistant\'s top-right Model settings.',
  // —— 外观页
  '选择界面主题与主题色。修改立即生效，并同步到所有窗口与系统标题栏。':
    'Choose UI theme and accent color. Applied immediately across all windows and the system title bar.',
  '主题模式': 'Theme mode',
  '浅色、深色，或跟随 Windows 系统的浅色 / 深色设置。': 'Light, dark, or follow the Windows light / dark setting.',
  '浅色': 'Light',
  '深色': 'Dark',
  '跟随系统': 'Follow system',
  '明亮干净的白色界面': 'Bright, clean white UI',
  '低亮度深灰界面，夜间更舒适': 'Low-light dark gray UI, easier at night',
  '随 Windows 的浅色 / 深色设置': 'Follow the Windows light / dark setting',
  '主题色': 'Accent color',
  '用于选中态、焦点环、链接与强调元素；主按钮保持黑白，不随主题色变化。':
    'Used for selection, focus rings, links and accents; primary buttons stay black & white.',
  '蓝': 'Blue',
  '紫': 'Violet',
  '翠绿': 'Emerald',
  '琥珀': 'Amber',
  '玫红': 'Rose',
  '石墨': 'Graphite',
  '实时预览': 'Live preview',
  '下面这些控件会随主题与主题色实时变化。': 'These controls update live with theme and accent color.',
  '按钮': 'Button',
  '主按钮': 'Primary',
  '次按钮': 'Secondary',
  '危险': 'Danger',
  '输入框': 'Input',
  '输入框示例…': 'Sample input…',
  '开关与标签': 'Switch & badge',
  '标签': 'Badge',
  '链接文字': 'Link text',
  '卡片': 'Card',
  '小卡片标题': 'Small card title',
  '说明文字会随主题变化。': 'Description text follows the theme.',
  '表情': 'Emotes',
  '「表情」动作可发送的图片反应（最多 8 个）：图标为图片（dataURL ≤ 600KB 字符），音效可选（≤ 600KB 字符），时长 0.8~5 秒。':
    'Image reactions for the Emote action (up to 8): icon is an image (dataURL ≤ 600KB chars), sound optional (≤ 600KB chars), duration 0.8–5 s.',
  '1~8 字': '1–8 chars',
  '时长': 'Duration',
  '图标必选（图片 ≤ 600KB）；音效可选（≤ 600KB）': 'Icon required (image ≤ 600KB); sound optional (≤ 600KB)',
  '添加表情': 'Add emote',
  // —— 关于页
  '操作': 'Controls',
  '截图助手：可选哪些信号触发截屏（截图助手窗口 → 右上角「模型设置」里勾选，默认只选「敌人消失」）；回答流式输出，可复制 / 重新生成；历史对话可搜索、重命名、导出 Markdown':
    'Screenshot assistant: choose which pings trigger a capture (assistant window → top-right "Model settings"; default is Enemy Missing only); streaming answers, copy / regenerate; history search, rename, export Markdown',
  '更新': 'Update',
  '检查更新': 'Check for updates',
  '前往下载': 'Download',
  '正在检查…': 'Checking…',
  '素材与许可': 'Assets & license',
  '图标与音效素材版权归 Riot Games, Inc. 所有（见 NOTICE）': 'Icon and sound assets are © Riot Games, Inc. (see NOTICE)',
  'VeeDeck —— 桌面信号转盘（Electron + TypeScript 版）': 'VeeDeck — desktop ping wheel (Electron + TypeScript)',
  '代码以 MIT License 发布': 'Code released under MIT License',
  '桌面信号转盘 · Electron + TypeScript': 'Desktop ping wheel · Electron + TypeScript',
  // —— 底部 / 引导
  '改动即时保存': 'Changes save instantly',
  '恢复默认': 'Restore defaults',
  '完成': 'Done',
  '欢迎使用 VeeDeck': 'Welcome to VeeDeck',
  '三步上手，之后可在设置里随时调整。': 'Three quick steps; you can adjust everything later in Settings.',
  '鼠标滑向想要的信号扇区': 'Slide the mouse to the ping sector',
  '松开鼠标即发出信号': 'Release to fire the ping',
  '滚轮切换第 2 页 · 右键 / Esc 取消 · 不移动直接松开发出中心信号':
    'Scroll to switch to page 2 · Right-click / Esc to cancel · Release without moving to fire the center ping',
  '开始使用': 'Get started',
  '界面语言': 'Language',
  '设置窗口与托盘菜单显示的语言。': 'Language used by the settings window and tray menu.',
  '简体中文': '简体中文',
  'English': 'English',
  '导出设置': 'Export settings',
  '导入设置': 'Import settings',
  '备份与迁移': 'Backup & migrate',
  '已导入': 'Imported',
  '已导入设置': 'Settings imported',
  // —— 提示 / 状态消息
  '已保存': 'Saved',
  '已保存自定义信号': 'Custom ping saved',
  '已恢复默认': 'Defaults restored',
  '已开始使用': 'Getting started',
  '已清除音效': 'Sound cleared',
  '已清除音效（点「保存信号」生效）': 'Sound cleared (click "Save ping" to apply)',
  '已删除表情': 'Emote deleted',
  '已删除一条': 'Deleted one',
  '已添加，可继续添加下一个': 'Added. You can add another',
  '已添加表情': 'Emote added',
  '已添加一条，填写后自动保存': 'Added. Saves automatically once filled',
  '已选择图标（点「保存信号」生效）': 'Icon selected (click "Save ping" to apply)',
  '已选择图标（点「添加表情」生效）': 'Icon selected (click "Add emote" to apply)',
  '已选择音效（点「保存信号」生效）': 'Sound selected (click "Save ping" to apply)',
  '已选择音效（点「添加表情」生效）': 'Sound selected (click "Add emote" to apply)',
  '保存失败': 'Save failed',
  '检查失败：': 'Check failed: ',
  '网络不可用': 'Network unavailable',
  '请按下快捷键…': 'Press the shortcut…',
  '请按下新快捷键…': 'Press the new shortcut…',
  '请填写表情名称': 'Enter an emote name',
  '请填写表情名称（1~8 字）': 'Enter an emote name (1–8 chars)',
  '请填写信号名字（1~16 字）': 'Enter a ping name (1–16 chars)',
  '请先录制快捷键': 'Record a shortcut first',
  '请选择表情图标（图片）': 'Choose an emote icon (image)',
  '请选择图标文件': 'Choose an icon file',
  '请选择信号': 'Choose a ping',
  '读取图标文件失败': 'Failed to read icon file',
  '读取音效文件失败': 'Failed to read sound file',
  '图标必须是图片文件': 'Icon must be an image file',
  '音效必须是音频文件': 'Sound must be an audio file',
  '当前版本不支持表情管理': 'Emote management not supported in this version',
  '当前版本不支持检查更新': 'Update check not supported in this version',
  '当前版本不支持自定义信号': 'Custom pings not supported in this version',
  // 信号默认名
  '撤退': 'Retreat',
  '推线': 'Push',
  '正在赶来': 'On My Way',
  '全力进攻': 'All In',
  '请求支援': 'Assist Me',
  '需要视野': 'Need Vision',
  '敌人消失': 'Enemy Missing',
  '敌人视野': 'Enemy Vision',
  '默认信号': 'Generic',
  '诱敌': 'Bait',
  '视野已清': 'Vision Cleared',
  '标记目标': 'Target',
  '停止': 'Get Back',
  // 动作名
  '截屏': 'Screenshot',
  '定时提醒': 'Reminder',
  '取色器': 'Color picker',
  '媒体控制': 'Media',
  '剪贴板历史': 'Clipboard',
  '静音': 'Mute',
  'OCR 取字': 'OCR',
  '放大镜': 'Magnifier',
  '便签': 'Note',
  '翻译剪贴板': 'Translate',
  '计时器': 'Timer',
  '信号': 'Pings',
  '动作': 'Actions',
};

/** 带变量的模板规则（用 {} 占位，按顺序匹配） */
const RULES: Array<[RegExp, string]> = [
  [/^第 (\d+) 页$/, 'Page $1'],
  [/^已是最新版本 v(.+)$/, 'Up to date (v$1)'],
  [/^发现新版本 v(.+)（当前 v(.+)）$/, 'New version v$1 available (current v$2)'],
  [/^该键不可用，已回退 (.+)$/, 'Key unavailable, fell back to $1'],
  [/^鼠标侧键 (\d+)$/, 'Mouse button $1'],
  [/^最多 (\d+) 条快捷信号$/, 'Up to $1 quick pings'],
  [/^最多 (\d+) 条快捷语$/, 'Up to $1 quick phrases'],
  [/^最多 (\d+) 个表情$/, 'Up to $1 emotes'],
  [/^快捷语 (\d+)$/, 'Phrase $1'],
  [/^快捷语 (\d+)（1~(\d+) 字）$/, 'Phrase $1 (1–$2 chars)'],
  [/^正在编辑「(.+)」$/, 'Editing "$1"'],
  [/^已删除自定义信号「(.+)」$/, 'Custom ping "$1" deleted'],
  [/^图标 dataURL 超过 (\d+) 字符$/, 'Icon dataURL exceeds $1 chars'],
  [/^音效 dataURL 超过 (\d+) 字符$/, 'Sound dataURL exceeds $1 chars'],
  [/^图标文件过大（dataURL 超过 (\d+) 字符）$/, 'Icon file too large (dataURL exceeds $1 chars)'],
  [/^音效文件过大（dataURL 超过 (\d+) 字符）$/, 'Sound file too large (dataURL exceeds $1 chars)'],
  [/^有效 (\d+) 条 \/ 上限 (\d+) 条；空行与首尾空白保存时自动清理$/, '$1 valid / limit $2; blank lines and outer spaces are trimmed on save'],
  [/^按住「(.+)」呼出转盘$/, 'Hold "$1" to open the wheel'],
  [/^(.+) 呼出转盘；打开后不移动直接松开，发出中心信号；「敌人消失」自动截屏交给 AI 助手$/, '$1 to open the wheel; release without moving to fire the center ping; "Enemy Missing" auto-screenshots and hands it to the AI assistant'],
  [/^(\d+) 秒 · (.+)$/, '$1 s · $2'],
  [/^(\d+) 分钟$/, '$1 min'],
  [/^已导出：(.+)$/, 'Exported: $1'],
  [/^导出失败：(.+)$/, 'Export failed: $1'],
  [/^导入失败：(.+)$/, 'Import failed: $1'],
  [/^保存失败：无法写入 config\.json（(.*)）$/, 'Save failed: cannot write config.json ($1)'],
  [/^保存失败：无法写入 config\.json$/, 'Save failed: cannot write config.json'],
];

function translateCore(core: string): string | null {
  const direct = DICT[core];
  if (direct !== undefined) return direct;
  for (const [re, rep] of RULES) {
    if (re.test(core)) return core.replace(re, rep as any);
  }
  return null;
}

/** 翻译一段文本（保留首尾空白）；未命中返回原串 */
export function trText(s: string): string {
  if (lang !== 'en') return s;
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
  if (!m) return s;
  const core = m[2];
  if (!core || !/[\u4e00-\u9fff]/.test(core)) return s;
  const hit = translateCore(core);
  return hit === null ? s : m[1] + hit + m[3];
}

const ATTRS = ['placeholder', 'title', 'aria-label'];

function trNode(root: Node): void {
  if (lang !== 'en' || !root) return;
  if (root.nodeType === Node.TEXT_NODE) {
    const t = root as Text;
    const v = t.nodeValue || '';
    const nv = trText(v);
    if (nv !== v) t.nodeValue = nv;
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const el = root as Element;
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (v) {
      const nv = trText(v);
      if (nv !== v) el.setAttribute(a, nv);
    }
  }
  if (el.tagName === 'OPTGROUP') {
    const v = el.getAttribute('label');
    if (v) {
      const nv = trText(v);
      if (nv !== v) el.setAttribute('label', nv);
    }
  }
  for (const c of Array.from(el.childNodes)) trNode(c);
}

export function translateDom(root: Node = document.body): void {
  if (lang === 'en') trNode(root);
}

let observing = false;

/** 初次翻译 + 监听后续 DOM 变动自动翻译（只需调一次） */
export function installI18n(): void {
  translateDom(document.body);
  if (observing) return;
  observing = true;
  if (typeof MutationObserver === 'undefined' || !document.body) return;
  const mo = new MutationObserver((muts) => {
    if (lang !== 'en') return;
    for (const mut of muts) {
      if (mut.type === 'childList') {
        mut.addedNodes.forEach((n) => trNode(n));
      } else if (mut.type === 'characterData') {
        trNode(mut.target);
      } else if (mut.type === 'attributes' && mut.target.nodeType === Node.ELEMENT_NODE) {
        trNode(mut.target);
      }
    }
  });
  mo.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['placeholder', 'title', 'aria-label', 'label'],
  });
}
