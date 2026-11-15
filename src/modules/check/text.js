// §3.2 归一化与 §3.3 切段。

const HORIZONTAL_SPACE = /[\t\u00A0\u1680\u2000-\u200A\u202F\u205F ]+/g;
const SEGMENT_SEPARATORS = new Set(['，', ',', '、', ';', '；', '/', '|', '·', '~', '～']);
const EMOJI = /\p{Extended_Pictographic}/u;

// 保留换行，供 splitSegments 按行切；只折叠行内空白。
export function normalizeText(raw) {
  if (raw == null) return '';
  const source = String(raw).replace(/[\u200B-\u200D\uFEFF]/g, '');
  let out = '';
  for (const ch of source) {
    const code = ch.codePointAt(0);
    if (code >= 0xff01 && code <= 0xff5e) out += String.fromCharCode(code - 0xfee0);
    else if (code === 0x3000) out += ' ';
    else if (ch === '“' || ch === '”' || ch === '「' || ch === '」') out += '"';
    else if (ch === '‘' || ch === '’') out += "'";
    else out += ch;
  }
  return out
    .split(/\r\n|\r|\n/)
    .map((line) => line.replace(HORIZONTAL_SPACE, ' ').trim())
    .join('\n');
}

export function clip(text, max = 40) {
  const value = String(text ?? '').trim();
  return value.length > max ? value.slice(0, max) : value;
}

// 粘贴导入与接龙核对共用同一套序号剥离规则：1. 张三 / 1.张三 / 1、张三 / 1) 张三。
export function stripOrdinal(text, studentIds = new Set(), maxIndexDigits = 3) {
  const match = text.match(/^(\d+)\s*(?:[.．、)）:：]\s*|\s+)/);
  if (!match) return text;
  const digits = match[1];
  const isStudentId = digits.length >= 4 && studentIds.has(digits);
  if (isStudentId || digits.length > maxIndexDigits) return text;
  return text.slice(match[0].length).trim();
}

// Segment = { ordinal, raw, cleaned }，ordinal 从 1 开始。
export function splitSegments(text, { studentIds = new Set(), maxIndexDigits = 3 } = {}) {
  const normalized = normalizeText(text);
  const segments = [];

  for (const line of normalized.split('\n')) {
    const pieces = [];
    let current = '';
    for (const ch of line) {
      if (SEGMENT_SEPARATORS.has(ch) || EMOJI.test(ch)) {
        // 「10、赵筠」：行首 1–3 位数字后的顿号属于接龙序号，先留给 stripOrdinal。
        if (pieces.length === 0 && SEGMENT_SEPARATORS.has(ch) && /^\d{1,3}$/.test(current)) {
          current += ch;
          continue;
        }
        pieces.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    pieces.push(current);

    for (const piece of pieces) {
      const raw = piece.trim();
      if (!raw) continue;
      const cleaned = stripOrdinal(raw, studentIds, maxIndexDigits)
        .replace(/^@+/, '')
        .trim();
      if (!cleaned) continue;
      segments.push({ ordinal: segments.length + 1, raw, cleaned });
    }
  }

  return segments;
}
