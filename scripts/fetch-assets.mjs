#!/usr/bin/env node
/**
 * 下载"原版"信号图标 / 音效到 assets/（可选步骤，默认不随仓库分发）。
 *
 * 这些图标与音效的版权属于 Riot Games, Inc.，不在本项目的 MIT 许可范围内。
 * 是否获取、是否使用，由你自行判断 —— 请先阅读 Riot 的粉丝内容政策：
 *   https://www.riotgames.com/en/legal
 *
 * 用法：
 *   node scripts/fetch-assets.mjs            # 交互确认后下载（固定 commit，逐个校验 SHA-256）
 *   node scripts/fetch-assets.mjs --yes      # 不询问，直接下载
 *   node scripts/fetch-assets.mjs --verify   # 只校验 assets/ 里已有文件
 *   node scripts/fetch-assets.mjs --dry-run  # 只列出将要下载的文件
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'assets-manifest.json'), 'utf8'));
const args = new Set(process.argv.slice(2));
const base = `https://raw.githubusercontent.com/${manifest.repo}/${manifest.commit}/`;

const NOTICE = `[项目] was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games. Riot Games does not endorse or sponsor this project.`;

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function confirm() {
  if (args.has('--yes')) return true;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ans = await new Promise((resolve) => rl.question('确认继续？输入 yes 回车：', resolve));
  rl.close();
  return String(ans).trim().toLowerCase() === 'yes';
}

// 清单的键是本地路径（VeeDeck 命名）；个别文件上游名字不同，存在 info.remote（base64，解码后是上游相对路径）
function localPath(rel) {
  return path.join(root, rel);
}
function remotePath(rel, info) {
  return info && info.remote ? Buffer.from(info.remote, 'base64').toString('utf8') : rel;
}

async function verifyExisting() {
  let ok = 0;
  const bad = [];
  for (const [rel, info] of Object.entries(manifest.files)) {
    const p = localPath(rel);
    if (!fs.existsSync(p)) {
      bad.push(rel + ' (缺失)');
      continue;
    }
    if (sha256(fs.readFileSync(p)) !== info.sha256) bad.push(rel + ' (哈希不符)');
    else ok++;
  }
  console.log(`校验通过 ${ok} / ${Object.keys(manifest.files).length}`);
  if (bad.length) {
    console.log('以下文件需要重新获取：\n  ' + bad.join('\n  '));
    return false;
  }
  return true;
}

async function main() {
  const files = Object.entries(manifest.files);
  console.log(`来源：github.com/${manifest.repo} @ ${manifest.commit.slice(0, 12)}`);
  console.log(`文件：${files.length} 个（图标 ${files.filter(([p]) => p.includes('/textures/')).length}，音效 ${files.filter(([p]) => p.includes('/sounds/')).length}）`);
  console.log('');
  console.log('注意：这些图标与音效 © Riot Games, Inc.，不在本项目的 MIT 许可范围内。');
  console.log('      是否使用由你自行判断，请阅读 Riot 粉丝内容政策：https://www.riotgames.com/en/legal');
  console.log('      使用时应保留声明：' + NOTICE.replace('[项目]', 'VeeDeck'));
  console.log('');

  if (args.has('--dry-run')) {
    for (const [rel] of files) console.log('  ' + rel);
    return;
  }
  if (args.has('--verify')) {
    process.exitCode = (await verifyExisting()) ? 0 : 1;
    return;
  }
  if (!(await confirm())) {
    console.log('已取消。未下载任何文件。');
    return;
  }

  let ok = 0;
  const failed = [];
  for (const [rel, info] of files) {
    const url = base + remotePath(rel, info).split('/').map(encodeURIComponent).join('/');
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'veedeck-assets' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const buf = Buffer.from(await res.arrayBuffer());
      const got = sha256(buf);
      if (got !== info.sha256) throw new Error('SHA-256 不符');
      const dest = localPath(rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf);
      ok++;
    } catch (e) {
      failed.push(`${rel}: ${e && e.message ? e.message : e}`);
    }
  }
  console.log(`完成：${ok}/${files.length} 个文件已写入 assets/`);
  if (failed.length) {
    console.log('失败的文件：\n  ' + failed.join('\n  '));
    console.log('（若为证书/网络错误，请检查网络或代理；错误不影响已写入的文件。）');
    process.exitCode = 1;
  }
}

main();
