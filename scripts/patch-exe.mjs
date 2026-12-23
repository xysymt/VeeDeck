/**
 * 给打包出来的 exe 写图标 / 版本信息。
 *
 * 背景: 这台机器上 electron-builder 的 winCodeSign 解压会因"无法创建符号链接"失败，
 * 所以打包时用 signAndEditExecutable:false，再用 rcedit 手动补图标和版本元信息。
 *
 * 用法: node scripts/patch-exe.mjs
 * 会处理: release/win-unpacked/VeeDeck.exe、release/VeeDeck-Portable-*.exe、release/VeeDeck-Setup-*.exe
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

const root = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = String(pkg.version || '1.0.0');
const iconPath = path.join(root, 'build', 'icon.ico');

function findRcedit() {
  if (process.env.RCEDIT_PATH && fs.existsSync(process.env.RCEDIT_PATH)) return process.env.RCEDIT_PATH;
  const local = path.join(root, 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe');
  if (fs.existsSync(local)) return local;
  const cache = path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'winCodeSign');
  try {
    for (const dir of fs.readdirSync(cache)) {
      const p = path.join(cache, dir, 'rcedit-x64.exe');
      if (fs.existsSync(p)) return p;
    }
  } catch {
    /* ignore */
  }
  return null;
}

const rcedit = findRcedit();
if (!rcedit) {
  console.error('[patch-exe] 找不到 rcedit（可以设置 RCEDIT_PATH 或 npm i -D rcedit）');
  process.exit(1);
}

// 只改 win-unpacked 里的 app exe：
//  - 安装包/便携版的图标和版本信息 electron-builder 会自己写进 NSIS/SFX 外壳；
//  - 千万别用 rcedit 去 patch 那个几十 MB 的 SFX/NSIS exe，会把文件写坏(86MB -> 100KB)。
const targets = [path.join(root, 'release', 'win-unpacked', 'VeeDeck.exe')].filter((p) => fs.existsSync(p));

const args = (exe) => [
  exe,
  '--set-icon', iconPath,
  '--set-file-version', `${version}.0`,
  '--set-product-version', version,
  '--set-version-string', 'ProductName', 'VeeDeck',
  '--set-version-string', 'FileDescription', 'VeeDeck - Desktop ping wheel with AI assistant (Electron)',
  '--set-version-string', 'CompanyName', 'xusongming',
  '--set-version-string', 'LegalCopyright', 'MIT License',
];

for (const exe of targets) {
  try {
    execFileSync(rcedit, args(exe), { stdio: 'inherit' });
    console.log('[patch-exe] ok:', path.relative(root, exe));
  } catch (e) {
    console.error('[patch-exe] 失败:', exe, e?.message || e);
  }
}
