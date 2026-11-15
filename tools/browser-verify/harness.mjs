// 界面验收的公共设施：静态服务、页面封装、样例数据、可复用的测量脚本。
// 只驱动真实浏览器，不改产品代码；页面侧只做点击与读 DOM。

import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { demoMembers } from '../../src/modules/roster/demo.js';
import { DEMO_ROSTER } from '../../demo/sample-roster.js';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 与 app 读同一个 key，直接把 45 人样例塞进 localStorage，省掉手工点「载入演示样例」。
export function demoWorkspace() {
  const now = Date.now();
  const roster = {
    id: 'demoroster1',
    name: DEMO_ROSTER.name,
    members: demoMembers(),
    createdAt: now,
    updatedAt: now,
    origin: 'demo',
  };
  return {
    schema: 1,
    savedAt: now,
    rosters: [roster],
    checks: [],
    layouts: [],
    assignments: [],
    settings: {
      activeRosterId: roster.id,
      lastRoute: '#/roster',
      recentRosterIds: [roster.id],
      draw: null,
    },
  };
}

async function freePort() {
  return await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

// 复用项目自带的 serve.mjs，保证验收环境与 npm start 完全一致。
export async function startServer(root) {
  const port = await freePort();
  const child = spawn(process.execPath, [join(root, 'serve.mjs')], {
    cwd: root,
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  const url = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const response = await fetch(`${url}/index.html`);
      if (response.ok) {
        return { url, close: () => child.kill('SIGKILL') };
      }
    } catch {
      // 服务还没起来，继续等。
    }
    await sleep(80);
  }
  child.kill('SIGKILL');
  throw new Error(`静态服务启动失败${stderr ? `：${stderr.trim()}` : ''}`);
}

// Chrome 生成的 PDF 页面对象未压缩，直接数 /Type /Page；再用 /Count 交叉核对。
export function pdfPageCount(buffer) {
  const text = buffer.toString('latin1');
  const actual = (text.match(/\/Type\s*\/Page(?![s])/g) || []).length;
  const counts = [...text.matchAll(/\/Type\s*\/Pages\b[\s\S]{0,600}?\/Count\s+(\d+)/g)]
    .map((match) => Number(match[1]));
  return { actual, declared: counts.length ? Math.max(...counts) : null };
}

export const has = (selector) => `Boolean(document.querySelector(${JSON.stringify(selector)}))`;

export class Page {
  constructor(cdp) {
    this.cdp = cdp;
    this.errors = [];
  }

  async init() {
    this.cdp.on('Runtime.exceptionThrown', (params) => {
      const details = params.exceptionDetails || {};
      const text = details.exception?.description || details.text || '未知异常';
      this.errors.push(`未捕获异常：${String(text).split('\n')[0]}`);
    });
    this.cdp.on('Runtime.consoleAPICalled', (params) => {
      if (params.type !== 'error') return;
      const text = (params.args || [])
        .map((arg) => arg.value ?? arg.description ?? '')
        .join(' ');
      this.errors.push(`console.error：${text}`);
    });
    this.cdp.on('Log.entryAdded', (params) => {
      const entry = params.entry || {};
      if (entry.level !== 'error') return;
      if (/favicon\.ico/.test(entry.url || '')) return;
      this.errors.push(`[${entry.source}] ${entry.text}${entry.url ? ` ${entry.url}` : ''}`);
    });

    await this.cdp.send('Page.enable');
    await this.cdp.send('Runtime.enable');
    await this.cdp.send('Log.enable');
    // 打印按钮会调 window.print()；headless 下换成计数，页面才能停在打印态供导出 PDF。
    await this.cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: 'window.__printCalls = 0; window.print = function () { window.__printCalls += 1; };',
    });
  }

  takeErrors() {
    const errors = this.errors;
    this.errors = [];
    return errors;
  }

  waitEvent(method, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const off = this.cdp.on(method, (params) => {
        clearTimeout(timer);
        off();
        resolve(params);
      });
      const timer = setTimeout(() => {
        off();
        reject(new Error(`等待 ${method} 超时（${timeout}ms）`));
      }, timeout);
    });
  }

  async navigate(url) {
    // 先 blank 再目标：保证 hash 变化也会真正重新加载，验收环境互不串状态。
    const blankLoaded = this.waitEvent('Page.loadEventFired', 15000).catch(() => null);
    await this.cdp.send('Page.navigate', { url: 'about:blank' });
    await blankLoaded;

    const loaded = this.waitEvent('Page.loadEventFired', 15000);
    const result = await this.cdp.send('Page.navigate', { url });
    if (result.errorText) throw new Error(`导航失败：${url}（${result.errorText}）`);
    await loaded;
  }

  async setViewport(width, height, mobile = false) {
    await this.cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: mobile ? 2 : 1,
      mobile: Boolean(mobile),
      screenWidth: width,
      screenHeight: height,
    });
    // maxTouchPoints 必须在 1–16，关闭触摸时只能省略。
    await this.cdp.send(
      'Emulation.setTouchEmulationEnabled',
      mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false },
    );
  }

  async eval(expression) {
    const result = await this.cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      const text = result.exceptionDetails.exception?.description || result.exceptionDetails.text;
      throw new Error(`页面脚本异常：${text}`);
    }
    return result.result?.value;
  }

  async waitFor(expression, { timeout = 10000, label = expression } = {}) {
    const started = Date.now();
    let lastError = null;
    while (Date.now() - started < timeout) {
      try {
        if (await this.eval(`Boolean(${expression})`)) return;
        lastError = null;
      } catch (error) {
        lastError = error;
      }
      await sleep(80);
    }
    throw new Error(`等待超时：${label}${lastError ? `（${lastError.message}）` : ''}`);
  }

  async clickSelector(selector) {
    const clicked = await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.click();
      return true;
    })()`);
    if (!clicked) throw new Error(`找不到可点击元素：${selector}`);
  }

  async click(action) {
    await this.clickSelector(`[data-action="${action}"]`);
  }

  async seed({ workspace, tourSeen = true }) {
    const ws = workspace ? JSON.stringify(JSON.stringify(workspace)) : 'null';
    const tour = tourSeen ? JSON.stringify('1') : 'null';
    await this.eval(`(() => {
      localStorage.clear();
      const ws = ${ws};
      if (ws) localStorage.setItem('rds:ws:v1', ws);
      const tour = ${tour};
      if (tour) localStorage.setItem('rosterdesk:ui:tour:v1', tour);
    })()`);
  }

  async screenshot(path) {
    const { data } = await this.cdp.send('Page.captureScreenshot', { format: 'png' });
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, Buffer.from(data, 'base64'));
  }

  async printPdf() {
    const { data } = await this.cdp.send('Page.printToPDF', {
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: false,
    });
    return Buffer.from(data, 'base64');
  }
}

// 打开应用：先空跑一次拿到 origin，写入 localStorage，再整页重载到目标路由。
export async function openPage(ctx, {
  hash = '#/roster',
  width = 1280,
  height = 900,
  mobile = false,
  workspace = demoWorkspace(),
  tourSeen = true,
} = {}) {
  const { page } = ctx;
  await page.setViewport(width, height, mobile);
  await page.navigate(`${ctx.base}/index.html`);
  await page.waitFor(has('#app .app'), { label: '首屏渲染' });
  await page.seed({ workspace, tourSeen });
  await page.navigate(`${ctx.base}/index.html${hash}`);
  await page.waitFor(has('#app .app'), { label: `路由 ${hash} 渲染` });
  await page.waitFor(has('.main'), { label: `路由 ${hash} 主区` });
  return page;
}

// 找横向溢出：只看页面级，滚动容器（.table-wrap / .seats-scroll / 预览）里的内容不算页面溢出。
export const OVERFLOW_JS = `(() => {
  const vw = window.innerWidth;
  const doc = document.documentElement;
  const scrollWidth = Math.max(doc.scrollWidth, document.body.scrollWidth);
  const clipped = (el) => {
    for (let node = el.parentElement; node && node !== doc; node = node.parentElement) {
      const style = window.getComputedStyle(node);
      if (/(auto|scroll|hidden)/.test(style.overflowX)) return true;
    }
    return false;
  };
  const describe = (el) => {
    const tag = el.tagName.toLowerCase();
    const cls = typeof el.className === 'string' && el.className.trim()
      ? '.' + el.className.trim().split(/\\s+/).slice(0, 3).join('.')
      : '';
    const role = el.getAttribute('data-role') || el.getAttribute('data-action');
    return tag + cls + (role ? '[' + role + ']' : '');
  };
  const offenders = [];
  for (const el of document.querySelectorAll('body *')) {
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;
    if (rect.right <= vw + 1 && rect.left >= -1) continue;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    if (clipped(el)) continue;
    offenders.push({
      el: describe(el),
      left: Math.round(rect.left),
      right: Math.round(rect.right),
      width: Math.round(rect.width),
    });
    if (offenders.length >= 6) break;
  }
  return { vw, scrollWidth, offenders };
})()`;

export const INPUT_FONTS_JS = `(() => {
  const skipped = ['checkbox', 'radio', 'file', 'hidden', 'color', 'range', 'submit', 'button', 'reset', 'image'];
  const describe = (el) => {
    const tag = el.tagName.toLowerCase();
    const cls = typeof el.className === 'string' && el.className.trim()
      ? '.' + el.className.trim().split(/\\s+/).slice(0, 3).join('.')
      : '';
    const role = el.getAttribute('data-role');
    return tag + cls + (role ? '[' + role + ']' : '');
  };
  const out = [];
  for (const el of document.querySelectorAll('input, textarea, select')) {
    const type = (el.getAttribute('type') || el.tagName).toLowerCase();
    if (skipped.includes(type)) continue;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    if (rect.width < 1 || rect.height < 1) continue;
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    out.push({ el: describe(el), size: Math.round((parseFloat(style.fontSize) || 0) * 100) / 100 });
  }
  return out;
})()`;

export function assertNoOverflow(report, label) {
  const offenders = report.offenders
    .map((item) => `${item.el} ${item.left}→${item.right}px`)
    .join('，');
  const detail = `视口 ${report.vw}px · 文档宽 ${report.scrollWidth}px`
    + (offenders ? ` · 越界：${offenders}` : ' · 无越界元素');
  if (report.scrollWidth > report.vw + 1 || report.offenders.length) {
    throw new Error(`${label}横向溢出：${detail}`);
  }
  return detail;
}

export function assertInputFonts(entries, label) {
  const small = entries.filter((entry) => entry.size < 16);
  const detail = `已检查 ${entries.length} 个可输入控件 · 最小字号 ${entries.length
    ? Math.min(...entries.map((entry) => entry.size))
    : 0}px`;
  if (small.length) {
    throw new Error(`${label}字号不足 16px：${small
      .sort((a, b) => a.size - b.size)
      .map((entry) => `${entry.el} ${entry.size}px`)
      .join('，')}`);
  }
  return detail;
}
