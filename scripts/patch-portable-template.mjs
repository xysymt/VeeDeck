/**
 * 修补 electron-builder 便携版 NSIS 模板（portable.nsi）：
 * electron-builder 26 的 `portable.unpackDirName: false` 因代码判断写反（`!unpackDirName` 为 true）
 * 仍会生成固定 ksuid 目录 `%TEMP%\<ksuid>`。再次双击便携版时，portable.nsi 开头 `RMDir /r $INSTDIR`
 * 会把正在运行实例的目录删掉（子进程重新 exec VeeDeck.exe 时报「找不到 ffmpeg.dll」）。
 * 这里改成每次都解压到 `$PLUGINSDIR\app`（每个便携版进程独立的 nsXXXX.tmp，退出自动清理），
 * 与 electron-builder 文档里 unpackDirName:false 的本意一致。
 *
 * 幂等：已修补过则跳过。必须在打 portable 前执行（package.json 的 pack/pack:clean 已串上）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tpl = path.join(root, 'node_modules', 'app-builder-lib', 'templates', 'nsis', 'portable.nsi');

if (!fs.existsSync(tpl)) {
  console.error('[patch-portable] 找不到模板:', tpl);
  process.exit(1);
}

const MARK = 'PW_UNIQUE_UNPACK_DIR';
let src = fs.readFileSync(tpl, 'utf8');
if (src.includes(MARK)) {
  console.log('[patch-portable] 已修补，跳过');
  process.exit(0);
}

// 1) Section 开头 InitPluginsDir（没有 splash 时 .onGUIInit 不会执行）
const secOld = 'Section\n  !ifdef SPLASH_IMAGE';
const secNew = `Section\n  InitPluginsDir ; ${MARK}\n  !ifdef SPLASH_IMAGE`;
if (!src.includes(secOld)) {
  console.error('[patch-portable] 未匹配到 Section 开头，模板版本可能变了');
  process.exit(1);
}
src = src.replace(secOld, secNew);

// 2) 固定目录改为 $PLUGINSDIR\app（每个便携版进程唯一）
const dirOld = `  StrCpy $INSTDIR "$PLUGINSDIR\\app"
  !ifdef UNPACK_DIR_NAME
    StrCpy $INSTDIR "$TEMP\\\${UNPACK_DIR_NAME}"
  !endif`;
const dirNew = `  StrCpy $INSTDIR "$PLUGINSDIR\\app"`; // 唯一目录：$PLUGINSDIR\app
if (!src.includes(dirOld)) {
  console.error('[patch-portable] 未匹配到 $INSTDIR 设置块，模板版本可能变了');
  process.exit(1);
}
src = src.replace(dirOld, dirNew);

fs.writeFileSync(tpl, src, 'utf8');
console.log('[patch-portable] ok: portable.nsi 改为每进程 $PLUGINSDIR\\app');
