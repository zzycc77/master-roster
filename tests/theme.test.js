import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  DEFAULT_PREF,
  PRESET_KEYS,
  PRESETS,
  THEME_KEY,
  applyTheme,
  contrastRatio,
  deriveAccent,
  hexToHsl,
  normalizeHex,
  readThemePref,
  resolveTheme,
  saveThemePref,
} from '../src/theme.js';
import { buildBackup } from '../src/modules/roster/view.js';
import { TOUR_KEY, markTourSeen, tourBodyHtml, tourSeen } from '../src/ui/tour.js';
import { defaultWorkspace } from '../src/schema.js';

const WHITE = '#ffffff';
const PAPER = '#fffdf8';

function rgb(hex) {
  const value = normalizeHex(hex);
  return [
    parseInt(value.slice(1, 3), 16),
    parseInt(value.slice(3, 5), 16),
    parseInt(value.slice(5, 7), 16),
  ];
}

function nearHex(a, b) {
  const left = rgb(a);
  const right = rgb(b);
  return left.every((value, index) => Math.abs(value - right[index]) <= 1);
}

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
  };
}

test('主题：两套预设色值与默认预设', () => {
  assert.deepEqual(
    {
      indigo: [PRESETS.indigo.accent, PRESETS.indigo.strong, PRESETS.indigo.soft],
      teal: [PRESETS.teal.accent, PRESETS.teal.strong, PRESETS.teal.soft],
    },
    {
      indigo: ['#36577d', '#2b4664', '#e6ebf2'],
      teal: ['#436276', '#335062', '#e7edf0'],
    },
  );
  assert.equal(PRESET_KEYS.includes('rose'), false, '绛紫预设应已移除');
  assert.equal(DEFAULT_PREF.preset, 'indigo');
  assert.equal(resolveTheme(null).accent, '#36577d');
  assert.equal(resolveTheme({ preset: 'teal' }).accent, '#436276');

  // 默认蓝保持偏蓝（色相 200–220），且对白对比度不低于原来的 #495c99。
  const hue = hexToHsl(PRESETS.indigo.accent).h;
  assert.ok(hue >= 200 && hue <= 220, `hue ${hue}`);
  assert.ok(contrastRatio(PRESETS.indigo.accent, WHITE) >= contrastRatio('#495c99', WHITE));
});

test('主题：:root 默认主色已换成偏蓝的靛蓝，不再是旧绿', () => {
  const css = readFileSync(new URL('../styles/base.css', import.meta.url), 'utf8');
  const root = css.slice(0, css.indexOf('}'));
  assert.match(root, /--accent:\s*#36577d;/);
  assert.match(root, /--accent-strong:\s*#2b4664;/);
  assert.match(root, /--accent-soft:\s*#e6ebf2;/);
  assert.equal(css.includes('#1f6b5b'), false);
});

test('主题：deriveAccent(#36577d) 不加深，仍是偏蓝的靛蓝', () => {
  const derived = deriveAccent('#36577d');
  assert.equal(derived.adjusted, false);
  assert.ok(nearHex(derived.accent, '#36577d'), derived.accent);
  assert.ok(contrastRatio(derived.accent, WHITE) >= 4.5);
  assert.ok(contrastRatio(derived.strong, WHITE) >= 4.5);
  assert.ok(nearHex(derived.soft, '#e6ebf2'), derived.soft);
});

test('主题：过浅色自动加深，对白纸和纸面都 ≥4.5', () => {
  for (const input of ['#ffffff', '#f8f8f8']) {
    const derived = deriveAccent(input);
    assert.equal(derived.adjusted, true, input);
    assert.ok(contrastRatio(derived.accent, WHITE) >= 4.5, `${input} white`);
    assert.ok(contrastRatio(derived.accent, PAPER) >= 4.5, `${input} paper`);
    assert.ok(contrastRatio(derived.strong, WHITE) >= 4.5, `${input} strong`);
    assert.notEqual(derived.accent, input);
  }
});

test('主题：荧光绿先降饱和再加深，对比度达标', () => {
  const derived = deriveAccent('#00ff00');
  assert.equal(derived.adjusted, true);
  const { s } = hexToHsl(derived.accent);
  assert.ok(s <= 0.4 + 1e-6, `saturation ${s}`);
  assert.ok(contrastRatio(derived.accent, WHITE) >= 4.5);
  assert.ok(contrastRatio(derived.accent, PAPER) >= 4.5);
});

test('主题：纯黑改用 strong，accent 提亮到不近黑', () => {
  const derived = deriveAccent('#000000');
  assert.equal(derived.adjusted, true);
  assert.notEqual(derived.accent, '#000000');
  assert.ok(contrastRatio(derived.accent, WHITE) >= 4.5);
  assert.ok(contrastRatio(derived.accent, PAPER) >= 4.5);
  assert.ok(contrastRatio(derived.strong, WHITE) >= 4.5);
  assert.ok(contrastRatio(derived.strong, derived.soft) >= 4.5);
  assert.ok(contrastRatio(derived.accent, WHITE) < 12, 'accent 不应深成近黑');
});

test('主题：读写用独立键，坏值回落靛蓝，备份里没有主题字段', () => {
  assert.equal(THEME_KEY.startsWith('rds:'), false, THEME_KEY);
  const storage = memoryStorage();
  assert.deepEqual(readThemePref(storage), { preset: 'indigo', customHex: null });

  assert.equal(saveThemePref({ preset: 'teal' }, storage), true);
  assert.deepEqual(readThemePref(storage), { preset: 'teal', customHex: null });

  assert.equal(saveThemePref({ preset: 'custom', customHex: '#F8E71C' }, storage), true);
  assert.deepEqual(readThemePref(storage), { preset: 'custom', customHex: '#f8e71c' });

  storage.setItem(THEME_KEY, '{损坏');
  assert.deepEqual(readThemePref(storage), { preset: 'indigo', customHex: null });

  const text = JSON.stringify(buildBackup(defaultWorkspace()));
  assert.equal(/theme/i.test(text), false);
  assert.equal(text.includes(THEME_KEY), false);
});

test('主题：applyTheme 只写主色三件套', () => {
  const props = {};
  const root = { style: { setProperty: (key, value) => { props[key] = value; } } };
  assert.equal(applyTheme(resolveTheme({ preset: 'teal' }), root), true);
  assert.deepEqual(props, {
    '--accent': '#436276',
    '--accent-strong': '#335062',
    '--accent-soft': '#e7edf0',
  });
});

test('使用说明：本地标记独立，走 rosterdesk 前缀且不进备份', () => {
  const storage = memoryStorage();
  assert.equal(TOUR_KEY.startsWith('rds:'), false, '不占用 rds: 前缀');
  assert.equal(tourSeen(storage), false);
  markTourSeen(storage);
  assert.equal(tourSeen(storage), true);
  assert.equal(storage.getItem(TOUR_KEY), '1');

  const text = JSON.stringify(buildBackup(defaultWorkspace()));
  assert.equal(text.includes(TOUR_KEY), false);
  assert.equal(text.includes('tour'), false);
});

test('使用说明：正文覆盖四件事，无导语与适用人群，无感叹号', () => {
  const html = tourBodyHtml();
  for (const title of ['名册', '收齐核对', '排座与桌签', '抽人与分组']) {
    assert.ok(html.includes(title), title);
  }
  assert.equal(html.includes('按顺序用即可'), false);
  assert.equal(html.includes('适合班主任'), false);
  assert.ok(html.includes('不上传'));
  assert.equal(html.includes('！'), false);
  assert.equal(html.includes('!'), false);
});
