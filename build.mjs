// esbuild 构建脚本: 编译 main / preload / renderer, 并拷贝 html 与素材到 dist/
import esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = __dirname;
const dist = path.join(root, 'dist');

function rmrf(p) {
  if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
}

function copyDir(src, dst) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name);
    const d = path.join(dst, name);
    if (fs.statSync(s).isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

async function main() {
  rmrf(dist);

  // ---- main (Node/CJS) ----
  await esbuild.build({
    entryPoints: [path.join(root, 'src/main/index.ts')],
    outfile: path.join(dist, 'main/index.js'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['electron', 'uiohook-napi', 'koffi'],
    sourcemap: false,
    logLevel: 'info',
  });

  // ---- preload ----
  for (const name of ['overlay', 'settings', 'ask', 'snip']) {
    await esbuild.build({
      entryPoints: [path.join(root, `src/preload/${name}.ts`)],
      outfile: path.join(dist, `preload/${name}.js`),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node20',
      external: ['electron'],
      logLevel: 'info',
    });
  }

  // ---- renderer (browser/IIFE) ----
  for (const name of ['overlay', 'settings', 'ask', 'snip']) {
    await esbuild.build({
      entryPoints: [path.join(root, `src/renderer/${name}/main.ts`)],
      outfile: path.join(dist, `renderer/${name}/main.js`),
      bundle: true,
      platform: 'browser',
      format: 'iife',
      target: 'chrome120',
      logLevel: 'info',
    });
  }

  // ---- 静态文件 ----
  copyDir(path.join(root, 'src/renderer'), path.join(dist, 'renderer'));
  // 上面的 copyDir 会连 .ts 一起拷过去, 但 main.js 已生成; 删掉 .ts 避免误导
  const stripTs = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) stripTs(p);
      else if (name.endsWith('.ts')) fs.rmSync(p);
    }
  };
  stripTs(path.join(dist, 'renderer'));

  // 自制占位素材(随仓库, MIT) —— 保证 clone 下来即可运行
  copyDir(path.join(root, 'assets_fallback'), path.join(dist, 'assets'));
  // 用户用 scripts/fetch-assets.mjs 自己获取的原版素材(不在仓库): 存在则覆盖占位素材。
  // 打包发布时加 --no-riot, 避免把原版素材打进你要分发的 exe。
  if (!process.argv.includes('--no-riot')) {
    copyDir(path.join(root, 'assets'), path.join(dist, 'assets'));
  }

  // KaTeX 样式与字体(公式渲染)
  const katexDist = path.join(root, 'node_modules', 'katex', 'dist');
  fs.mkdirSync(path.join(dist, 'renderer', 'ask', 'katex'), { recursive: true });
  copyDir(path.join(katexDist, 'fonts'), path.join(dist, 'renderer', 'ask', 'katex', 'fonts'));
  fs.copyFileSync(
    path.join(katexDist, 'katex.min.css'),
    path.join(dist, 'renderer', 'ask', 'katex', 'katex.min.css'),
  );

  console.log('[build] done ->', dist);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
