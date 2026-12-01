// 本轮布局与信息呈现的回归：工作台表、字号、源码文案与两处结构规则。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { renderMemberTable } from '../src/modules/roster/view.js';
import { tourBodyHtml } from '../src/ui/tour.js';
import { PAPER, printMetrics, renderPrintHtml, toPrintModel } from '../src/modules/seats/print.js';
import { buildGrid } from '../src/modules/seats/grid.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path) => readFileSync(join(root, path), 'utf8');

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return ['.js', '.css'].includes(extname(entry.name)) ? [full] : [];
  });
}

const roster = {
  id: 'roster-layout',
  name: '布局测试',
  members: [
    { id: 'm1', name: '张三', studentId: '20260101', gender: 'M', tags: ['组长'], aliases: [] },
    { id: 'm2', name: '李四', studentId: '20260102', gender: 'F', tags: [], aliases: [] },
    { id: 'm3', name: '王五', studentId: '', gender: undefined, tags: ['前排照顾'], aliases: [] },
  ],
};

test('改壳：工作台不再有入口按钮，四项导航与空名册保护都在 main.js', () => {
  const main = read('src/main.js');
  assert.equal(main.includes('page__entries'), false, '入口按钮已撤掉');
  assert.equal(main.includes('page__entry-state'), false, '状态小字不再挂在入口下');
  for (const label of ['名册', '排座与桌签', '收齐核对', '抽人分组']) {
    assert.ok(main.includes(`label: '${label}'`), label);
  }
  assert.ok(main.includes('aria-current="page"'), '当前项有 aria-current');
  assert.ok(main.includes('class="app-nav"'), '有左侧导航容器');
  assert.ok(main.includes('data-action="open-drawer"'), '当前名册按钮打开抽屉');
  assert.equal(main.includes('nameAction'), false, '子页不再用名册名回工作台');
  assert.ok(main.includes("roster ? seatsEntryState(state, roster) : ''"));
  assert.ok(main.includes("roster ? checkEntryState(state, roster) : ''"));
  assert.ok(main.includes('roster ? `${currentPool(state, roster).length} 人可抽` : \'\''));
});

test('改壳：220px 左栏、960 折叠与 760 规则共存，右栏可收缩', () => {
  const css = read('styles/layout.css');
  assert.match(css, /\.app\s*\{[^}]*grid-template-columns:\s*220px minmax\(0, 1fr\)/);
  assert.match(css, /\.app-body\s*\{[^}]*min-width:\s*0/);
  assert.match(css, /\.main\s*\{[^}]*width:\s*100%/);

  const foldAt = css.indexOf('@media (max-width: 960px)');
  assert.ok(foldAt >= 0, '存在 960 折叠断点');
  const fold = css.slice(foldAt, css.indexOf('@media (max-width: 760px)', foldAt));
  assert.match(fold, /grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(fold, /\.app-nav__items\s*\{[^}]*flex-direction:\s*row/);
  assert.match(fold, /\.app-nav__items\s*\{[^}]*overflow-x:\s*auto/);
  assert.match(fold, /\.app-nav__state\s*\{[^}]*display:\s*none/);

  assert.ok(css.includes('@media (max-width: 760px)'), '原有 760 移动端规则保留');
});

test('README 写 localStorage 与配额，不再写 IndexedDB', () => {
  const readme = read('README.md');
  assert.ok(readme.includes('localStorage'));
  assert.ok(readme.includes('5MB'));
  assert.equal(readme.includes('IndexedDB'), false);
});

test('工作台表：姓名编号性别标签操作、未填性别计数与符号一致', () => {
  const html = renderMemberTable(roster, false);
  for (const header of ['姓名', '编号', '性别', '标签', '操作']) {
    assert.ok(html.includes(`<th>${header}</th>`), header);
  }
  assert.ok(html.includes('成员 3'));
  assert.ok(html.includes('1 人未填性别'));
  assert.ok(html.includes('▲ 男'));
  assert.ok(html.includes('● 女'));
  assert.ok(html.includes('■ 未填'));
  assert.ok(html.includes('<span class="tag">组长</span>'));
});

test('工作台表：空表一行短状态且 colspan 为 5', () => {
  const html = renderMemberTable({ ...roster, members: [] }, false);
  assert.ok(html.includes('还没有成员'));
  assert.ok(html.includes('colspan="5"'));
  assert.equal(html.includes('粘贴导入或手动添加'), false);
});

test('.cell-name 字号为 15px', () => {
  const css = read('styles/base.css');
  const block = css.match(/\.cell-name\s*\{([^}]*)\}/);
  assert.ok(block, '存在 .cell-name 规则');
  assert.match(block[1], /font-size:\s*15px/);
});

test('源码里不再有 text-transform: uppercase', () => {
  const hits = sourceFiles(join(root, 'src'))
    .concat(sourceFiles(join(root, 'styles')))
    .filter((file) => readFileSync(file, 'utf8').includes('text-transform: uppercase'));
  assert.deepEqual(hits, []);
});

test('启动不再自动弹使用说明，抽屉入口仍在', () => {
  const main = read('src/main.js');
  assert.equal(main.includes('maybeShowTour'), false);
  assert.ok(main.includes("case 'open-tour'"));
});

test('使用说明正文没有导语与适用人群', () => {
  const html = tourBodyHtml();
  assert.equal(html.includes('按顺序用即可'), false);
  assert.equal(html.includes('适合班主任'), false);
  assert.equal((html.match(/tour__item/g) || []).length, 4);
});

test('窄屏核对栏序以待确认为先', () => {
  const css = read('styles/layout.css');
  const block = css.match(/@media \(max-width: 900px\) \{[\s\S]*?\.check-results\s*\{[\s\S]*?\}/);
  assert.ok(block, '存在窄屏 .check-results 规则');
  const areas = block[0].match(/grid-template-areas:\s*([^;]+);/);
  assert.ok(areas, '存在 grid-template-areas');
  assert.match(areas[1], /"pending"/);
  assert.ok(
    areas[1].indexOf('"pending"') < areas[1].indexOf('"todo"'),
    '待确认排在未完成之前',
  );
});

test('未完成列阴影不再使用旧绿，布局 CSS 不再出现旧色值', () => {
  const css = read('styles/layout.css');
  assert.equal(css.includes('31, 107, 91'), false);
  assert.equal(css.includes('#1f6b5b'), false);
  assert.ok(css.includes('color-mix(in srgb, var(--accent) 12%, transparent)'));
});

test('抽人页对齐 1180，不再限宽 1080', () => {
  const css = read('styles/layout.css');
  const block = css.match(/\.draw-page\s*\{([^}]*)\}/);
  assert.ok(block);
  assert.equal(block[1].includes('1080'), false);
});

test('抽人 / 分组空结果不再写「点…后」说明', () => {
  const source = read('src/modules/draw/view.js');
  assert.equal(source.includes('点「抽人」后'), false);
  assert.equal(source.includes('点「生成分组」后'), false);
  assert.ok(source.includes('仅本次显示，刷新即消失'));
  assert.ok(source.includes('人未填，不参与均衡'));
});

test('纸面座位表下方有性别图例，且在座位格之后、桌签页没有', () => {
  const roster = {
    id: 'r1',
    name: '图例测试',
    members: [{ id: 'm1', name: '张三', studentId: '1', gender: 'M', tags: [], aliases: [] }],
  };
  const grid = buildGrid(2, 2);
  const html = renderPrintHtml(toPrintModel('front', 'color', null, roster, grid, { date: '2026-11-15' }));
  assert.ok(html.includes('print-legend--gender'), '有性别图例');
  assert.ok(html.includes('▲</span> 男'), '男图标 + 文字');
  assert.ok(html.includes('●</span> 女'), '女图标 + 文字');
  assert.ok(html.includes('■</span> 未填'), '未填图标 + 文字');
  assert.ok(html.indexOf('print-grid') < html.indexOf('print-legend--gender'), '图例在座位格之后');

  const cards = renderPrintHtml(toPrintModel('cards', 'color', null, roster, grid, { date: '2026-11-15' }));
  assert.equal(cards.includes('print-legend'), false, '桌签页不出现座位表图例');
});

test('屏幕座位表下方有独立性别图例，不与布局图例混排', () => {
  const source = read('src/modules/seats/view.js');
  const mapAt = source.indexOf('renderSeatMap(ctx, roster, grid, assignment)');
  const legendAt = source.indexOf('seats-gender-legend');
  assert.ok(mapAt >= 0 && legendAt > mapAt, '性别图例渲染在座位表之后');
  assert.ok(source.includes('seats-legend__swatch'), '布局图例仍在');
  assert.equal(source.includes('seats-legend seats-gender-legend'), false);
});

test('打印座位格四字姓名换行完整显示，不靠缩字号也不被裁切', () => {
  const css = read('styles/layout.css');
  const block = css.match(/\.print-seat__name\s*\{([^}]*)\}/);
  assert.ok(block, '存在 .print-seat__name 规则');
  assert.match(block[1], /white-space:\s*normal/);
  assert.equal(block[1].includes('nowrap'), false);
  assert.match(block[1], /overflow-wrap:\s*anywhere/);
});

test('8 行座位表给性别图例留出至少 4mm，A4 仍单页', () => {
  for (const orientation of ['portrait', 'landscape']) {
    const metrics = printMetrics({ rows: 8, cols: 6, orientation });
    const used = PAPER.header + PAPER.podium + 8 * metrics.rowHmm + 7 * PAPER.rowGap;
    assert.ok(
      metrics.pageHmm - used >= 4,
      `${orientation} 剩余 ${Math.round((metrics.pageHmm - used) * 100) / 100}mm`,
    );
    assert.equal(metrics.rowHmm, 18, `${orientation} 8 行行高保持 18mm`);
  }
});

test('13 / 9 / 20 行密集布局预留给图例后仍不超过页高', () => {
  const cases = [
    { rows: 13, cols: 4, orientation: 'portrait' },
    { rows: 9, cols: 5, orientation: 'landscape' },
    { rows: 20, cols: 3, orientation: 'portrait' },
    { rows: 20, cols: 3, orientation: 'landscape' },
  ];
  for (const item of cases) {
    const metrics = printMetrics(item);
    const total = PAPER.header + PAPER.podium + item.rows * metrics.rowHmm
      + (item.rows - 1) * PAPER.rowGap + PAPER.legend;
    assert.ok(
      total <= metrics.pageHmm + 1e-9,
      `${item.orientation} ${item.rows} 行合计 ${Math.round(total * 100) / 100}mm / 页高 ${metrics.pageHmm}mm`,
    );
  }
});
