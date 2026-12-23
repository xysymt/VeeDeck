# VeeDeck (Electron + TypeScript)

桌面信号转盘：**按住 V** 呼出转盘 → 滑动鼠标选方向（滚轮翻页）→ 松开在呼出位置发出信号。发出**「敌人消失」**会自动截屏，交给 AI **自己判断你要做什么并直接给结果**。

> 用 Electron + TypeScript 实现（SVG 锯齿扇区 + CSS 关键帧动画）。
> 默认使用**自制占位图标/音效**；原版游戏素材不随仓库分发，需自行获取（见「素材来源与版权」）。

<p align="center">
  <img src="build/icon.png" width="96" alt="VeeDeck 图标：雷达式 ping（中心信号点 + 同心扩散环 + 取景角标）">
</p>

<p align="center">
  <img src="docs/media/wheel.png" width="420" alt="按住快捷键呼出的 8 扇区信号转盘（第 1 页 / 共 2 页）">
  <img src="docs/media/assistant.png" width="520" alt="截图助手：左侧截图和历史对话，右侧多轮问答与思考过程">
</p>

<p align="center">
  <img src="docs/media/settings.png" width="420" alt="设置页：浅色极简，轮盘布局（第 2 页 · 工具）与自定义信号">
  <img src="docs/media/tools.png" width="420" alt="轮盘第 2 页「工具」：8 个动作 + 功能名 + 悬停说明胶囊">
</p>

<p align="center">
  <img src="docs/media/snip.png" width="420" alt="框选截图：冻结画面 + 选区框 + 尺寸角标">
  <img src="docs/media/shot-preview.png" width="420" alt="截图预览卡：缩略图 + 「截图已复制到剪贴板 · Ctrl+V 粘贴」">
</p>

## 安装（用打包好的版本）

- **推荐：安装版** `VeeDeck-Setup-<version>.exe` —— 可以选择安装目录，自动创建开始菜单/桌面快捷方式，能从设置里开**开机自启**。
- **便携版** `VeeDeck-Portable-<version>.exe` —— 单文件，双击即用，不写注册表；便携版的"开机自启"会指向这个 exe 的实际位置。
- 需要 **Windows 10/11 64 位**。
- 两个 exe 都没有代码签名，Windows SmartScreen 会提示"已保护你的电脑"：点 **更多信息 → 仍要运行**。

## 开发 / 打包

```bash
npm install
npm start                # 开发运行（有 assets/ 用原版素材，否则自动用自制占位素材）
npm run fetch-assets     # 可选：下载原版图标/音效到 assets/（见「素材来源与版权」）
npm run pack             # 打包：release/VeeDeck-Setup-*.exe + release/VeeDeck-Portable-*.exe
npm run pack:clean       # 同上，但强制不含原版素材（只含自制占位素材）
npm run typecheck        # 类型检查
```

打包流程说明：`pack` = 先 `electron-builder --win dir` 生成 `release/win-unpacked`，用 `scripts/patch-exe.mjs`（rcedit）写入**图标和版本信息**，再用 `scripts/patch-portable-template.mjs` 修补便携版模板（见「打包/便携版注意」），最后用 `--prepackaged` 生成安装包和便携版。之所以分两步，是因为本机 `winCodeSign` 解压会因符号链接权限失败；有正常签名环境的机器可以改用 `signAndEditExecutable: true` 一步打包。

## 目录结构

```
src/
├── shared/          wheelGeometry.ts(轮盘几何) pings.ts(信号库:内置 13 个 PingDef / 贴图 / 音效 / 颜色，
│                    以及 iconSrc/soundSrc/DEFAULT_WHEEL_2/LEGACY_DEFAULT_WHEEL_2/WHEEL_PAGES/CustomPing)
│                    actions.ts(轮盘动作槽位 act:<ActionId>：14 个动作定义（名称/说明/内联 SVG 图标/是否子菜单），
│                                actionSlot/actionOfSlot/actionById)
├── main/            index.ts(入口/组装:单实例/uiohook 事件分发/托盘/ask与settings窗口/IPC；轮盘翻页(滚轮+Tab)/默认页/独立热键/
│                                重发/取消/中键截屏/二级小轮盘/actions 上下文 buildActionCtx)
│                    overlayHost.ts(覆盖层窗口宿主：每屏一个透明窗 + 临时置顶/隐藏/截屏隐藏计数/toast；initOverlayHost 注入设置)
│                    capture.ts(固定区域截屏 captureRegion：串行队列 + 隐藏覆盖层 + GDI/desktopCapturer 兜底 + lastCapture)
│                    log.ts(日志 logLine + 前台窗口/输入场景判定 fgClass/isTypingContext)
│                    hotkeySpec.ts(快捷键配置串 → uiohook 键码/鼠标侧键：parseTrigger/modsMatch/vkForName + TriggerSpec/QuickSpec)
│                    settings.ts(config.json 读写 + normalizeSettings 唯一归一化入口；wheelPages/...；
│                                旧 wheel 迁移、quickKeys/repeatKey 校验、cleanupPingRefs)
│                    pingsRegistry.ts(自定义信号注册表：userData/custom-pings.json，isKnownPingId/getPingDef/allPingDefs)
│                    wheelActions.ts(轮盘动作：14 个动作执行 + 二级小轮盘执行 + 定时(timers.json)/剪贴板历史/放大镜/取色/媒体键/
│                                框选截图动作/截图预览卡)
│                    snip.ts(框选截图：冻结全屏 + 无边框选区窗 + 按物理像素裁剪；IPC snip:image/done/cancel)
│                    emotesRegistry.ts(表情注册表：userData/emotes.json，最多 8 条，图标/音效 dataURL)
│                    windowTheme.ts(主题：nativeTheme + 窗口背景 + DWM 原生标题栏同步、广播 theme:changed)
│                    llm.ts(LLM 客户端:提示词/额度/标题总结；translateText/ocrImage) agent.ts(多 agent 工具循环)
│                    markdown.ts(Markdown+KaTeX) screenCapture.ts(GDI 抓屏) ime.ts(输入法)
│                    conversations.ts(历史对话存储) fullscreen.ts(全屏检测)
│                    trigger.ts(快捷键解析/文案) trayMenu.ts(托盘菜单模板)
│                    swallowHook.ts(Win 低级键盘钩子:吞掉触发键)
├── preload/         overlay/settings/ask/snip (contextBridge；overlay 白名单含 wheel:page/wheel:submenu/toast:show/zoom:frame/emote:spawn；
│                     settings 含 listCustomPings/saveCustomPings/listEmotes/saveEmotes/onTheme)
└── renderer/
    ├── theme.css    全站共享设计 tokens/基础组件（浅色 + 深色双主题 + 6 套主题色；ask 与 settings 共用）
    ├── theme.ts     applyTheme / ACCENTS / cachedTheme / resolveDark
    ├── overlay/     wheel.ts(SVG轮盘，含功能名小字与二级小轮盘标签) pingEffect.ts(标记动画+文字气泡)
    │                main.ts(页切换/页码标签/功能提示胶囊/子轮盘/toast 预览卡/放大镜/表情) overlay.css(深色玻璃 HUD)
    ├── settings/    设置界面（浅色/深色 + 主题色：侧栏导航 5 页 = 轮盘布局 / 效果 / 截图助手 / 外观 / 关于；
    │                白卡片/segmented 页签/槽位拖拽/信号+动作分组下拉/自定义信号/轮盘尺寸/快捷语/快捷发信号/主题模式+主题色+表情管理/引导浮层）
    ├── ask/         截图助手窗口（浅色极简，接入 theme.css；icon.png 应用图标）
    └── snip/        框选截图窗口（冻结画面 + 拖拽选区 + 尺寸角标，无边框置顶覆盖当前显示器）
assets_fallback/     自制占位图标/音效(MIT，随仓库)
assets/              原版素材(不在仓库；npm run fetch-assets 获取，已 gitignore)
scripts/             fetch-assets.mjs + assets-manifest.json（固定 commit + SHA-256）
                     patch-exe.mjs（打包后写 exe 图标/版本信息）
                     patch-portable-template.mjs（把 electron-builder 便携版解压目录改成每进程独立的 $PLUGINSDIR\app，避免再次双击删掉正在运行实例的目录）
docs/media/          README 截图：wheel.png(轮盘第 1 页) assistant.png(截图助手) settings.png(设置页·浅色)
                     tools.png(轮盘工具页+功能提示) snip.png(框选截图) snip-crop.png(框选裁剪结果)
                     shot-preview.png(截图预览卡) appearance.png(外观页) settings-dark.png(深色设置页)
docs/PROJECT_LOG.md  项目日志 / 交付状态（每次大改动末尾补一条）
tools/               make_fallback_assets.py（生成占位素材）
                     make_icon.py（生成应用图标 build/icon.png + icon.ico）
```

## 信号转盘与快捷键

**呼出与选信号**

- 按住 V（或设置里的呼出快捷键，默认 Alt+V）呼出 8 扇区转盘；鼠标滑向扇区后松开即发信号。信号落在**呼出时**鼠标所在位置（`finishWheel` 用 `wheelState.ox/oy`），不是松手位置。
- **两页轮盘**：第 1 页「常用」默认 = 原 8 个信号（撤退 / 推线 / 正在赶来 / 全力进攻 / 请求支援 / 需要视野 / 敌人消失 / 敌人视野），第 2 页「工具」默认 = 8 个动作（截屏 / 定时提醒 / 快捷语 / 取色器 / 媒体控制 / 剪贴板历史 / 截图助手 / 静音，`shared/pings.ts` 的 `DEFAULT_WHEEL_2`；旧默认信号页保留为 `LEGACY_DEFAULT_WHEEL_2` 仅用于迁移）。转盘打开期间**滚动鼠标滚轮或按 Tab** 切换两页（上滚/下滚都切到下一页，循环；滚轮 150ms 内连续滚动只翻一次；二级小轮盘期间不翻页），轮盘下方显示「第 N 页 / 共 2 页」。转盘整体大小由 `wheelSizePx` 控制（300~900，默认 576；设置 → 效果 → 轮盘尺寸）。
- **打开转盘默认页快捷切换**：设置 → 轮盘布局 →「打开转盘默认显示」：第 1 页 / 第 2 页 / 上次停留页（`wheelOpenPage: 'first' | 'second' | 'last'`，默认 `'first'`）；`'last'` 用进程内 `lastWheelPage` 记忆（重启回到第 1 页）。转盘打开时按 Tab / 滚轮可随时临时切页。
- **动作槽位与二级小轮盘**：槽位可放信号 id 或 `act:<ActionId>`（设置 → 轮盘布局槽位下拉分「信号」「动作」两组）。有子菜单的动作松手后进入二级小轮盘：扇区显示选项文字、中心显示动作名，左键确认（死区内忽略）、右键 / Esc 取消、滚轮不翻页。14 个动作：
  - `shot` 截屏：选「复制到剪贴板 / 问 AI 分析 / 保存为图片」后进入**框选截图**——先抓一块冻结全屏画面并弹无边框选区窗（`src/main/snip.ts` + `renderer/snip/`，`preload/snip.ts`，IPC `snip:image` / `snip:done` / `snip:cancel`），拖动鼠标框选任意区域（白框+外部压暗+实时尺寸角标 `宽 × 高`，左键松开确认；右键 / Esc 取消；< 8px 视为误点复位）；主进程直接从冻结底图按物理像素裁剪（`nativeImage.crop`，不把选区窗截进去）。抓冻结底图前会先把所有覆盖层 `lowerOverlays()`（立即隐藏）并等 90ms，避免把刚关闭的转盘冻进画面（1.7.1 修）。复制/保存完成后在框选区域中心上方弹出**截图预览卡**（缩略图 + 「截图已复制到剪贴板（W×H） · Ctrl+V 粘贴」约 2.8 秒，或「截图已保存（W×H）」+ 完整路径 `%USERPROFILE%\Pictures\VeeDeck\ping-YYYYMMDD-HHmmss.png` 约 3.6 秒）；取消则 toast「已取消截图」；选问 AI 则截取框选区域后新会话 + 打开截图助手自动分析
  - `ward` 定时提醒（15/30/60 分钟；到点系统通知 + 若配置了 AI 则在标记位置截屏开新会话自动分析「定时回看（N 分钟前标记的位置）」；托盘显示倒计时、可「立即查看」「取消」；持久化 `timers.json`）
  - `timer` 计时器（5/15/25 分钟，到点通知）
  - `phrase` 快捷语（`quickPhrases` 最多 8 条，默认「GG / 小心 gank / 打野在哪 / 集合打团 / 我去做视野 / 谢谢」，选中即复制到剪贴板）
  - `clip` 剪贴板历史（每 700ms 记录，最多 20 条，持久化 `clipboard-history.json`，子菜单最近 8 条，选中写回剪贴板）
  - `media` 媒体控制（播放暂停 / 上一首 / 下一首，`keybd_event`）
  - `assistant` 截图助手（新对话 / 历史对话）
  - `mute` 静音（切换系统静音 `VK_VOLUME_MUTE`）
  - `ocr` OCR 取字（截 900×620 → LLM 识别 → 剪贴板 + 气泡显示前 40 字，需 API Key）
  - `picker` 取色器（GDI 取光标像素 → `#rrggbb` 进剪贴板 + 带色点气泡）
  - `zoom` 放大镜（光标周围 120×80 放大到 360×240，约 6 秒，点击 / 按键 / Esc 结束；期间覆盖层用 `WDA_EXCLUDEFROMCAPTURE` 不被抓进画面）
  - `note` 便签（剪贴板文字追加到 `userData/notes.md`，格式 `- [YYYY-MM-DD HH:mm] 文本`）
  - `translate` 翻译剪贴板（LLM 中↔英，译文进剪贴板 + 气泡，需 API Key）
  - `emote` 表情（`emotes.json` 最多 8 条：名称 1~8 字、图标 data:image ≤ 600000、音效可选 data:audio ≤ 600000、时长 800~5000ms；选中在光标处播图片动画 + 音效）
- 所有动作结果通过覆盖层 `toast:show` 提示（深色玻璃胶囊，默认约 2 秒；取色气泡带颜色点）；带图时（截图复制/保存）变成截图预览卡：`{img, sub, x, y}` → `.toast.has-img`（缩略图 + 文字 + 副标题/完整路径，锚定在框选区域中心上方，夹在视口内，图片加载完再定位一次）。
- **轮盘功能提示**：动作槽在转盘扇区图标下方常显功能名小字（截屏 / 定时提醒 / 快捷语 / 取色器 / 媒体控制 / 剪贴板历史 / 截图助手 / 静音；白色描边保证在环上可读，二级小轮盘时隐藏）；悬停任意扇区时，在页码标签下方显示功能提示胶囊：动作 =「名称 · 说明 · 松开进入二级选项」，信号 = 信号名；随滚轮/Tab 翻页即时刷新，进二级小轮盘/关闭即隐藏。
- 设置 → 轮盘布局有「第 1 页 · 常用」「第 2 页 · 工具」两个页签，分别配置 8 个槽位；每个槽位左侧的 `⋮⋮` 手柄可拖到另一槽位交换（页内不重复；下拉选到已在本页别处的信号会自动交换）。
- **取消 / 防误触**：转盘打开时按 `Esc` 或点鼠标右键取消（不发信号）；不移动直接松开（位移 < 8px）仍发中心信号；在中心死区（内环以内、但已离开 8px 阈值；内环半径随 `wheelSizePx` 缩放，默认 576 时 86px，`pickSlice` 用 `WHEEL.innerR * k`）松开默认取消，设置 → 效果打开「中心死区松开发中心信号」（`deadZoneCenter`）后改为发中心信号。二级小轮盘期间：左键确认当前切片（死区内忽略）、右键 / Esc 取消。
- **轮盘中键截屏问 AI**：转盘打开时按鼠标中键 → 取消转盘（不发信号），在轮盘中心位置截屏（900×620 区域，`middleAsk` → `captureRegion`）并走自动分析流程（记一条新会话 + 打开截图助手自动分析）。
- **落地气泡**：每个信号动画都带文字气泡，内容为信号名（如「正在赶来」）；AI 反 ping 时为「信号名 · AI 短标签」（如「正在赶来 · 收到」）。

**快捷发信号（不用开轮盘）**

- 设置 → 效果 → 「快捷发信号（不用打开轮盘）」：选一个信号（内置 + 自定义）、录一个快捷键（键盘组合或鼠标侧键 4/5）、点「添加」；最多 12 条（`quickKeys`）。按下后直接在当前光标处发信号，同样 250ms 内同信号去重，也会走「自动截屏问 AI」的配置。
- 键盘组合按住不连发（keydown 首次触发并置 held，松开复位）；鼠标侧键 mousedown 即发一次。
- 校验：`settings.ts` 的 `canonicalQuickKey` 拒绝「无修饰的普通单键」（如 V），只接受带修饰组合、F1~F24 单键、Mouse4/5；同一个规范键只保留第一条；不合法条目在保存时被主进程丢弃（设置页拿回归一化后的 `settings` 重绘）。

**重发上一个信号**

- 默认 `Ctrl+Alt+R`（设置 → 效果可录制修改或点「默认」恢复），在**当前光标处**重发最近一次发出的信号（`lastPingId`，进程内记忆，重启清空），同样受 250ms 去重约束。
- `repeatKey` 支持键盘组合（`onKeyDown`）或鼠标侧键 4/5（`onMouseDown`）触发；键盘按住不连发，鼠标侧键按下即触发一次。

**自定义信号**

- 设置 → 轮盘布局 → 「自定义信号」卡片：名称（1~16 字）、颜色、图标（PNG / JPEG / WebP / SVG，读成 dataURL）、音效（WAV / MP3 / OGG，可空 = 无声）；支持新建 / 编辑 / 删除。
- 存储：`app.getPath('userData')` 下的 `custom-pings.json`（即 `%APPDATA%\VeeDeck\custom-pings.json`，格式 `{ version: 1, pings: [...] }`），由 `src/main/pingsRegistry.ts` 校验/归一化：最多 32 条、id 形如 `custom:xxxx` 且不重复、图标 dataURL ≤ 900000 字符、音效 dataURL ≤ 3000000 字符（不合法分别回退内置默认图标 / 静音）。
- 自定义信号可用于轮盘槽位、中心和快捷热键；不能用于「哪些信号会截屏问 AI」（`askSignals` 只接受内置 13 个）。删除自定义信号时主进程（`cleanupPingRefs`）把槽位里失效 id 换成该页尚未出现的内置信号，中心回退 `generic`，`quickKeys` 去掉失效条目。

**首次使用引导**

- 新配置 `onboarded` 默认 `false`：首次启动 800ms 后自动打开设置窗口，设置页显示 3 步引导浮层（① 按住呼出键呼出转盘 ② 鼠标滑向想要的信号扇区 ③ 松开即发出信号；附一行「滚轮切换第 2 页 · 右键 / Esc 取消 · 不移动直接松开发出中心信号」），点「开始使用」置 `onboarded=true` 并保存。点「恢复默认」不会重置 `onboarded`。
- 环境变量 `VEEDECK_NO_ONBOARD=1` 可跳过自动打开设置窗口（测试/脚本用）。

**配置迁移**

- 旧 `config.json` 的 `wheel` 字段（8 个已知信号 id 且不重复）自动迁移为 `wheelPages = [wheel, DEFAULT_WHEEL_2]`（`settings.ts` 的 `normWheelPages`）；都没有则用两页默认。`saveSettings` 不再写出 `wheel` 字段。
- `wheelLayoutVersion`（默认 2）：没有该字段或 `<2` 且第 2 页正好等于旧默认 `LEGACY_DEFAULT_WHEEL_2` 时，加载自动升级为工具页并写 `wheelLayoutVersion=2`；用户自定义过的第 2 页不动。

## 打包/便携版注意

- `npm run pack` = `pack:app`（`node build.mjs` + `electron-builder --win dir` + `scripts/patch-exe.mjs` 只 rcedit `release/win-unpacked/VeeDeck.exe`）→ `scripts/patch-portable-template.mjs` → `electron-builder --win nsis portable --prepackaged release/win-unpacked` → `patch-exe`。绝不对 86MB 的 Setup/Portable 外壳跑 rcedit（会写坏文件）。
- **便携版临时目录**：electron-builder 26 的 `portable.unpackDirName: false` 有 bug（仍生成固定 ksuid 目录 `%TEMP%\<ksuid>`），同一版本再次双击便携版时 NSIS 开头的 `RMDir /r $INSTDIR` 会删掉正在运行实例的目录，旧实例子进程重新 exec `VeeDeck.exe` 时报「找不到 ffmpeg.dll − 系统错误」弹窗。`scripts/patch-portable-template.mjs`（打包时自动执行、幂等）把模板改成每次都解压到 `$PLUGINSDIR\app`（每进程独立 `%TEMP%\nsXXXX.tmp\app`，退出自动清理）；1.5.2 起生效。已验证：运行中再次启动便携版只触发 `second-instance` 打开已有实例，不再弹 DLL 错误、旧实例继续正常。
- 被打断（强杀）的便携版会在 `%TEMP%` 留下解压目录（旧版 `%TEMP%\3N…` 约 287MB/个）；正常退出会自动清理。1.5.2 已清理过本机历史残留约 8.3GB。

## 关键实现

- **全局钩子 + 吞键**：`uiohook-napi` 负责监听 keydown/keyup/mousedown/mouseup/wheel 实现"按住拖选"、滚轮翻页、独立热键与重发；带修饰键的唤出快捷键（如 Alt+V）再用一个 Win 低级键盘钩子（`swallowHook.ts`，koffi + `WH_KEYBOARD_LL`）**把它吞掉**，前台应用收不到。普通 V 永不吞（输入框里 v 能正常打）。可在设置 → 效果里关掉"吞掉触发键"。
- **托盘右键菜单**：从「截图助手（历史对话）…」开始（1.7.3 起不再显示顶部两行说明：「按住 V 或 Alt+V 呼出转盘」与「「敌人消失」截屏智能助手」），随后是「设置…」、「暂停（Ctrl+Alt+P）」/「恢复（Ctrl+Alt+P）」（标签随暂停状态切换）、分隔线、禁用的版本行 `VeeDeck v<版本>`（取自 `app.getVersion()`）和「退出」。托盘图标悬停提示同样使用生效快捷键，暂停时显示「已暂停」。在设置里改快捷键或程序回退到 Alt+V 后菜单/提示会立即重建，无需重启。
- **暂停 / 全屏**：`Ctrl+Alt+P` 暂停或恢复整个程序（暂停时仍能按它恢复）；设置里可开"全屏应用时不弹转盘"（默认关：游戏里要用）。
- **鼠标侧键触发**：唤出快捷键可以录成 `Mouse4` / `Mouse5`（鼠标侧键）。
- **音量 / 静音**：信号音效和转盘滴答声共用音量滑条。
- **开机自启**：设置 → 效果里的开关（写入系统登录项；便携版指向真实 exe 路径）。
- **不抢焦点**：覆盖窗 `focusable:false` + `setIgnoreMouseEvents(true)`，鼠标位置用主进程 60fps 轮询 `getCursorScreenPoint()`（DIP），不影响游戏。
- **不挡任务栏**：全屏透明覆盖层平时不置顶（否则会盖住自动隐藏的任务栏——鼠标贴屏幕底部弹不出任务栏，TranslucentTB 时最明显）；只在呼出转盘/发信号的那几秒临时 `setAlwaysOnTop(true,'screen-saver')`，动画播完自动 `setAlwaysOnTop(false)`。
- **多信号触发 AI**：截图助手窗口右上角「模型设置」里可在「哪些信号会截屏问 AI」多选（默认只选「敌人消失」，可多选、可全不选=不自动触发）。选中的任意信号发出时都会自动截屏、在助手新会话里自动分析。
- **截图助手界面（浅色极简）**：白底黑字、无发光/渐变；顶栏是真实应用图标（`renderer/ask/icon.png`）+ 状态药丸；左侧截图与历史对话、右侧多轮问答；模型设置是浅色弹层。截图/附图可点开大图预览（lightbox，点击任意处或 Esc 关闭）。
- **全站浅色极简 UI 设计系统**：`src/renderer/theme.css` 定义统一 tokens（白/浅灰底、近黑文字、单一 #2563eb 强调、细边、圆角 6/8/10/12/14、极轻阴影、统一按钮/输入/开关/keycap/焦点环/细滚动条）；设置窗口（侧栏导航 + 内容限宽 920 居中 + 白卡片 + sticky 底栏 + 浅色首次引导浮层）、关于页、截图助手与设置内嵌页全部统一浅色风格；覆盖层 HUD 保持深色玻璃，页码标签与落地气泡统一深色胶囊样式（细边、不发光）。
- **主题系统（浅色 / 深色 / 跟随系统 + 6 套主题色）**：设置 → 外观 可切换 `themeMode`（light/dark/system，默认 light）与 `accentColor`（蓝/紫/翠绿/琥珀/玫红/石墨，默认蓝），改完立即生效并自动保存。`src/renderer/theme.ts` 写 `html[data-theme]`/`html[data-accent]`，`theme.css` 提供浅色 + 深色两套 tokens 与 6 套 accent（含深色变体）；主进程 `src/main/windowTheme.ts` 同步 `nativeTheme.themeSource`、窗口背景色，并用 DWM（`DwmSetWindowAttribute`：immersive dark mode + Win11 标题栏底色/文字色）把原生标题栏钉成与界面一致（浅 `#ffffff` / 深 `#0f1115`），运行中切换即时生效；`settings:save/reset` 后向所有窗口（含设置页内嵌 ask webview）广播 `theme:changed`。覆盖层 HUD 保持深色玻璃不跟随。
- **流式输出**：截图助手回答逐字流式显示（SSE，`llm.ts` 流式 + `agent.ts` hooks 增量；多 agent 工具循环不变），结束后再做 Markdown + KaTeX 渲染；思考过程实时显示，点「思考过程」标题可折叠/展开（Esc 收起）。
- **回答操作**：每个回答下有「复制」（纯文本到剪贴板）；最后一轮有「重新生成」（用原问题+原截图重跑并原地替换该轮回答，不新增一轮）；回答里的代码块右上角另有「复制」按钮（只复制代码）。
- **历史增强**：历史面板支持搜索（按标题/问题/回答过滤）；条目上右键弹菜单「重命名 / 删除」（行内不再放按钮）；历史栏顶部有 `清空`、`＋`（新对话）；「导出 MD」（把当前会话拼成 Markdown 复制到剪贴板）在输入框下方操作条里。
- **助手里的设置面板**：截图助手窗口顶栏右侧有「模型设置」按钮（齿轮图标），点击打开窗口内的「模型与触发」弹层：启用开关、哪些信号会截屏问 AI、服务商预设、Base URL、模型、API Key（显示/测试连接），改动即时保存；不配 API Key 时输入框上方会出现「去设置模型…」提示条（配好后自动消失）。设置窗口左侧菜单为 轮盘布局 / 效果 / 截图助手 / 外观 / 关于：截图助手页内嵌助手界面（查看/搜索历史、提问、整理），不含模型配置控件；「外观」页是主题模式（浅色 / 深色 / 跟随系统）、6 套主题色、实时预览和表情管理（`emotes.json`，最多 8 条，名称 1~8 字、图标/音效 dataURL ≤ 600000 字符、时长 0.8~5 秒）；「效果」页还含轮盘尺寸、快捷语（`quickPhrases` ≤ 8 条）和快捷发信号。
- **打开截图助手热键**：任意界面按 `Ctrl + Alt + Q`（固定）→ 直接打开/唤出截图助手窗口（不自动截图、不新建会话、不调 AI，和托盘菜单一致），不弹转盘；暂停状态下也可用（`swallowHook.ts` 只吞转盘触发键，`Ctrl+Alt+Q` 的组合仍会传给前台应用）。
- **截图助手输入**：输入框是卡片式（`composer-card`，底部操作条：导出 MD / ＋ 图片 / 分析），支持多轮上下文、Ctrl+V 粘贴/拖入/选择图片附图（最多 4 张），思考过程与结果按轮流式追加显示。
- **单实例**：Electron `requestSingleInstanceLock()`。
- **输入框聚焦时放行 V**：主进程检测到设置/助手窗口前台聚焦时，不弹转盘。
- **反 ping（AI 用信号回你）**：模型可用 `reply_ping(signal, caption)` 在屏幕上播放**该信号真实的图标动画和音效**，并在信号气泡里显示「信号名 · AI 短标签」（类似游戏里 ping 带玩家名）。表态/确认/叫停都用这个，而不是只用文字。
- **多 agent 协作**：主 agent 负责规划和最终答案，可调度三个子 agent —— `delegate_vision`（看图子 agent：读文字/认界面/看局部区域）、`delegate_search`（搜索子 agent：联网查并整理带来源要点）、`delegate_review`（复核子 agent：对照截图挑草稿的错，返回 PASS / REVISE）；子 agent 的回报回填给主 agent 继续推理。
- **思考过程可见**：助手窗口有「思考过程」面板，实时显示模型的 reasoning（`reasoning_content`/`reasoning`）+ 每一步工具进度（含派给哪个子 agent），点标题可折叠/展开（Esc 收起）；结果区支持 Markdown 与 KaTeX。
- **多轮上下文**：同一张截图内连续提问会带上之前的问答（主进程保存历史，最近 8 条；新截图或关窗清空），可以接着问"那第二步呢？"。
- **历史对话**：每次截图算一次会话，左侧缩略图下方列出历史（小缩略图 + 标题 + 时间 · 条数），存在 `%APPDATA%\VeeDeck\conversations.json`；点一条可回看当次截图和全部问答，并能接着追问（继续带上上下文）；条目右键菜单可重命名 / 删除，历史栏顶部 `清空` 删全部、`＋` 新建；搜索框可按标题/问答过滤；输入框下方操作条的「导出 MD」可把当前会话复制为 Markdown。**新对话不强制要截图**：点 `＋` 直接开一个空会话，可以纯文字提问，也可以在这时贴图或按呼出快捷键（默认 Alt+V）补一张图（会自动挂到这个新会话上）。整理历史：截图助手窗口左侧，或设置 → 「截图助手」（同页面内嵌，整块显示历史与对话）；托盘右键「截图助手（历史对话）…」或 `Ctrl+Alt+Q` 打开同一个助手窗口。
- **网页/聊天里也能弹**：普通 V 在浏览器、聊天、编辑器等输入场景不弹（保证正常打字）；再按一个**呼出快捷键**（默认 **Alt+V**，可在设置 → 效果里点按钮重新录制，如 `Ctrl+Shift+K` 或单键 `F8`）可强制唤出转盘。
- **转盘打开期间的输入**：`Esc` / 鼠标右键取消、`Tab` 切页、鼠标中键截屏问 AI；键盘只保留固定热键 `Ctrl+Alt+Q`（打开截图助手）和 `Ctrl+Alt+P`（暂停/恢复），其它键盘热键（含独立热键、重发、普通 V）和鼠标键都不响应；二级小轮盘期间只响应左键确认、右键 / Esc 取消（`index.ts` 的 `onKeyDown` / `onMouseDown`）。放大镜显示期间任意按键 / 鼠标键都会先结束放大镜。

## AI 截图助手：接入模型（预设 / 自定义）

截图助手窗口右上角「模型设置」弹层里 **API 地址 / 模型 / Key** 都可改。顶部的**服务商预设**是个下拉框，选一家就自动填好 Base URL 和模型（模型名可再手改；手改后下拉会自动变成「自定义」）：

- **国外**：OpenAI、Google Gemini（OpenAI 兼容端点）、xAI Grok、OpenRouter（聚合）、Mistral、本地 Ollama
- **国内**：DeepSeek 官方、智谱 GLM、通义千问（阿里云 DashScope）、Kimi（月之暗面）、豆包（火山方舟）、文心（百度千帆）、腾讯混元、硅基流动 SiliconFlow、本机 Magpie 网关
- **自定义（手动填写）**：任何 OpenAI 兼容服务（vLLM / one-api / 自建网关…），自己填 Base URL + 模型名

> 截图助手会把图片随请求发出去，**选支持看图的模型**（名字一般带 `vl` / `vision` / `4o` 之类）；不确定就看服务商文档。预设只是帮你少打字，不代表能用的模型清单。填好后点「测试连接」确认能通。**注意**：推理模型（如 `deepseek-v4.1-flash`）的思考过程也计入 `max_tokens`；额度给小了会思考烧光、答案为空。因此 `max_tokens` 设 128000，被拒时自动降档重试。回答里的 Markdown 与 LaTeX 由 KaTeX 渲染显示（`src/main/markdown.ts`）。

## 多 agent 协作

截图助手不是"一次问答"，也不是单个模型硬想：**主 agent** 负责规划 + 最终答案，可以调度三个**子 agent**（每个是独立的提示词 + 独立模型调用），最多 10 步。

| 工具（主 agent 用） | 子 agent | 作用 |
|---|---|---|
| `delegate_vision(task, x?, y?, w?, h?)` | 👁 看图子 agent | 只读图不下结论：原样引述文字、认界面/控件/报错；传 `x/y/w/h` 会先裁剪放大，可多次分区看 |
| `delegate_search(query)` | 🔎 搜索子 agent | 先 DuckDuckGo 检索，再提炼成带 `[n]` 来源的事实要点 |
| `delegate_review(draft)` | 🧪 复核子 agent | 对照截图和问题挑草稿的错（跑题/看错字/算错/跳步），只回 `PASS` 或 `REVISE: …` |
| `reply_ping(signal, caption, x?, y?)` | — | **反 ping**：用轮盘信号回复你（真图标动画 + 真音效 + 气泡「信号名 · AI 短标签」） |

建议流程（写在主 agent 的 system 提示里）：想清楚用户要什么 → 需要读图细节就 `delegate_vision` → 需要外部事实就 `delegate_search` → 给最终答案前把草稿交 `delegate_review` 复核，被 `REVISE` 就改完再给答案。界面的「思考过程」会实时显示每一步派给了哪个子 agent（`👁 看图子 agent：…` / `🔎 搜索子 agent：…` / `🧪 复核子 agent：…`）。模型若不支持工具调用，会自动退化为普通一次问答；纯文字对话（没有截图）自动去掉 `delegate_vision` 和 `reply_ping`。

实现：`src/main/agent.ts`（`runAgent` + `visionAgent` / `searchAgent` / `reviewAgent`）+ `llm.ts` 的 `chatCompletion`。

## 隐私与本地数据

- **历史对话**存在 `%APPDATA%\VeeDeck\conversations.json`（便携版同样用这个目录，不跟 exe 走）：每条会话含缩略图（宽 240px JPEG）+ 整张截图（宽 ≤1400px JPEG，约 150–400KB）+ 全部问答文本。**最多保留 40 条会话**，超出自动丢最旧的，文件上限约十几 MB。左侧「历史对话」里条目右键菜单「删除」删单条、历史栏顶部 `清空` 一次删全部。
- **截图只在本机**：只有你在对话框里点「分析」时，当前这张截图（和你附的图）才会随请求发给设置里的 API 地址；历史里的其他会话不会上传。
- **自定义信号**存在 `%APPDATA%\VeeDeck\custom-pings.json`（图标/音效以 dataURL 内嵌，便携版同样用这个目录）。
- **动作的本地数据**也都在 `%APPDATA%\VeeDeck\`：`emotes.json`（表情）、`timers.json`（定时提醒/计时器）、`clipboard-history.json`（剪贴板历史，最多 20 条）、`notes.md`（便签追加写入，每行 `- [YYYY-MM-DD HH:mm] 文本`）。
- **API Key** 只存在本机 `config.json`（`%APPDATA%` 或 exe 同级），不上传；`config.json` 已加入 `.gitignore`。
- 想彻底清掉数据：删掉 `%APPDATA%\VeeDeck\` 下的 `conversations.json`、`custom-pings.json`、`emotes.json`、`timers.json`、`clipboard-history.json`、`notes.md` 和 `config.json` 即可。

## 已知限制

- 以管理员权限运行的窗口（如任务管理器）里，Windows 不向普通程序发送输入，转盘无法在那里呼出。
- 独占全屏（exclusive fullscreen）的游戏会盖住覆盖层；请用无边框窗口/窗口化全屏。
- 直播只共享"单个窗口"时，覆盖层不在画面里；要共享**整个屏幕**。
- "吞掉触发键"只吞主键（比如 V）；触发组合里的修饰键（Alt 本身）仍会传给前台应用，个别应用可能因此弹菜单。可改用 `Ctrl+Shift+K` / `F8` / 鼠标侧键这类组合。
- `Ctrl+Alt+Q`（打开截图助手）、快捷发信号热键（`quickKeys`）和重发热键（`repeatKey`）都不吞键：组合键会传给前台应用；若与别的软件热键冲突，换一个组合或先在别的软件里改掉。
- `lastPingId`（重发上一个信号用）只存在进程内存，重启后清空。
- 自定义信号的图标/音效以 dataURL 存在 `custom-pings.json` 里，文件会随自定义信号数量变大；音效上限 3000000 字符（约 2MB 二进制）；表情图标/音效各 ≤ 600000 字符。
- 框选截图只覆盖触发动作的那一块显示器（跨显示器不合并选区）；`ocr` 取字和轮盘中键截屏问 AI 仍走固定 900×620 区域截屏，不是框选。
- 覆盖层 HUD（轮盘/气泡/提示胶囊/截图预览卡）固定深色玻璃，不跟随浅色/深色主题。
- 只支持 Windows；没有自动更新，升级需要下载新版本覆盖安装。

## 素材来源与版权

本仓库**不包含**任何 Riot Games 的素材：

- `assets_fallback/` 是**自制占位素材**（`tools/make_fallback_assets.py` 生成：几何图标 + 合成提示音），随仓库、MIT 许可。没有 `assets/` 时直接用它。
- 原版图标/音效 © Riot Games, Inc.，**不在 MIT 许可内**，也没有随仓库分发。需要的话运行：

```bash
npm run fetch-assets      # = node scripts/fetch-assets.mjs
```

脚本会先打印 Riot 声明并要你确认，然后从 `darrenprx/lolPing` 的**固定 commit** 下载（commit SHA 与每个文件的 SHA-256 记在 `scripts/assets-manifest.json`，逐个校验）到 `assets/`。

**是否获取、是否使用，由你自行判断** —— 请先阅读 Riot 粉丝内容政策：<https://www.riotgames.com/en/legal>。
如果你使用了原版素材，请保留这句声明：

> VeeDeck was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project.

**打包发布注意**：`npm run pack` 会把本机 `assets/` 打进 exe。如果你已经运行过 `fetch-assets`，**不要**把这个 exe 传到 GitHub Releases（那是你在分发 Riot 素材）；要发 Release 请用 `npm run pack:clean`（只含自制占位素材）。详见 `NOTICE`。
