#!/usr/bin/env node
// 一条命令跑完界面验收：npm run verify:ui
// 依赖：本机 Node 22+（内置 WebSocket）与本机 Chrome；不安装任何 npm 包。

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome } from './cdp.mjs';
import { Page, sleep, startServer } from './harness.mjs';
import { checks } from './checks/index.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');

const supportsColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, text) => (supportsColor ? `\u001b[${code}m${text}\u001b[0m` : text);
const green = (text) => paint('32', text);
const red = (text) => paint('31', text);
const dim = (text) => paint('2', text);

function usage() {
  console.log(`用法：npm run verify:ui [-- --filter=关键字] [-- --list] [-- --out=目录]

  --filter=关键字   只跑 id 或标题包含该关键字的检查项
  --list            列出所有检查项后退出
  --out=目录        指定 PDF 与截图的输出目录（默认 .verify-output）`);
}

function parseArgs(argv) {
  const options = { filter: '', list: false, out: '' };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--list') {
      options.list = true;
    } else if (arg.startsWith('--filter=')) {
      options.filter = arg.slice('--filter='.length);
    } else if (arg === '--filter') {
      options.filter = argv[index + 1] || '';
      index += 1;
    } else if (arg.startsWith('--out=')) {
      options.out = arg.slice('--out='.length);
    } else if (arg === '--out') {
      options.out = argv[index + 1] || '';
      index += 1;
    } else if (arg === '--help' || arg === '-h') {
      usage();
      process.exit(0);
    } else {
      console.error(`未知参数：${arg}`);
      usage();
      process.exit(2);
    }
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));

if (options.list) {
  for (const check of checks) console.log(`${check.id.padEnd(28)} ${check.title}`);
  process.exit(0);
}

const selected = options.filter
  ? checks.filter((check) => `${check.id} ${check.title}`.includes(options.filter))
  : checks;

if (!selected.length) {
  console.error(`没有匹配「${options.filter}」的检查项，用 --list 查看全部`);
  process.exit(2);
}

function indent(text) {
  return String(text).split('\n').map((line) => `    ${line}`).join('\n');
}

function displayPath(path) {
  return path.startsWith(root) ? relative(root, path) : path;
}

// 默认写项目内 .verify-output；若该目录不可写（例如受限的沙箱环境），退回系统临时目录。
async function pickOutDir() {
  const requested = options.out ? resolve(process.cwd(), options.out) : join(root, '.verify-output');
  try {
    await mkdir(requested, { recursive: true });
    await writeFile(join(requested, '.write-probe'), 'ok');
    return { dir: requested, fallback: false };
  } catch {
    const fallback = await mkdtemp(join(tmpdir(), 'roster-ui-verify-'));
    return { dir: fallback, fallback: true };
  }
}

let server = null;
let chrome = null;
let page = null;
let outDir = '';

async function cleanup() {
  try {
    await chrome?.close();
  } catch {
    // 已经退出。
  }
  try {
    server?.close();
  } catch {
    // 已经退出。
  }
}

try {
  // 产物按固定文件名覆盖写，不先删目录：某些受限环境里删除失败会让同进程后续写入一并被拒。
  const picked = await pickOutDir();
  outDir = picked.dir;

  server = await startServer(root);
  chrome = await launchChrome();
  page = new Page(chrome.cdp);
  await page.init();

  console.log(`\n${paint('1', '名册事务台 · 界面验收')}`);
  console.log(dim(`${chrome.browserVersion} · headless · Node ${process.version} · ${server.url}`));
  console.log(dim(`共 ${selected.length} 项 · PDF 与失败截图写入 ${displayPath(outDir)}/`));
  if (picked.fallback) {
    console.log(dim(`（项目内 .verify-output 不可写，本次已退回系统临时目录）`));
  }
  console.log('');

  const ctx = {
    page,
    base: server.url,
    outDir,
    artifact: (name) => join(outDir, name),
    saveArtifact: (path, buffer) => writeFile(path, buffer),
  };

  const started = Date.now();
  let passed = 0;
  let failed = 0;

  for (const [index, check] of selected.entries()) {
    const checkStarted = Date.now();
    process.stdout.write(`${dim(`[${index + 1}/${selected.length}]`)} ${check.title}\n`);
    try {
      const detail = await check.run(ctx);
      // 给页面错误事件一点时间落地，再判定本项是否干净。
      await sleep(80);
      const errors = page.takeErrors();
      if (errors.length) {
        throw new Error(`页面出现 ${errors.length} 条错误：\n${errors.map((error) => `· ${error}`).join('\n')}`);
      }
      passed += 1;
      const cost = Date.now() - checkStarted;
      console.log(`  ${green('✓ 通过')} ${detail} ${dim(`(${cost}ms)`)}\n`);
    } catch (error) {
      failed += 1;
      page.takeErrors();
      const shot = join(outDir, `fail-${check.id}.png`);
      let shotNote = '';
      try {
        await page.screenshot(shot);
        shotNote = `\n    ${dim(`截图：${displayPath(shot)}`)}`;
      } catch {
        shotNote = `\n    ${dim('截图失败（页面可能已不可用）')}`;
      }
      console.log(`  ${red('✗ 失败')}\n${indent(error.message)}${shotNote}\n`);
    }
  }

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  const summary = `${passed} 项通过 · ${failed} 项失败 · 用时 ${seconds}s`;
  console.log('─'.repeat(52));
  console.log(failed ? red(summary) : green(summary));
  console.log(dim(`本次产出：${displayPath(outDir)}/（打印 PDF 与失败截图）`));
  console.log(`
${paint('1', '以下项目无法脚本化，仍需人工验收：')}
  · 真实打印机出纸：纸张、缩放、裁切、实际颜色
  · iOS 真机：Safari 触控手势、地址栏遮挡、系统字号
`);
  process.exitCode = failed ? 1 : 0;
} catch (error) {
  console.error(`\n${red('界面验收无法启动')}\n${indent(error.message)}\n`);
  process.exitCode = 2;
} finally {
  await cleanup();
}
