# VeeDeck — 项目约定与团队分工

桌面 8 扇区信号转盘 + 「敌人消失」自动截屏 AI 截图助手（LoL 风格，原创图标/占位素材）。
技术栈：Electron 33 + TypeScript 5 + esbuild（`build.mjs`）+ uiohook-napi + koffi（Win32 FFI）。

## 目录速览

- `src/main/index.ts` — 入口/组装：单实例、uiohook 事件分发（keydown/keyup/mousedown/mouseup/wheel）、托盘、ask/settings 窗口、IPC；轮盘翻页（滚轮 / Tab，`cycleWheelPage`）、打开默认页（`wheelOpenPage` / `lastWheelPage`）、独立热键 `quickKeys`、重发 `repeatKey`（键盘 + 鼠标侧键）、取消 `cancelWheel`、中键截屏问 AI `middleAsk`、统一发信号 `firePing`、二级小轮盘（`wheelState.mode='sub'`）、动作上下文 `buildActionCtx()`（注入 `snip`/`capture`/`toast`/`overlaySend`/`overlayRaise`/`overlayLowerIn`/`overlaySetCaptureExcluded` 等）
- `src/main/overlayHost.ts` — 覆盖层窗口宿主（每屏一个透明窗）：`buildOverlays` / `overlayFor` / `overlaySend` / `overlaySettings` / `pushSettingsToOverlays` / `raiseOverlay` / `lowerOverlays` / `lowerOverlaysIn` / `hideOverlaysForCapture` / `restoreOverlaysAfterCapture` / `toast`；启动时 `initOverlayHost({ getSettings })` 注入设置读取器（必须早于 `buildOverlays`）
- `src/main/capture.ts` — 固定区域截屏 `captureRegion`（串行队列 + 隐藏覆盖层 60ms + GDI/desktopCapturer 兜底）+ `getLastCapture` / `setLastCapture`（截图几何，反 ping 换算坐标用）
- `src/main/log.ts` — `logLine`（追加写 veedeck.log）+ 前台窗口判定 `fgClass` / `isTypingContext`（koffi user32）
- `src/main/hotkeySpec.ts` — `parseTrigger(keys, str)` / `modsMatch` / `vkForName` + `TriggerSpec` / `QuickSpec`（配置串 → uiohook 键码 / 鼠标侧键）
- `src/main/screenCapture.ts` 抓屏（GDI）｜`ime.ts` 输入法｜`fullscreen.ts` 全屏检测｜`swallowHook.ts` 吞触发键
- `src/main/llm.ts` LLM 调用/提示词/标题总结（+ `translateText` / `ocrImage`）｜`agent.ts` 多 agent 工具流｜`conversations.ts` 历史会话｜`markdown.ts` Markdown+KaTeX｜`trigger.ts` 快捷键解析/文案｜`trayMenu.ts` 托盘菜单模板（含定时倒计时 / 立即查看 / 取消）
- `src/main/settings.ts` — config.json 读写：`wheelPages`/`center`/`sound`/`tick`/`askEnabled`/`askSignals`/`baseUrl`/`model`/`apiKey`/`pingSizePx`/`pingDurationS`/`triggerKey`/`volume`/`pauseFullscreen`/`autoLaunch`/`swallowTrigger`/`quickKeys`/`repeatKey`/`deadZoneCenter`/`onboarded`/`themeMode`/`accentColor`/`quickPhrases`/`wheelSizePx`/`wheelOpenPage`/`wheelLayoutVersion`；`normWheelPages`（旧 `wheel` 迁移 + 第 2 页旧默认升级工具页）、`normQuickKeys`/`normRepeatKey`/`canonicalQuickKey`、`cleanupPingRefs`；**`normalizeSettings(raw)` 是唯一归一化入口**（`loadSettings` 和设置页 save/reset 共用）
- `src/main/pingsRegistry.ts` — 自定义信号注册表：读写 `userData/custom-pings.json`（`{ version: 1, pings: CustomPing[] }`），导出 `getCustomPings`/`saveCustomPings`/`normalizeCustomPings`/`isKnownPingId`/`getPingDef`/`allPingDefs`；**不 import `settings.ts`**（避免循环依赖）
- `src/main/emotesRegistry.ts` — 表情注册表：`userData/emotes.json`（`{ version: 1, emotes: EmoteDef[] }`），≤8 条、名称 1~8 字、图标 `data:image/` ≤600000、音效 `data:audio/` ≤600000、时长 800~5000ms（默认 1800）；同样不 import `settings.ts`
- `src/main/wheelActions.ts` — 14 个轮盘动作执行（`runAction`）+ 二级小轮盘选项 `submenuOf`；定时提醒/计时器（`userData/timers.json` + 系统通知 + 可选截屏回看）、剪贴板历史（`clipboard-history.json`，≤20 条，700ms 采样）、便签（`notes.md` 追加）、放大镜（120×80 → 360×240，6000ms）、取色 `readPixelAtCursor`、媒体键/静音 `sendVk`、OCR/翻译（需 API Key）、表情 `emote:spawn`、`shot`（先 `c.snip(displayId)` 框选，再按 copy / ask / save 处理）；`toast()` 默认 2000ms，可带 `{img,sub,x,y}` 变预览卡
- `src/main/snip.ts` — 框选截图：`openSnip(displayId)` 冻结当前显示器整屏（`captureScreenRect`）+ 无边框置顶选区窗（`renderer/snip` + `preload/snip.ts`），`registerSnipIpc()` 只认当前 `snipWin.webContents`；`snip:done` 的 DIP 坐标按 `全屏PNG 宽 / display.bounds 宽` 换算成物理像素后 `nativeImage.crop`，返回 `{ png, x, y, w, h }`（x/y = 选区中心 DIP，供预览卡锚点）；`beginSnipHold`/`endSnipHold` 把「藏覆盖层 + 等 90ms」的准备期也算进 `isSnipActive()`
- `src/main/windowTheme.ts` — 主题：`nativeTheme.themeSource` + 窗口背景（`#ffffff`/`#0f1115`）+ DWM 原生标题栏（`DwmSetWindowAttribute`）、`themeState()`、`broadcastTheme()`
- `src/shared/pings.ts` — 内置 13 个 `PingDef`、`DEFAULT_WHEEL`/`DEFAULT_WHEEL_2`（工具页 8 个动作槽 `act:*`）/`LEGACY_DEFAULT_WHEEL_2`/`WHEEL_PAGES`/`CustomPing`、`iconSrc`/`soundSrc`（`data:`/`http(s):` 原样返回，内置名转相对 URL）
- `src/shared/actions.ts` — 14 个 `ActionId` + `ACTIONS`（名称 / 说明 / 内联 SVG 图标 / 是否子菜单）、`actionSlot`/`actionOfSlot`/`actionById`｜`src/shared/wheelGeometry.ts` 扇区与中心死区判定
- `src/renderer/theme.css` — 全站共享设计 tokens + 基础组件（浅色/深色双主题 + 6 套主题色；`ask` 与 `settings` 都 link 它，页面 css 只放专属布局）
- `src/renderer/theme.ts` — `applyTheme`（`html[data-theme]`/`data-accent`）/ `ACCENTS` / `cachedTheme` / `resolveDark`
- `src/renderer/{overlay,ask,settings,snip}` — 转盘（`overlay/main.ts` 页切换 + 页码标签 + `#wheelTip` 功能提示 + 子轮盘 + toast 预览卡 + 放大镜 + 表情；`wheel.ts` SVG 扇区与 `itemTxt` 功能名 / 子轮盘标签；`pingEffect.ts` 文字气泡）/ 截图助手（浅色极简，接入 theme.css）/ 设置页（浅色现代风：侧栏 5 页 = 轮盘布局 / 效果 / 截图助手 / 外观 / 关于 + 白卡片 + 两页页签 + 打开默认页 + 拖拽交换、自定义信号卡片、快捷发信号、快捷语、主题模式/主题色/表情管理、首次引导浮层）/ 框选选区窗（冻结画面 + 十字准星 + 选区框 + 尺寸角标）
- `src/preload/*.ts` — 渲染层 IPC 桥（`overlay.ts` 白名单：`overlay:settings` / `wheel:open` / `wheel:move` / `wheel:close` / `wheel:page` / `wheel:submenu` / `ping:spawn` / `toast:show` / `zoom:frame` / `zoom:close` / `emote:spawn`；`settings.ts`：`listCustomPings`/`saveCustomPings` → `pings:list`/`pings:save`，`listEmotes`/`saveEmotes` → `emotes:list`/`emotes:save`，`onTheme` ← `theme:changed`；`ask.ts`：`onTheme`；`snip.ts`：`onImage`/`done`/`cancel` → `snip:image`/`snip:done`/`snip:cancel`）
- `build/icon.{png,ico}` + `tools/make_icon.py` — 应用图标（雷达 ping：中心黄点 + 同心弧 + 四角取景框）
- `tmp/` — 临时/测试脚本（gitignored）｜`docs/media/` — README 截图｜`docs/PROJECT_LOG.md` — 项目日志与交付状态（每次大改动末尾补一条）
- `scripts/patch-exe.mjs` — 打包后写 exe 图标/版本（rcedit）｜`scripts/patch-portable-template.mjs` — 便携版模板修补（见下）

## 常用命令

```bash
npx tsc --noEmit          # 类型检查
node build.mjs            # 构建 dist/（esbuild 打包主进程/预加载/渲染层）
node build.mjs --no-riot  # 同上，强制只用自制占位素材
npm run pack              # 重打包：dir → patch-exe → patch-portable-template → nsis+portable（release/）
npm run pack:clean        # 同上，强制不含原版素材
```

**产品改动后必须重打包**（用户双击的是 `release\` 里的 exe）。打包注意：
- 本机 winCodeSign 解压会因符号链接权限失败 → 打包配置里 `win.signAndEditExecutable: false`，改用 `scripts/patch-exe.mjs`（rcedit）只给 `release/win-unpacked/VeeDeck.exe` 写图标和版本，再用 `--prepackaged release/win-unpacked` 生成 nsis/portable。
- **绝不要**对 86MB 的 Setup/Portable 外壳 exe 跑 rcedit（会把文件写坏成 ~100KB；外壳图标/版本 electron-builder 自己会写）。
- **便携版解压目录必须是每进程唯一的 `$PLUGINSDIR\app`**：electron-builder 26 的 `portable.unpackDirName:false` 实际不生效（仍生成固定 ksuid `%TEMP%\3N…`）；同版本再次双击时 NSIS `RMDir /r $INSTDIR` 会删掉正在运行实例的目录 → 旧实例子进程报「找不到 ffmpeg.dll」。`scripts/patch-portable-template.mjs` 在打包前幂等修补 `node_modules/app-builder-lib/templates/nsis/portable.nsi`（加 `InitPluginsDir`、去掉 `UNPACK_DIR_NAME` 分支），`pack`/`pack:clean` 已包含。
- 产物：`release/VeeDeck-Setup-<ver>.exe`、`release/VeeDeck-Portable-<ver>.exe`；便携版配置/日志在 `release/config.json`、`release/veedeck.log`。

## 关键约定 / 坑

- 透明覆盖层闲置必须 `win.hide()`（"非置顶但可见"在 Windows 上会被画成不透明灰底 → 桌面发灰）。闲置/临时置顶逻辑在 `index.ts` 的 `raiseOverlay` / `lowerOverlays`。
- **settings 新字段与旧配置迁移**：`wheel` 已删除，改为 `wheelPages: PingId[][]`（长度 2、每页 8 槽、页内不重复，两页之间可重复；槽位可以是信号 id 或动作槽 `act:<ActionId>`）；旧 `wheel` 合法时 `normWheelPages` 迁移为 `[wheel, DEFAULT_WHEEL_2]`，否则两页默认。`wheelLayoutVersion`（默认 2）：`<2` 且第 2 页仍等于 `LEGACY_DEFAULT_WHEEL_2` 时加载自动升为新 `DEFAULT_WHEEL_2`（工具页），用户自定义过的第 2 页不动。`saveSettings` 不再写出 `wheel`。新增字段：`quickKeys`（最多 12 条）、`repeatKey`（默认 `Ctrl+Alt+R`）、`deadZoneCenter`（默认 `false`）、`onboarded`（默认 `false`）、`themeMode`（`light`/`dark`/`system`，默认 `light`）、`accentColor`（6 套，默认 `blue`）、`quickPhrases`（≤8 条，每条 1~40 字）、`wheelSizePx`（300~900，默认 576）、`wheelOpenPage`（`first`/`second`/`last`，默认 `first`）。`loadSettings` 与 `index.ts` 的 `normalize` 都要做归一化。
- **quickKeys / repeatKey 校验**（`settings.ts` 的 `canonicalQuickKey`）：必须能通过 `canonicalTrigger`，且拒绝"无修饰的普通单键"（如 `V`）；只接受带修饰键组合、`F1`~`F24` 单键、`Mouse4`/`Mouse5`。`quickKeys` 里 `ping` 必须 `isKnownPingId`，同一个规范键只保留第一条，不合法条目直接丢弃；`repeatKey` 不合法回退 `Ctrl+Alt+R`。`repeatKey` 键盘组合在 `onKeyDown` 匹配（按住不连发），鼠标侧键在 `onMouseDown` 匹配（`repeatSpec.kind === 'mouse'`，按下触发一次）。
- **自定义信号**：存 `app.getPath('userData')/custom-pings.json`（本机是 `%APPDATA%\VeeDeck\custom-pings.json`，与 `conversations.json` 同目录；不随 exe 走）。归一化：最多 32 条、`id` 匹配 `/^custom:[a-z0-9]{4,24}$/i` 且不重复、`name` 取前 16 字（空则丢弃）、`color` 非法回退 `#2e8bff`、`icon` 必须是 `data:image/` 且 ≤ 900000 字符（否则回退 `generic_ping`）、`sound` 必须是 `data:audio/` 且 ≤ 3000000 字符（否则静音）。`askSignals` 仍只接受内置信号；删除自定义信号后 `cleanupPingRefs` 清理 `wheelPages`/`center`/`askSignals`/`quickKeys` 里的失效引用。
- **主题**：`settings.themeMode`（`light`/`dark`/`system`，默认 `light`）与 `accentColor`（`blue`/`violet`/`emerald`/`amber`/`rose`/`graphite`，默认 `blue`）。`windowTheme.ts` 的 `applyTheme(mode, accent)` 设 `nativeTheme.themeSource`、窗口背景（`#ffffff`/`#0f1115`）和 DWM 标题栏（`DWMWA_USE_IMMERSIVE_DARK_MODE`=20 + Win11 `CAPTION_COLOR`=35/`TEXT_COLOR`=36，失败静默降级）；`app:meta` 带 `theme`，`settings:save/reset` 后广播 `theme:changed`；preload 两处都有 `onTheme`。`settings:reset` 保留 `apiKey` 与 `onboarded`。渲染层用 `theme.ts` 的 `applyTheme` 写 `html[data-theme]/data-accent`，启动前先读 `localStorage['pw.theme']` 缓存避免闪；`theme.css` 是唯一 token 来源（页面 css 不要硬编码颜色）。覆盖层 HUD 不参与主题。
- **框选截图**：轮盘动作 `shot` 选完 copy/ask/save 后调 `openSnip(displayId)`（`src/main/snip.ts`）→ 先 `lowerOverlays()` 立即隐藏全部覆盖层并 `await 90ms` 让 DWM 合成一帧，再冻结整屏 PNG + 无边框置顶 `renderer/snip` 窗口（`preload/snip.ts`，IPC `snip:image` / `snip:done` / `snip:cancel`，只接受当前框选窗 webContents）→ 左键拖拽选区（<8px 复位）/ 右键·Esc 取消 → 主进程用 `nativeImage.crop` 按 `全屏PNG 宽 / display.bounds 宽` 比例裁物理像素（不重抓屏，避免把选区窗截入）。1.7.1 修：`buildActionCtx().snip` 先藏覆盖层再抓底图（否则 50ms 淡出的转盘会被冻进画面），`raiseOverlay` 兜底 `setOpacity(1)`。`build.mjs` 的 preload/renderer 列表和 `dist` 已含 `snip`；`ActionCtx.snip()` 注入 `openSnip`。
- **轮盘动作**：槽位可为信号或 `act:<id>`；二级小轮盘协议主进程→overlay `wheel:submenu {title, items:[{key,label}]}`（左键确认 slice、右键/Esc 取消、滚轮不翻页、子项 0 不进子轮盘直接 toast）。overlay 事件还有 `toast:show {text,color,ms}`（带图时额外 `img`/`sub`/`x`/`y` → `.toast.has-img` 截图预览卡）、`zoom:frame {img,x,y}`/`zoom:close`、`emote:spawn {icon,name,sound,x,y,durationMs}`（`preload/overlay.ts` 白名单必须含这些）；overlay 还有 `#wheelTip` 悬停功能提示胶囊与每槽 `itemTxt` 功能名（动作槽；二级小轮盘隐藏）。`overlaySettings` 动作项为 `{id:'act:<id>', name, icon, action:true}` + `wheelSizePx`。设置字段：`quickPhrases`（≤8 条，每条 1~40 字）、`wheelSizePx`（300~900，默认 576）、`wheelOpenPage`（first/second/last，默认 first；打开轮盘默认页，last=进程内 `lastWheelPage`）、`wheelLayoutVersion`（默认 2，旧第 2 页=旧默认时自动升级工具页）；`settings:reset` 保留 `apiKey` 与 `onboarded`。轮盘打开时滚轮或 Tab 调 `cycleWheelPage()` 翻页（二级小轮盘不翻页）。
- **首次使用引导**：`!settings.onboarded` 时启动 800ms 后自动 `openSettings()`，设置页显示 3 步引导浮层，点「开始使用」置 `onboarded=true`；测试/脚本用环境变量 `VEEDECK_NO_ONBOARD=1` 跳过。`settings:reset` 保留 `onboarded` 与 `apiKey`，`quickKeys` 清空，自定义信号（单独文件）不重置。
- **轮盘行为**：`wheel:open` 的 `page` 按 `wheelOpenPage` 计算（first=0 / second=1 / last=`lastWheelPage`）；uiohook `wheel` 只认竖向滚动（横向不翻页）和 Tab 都走 `cycleWheelPage()`（`(page+1) % WHEEL_PAGES`，滚轮 150ms 防抖，二级小轮盘 `mode==='sub'` 时不翻页）；`Esc`/右键 `cancelWheel`，中键 `middleAsk`（取消后在轮盘中心截屏走自动分析）；中心死区半径 `WHEEL.innerR * wheelScale()`（`wheelSizePx/576`），默认取消、`deadZoneCenter=true` 才发中心信号，位移 < 8px 恒发中心信号；`firePing` 对同信号 250ms 去重并记录 `lastPingId`；放大镜期间任意键鼠先 `stopZoom()`。
- koffi 结构体必须全局唯一命名（已有 `PwFsRect` / `PwFsMonitorInfo`），重名会报 duplicate type name。
- 钩子/uiohook 回调里不要阻塞；吞键钩子只吞"带修饰键的触发快捷键"的主键（普通 V 永远不吞）。
- `config.json`（开发在项目根，打包版在 `release/`）可能存有 API Key：**绝不提交/外泄**（已 gitignore）。
- Riot 的 LoL 图标/音效不得随仓库分发；默认用 `assets_fallback/` 自制占位素材，用户可运行 `scripts/fetch-assets.mjs` 自取。
- Windows 路径在 git-bash 里给原生程序（node/python/electron）要用 `C:/...` 或 `C:\...`，不要 `/c/...`；git-bash 里的 `start` 会绑住 shell，启动 exe 用 PowerShell `Start-Process`。
- 测试/截图用离屏窗口（`show: false` + `capturePage`），测试完清理 `VeeDeck`/`electron` 进程；验证图片用 vision 亲自看，不猜。

## 用户偏好

- 中文交流、直接、不堆客套；汇报：改了什么 / 怎么验证的 / 还剩什么。
- 视觉：极简、白底黑字、无 emoji、不要转盘模样的图标、不要与别的项目雷同。
- 要"真东西"：先查证/实测再动手，拒绝凭印象猜测；改动后要真实运行验证。
- 用户当前在用的是 Hermes 桌面版 App（Electron），桌面版能渲染图片时就用图片给结论（截图放 `docs/media/` 或 `tmp/`）。
