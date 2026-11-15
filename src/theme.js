// 外观主题：3 个精选预设 + 自选主色。
// 只换主色三件套 --accent / --accent-strong / --accent-soft，
// 中性色、性别色、危险色、打印色一律不动；主题不进名册备份，也不使用 rds: 前缀。

export const THEME_KEY = 'rosterdesk:ui:theme:v1';

export const PRESETS = {
  indigo: { key: 'indigo', label: '靛蓝', accent: '#495c99', strong: '#3a4b85', soft: '#e6e9f2' },
  rose: { key: 'rose', label: '绛紫', accent: '#914a70', strong: '#7d3a5e', soft: '#f1e7ec' },
  teal: { key: 'teal', label: '黛青', accent: '#436276', strong: '#335062', soft: '#e7edf0' },
};

export const PRESET_KEYS = ['indigo', 'rose', 'teal'];
export const DEFAULT_PREF = { preset: 'indigo', customHex: null };

const WHITE = '#ffffff';
const PAPER = '#fffdf8';
const MIN_CONTRAST = 4.5;

export function normalizeHex(value) {
  const text = String(value ?? '').trim();
  const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(text);
  if (short) {
    const [, r, g, b] = short;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  const full = /^#?([0-9a-f]{6})$/i.exec(text);
  return full ? `#${full[1]}`.toLowerCase() : null;
}

function hexToRgb(hex) {
  const value = normalizeHex(hex);
  if (!value) return null;
  return {
    r: parseInt(value.slice(1, 3), 16),
    g: parseInt(value.slice(3, 5), 16),
    b: parseInt(value.slice(5, 7), 16),
  };
}

export function hexToHsl(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const l = (max + min) / 2;
  let h = 0;
  if (delta !== 0) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));
  return { h, s, l };
}

export function hslToHex({ h, s, l }) {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.min(1, Math.max(0, s));
  const light = Math.min(1, Math.max(0, l));
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const hp = hue / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const m = light - c / 2;
  let rgb;
  if (hp < 1) rgb = [c, x, 0];
  else if (hp < 2) rgb = [x, c, 0];
  else if (hp < 3) rgb = [0, c, x];
  else if (hp < 4) rgb = [0, x, c];
  else if (hp < 5) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  const to = (v) => Math.round(Math.min(255, Math.max(0, (v + m) * 255)))
    .toString(16)
    .padStart(2, '0');
  return `#${rgb.map(to).join('')}`;
}

function channelToLinear(value) {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

// WCAG 相对亮度
export function relativeLuminance(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  return 0.2126 * channelToLinear(rgb.r)
    + 0.7152 * channelToLinear(rgb.g)
    + 0.0722 * channelToLinear(rgb.b);
}

// WCAG 对比度，1–21
export function contrastRatio(a, b) {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const high = Math.max(la, lb);
  const low = Math.min(la, lb);
  return (high + 0.05) / (low + 0.05);
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function readableOnPaper(hex) {
  return contrastRatio(hex, WHITE) >= MIN_CONTRAST && contrastRatio(hex, PAPER) >= MIN_CONTRAST;
}

// 自选一颗色推出三件套。规则见计划任务 1：降荧光 → 保证白字对比度 → 过深色改作 strong。
export function deriveAccent(input) {
  const base = normalizeHex(input) || PRESETS.indigo.accent;
  const source = hexToHsl(base);
  let adjusted = false;

  let sat = source.s;
  if (sat > 0.4) {
    sat = 0.4;
    adjusted = true;
  }

  let accentHsl = { h: source.h, s: sat, l: round3(source.l) };
  let accent = hslToHex(accentHsl);
  let strongHsl;

  if (contrastRatio(accent, WHITE) > 12 || accentHsl.l < 0.08) {
    // 原色过深：它当 strong，提亮一档当 accent，保证主按钮上的白字看得清。
    adjusted = true;
    strongHsl = { ...accentHsl };
    accentHsl = { ...accentHsl, l: Math.min(0.6, round3(accentHsl.l + 0.1)) };
    let guard = 0;
    // 提亮到对纸面约 7:1 就停，避免深成近黑。
    while (contrastRatio(hslToHex(accentHsl), PAPER) > 7 && accentHsl.l < 0.6 && guard < 60) {
      accentHsl.l = round3(accentHsl.l + 0.01);
      guard += 1;
    }
    accent = hslToHex(accentHsl);
  } else {
    // 过浅：保持色相逐步加深，直到对白和纸面都至少 4.5:1。
    let guard = 0;
    while (!readableOnPaper(hslToHex(accentHsl)) && accentHsl.l > 0.06 && guard < 90) {
      accentHsl = { ...accentHsl, l: round3(accentHsl.l - 0.01) };
      adjusted = true;
      guard += 1;
    }
    accent = hslToHex(accentHsl);
    strongHsl = { ...accentHsl, l: Math.max(0.05, round3(accentHsl.l - 0.07)) };
  }

  // soft 固定是同色相、高亮、低饱和的纸洗，浓度对齐 #e6e9f2。
  const soft = hslToHex({ h: source.h, s: Math.min(0.3, Math.max(0.12, sat)), l: 0.925 });

  let strong = hslToHex(strongHsl);
  let guard = 0;
  while (
    (contrastRatio(strong, WHITE) < MIN_CONTRAST || contrastRatio(strong, soft) < MIN_CONTRAST)
    && strongHsl.l > 0.02
    && guard < 60
  ) {
    strongHsl = { ...strongHsl, l: round3(strongHsl.l - 0.01) };
    strong = hslToHex(strongHsl);
    guard += 1;
  }

  return { accent, strong, soft, adjusted };
}

function presetTheme(key) {
  const preset = PRESETS[key] || PRESETS.indigo;
  return {
    preset: preset.key,
    customHex: null,
    accent: preset.accent,
    strong: preset.strong,
    soft: preset.soft,
    adjusted: false,
  };
}

function safeStorage(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function readThemePref(storage) {
  const store = safeStorage(storage);
  if (!store) return { ...DEFAULT_PREF };
  try {
    const raw = store.getItem(THEME_KEY);
    if (!raw) return { ...DEFAULT_PREF };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PREF };
    if (PRESET_KEYS.includes(parsed.preset)) return { preset: parsed.preset, customHex: null };
    if (parsed.preset === 'custom') {
      const customHex = normalizeHex(parsed.customHex);
      if (customHex) return { preset: 'custom', customHex };
    }
  } catch {
    // 损坏的值按默认处理，不清空用户数据。
  }
  return { ...DEFAULT_PREF };
}

export function saveThemePref(pref, storage) {
  const store = safeStorage(storage);
  if (!store) return false;
  const payload = PRESET_KEYS.includes(pref?.preset)
    ? { preset: pref.preset, customHex: null }
    : { preset: 'custom', customHex: normalizeHex(pref?.customHex) || PRESETS.indigo.accent };
  try {
    store.setItem(THEME_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

// 偏好 → 实际三件套（预设用表里的固定色，自选再走一遍 deriveAccent）
export function resolveTheme(pref) {
  if (!pref || typeof pref !== 'object') return presetTheme('indigo');
  if (PRESET_KEYS.includes(pref.preset)) return presetTheme(pref.preset);
  const customHex = normalizeHex(pref.customHex);
  if (pref.preset === 'custom' && customHex) {
    return { preset: 'custom', customHex, ...deriveAccent(customHex) };
  }
  return presetTheme('indigo');
}

export function applyTheme(theme, root = globalThis.document?.documentElement) {
  if (!root || !root.style) return false;
  const resolved = theme && theme.accent ? theme : resolveTheme(DEFAULT_PREF);
  root.style.setProperty('--accent', resolved.accent);
  root.style.setProperty('--accent-strong', resolved.strong);
  root.style.setProperty('--accent-soft', resolved.soft);
  return true;
}
