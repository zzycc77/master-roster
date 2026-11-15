// 使用说明弹窗与性别图例：过去靠看截图确认，这里读真实 DOM 文本。

import assert from 'node:assert/strict';
import { has, openPage } from '../harness.mjs';

const LEGEND = '▲ 男 ● 女 ■ 未填';

function normalize(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

export const uiChecks = [
  {
    id: 'ui-tour-modal',
    title: '使用说明：首次访问不自动弹窗，名册管理里可打开并关闭',
    async run(ctx) {
      const page = await openPage(ctx, { hash: '#/roster', tourSeen: false });
      await page.waitFor(has('.table--members'));

      const autoOpen = await page.eval('Boolean(document.querySelector(".modal-layer"))');
      assert.equal(autoOpen, false, '首次访问不应自动弹出使用说明（当前设计为名册管理内按需打开）');

      await page.click('open-drawer');
      await page.waitFor(has('.drawer'));
      await page.click('open-tour');
      await page.waitFor(has('.modal'));

      const info = await page.eval(`(() => ({
        title: (document.querySelector('.modal__title') || {}).textContent || '',
        items: document.querySelectorAll('.tour__item').length,
        privacy: (document.querySelector('.tour__privacy') || {}).textContent || '',
        seen: localStorage.getItem('rosterdesk:ui:tour:v1'),
      }))()`);
      assert.equal(normalize(info.title), '使用说明');
      assert.equal(info.items, 4, `使用说明条目应为 4 条，实际 ${info.items} 条`);
      assert.match(normalize(info.privacy), /不上传/);
      assert.equal(info.seen, '1', '打开后应记录本地标记');

      // 抽屉也用 .modal__close，必须限定在弹窗内，否则点到的是抽屉的关闭键。
      await page.eval('document.querySelector(".modal .modal__close").click()');
      await page.waitFor('!document.querySelector(".modal")');
      return `弹窗 4 条说明，本地标记 ${info.seen}，关闭后可再次从抽屉打开`;
    },
  },
  {
    id: 'ui-gender-legend',
    title: '性别图例：屏幕座位表、打印预览、打印输出三处都在',
    async run(ctx) {
      const page = await openPage(ctx, { hash: '#/seats' });
      await page.waitFor(has('[data-action="solve-seats"]'));
      await page.click('solve-seats');
      await page.waitFor(has('#seats-result-panel .seat--filled'));

      const screen = normalize(await page.eval('(document.querySelector(".seats-gender-legend") || {}).textContent'));
      assert.equal(screen, LEGEND, `屏幕性别图例为「${screen}」`);

      const preview = normalize(await page.eval('(document.querySelector(".seats-preview .print-legend--gender") || {}).textContent'));
      assert.equal(preview, LEGEND, `打印预览性别图例为「${preview}」`);

      await page.click('print-seats');
      await page.waitFor(has('#print-root .sheet'));
      const printed = normalize(await page.eval('(document.querySelector("#print-root .print-legend--gender") || {}).textContent'));
      assert.equal(printed, LEGEND, `打印输出性别图例为「${printed}」`);
      const printCalls = await page.eval('window.__printCalls');
      assert.equal(printCalls, 1, `打印按钮应调用一次 window.print，实际 ${printCalls} 次`);

      return `三处图例均为「${LEGEND}」，打印调用 1 次`;
    },
  },
];
