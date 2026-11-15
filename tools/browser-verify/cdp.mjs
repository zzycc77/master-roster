// 零依赖 CDP 客户端：起本机 Chrome（headless），用 Node 内置 WebSocket 直接说 DevTools 协议。
// 不引入 Playwright/Puppeteer，避免给这个纯静态项目加运行时或开发依赖。

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
].filter(Boolean);

export function findChrome() {
  for (const path of CHROME_CANDIDATES) {
    if (existsSync(path)) return path;
  }
  return null;
}

export class Cdp {
  constructor(url) {
    this.url = url;
    this.nextId = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.socket = null;
  }

  async open() {
    if (typeof WebSocket !== 'function') {
      throw new Error('界面验收需要 Node 22 以上（用到内置 WebSocket），当前版本不支持');
    }
    this.socket = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      const cleanup = () => {
        this.socket.removeEventListener('open', onOpen);
        this.socket.removeEventListener('error', onError);
      };
      const onOpen = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error(`连接 Chrome 调试端口失败：${this.url}`));
      };
      this.socket.addEventListener('open', onOpen);
      this.socket.addEventListener('error', onError);
    });
    this.socket.addEventListener('message', (event) => this.onMessage(event.data));
    this.socket.addEventListener('close', () => {
      for (const entry of this.pending.values()) entry.reject(new Error('Chrome 调试连接已断开'));
      this.pending.clear();
    });
  }

  onMessage(raw) {
    let message = null;
    try {
      message = JSON.parse(typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8'));
    } catch {
      return;
    }
    if (message.id) {
      const entry = this.pending.get(message.id);
      if (!entry) return;
      this.pending.delete(message.id);
      if (message.error) entry.reject(new Error(`${message.error.message || 'CDP 调用失败'}（${message.error.code}）`));
      else entry.resolve(message.result || {});
      return;
    }
    const list = this.handlers.get(message.method);
    if (!list) return;
    for (const fn of [...list]) fn(message.params || {});
  }

  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, new Set());
    this.handlers.get(method).add(fn);
    return () => this.handlers.get(method)?.delete(fn);
  }

  send(method, params = {}) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Chrome 调试连接未就绪'));
    }
    const id = (this.nextId += 1);
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    try {
      this.socket?.close();
    } catch {
      // 已断开就不用再管。
    }
  }
}

export async function launchChrome({ width = 1280, height = 900 } = {}) {
  const executable = findChrome();
  if (!executable) {
    throw new Error('未找到 Chrome。请安装 Chrome，或用 CHROME_PATH 指向可执行文件');
  }

  const userDataDir = await mkdtemp(join(tmpdir(), 'roster-ui-verify-'));
  const child = spawn(executable, [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    `--window-size=${width},${height}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-sync',
    '--mute-audio',
    '--hide-crash-restore-bubble',
  ], { stdio: 'ignore' });

  const portFile = join(userDataDir, 'DevToolsActivePort');
  let port = 0;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (existsSync(portFile)) {
      try {
        const first = (await readFile(portFile, 'utf8')).split('\n')[0].trim();
        if (first) {
          port = Number(first);
          if (Number.isInteger(port) && port > 0) break;
        }
      } catch {
        // 文件刚创建可能还没写完，下一轮再读。
      }
    }
    await sleep(100);
  }
  if (!port) {
    child.kill('SIGKILL');
    throw new Error('Chrome 在 12 秒内没有写出调试端口，无法驱动界面验收');
  }

  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const target = await (await fetch(
    `http://127.0.0.1:${port}/json/new?${encodeURIComponent('about:blank')}`,
    { method: 'PUT' },
  )).json();
  if (!target.webSocketDebuggerUrl) {
    child.kill('SIGKILL');
    throw new Error('Chrome 没有返回页面调试地址');
  }

  const cdp = new Cdp(target.webSocketDebuggerUrl);
  await cdp.open();

  const close = async () => {
    cdp.close();
    child.kill('SIGKILL');
    await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  };
  // 脚本异常退出时别留下 headless 进程。
  process.once('exit', () => {
    try {
      child.kill('SIGKILL');
    } catch {
      // 已退出。
    }
  });

  return { cdp, port, browserVersion: version.Browser || 'Chrome', close };
}
