// 窄屏（390）回归：工作台名单、座位横滑、预览缩放与触控尺寸。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8');

// 取所有 max-width: 760px 的媒体查询块，避免只匹配到第一条规则。
function mobileBlocks(css) {
  const blocks = [];
  const re = /@media\s*\(max-width:\s*760px\)\s*\{/g;
  let match = re.exec(css);
  while (match) {
    let depth = 1;
    let index = re.lastIndex;
    while (index < css.length && depth > 0) {
      if (css[index] === '{') depth += 1;
      else if (css[index] === '}') depth -= 1;
      index += 1;
    }
    blocks.push(css.slice(match.index, index));
    match = re.exec(css);
  }
  return blocks;
}

test('窄屏工作台不再用 fixed 五列宽把表挤进屏幕', () => {
  const base = read('styles/base.css');
  const mobile = mobileBlocks(base).join('\n');
  assert.ok(mobile.includes('.table--members'), '窄屏有工作台表规则');
  assert.ok(mobile.includes('table-layout: auto'), '窄屏取消 fixed');
  assert.equal(mobile.includes('table-layout: fixed'), false);
  assert.equal(mobile.includes('width: 110px'), false);
  assert.equal(mobile.includes('width: 92px'), false);
  assert.equal(mobile.includes('width: 136px'), false);
  assert.ok(base.includes('table-layout: fixed'), '桌面固定列宽仍保留');
});

test('桌面 768 的工作台列宽规则保持原样', () => {
  const base = read('styles/base.css');
  assert.match(base, /\.table--members\s*\{[^}]*table-layout:\s*fixed/);
  assert.match(base, /\.table--members \.col-num\s*\{[^}]*width:\s*110px/);
  assert.match(base, /\.table--members \.col-gender\s*\{[^}]*width:\s*92px/);
  assert.match(base, /\.table--members \.col-actions\s*\{[^}]*width:\s*136px/);
});

test('座位列最小 40px，6 列在窄屏能同时放下', () => {
  const source = read('src/modules/seats/view.js');
  assert.ok(source.includes("'minmax(40px, 1fr)'"));
  assert.equal(source.includes('minmax(64px, 1fr)'), false);
});

test('打印预览不再写死 zoom，改由容器宽度控制', () => {
  const layout = read('styles/layout.css');
  const block = layout.match(/\.seats-preview__inner\s*\{([^}]*)\}/);
  assert.ok(block, '存在 .seats-preview__inner 规则');
  assert.equal(block[1].includes('zoom'), false);
  assert.equal(layout.includes('zoom: 0.4'), false);
  const source = read('src/modules/seats/view.js');
  assert.ok(source.includes('export function fitSeatsPreview'));
});

test('壳折叠在 960，760 的触控与表格规则仍在后面覆盖', () => {
  const layout = read('styles/layout.css');
  const foldAt = layout.indexOf('@media (max-width: 960px)');
  const mobileAt = layout.indexOf('@media (max-width: 760px)');
  assert.ok(foldAt >= 0, '存在 960 折叠断点');
  assert.ok(mobileAt > foldAt, '760 规则排在 960 之后');
  const mobile = mobileBlocks(layout).join('\n');
  assert.ok(mobile.includes('font-size: 16px'), '760 输入控件字号规则仍在');
});

test('窄屏可输入控件字号至少 16px，抽屉不再用 100vw', () => {
  const layout = read('styles/layout.css');
  const mobile = mobileBlocks(layout).join('\n');
  for (const selector of ['.input', '.check-textarea', '.seats-field .input', '.draw-field__input']) {
    assert.ok(mobile.includes(selector), `${selector} 出现在窄屏规则里`);
  }
  assert.ok(mobile.includes('font-size: 16px'));
  assert.equal(layout.includes('100vw'), false);
  assert.match(layout, /\.drawer\s*\{[^}]*width:\s*min\(480px,\s*100%\)/);
});
