// 窄屏（390）布局与可输入控件字号：过去靠截图目测，这里直接量 DOM。

import {
  assertInputFonts,
  assertNoOverflow,
  has,
  INPUT_FONTS_JS,
  openPage,
  OVERFLOW_JS,
} from '../harness.mjs';

const NARROW = { width: 390, height: 844, mobile: true };

async function measureOverflow(page, label) {
  return assertNoOverflow(await page.eval(OVERFLOW_JS), label);
}

async function openNarrow(ctx, hash) {
  return openPage(ctx, { ...NARROW, hash });
}

async function collectFonts(page) {
  return await page.eval(INPUT_FONTS_JS);
}

export const layoutChecks = [
  {
    id: 'layout-390-workbench',
    title: '390 宽 · 名册工作台无横向溢出',
    async run(ctx) {
      const page = await openNarrow(ctx, '#/roster');
      await page.waitFor(has('.table--members, .empty'));
      return await measureOverflow(page, '工作台');
    },
  },
  {
    id: 'layout-390-check',
    title: '390 宽 · 核对页（三栏已出结果）无横向溢出',
    async run(ctx) {
      const page = await openNarrow(ctx, '#/check');
      await page.waitFor(has('[data-action="load-demo-check"]'));
      await page.click('load-demo-check');
      await page.waitFor(has('.check-results .check-col--todo'));
      return await measureOverflow(page, '核对页');
    },
  },
  {
    id: 'layout-390-seats',
    title: '390 宽 · 排座页（已生成座位）无横向溢出',
    async run(ctx) {
      const page = await openNarrow(ctx, '#/seats');
      await page.waitFor(has('[data-action="solve-seats"]'));
      await page.click('solve-seats');
      await page.waitFor(has('#seats-result-panel .seat--filled'));
      return await measureOverflow(page, '排座页');
    },
  },
  {
    id: 'layout-390-draw',
    title: '390 宽 · 抽人分组页（已出分组）无横向溢出',
    async run(ctx) {
      const page = await openNarrow(ctx, '#/draw');
      await page.waitFor(has('[data-action="draw-mode"][data-section="group"]'));
      await page.clickSelector('[data-action="draw-mode"][data-section="group"]');
      await page.waitFor(has('[data-action="group-generate"]'));
      await page.click('group-generate');
      await page.waitFor(has('.draw-group'));
      return await measureOverflow(page, '抽人分组页');
    },
  },
  {
    id: 'layout-390-drawer',
    title: '390 宽 · 名册管理抽屉无横向溢出',
    async run(ctx) {
      const page = await openNarrow(ctx, '#/roster');
      await page.waitFor(has('[data-action="open-drawer"]'));
      await page.click('open-drawer');
      await page.waitFor(has('.drawer'));
      return await measureOverflow(page, '名册管理抽屉');
    },
  },
  {
    id: 'layout-390-paste-modal',
    title: '390 宽 · 粘贴导入弹窗无横向溢出',
    async run(ctx) {
      const page = await openNarrow(ctx, '#/roster');
      await page.waitFor(has('[data-action="paste-import"]'));
      await page.click('paste-import');
      await page.waitFor(has('.modal'));
      return await measureOverflow(page, '粘贴导入弹窗');
    },
  },
  {
    id: 'layout-390-input-font',
    title: '390 宽 · 可输入控件字号不小于 16px（避免 iOS 自动放大）',
    async run(ctx) {
      const entries = [];
      const pages = [
        { hash: '#/roster', label: '工作台' },
        { hash: '#/check', label: '核对页' },
        { hash: '#/seats', label: '排座页' },
        { hash: '#/draw', label: '抽人分组页' },
      ];
      for (const item of pages) {
        const page = await openNarrow(ctx, item.hash);
        await page.waitFor(has('.main'));
        const found = await collectFonts(page);
        entries.push(...found.map((entry) => ({ ...entry, el: `${item.label} ${entry.el}` })));
      }

      // 弹窗里的输入框单独量一次。
      const page = await openNarrow(ctx, '#/roster');
      await page.waitFor(has('[data-action="paste-import"]'));
      await page.click('paste-import');
      await page.waitFor(has('.modal'));
      const modalFonts = await collectFonts(page);
      entries.push(...modalFonts.map((entry) => ({ ...entry, el: `粘贴弹窗 ${entry.el}` })));

      return assertInputFonts(entries, '窄屏可输入控件');
    },
  },
];
