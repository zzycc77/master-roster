// §4 文件名清洗与边界匹配。这里只接触 file.name，绝不读取正文。
// 硬约束：本文件不得出现 FileReader / file.text() / file.arrayBuffer() / createObjectURL。

import { normalizeText } from './text.js';

const NOISE_SUFFIX = /\s*(?:作文|作业|练习|试卷|照片|截图|扫描|终稿|修改版|v\d+)$/i;
const BOUNDARY_CHAR = /[\p{Script=Han}A-Za-z0-9]/u;

export function cleanFileName(name) {
  let out = String(name ?? '').trim();

  // 1 去扩展名
  out = out.replace(/\.[A-Za-z0-9]{1,5}$/, '');
  // 2 去副本标记
  out = out
    .replace(/\s*[(（]\d+[)）]$/, '')
    .replace(/\s+\d{1,2}$/, '')
    .replace(/[-_ ]?(副本|copy|Copy)$/, '');
  // 3 去前缀序号
  out = out
    .replace(/^\d{1,3}\s*[.\-_、)）]\s*/, '')
    .replace(/^第\d+[组排班]?[-_ ]/, '')
    .replace(/^\d{1,3}\s+/, '');
  // 4 统一分隔符
  out = out.replace(/[-_—–·,，、\s()（）[\]【】]/g, ' ');
  // 5 归一化
  const base = normalizeText(out).replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
  // 6 去尾部噪声词，只剥一次；剥空回退
  const stripped = base.replace(NOISE_SUFFIX, '').trim();
  return stripped || base;
}

function boundaryOk(text, position, length) {
  const left = position > 0 ? text[position - 1] : '';
  const right = position + length < text.length ? text[position + length] : '';
  if (left && BOUNDARY_CHAR.test(left)) return false;
  if (right && BOUNDARY_CHAR.test(right)) return false;
  return true;
}

// 文件名场景无条件启用边界校验：被更长汉字/字母/数字包裹即拒绝。
export function findKeyInName(cleaned, sortedKeys) {
  for (const key of sortedKeys) {
    let from = 0;
    while (from <= cleaned.length - key.length) {
      const position = cleaned.indexOf(key, from);
      if (position < 0) break;
      if (boundaryOk(cleaned, position, key.length)) return { key, position };
      from = position + 1;
    }
  }
  return null;
}
