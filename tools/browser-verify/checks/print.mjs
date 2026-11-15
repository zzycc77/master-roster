// 打印验收：用真实 Chrome 导出 PDF，数实际页数，替代以前手工看预览、数页数。
// 覆盖常规座位表、密集行列、横版 14 列、纵向拒印、桌签 8 卡位分页。

import assert from 'node:assert/strict';
import { has, openPage, pdfPageCount } from '../harness.mjs';

const MEMBERS = 45;
const CARDS_PER_PAGE = 8;

function normalize(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

async function openSolved(ctx, { rows, cols, orientation = 'portrait' }) {
  const page = await openPage(ctx, { hash: '#/seats' });
  await page.waitFor(has('[data-role="layout-rows"]'));

  const defaults = rows === 8 && cols === 6;
  if (!defaults) {
    await page.eval(`(() => {
      document.querySelector('[data-role="layout-rows"]').value = '${rows}';
      document.querySelector('[data-role="layout-cols"]').value = '${cols}';
      document.querySelector('[data-action="apply-size"]').click();
    })()`);
    await page.waitFor(
      `document.querySelectorAll('.layout-editor .layout-cell--row').length === ${rows}`,
      { label: `应用 ${rows} 行` },
    );
  }

  await page.click('solve-seats');
  await page.waitFor(has('#seats-result-panel .seat--filled'), { label: '排座结果' });

  if (orientation === 'landscape') {
    await page.clickSelector('[data-action="seats-orientation"][data-orientation="landscape"]');
    await page.waitFor(has('.seats-preview .sheet--seats[data-orientation="landscape"]'), {
      label: '横版预览',
    });
  }
  return page;
}

async function exportPdf(ctx, page, name, inspect = null) {
  await page.eval('window.__printCalls = 0;');
  await page.click('print-seats');
  await page.waitFor(has('#print-root .sheet'), { timeout: 5000, label: '打印内容注入 #print-root' });
  // printToPDF 会触发 afterprint，产品代码随即清空 #print-root，所以结构信息必须在导出前取。
  const snapshot = inspect ? await inspect(page) : null;
  const buffer = await page.printPdf();
  await ctx.saveArtifact(ctx.artifact(`${name}.pdf`), buffer);
  const count = pdfPageCount(buffer);
  const meta = normalize(await page.eval('(document.querySelector(".seats-print__meta") || {}).textContent'));
  const printCalls = await page.eval('window.__printCalls');
  return { ...count, meta, printCalls, snapshot };
}

function expectPages(result, expected, label) {
  assert.equal(
    result.actual,
    expected,
    `${label}：PDF 实际 ${result.actual} 页，期望 ${expected} 页。页面参数：${result.meta}`,
  );
  if (result.declared !== null) {
    assert.equal(
      result.declared,
      result.actual,
      `${label}：PDF 声明 ${result.declared} 页与实际 ${result.actual} 页不一致`,
    );
  }
  assert.equal(result.printCalls, 1, `${label}：打印按钮应调用一次 window.print，实际 ${result.printCalls} 次`);
  return `${label}：${result.actual} 页 · ${result.meta}`;
}

export const printChecks = [
  {
    id: 'print-seats-portrait',
    title: '打印 · 45 人常规座位表（8×6 纵向）A4 一页',
    async run(ctx) {
      const page = await openSolved(ctx, { rows: 8, cols: 6 });
      const result = await exportPdf(ctx, page, 'seats-8x6-portrait');
      return expectPages(result, 1, '8×6 纵向');
    },
  },
  {
    id: 'print-dense-13rows',
    title: '打印 · 密集 13 行纵向仍是一页',
    async run(ctx) {
      const page = await openSolved(ctx, { rows: 13, cols: 6 });
      const result = await exportPdf(ctx, page, 'dense-13rows-portrait');
      return expectPages(result, 1, '13×6 纵向');
    },
  },
  {
    id: 'print-dense-20rows',
    title: '打印 · 极限 20 行纵向仍是一页',
    async run(ctx) {
      const page = await openSolved(ctx, { rows: 20, cols: 6 });
      const result = await exportPdf(ctx, page, 'dense-20rows-portrait');
      return expectPages(result, 1, '20×6 纵向');
    },
  },
  {
    id: 'print-dense-9rows-landscape',
    title: '打印 · 密集 9 行横版仍是一页',
    async run(ctx) {
      const page = await openSolved(ctx, { rows: 9, cols: 6, orientation: 'landscape' });
      const result = await exportPdf(ctx, page, 'dense-9rows-landscape');
      return expectPages(result, 1, '9×6 横版');
    },
  },
  {
    id: 'print-14cols',
    title: '打印 · 14 列纵向拒印，切横版后一页',
    async run(ctx) {
      const page = await openSolved(ctx, { rows: 5, cols: 14 });

      const blocked = normalize(await page.eval(
        '(document.querySelector("#seats-print-panel .seats-failure") || {}).textContent',
      ));
      assert.match(blocked, /纵向字号.*不可读/, `14 列纵向应提示不可读，实际「${blocked}」`);
      assert.match(blocked, /横版可印/);

      await page.eval('window.__printCalls = 0;');
      await page.click('print-seats');
      const sheets = await page.eval('document.querySelectorAll("#print-root .sheet").length');
      const calls = await page.eval('window.__printCalls');
      assert.equal(sheets, 0, '纵向不可读时不应注入打印内容');
      assert.equal(calls, 0, '纵向不可读时不应调用 window.print');

      await page.clickSelector('[data-action="seats-orientation"][data-orientation="landscape"]');
      await page.waitFor(has('.seats-preview .sheet--seats[data-orientation="landscape"]'), {
        label: '14 列横版预览',
      });
      const result = await exportPdf(ctx, page, 'cols-14-landscape');
      return `纵向拒印提示「${blocked}」；横版${expectPages(result, 1, '14×5 横版')}`;
    },
  },
  {
    id: 'print-cards',
    title: '打印 · 45 张桌签按 8 卡位分页（6 页，末页 3 个空位）',
    async run(ctx) {
      const page = await openSolved(ctx, { rows: 8, cols: 6 });
      await page.clickSelector('[data-action="seats-view"][data-view="cards"]');
      await page.waitFor(has('.seats-preview .sheet--cards'), { label: '桌签预览' });

      const expectedPages = Math.ceil(MEMBERS / CARDS_PER_PAGE);
      const result = await exportPdf(ctx, page, 'cards-45', (target) => target.eval(`(() => {
        const sheets = [...document.querySelectorAll('#print-root .sheet--cards')];
        const last = sheets[sheets.length - 1];
        return {
          sheets: sheets.length,
          firstCards: sheets[0] ? sheets[0].querySelectorAll('.card').length : 0,
          lastCards: last ? last.querySelectorAll('.card').length : 0,
          lastBlanks: last ? last.querySelectorAll('.blank').length : 0,
        };
      })()`));
      const layout = result.snapshot;
      const detail = expectPages(result, expectedPages, '桌签');

      assert.equal(layout.sheets, expectedPages, `打印输出应有 ${expectedPages} 张桌签纸，实际 ${layout.sheets} 张`);
      assert.equal(layout.firstCards, CARDS_PER_PAGE, `首页应有 ${CARDS_PER_PAGE} 张桌签，实际 ${layout.firstCards} 张`);
      assert.equal(layout.lastCards, MEMBERS - (expectedPages - 1) * CARDS_PER_PAGE);
      assert.equal(layout.lastBlanks, expectedPages * CARDS_PER_PAGE - MEMBERS);
      assert.match(normalize(result.meta), /45 张桌签 · 6 页 · 每页 8 卡位（末页 3 个空位）/);
      return `${detail} · 首页 ${layout.firstCards} 张 · 末页 ${layout.lastCards} 张 + ${layout.lastBlanks} 空位`;
    },
  },
];
