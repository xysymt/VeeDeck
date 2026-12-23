# VeeDeck 项目日志（给人和 Bot 看的持久记录）

> 目的：聊天上下文会被压缩，重要决定与交付状态以本文件为准。每次大改动末尾补一条。

## 2026-12-22 改名 VeeDeck

- 决定：项目改名 **VeeDeck**（Vee 取自默认热键 V，Deck = 一整套工具牌组）。`package.json`：`name=veedeck`、`appId=com.veedeck.app`、`productName/shortcutName=VeeDeck`，安装包 `VeeDeck-Setup-*.exe`、便携版 `VeeDeck-Portable-*.exe`。
- 代码/界面文案：设置页、关于页、框选窗、覆盖层标题、托盘版本行 `VeeDeck v<版本>`、tooltip、启动日志 `[VeeDeck]`、日志文件 `veedeck.log`、截图目录 `图片\VeeDeck\`；`scripts/patch-exe.mjs` 的 `VeeDeck.exe` / `ProductName` / `FileDescription`；`fetch-assets.mjs` 的 NOTICE 文案与 User-Agent；README / AGENTS / NOTICE / LICENSE。
- userData：固定为 `app.setPath('userData', %APPDATA%\VeeDeck)`（不做旧目录迁移）。
- 贴图 / 环境变量 / 文档：贴图 id 统一为 `veedeck_*`（`src/shared/pings.ts`、`assets_fallback/textures/`、`assets/textures/`、`tools/make_fallback_assets.py`）；`scripts/assets-manifest.json` 的键改为本地名，需要从上游下载的 11 张贴图把上游相对路径以 base64 存在 `remote` 字段，`fetch-assets.mjs` 解码后拼 URL；调试环境变量改为 `VEEDECK_TEST_TRAY` / `VEEDECK_TEST_ANNOT` / `VEEDECK_NO_ONBOARD`；删掉 AGENTS.md 里已失效的 Bot 岗位表；历史日志里的旧名一并替换。
- 验证：`npx tsc --noEmit` 0 错；esbuild 重打 `dist/`（本机沙箱里 `node build.mjs` spawn esbuild 报 EPERM，改走 esbuild CLI + 同参数拷贝）；检查 `dist/` 已无旧产品名。未重打包、未实机启动。

## 2026-12-22 代码结构整理（1.7.4）

- 目标：`src/main/index.ts`（1.7.3 时 1961 行、8 类职责）瘦身，按职责拆出单一模块，行为不变；重构前备份 `src` 到 `tmp/src_backup_1222_2018`。
- 新模块（`src/main/`）：
  - `log.ts` — `logLine`（写 veedeck.log）+ 前台窗口/输入场景判定 `fgClass` / `isTypingContext`（koffi user32）
  - `hotkeySpec.ts` — `TriggerSpec` / `QuickSpec` + `vkForName` / `parseTrigger(keys, str)` / `modsMatch`（纯函数，uiohook 键码表由调用方传入）
  - `overlayHost.ts` — 覆盖层窗口宿主：`buildOverlays` / `overlayFor` / `overlaySend` / `overlaySettings` / `pushSettingsToOverlays` / `raiseOverlay` / `lowerOverlays` / `lowerOverlaysIn` / `hide|restoreOverlaysForCapture` / `toast`；`initOverlayHost({ getSettings })` 注入设置（启动时在 `buildOverlays` 之前调用）
  - `capture.ts` — `captureRegion`（串行队列 + 隐藏覆盖层 60ms + GDI/desktopCapturer 兜底）+ `getLastCapture` / `setLastCapture`
- `index.ts`（降到 ~1400 行）：保留 uiohook 事件分发、轮盘流程、ask/settings 窗口、托盘、IPC、启动；去掉上述实现与本地 `normalize`；框选准备期的 `snipBusy` 改用 `snip.ts` 的 `beginSnipHold` / `endSnipHold`（`isSnipActive()` 现在覆盖「藏覆盖层 + 等 90ms + 选区窗」全程）。
- `settings.ts`：新增 `normalizeSettings(raw)`，`loadSettings` 与 `settings:save/reset` 共用，删掉 index 里的第二份字段清单。语义差异：`apiKey` 非字符串回默认（`magpie`）；`pingSizePx` / `pingDurationS` 非正数回默认（原 save 路径会把负数原样保留，现收紧）。
- 验证：`tsc --noEmit`（含 `--noUnusedLocals --noUnusedParameters`）0 错；`node build.mjs`；`tmp/qa_p0p1/run_all.cjs --no-smoke` 4/4（核心层单测 + 渲染层 94/0）；1.7.4 实机冒烟：Alt+V 呼出（日志：切换钩子 → 临时置顶 hold 到松手 → page=2），松手发中心信号（临时置顶 hold 3200ms → 3.2s 后覆盖层隐藏）。第一次冒烟日志缺 hold 行是光标被挪动 >8px 落入中心死区按设计取消（截图里轮盘已渲染）；`SetCursorPos` 固定光标后第二次正常。
- 1.7.4 打包：`release/VeeDeck-Setup-1.7.4.exe`（90,031,083 字节）、`release/VeeDeck-Portable-1.7.4.exe`（89,724,747 字节）、blockmap（93,547 字节）；win-unpacked VersionInfo 1.7.4（FileVersion 1.7.4.0）。本机已重启运行 1.7.4 便携版（20:21）。
- 文档：AGENTS.md 目录速览、README 目录结构 已同步新模块。

## 2026-12-22 托盘右键菜单去掉顶部两行说明（1.7.3）

- 用户截图：托盘右键菜单顶部「按住 V 或 Alt+V 呼出转盘」「「敌人消失」截屏智能助手」两行（禁用信息项）不要了。
- 改动：`src/main/trayMenu.ts` 的 `buildTrayTemplate` 去掉这两项和紧随其后的前导分隔线；菜单现为「截图助手（历史对话）…」「设置…」「暂停/恢复（Ctrl+Alt+P）」→（有定时才有的）分隔线 + 定时区 → 分隔线 + 禁用版本行 `VeeDeck v<版本>` + 「退出」。托盘悬停 tooltip（`trayTooltip`）与 `trigger.ts` 的 `menuLine` 字段不变（启动日志仍在用）。
- 验证：`npx tsc --noEmit` 0 错；`node build.mjs` 通过；`tmp/tray_probe/probe.cjs`（esbuild 单独打包 `src/main/trayMenu.ts` 后调用真实 `buildTrayTemplate`）输出 `截图助手（历史对话）… | 设置… | 暂停（Ctrl+Alt+P） | --- | [x] VeeDeck v1.7.3 | 退出`（带定时时定时区在中间），tooltip 不变，首项 click 仍调 `openAsk`。
- 1.7.3 重新打包：`release/VeeDeck-Setup-1.7.3.exe`（90,030,962 字节）、`release/VeeDeck-Portable-1.7.3.exe`（89,724,630 字节）、`VeeDeck-Setup-1.7.3.exe.blockmap`（93,493 字节），20:14 打包；win-unpacked `VeeDeck.exe` VersionInfo=1.7.3；app.asar 的 `dist/main/index.js` 已确认 `buildTrayTemplate` 首项为「截图助手（历史对话）…」、不含旧副标题。
- 本机已重启为 1.7.3 便携版（20:15 启动，日志见 `release/veedeck.log`）。说明：托盘弹出菜单的实机截图/UIA 抓取未成功（`VEEDECK_TEST_TRAY=1` 弹出后未被捕获），菜单内容以模板实跑 + asar 内容为准。

## 2026-12-22 收尾与打包（1.7.2）

- 多岗位收尾：UI 打磨框选窗（轻压暗/差值准星/四角点/药丸角标/两级提示）、预览卡（contain/长路径换行/色点对齐）、工具页字号随 wheelSizePx 补偿与 #wheelTip 避让；core 加固 snip（实际 contentBounds 折算、Esc/关闭/崩溃/超时/显示器变化统一 resolve null、IPC 来源校验）、index（snipActive 屏蔽热键/抓屏/toast、capture 串行与引用计数、吞键钩子/ openWheel 框选期拦截）、saveShotPng 同秒 -2/-3；文案修正（actions.ts 注释、无 Key 提示「截图助手右上角模型设置」）。
- 验证：tsc 0；snip_ghost_probe ALL PASS；core_snip_audit 35/35；core_tools_selftest 76；run_all --no-smoke 4/4（核心159/渲染94）；ui_snip PASS；ui_tools 33/0；ui_snip_review 12/0；1.7.1 独立 QA e2e 31/0（真实框选无转盘）。
- 1.7.2 重新打包（包含 UI 打磨 + core 加固 + 文案），便携版启动。

## 当前状态（2026-12-22）

- 版本：`package.json` 1.7.4；已打包并运行（1.7.4 便携版当前在跑，20:21 启动）：
  - `release/VeeDeck-Setup-1.7.4.exe`（90,031,083 字节 ≈ 85.86 MiB）
  - `release/VeeDeck-Portable-1.7.4.exe`（89,724,747 字节 ≈ 85.57 MiB；解压在 `%TEMP%\nsXXXX.tmp\app\VeeDeck.exe`）
  - `release/VeeDeck-Setup-1.7.4.exe.blockmap`（93,547 字节）
  - `release/win-unpacked/VeeDeck.exe` VersionInfo：ProductName=VeeDeck、ProductVersion=1.7.4、FileVersion=1.7.4.0
  - 1.7.3 / 1.7.2 产物仍在 `release/`（新版本总是覆盖 win-unpacked 并在 release/ 新增带版本号的 exe）。
- 技术栈：Electron 33 + TypeScript 5 + esbuild(`build.mjs`) + uiohook-napi + koffi(GDI/FFI/DWM)。
- `release/config.json` 已是新格式（`wheelPages` 两页 / `wheelOpenPage=second` / `wheelLayoutVersion=2` / `onboarded=true` / `themeMode=light` / `accentColor=blue` ...，不含旧 `wheel`）。
- 验证基线：`npx tsc --noEmit` 通过（2026-12-22 复核）；`node build.mjs` 成功；最新记录：QA 核心层 159/0、渲染层 94/0（`qa run_all --no-smoke` 4/4）、`ui_selftest` 55/0、`ui_tools/shots` 33/0、`ui_snip/shots` 全 PASS、`snip_probe` / `snip_ghost_probe` ALL PASS。

## 2026-12-22 框选底图误截转盘（1.7.1）

- 用户截图：框选时看到转盘还在画面里。日志：06:37:29.791 确认 shot copy → 立刻 openSnip 抓全屏冻结底图；06:37:30.240 才「覆盖层 隐藏」。根因：closeWheelVisual 后只排了 250ms 延迟隐藏，openSnip 却在同步抓屏，把正在 50ms 淡出的转盘冻进底图（选区裁剪/预览带幽灵转盘）。
- 修复：`buildActionCtx().snip` 先 `lowerOverlays()`（立即 hide 全部覆盖层、清掉延迟 timer）再 `await 90ms` 让 DWM 合成一帧，才 `openSnip(displayId)`；`raiseOverlay` 兜底 `setOpacity(1)`。`captureRegion` 原有 setOpacity(0)+60ms 不变。
- 验证：`tmp/lead_verify/snip_ghost_probe.cjs`（真实 Electron + 红色假覆盖层 400×300）：旧流程（直接 openSnip）裁剪红占比 100%（复现）；修复流程（hide+90ms）红占比 0%（PASS）；对照图 `tmp/lead_verify/ghost_A_old.png` / `ghost_B_fixed.png`。
- 回归与产物（2026-12-22 复核）：`npx tsc --noEmit` 0 错；`node build.mjs` 通过（dist 14:42 重建，`dist/main/index.js` 里 `snip: async` 为 `lowerOverlays()` → 90ms → `openSnip`，`setOpacity(1)` 兜底 2 处）；1.7.1 Setup 14:42 / Portable 14:43 / blockmap 14:43；win-unpacked `VeeDeck.exe` VersionInfo=1.7.1、app.asar（15,661,466 字节）含 `dist/preload/snip.js` + `dist/renderer/snip/*`、package.json version=1.7.1；实机日志 06:44:29.691「动作: shot copy」→ 06:44:29.695「覆盖层 隐藏」→ 06:44:36.048「框选截图: 719×581」（对比修复前 06:37:29.791 → 06:37:30.240 的 250ms 延迟隐藏）。

## 2026-12-22 框选截图区域（1.7.0）

- 用户：「不能是我自己框选截图的范围吗」+ 问预览效果如何。
- 新增 `src/main/snip.ts`：openSnip(displayId) 先 `captureScreenRect` 冻结整屏（`screen.dipToScreenRect(null, display.bounds)` 得物理矩形），建无边框置顶窗口（当前显示器 bounds，preload/snip.js + renderer/snip），`did-finish-load` 发 `snip:image {dataUrl}`；`snip:done {x,y,w,h}`（窗口 DIP 坐标）→ 按 `fullPng 像素/display DIP` 比例 nativeImage.crop（物理像素），返回 {png,x,y,w,h}（x/y=选区中心 DIP 供预览卡锚点）；`snip:cancel`/closed/load 失败 → null；只认当前 snipWin.webContents。`registerSnipIpc()` 由 `registerIpc()` 调；`buildActionCtx` 注入 `snip: openSnip`；ActionCtx 加 `snip`。
- `src/renderer/snip/{index.html,snip.css,main.ts}` + `src/preload/snip.ts`：冻结底图铺满 + 十字准星 + 顶部提示胶囊「拖动鼠标框选截图区域 · 右键 / Esc 取消」；拖拽白色 1.5px 选区框（box-shadow 9999px 压暗外部）+ 尺寸角标 `W × H`（放选区上方，贴顶放下方）；`<8px` 误点复位；右键/Esc 取消；`build.mjs` preload/renderer 列表都加了 `snip`。
- `wheelActions.ts shot`：先 `c.snip(displayId)`（取消 toast「已取消截图」，1.4s）；copy/save 预览卡锚点改为选区中心并带尺寸 `（W×H）`；ask 记录裁剪后 PNG 开新会话。`shared/actions.ts` shot desc 改「框选屏幕任意区域：复制 / 问 AI / 保存」。
- 验证：tsc 0、build 生成 dist/preload/snip.js + dist/renderer/snip/*；`tmp/ui_snip/shots.cjs` 全 PASS（初始/准星/拖拽 420×270/角标/9999px 压暗/done 回传/小拖动复位/右键/Esc）+ 离屏截图 vision 看过；`tmp/lead_verify/snip_probe.cjs`（真实 Electron + koffi 抓屏 + 真 snip 窗口 + 真裁剪）ALL PASS：选区 360×240 DIP → 回传中心 (380,280) → 裁剪 540×360 物理像素（scale 1.5）无选区 UI 污染（snip_crop.png vision 看过）；右键/Esc 均返回 null。回归 `ui_tools/shots` 33/0（desc 断言同步）、`ui_selftest` 55/0、`qa run_all --no-smoke` 4/4。

## 2026-12-22 截图动作可见反馈：预览卡（1.6.2）

- 用户反馈「截图没反应」：日志核实动作实际执行成功（02:26 shot copy 写剪贴板 + toast；02:24 shot save 已存 C:\Users\xusongming\Pictures\VeeDeck\ping-20261222-102442.png），但原反馈只有屏幕底部小胶囊 + 相对路径，缺少可见结果。
- `toast:show` 扩展 `{img, sub, x, y}`：带图时变成 340px 截图预览卡（缩略图 + 色点文字 + 副标题），锚定在松手点上方（夹在视口内），图片 onload 后重定位；纯文字 toast 保持原样。
- `wheelActions.ts`：`saveShotPng` 返回 `{rel, full}`；shot copy → 预览卡「截图已复制到剪贴板 · Ctrl+V 粘贴」；shot save → 预览卡「截图已保存」+ 完整路径 + 日志；`ToastOpts`/`toast()` 透传 img/sub/x/y。
- overlay：toast DOM 加 `#toastImg`/`#toastSub`/`.toast-meta`，CSS `.toast.has-img`（box-sizing border-box、340、圆角 14、图片 200px cover）、`.toast-sub` 换行。
- 验证：tsc 0、build；ui_tools/shots 扩到 33/0（预览卡位置/宽度/圆角/路径/复位断言 + overlay_10_shot_preview.png / overlay_11_shot_saved.png 截图，vision 看过：卡片清晰、路径正常换行）；回归随后在 1.6.1/1.7.0 条目已记录（ui_selftest 55/0、qa run_all --no-smoke 4/4）。

## 2026-12-22 工具页轮盘功能提示（1.6.1）

- 用户：「第二页的转盘也要有功能提示，不然不知道啥是啥」。
- overlay/wheel.ts：`WheelItem.label` + 每槽 `itemTxt`（图标下方 y=iy+iconSize/2+12，白字+深描边，hot 变纯白）；二级小轮盘隐藏。
- overlay/main.ts：`itemsOf()` 给动作项带 `label=名称`、`hint=名称 · desc · 松开进入二级选项`（取自 shared/actions），信号项 `hint=信号名`；新增 `#wheelTip` 玻璃胶囊（页码标签下方 38px，底部收边），悬停回调显示、切页/改设置 `refreshWheelTip`、submenu/close 隐藏。
- 验证：tsc/build；ui_tools/shots 新增 2 条断言（8 个 itemTxt 文本 + hover 提示胶囊）→ 30/0；截图 tmp/ui_tools/overlay_01_tool_page.png 已逐张看：8 个功能名清晰不重叠，底部提示胶囊正常；ui_selftest 55/0、qa run_all 4/4、overlay_shots 7/0、theme_shots 等回归通过。

## 2026-12-21 打开轮盘默认页快捷切换 + Tab 切页（1.6.0）

- 用户反馈看不到功能后要求「设置里面快捷切换」。
- settings 新字段 `wheelOpenPage: 'first'|'second'|'last'`（默认 first）；主进程 `openWheel()` 按此算起始页，`last` 用 `lastWheelPage`（进程内）；滚轮/Tab 统一走 `cycleWheelPage(reason)`（Tab 键码 15，二级小轮盘不翻页）；日志 `轮盘翻页(Tab/滚轮)`、打开日志带 `page=`。
- 设置页轮盘布局页签下方新增「打开转盘默认显示」：第 1 页 / 第 2 页 / 上次停留页 三段即时保存 + 提示「打开时按 Tab 或滚轮也能随时切页」；说明文案同步。
- 验证：tsc 0 错、build；run_all 4/4、ui_selftest 55/0、batch2 9/9、batch3 11/11、ui_tools shots 28/0；浅/深色截图 vision 检查排版正常。

## 2026-12-21 便携版 ffmpeg.dll 弹窗修复（1.5.2）

- 用户截图：「VeeDeck.exe - 系统错误：找不到 ffmpeg.dll」。时间 22:29:24；检查 System 日志 Application Popup×2（22:29:05/08）、1.5.0 便携版解压到固定 `%TEMP%\3Nmo…`、22:29:25 又成功启动。
- 根因：electron-builder 26 `portable.unpackDirName:false` 代码判断写反（`!unpackDirName` 仍为真 → 生成固定 ksuid 目录）；同版本再次双击时 portable.nsi 开头 `RMDir /r $INSTDIR` 删掉正在运行实例的目录（我 22:03 启动的 1.5.0 实例仍在跑），旧实例子进程重新 exec VeeDeck.exe 时缺 ffmpeg.dll 弹窗；新 stub 解压完 22:29:25 正常启动。
- 修复：新增 `scripts/patch-portable-template.mjs`（幂等）在打包前改 `portable.nsi`：Section 开头 `InitPluginsDir`，`$INSTDIR` 固定改为 `$PLUGINSDIR\app`（每进程独立 nsXXXX.tmp\app）；`pack`/`pack:clean` 串上该脚本；版本 1.5.2。
- 验证：运行 1.5.2 便携版 → 进程路径 `%TEMP%\nsx1164.tmp\app\VeeDeck.exe`；运行中再双击 → 只出现 `收到 second-instance, 打开设置`，新实例退出，旧实例继续 5 进程，Application Popup 0。顺手清理 `%TEMP%\3N*` 历史残留 30 个目录约 8.3GB。

## 2026-12-21 轮盘工具动作（1.5.0）

- 用户：「轮盘不能只有问答功能，全做了」→ 槽位扩展为「信号或动作」，14 个动作 + 二级小轮盘 + 工具页。
- 契约：`src/shared/actions.ts`（14 个 ActionId + 内联 SVG 图标 + actionSlot/actionOfSlot）；`DEFAULT_WHEEL_2` = [act:shot, act:ward, act:phrase, act:picker, act:media, act:clip, act:assistant, act:mute]，旧默认保留 `LEGACY_DEFAULT_WHEEL_2` + `wheelLayoutVersion` 迁移。
- core：`wheelActions.ts`（动作执行/子轮盘/定时 timers.json/剪贴板历史 clipboard-history.json/放大镜 WDA_EXCLUDEFROMCAPTURE/取色/媒体键/静音/便签 notes.md/翻译/OCR/表情）、`emotesRegistry.ts`（emotes.json ≤8）、settings 新字段 quickPhrases/wheelSizePx/wheelLayoutVersion、tray 定时倒计时/立即查看/取消、preload overlay 白名单 + settings emotes:list/save；自测 76/0、真机探针 31/31（取色对照系统像素 #12ab34、剪贴板历史、静音真实切换恢复、放大镜 18 帧 360×240、WDA 排除、定时到点 toast/截屏、表情 spawn）。
- ai：`llm.ts` 新增 `translateText`/`ocrImage`（实测中英互译、生成文字图 OCR 三行、真实截图 OCR 组合；mock 18/18）。
- ui：overlay 子轮盘（标签逐扇区排布/中心动作名/左键确认右键取消）、toast 胶囊、放大镜面板、emote 动画、wheelSizePx 缩放；settings 槽位下拉「信号/动作」分组、轮盘尺寸滑条、快捷语编辑卡、外观页表情管理卡；`tmp/ui_tools/shots.cjs` 28/0（17 张截图），vision 迭代修 5 处（图标徽章底、子轮盘坐标、标签防拆词、放大镜 box-sizing、表情空态提示）。
- 验证：tsc/build 通过；ui_selftest 55/0；qa run_all 4/4（核心 159/0、渲染 94/0）；batch2 9/9、batch3 11/11；theme_shots 36/0；ui_full_redesign 14/0 + overlay 7/0；ui_ask_redesign 25/0；hist 20/0；lightbox；ui_tools 28/0；core_tools_selftest 76/0；core_p0p1 55/0；core_theme 15/0；ai_tools mock 18/0。旧断言更新：ui_selftest 2 项、render_test 7 项、4 个效果页行数 10→11。

## 2026-12-21 主题系统 + 标题栏同步 + 设计再升级（1.4.0）

- 用户反馈：设置页内容白了但 Windows 原生标题栏还是黑的；要求自己切换主题色；对设计质量不满。
- core：Settings 新增 themeMode(light/dark/system，默认 light) 与 accentColor(blue/violet/emerald/amber/rose/graphite，默认 blue)；新增 src/main/windowTheme.ts（nativeTheme.themeSource + 窗口背景 #ffffff/#0f1115 + koffi dwmapi!DwmSetWindowAttribute 强制标题栏 DWMWA_USE_IMMERSIVE_DARK_MODE + Win11 CAPTION_COLOR/TEXT_COLOR）；app:meta 加 theme；settings:save/reset 后 applyTheme + 广播 theme:changed；preload ask/settings 新增 onTheme。真机标题栏取色验证：浅 #ffffff / 深 #0f1115，运行中切换生效。settings:reset 保留 onboarded 与 apiKey（总指挥修回）。
- ui：src/renderer/theme.css 双主题 tokens（浅/精致深色）+ 6 套 accent（含 dark 变体）；新增 src/renderer/theme.ts（applyTheme/normalize/cachedTheme/resolveDark/ACCENTS）；settings 与 ask 硬编码颜色全部改 token；设置页新增第 5 个导航「外观」页（主题模式 3 张迷你预览卡 / 6 色板 / 实时预览）；侧栏导航线性 SVG 图标；全站深色精修（代码块/思考折叠/模型弹层/右键菜单/lightbox/keyWarn/onboard/webview/滚动条）。
- 验证：tsc 0 错；ui_selftest 55/0；theme_shots 36/0（tmp/ui_theme/ 20 张：外观页浅/深多 accent、设置各页深色、引导深色、ask 深色各态）；ui_full_redesign 14/0 + overlay 7/0；ui_ask_redesign 25/0；test_hist_ctxmenu 20/0；test_lightbox；batch2 9/9；batch3 11/11（断言更新为 5 项导航）；core_theme_selftest 15/15；core_p0p1_selftest 55/55；qa run_all 4/4。
- docs/media 新增 settings-dark.png、appearance.png。

## 2026-12-21 全站 UI 重做（1.3.0）

- 用户反馈：截图助手白色与设置页黑色不搭；要求所有页面统一设计并做到最好。
- 方案：统一浅色极简设计系统。新增 `src/renderer/theme.css`（tokens/按钮/输入/开关/keycap/滚动条/focus），`ask` 与 `settings` 共用。
- 设置窗口从暗色重做：浅灰侧栏 + 内容 max-width 920 居中 + 白卡片细边圆角 12；轮盘布局（segmented 页签/槽位卡/拖拽/自定义信号编辑）；效果页（近黑开关/自绘音量滑条/快捷键按钮/快捷发信号列表）；截图助手内嵌白卡；关于页 hero+分组卡；sticky 底栏；首次引导浮层改浅色白卡。
- 截图助手接入共享 token 精修；覆盖层 HUD 保持深色玻璃但精修页码/气泡（#pageLabel/.tag 玻璃胶囊、去重光晕）。
- 验证：tsc/build 通过；ui_selftest 55/0、ui_full_redesign 14/0 + overlay 7/0、ui_ask_redesign 25/0、qa run_all 4/4（核心 159/0、渲染 94/0）、test_hist_ctxmenu 20/0、test_lightbox、batch2 9/9、batch3 11/11。
- 截图：`tmp/ui_full_redesign/*.png`；`docs/media/{assistant,settings,wheel}.png` 已更新。

## 2026-12-20 功能批次（P0 + P1）

P0：
1. 两页轮盘（第 1 页「常用」/第 2 页「战术」），呼出后竖向滚轮翻页（150ms 防抖、横向不触发），轮盘下方页码「第 N 页 / 共 2 页」；设置页页签 + 槽位拖拽交换。
2. 独立热键 quickKeys：设置 → 效果 → 快捷发信号；键盘组合或鼠标侧键 4/5，按下直接在光标发信号，按住不连发；拒绝无修饰普通单键；最多 12 条。
3. 取消/防误触：轮盘打开时 Esc/右键取消；中心死区松手默认取消，可开「中心死区松开发中心信号」；同一信号 250ms 去重。

P1：
4. 设置页「自定义信号」：名字/颜色/图标(图片 dataURL≤900000)/音效(音频 dataURL≤3000000，可空)；存 `userData/custom-pings.json`（`{version:1,pings}`），最多 32；删除时 `cleanupPingRefs` 清理槽位/中心/quickKeys 引用。
5. 轮盘中键：取消轮盘并在轮盘中心截屏，走自动分析（新会话 + 打开截图助手）。
6. 落地气泡：始终显示「信号名」；反 ping 显示「信号名 · AI 短标签」。
7. 重发上一个信号：默认 `Ctrl+Alt+R`（可录制键盘组合或鼠标侧键 4/5），当前光标处重发 `lastPingId`。
8. 首次引导：`onboarded=false` 时启动 800ms 后自动打开设置窗显示 3 步；`VEEDECK_NO_ONBOARD=1` 可跳过；`settings:reset` 保留 onboarded。
9. 配置迁移：旧 `config.json` 的 `wheel` 自动映射为 `wheelPages=[wheel, DEFAULT_WHEEL_2]`；新保存不再写 `wheel`。

关键文件：
- `src/shared/pings.ts`：PingId=string、CustomPing、DEFAULT_WHEEL_2、WHEEL_PAGES、iconSrc/soundSrc。
- `src/main/pingsRegistry.ts`：custom-pings.json 读取/校验/保存、getPingDef/allPingDefs/isKnownPingId。
- `src/main/settings.ts`：wheelPages/quickKeys/repeatKey/deadZoneCenter/onboarded + 归一化/迁移。
- `src/main/index.ts`：翻页/quickKeys/repeatKey/cancelWheel/middleAsk/firePing/去重/首次引导。
- `src/renderer/overlay/*`：页切换、页码标签、气泡 def.name+tag、dataURL 图标/音效。
- `src/renderer/settings/*`：两页页签/拖拽、自定义信号卡片、死区开关、重发键、快捷发信号、引导浮层。

## 2026-12-19 之前摘要

- 项目由 Python/PyQt 版迁移为 Electron+TS 版。
- 已实现：8 扇区轮盘（按住 V / Alt+V、鼠标侧键、可自定义快捷键）、吞键钩子、输入法临时关闭、全屏跳过、暂停 Ctrl+Alt+P、托盘、多屏覆盖层、GDI 截屏、截图助手（多 agent 工具流、上下文隔离、历史会话、自动标题、Markdown+KaTeX、反 ping、气泡/大图）、设置页、雷达 ping 图标。
- 12-19：历史对话行内「改名 ×」改为右键菜单（重命名/删除）；项目文件重命名整理（deepseek→llm、store→settings、convs→conversations、mdRender→markdown、screenGrab→screenCapture、triggerDisplay→trigger+trayMenu、triggerHook→swallowHook、geometry→wheelGeometry、pingFx→pingEffect；tools 清理为只保留生成脚本）。

## 已知遗留

- `docs/media/` 部分截图是早期版本，未随 1.7.1 重拍：`settings.png` 页脚显示 v1.5.0、`appearance.png` 显示 v1.1.1；`tools.png` 的悬停提示还是旧文案「截取光标周围区域：复制 / 问 AI / 保存」（1.7.0 起 `shared/actions.ts` 已改为「框选屏幕任意区域：复制 / 问 AI / 保存」）；`shot-preview.png` 文字没有 `（W×H）` 尺寸（1.7.0 起才有）。`wheel.png`（含「第 1 页 / 共 2 页」）、`assistant.png`、`snip.png`、`snip-crop.png`、`settings-dark.png` 与当前界面对应。
- `release/` 累积了 1.1.1 ~ 1.7.0 共 12 个旧版本的 Setup + blockmap + Portable（36 个文件 ≈ 2.01 GiB），只需保留 1.7.1；本轮只核对未删除。
- ~~1.7.1 打包产物落后于当前 dist~~（已由 1.7.2 打包解决，1.7.3 同步包含）。
- 真实右键取消、独立热键/重发/中键问 AI 的实机注入、多显示器与全屏检测未自动化覆盖（代码走读 + 间接测试已过）。
- 1.5.1 没有 PROJECT_LOG 条目（1.5.0 与 1.5.2 之间的中间版本，无记录可考）。
- 项目尚未 `git init`；`config.json`、`assets/`、`tmp/`、`dist/`、`release/` 已在 `.gitignore`。

## 团队与流程

- Bot Mode 岗位：`veedeck-lead`（总指挥）、`core`（系统/原生）、`ui`（界面/渲染）、`ai`（AI/助手）、`qa`（测试/验收）、`release`（构建/发布）。
- 流程：总指挥拆单 → Bot 并行实现（接口契约先写 `tmp/p0p1-spec.md` 这类 spec）→ 总指挥复核 tsc/build → QA 回归 → release 打包启动验收。
- QA 纪律：先写测试计划；分阶段汇报；测试金字塔优先（纯逻辑→离屏→冒烟→打包）；全局键鼠注入最后手段且避开系统热键。
