// 名册粘贴导入：9.1–9.5 的解析与报告。纯函数，不读写存储。

import { stripOrdinal } from '../check/text.js';

const HEADER_WORDS = ['姓名', '名字', '学生', '学号', '编号', '性别', '标签', '备注'];
const TITLE_ROW = /(名单|花名册)/;
const STUDENT_ID = /^\d{4,12}$/;
// 11 位且以 1 开头更像手机号：无表头时不当学号，除非表头明确映射了学号列。
const PHONE_LIKE = /^1\d{10}$/;

const GENDER_WORDS = new Map([
  ['男', 'M'], ['男生', 'M'], ['男孩', 'M'], ['m', 'M'], ['male', 'M'],
  ['女', 'F'], ['女生', 'F'], ['女孩', 'F'], ['f', 'F'], ['female', 'F'],
]);

const TAG_SPLIT = /[#\s,，、;；|/]+/;

/**
 * 按 9.1 的优先级找本行分隔符。只按最高优先级切，不混用。
 * 制表符 > 逗号 > 顿号 > 两个以上空白 > 单个空格
 */
function splitLine(line) {
  if (line.includes('\t')) return line.split('\t').map((c) => c.trim());
  if (line.includes(',') || line.includes('，')) return line.split(/[,，]/).map((c) => c.trim());
  if (line.includes('、')) return line.split('、').map((c) => c.trim());
  if (/[ \u3000]{2,}/.test(line)) return line.split(/[ \u3000]{2,}/).map((c) => c.trim());
  if (line.includes(' ')) return line.split(' ').map((c) => c.trim());
  return [line.trim()];
}

function isHeaderRow(cells) {
  return cells.some((cell) => HEADER_WORDS.some((word) => cell.includes(word)));
}

function mapHeader(cells) {
  const map = { name: -1, studentId: -1, gender: -1, tags: [] };
  cells.forEach((cell, index) => {
    // 「学生学号」同时含「学生」与「学号」，必须让学号先判定。
    if (cell.includes('学号') || cell.includes('编号')) map.studentId = index;
    else if (cell.includes('姓名') || cell.includes('名字') || cell.includes('学生')) map.name = index;
    else if (cell.includes('性别')) map.gender = index;
    else if (cell.includes('标签') || cell.includes('备注')) map.tags.push(index);
  });
  return map;
}

function parseGender(value) {
  const text = String(value || '').trim();
  return GENDER_WORDS.get(text.toLowerCase()) || GENDER_WORDS.get(text) || 'X';
}

function parseTags(value) {
  return String(value || '')
    .split(TAG_SPLIT)
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function normalizeStudentId(value) {
  const text = String(value || '').trim();
  if (!text) return { value: '', invalid: false };
  if (STUDENT_ID.test(text)) return { value: text, invalid: false };
  return { value: '', invalid: true };
}

// 无表头时按位置推断：先认学号、性别、# 标签，剩下的首个非数字列当姓名。
function inferFromCells(cells) {
  const result = { name: '', studentId: '', gender: 'X', tags: [] };
  const used = new Set();

  cells.forEach((cell, index) => {
    if (!result.studentId && STUDENT_ID.test(cell) && !PHONE_LIKE.test(cell)) {
      result.studentId = cell;
      used.add(index);
    }
  });
  cells.forEach((cell, index) => {
    if (used.has(index)) return;
    if (GENDER_WORDS.has(cell.toLowerCase()) || GENDER_WORDS.has(cell)) {
      result.gender = parseGender(cell);
      used.add(index);
    }
  });
  cells.forEach((cell, index) => {
    if (used.has(index)) return;
    if (cell.includes('#')) {
      result.tags.push(...parseTags(cell));
      used.add(index);
    }
  });
  cells.forEach((cell, index) => {
    if (used.has(index) || result.name) return;
    if (/^\d+$/.test(cell)) return;
    if (cell.includes('@')) return;
    result.name = cell;
    used.add(index);
  });

  return result;
}

function fillFromHeader(cells, map, fallbackCells) {
  if (map.name < 0) return inferFromCells(fallbackCells);
  return {
    name: cells[map.name] || '',
    studentId: map.studentId >= 0 ? cells[map.studentId] || '' : '',
    gender: map.gender >= 0 ? cells[map.gender] || '' : '',
    tags: map.tags.flatMap((index) => parseTags(cells[index] || '')),
  };
}

// 标题行（「高一(3)班 名单」）不含表头词，可以出现在表头之前。
function isTitleLine(line) {
  const cells = splitLine(line);
  if (cells.length > 2) return false;
  if (TITLE_ROW.test(line)) return true;
  return cells.length === 1 && /班/.test(line) && line.length <= 12;
}

// 表头只在前 3 个非空行里找；如果前面已经出现过数据行，就不再往后找表头。
function findHeader(lines) {
  const indices = [];
  lines.forEach((line, index) => {
    if (line.trim()) indices.push(index);
  });
  for (let pos = 0; pos < Math.min(3, indices.length); pos += 1) {
    const index = indices[pos];
    const cells = splitLine(lines[index]);
    if (!isHeaderRow(cells)) continue;
    const before = indices.slice(0, pos);
    if (before.every((item) => isTitleLine(lines[item]))) return { index, cells };
  }
  return { index: -1, cells: null };
}

/**
 * @param {string} text
 * @returns {{ members: object[], report: {
 *   totalLines: number, imported: number,
 *   dropped: {line:number, reason:string}[],
 *   warnings: {line:number, message:string}[],
 *   fatal: {line:number, message:string}[]
 * } }}
 */
export function parsePaste(text) {
  const members = [];
  const report = { totalLines: 0, imported: 0, dropped: [], warnings: [], fatal: [] };
  const source = typeof text === 'string' ? text : '';

  const lines = source.replace(/\r\n|\r|\n/g, '\n').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop(); // 末尾换行不算一行
  report.totalLines = lines.length;
  if (!lines.length) return { members, report };

  const { index: headerIndex, cells: headerCells } = findHeader(lines);
  const headerMap = headerIndex >= 0 ? mapHeader(headerCells) : null;

  const studentIdLines = new Map();

  lines.forEach((line, index) => {
    const lineNo = index + 1;
    const trimmed = line.trim();
    if (!trimmed) {
      report.dropped.push({ line: lineNo, reason: '空行' });
      return;
    }
    if (index === headerIndex) return;
    if (headerIndex >= 0 && index < headerIndex) {
      report.dropped.push({ line: lineNo, reason: '表头前的标题行，已跳过' });
      return;
    }

    // 与核对模块同一套规则剥行首序号：1. 张三 / 1.张三 / 1、张三 / 1) 张三。
    const cells = splitLine(stripOrdinal(trimmed));
    if (!headerMap && isHeaderRow(cells)) {
      report.warnings.push({ line: lineNo, message: '这一行像表头，已跳过' });
      return;
    }
    if (!headerMap && isTitleLine(trimmed) && trimmed.length <= 30) {
      report.warnings.push({ line: lineNo, message: '这一行像标题，已跳过' });
      return;
    }
    if (cells.length === 1 && /^\d+$/.test(trimmed)) {
      report.dropped.push({ line: lineNo, reason: '整行只有数字' });
      return;
    }

    const parsed = headerMap
      ? fillFromHeader(cells, headerMap, cells)
      : inferFromCells(cells);

    const name = String(parsed.name || '').trim();
    if (!name) {
      report.dropped.push({ line: lineNo, reason: '姓名为空' });
      return;
    }

    const student = normalizeStudentId(parsed.studentId);
    if (student.invalid) {
      report.warnings.push({
        line: lineNo,
        message: `编号「${String(parsed.studentId).trim()}」不是 4–12 位数字，已清空`,
      });
    }
    if (student.value) {
      const previous = studentIdLines.get(student.value);
      if (previous) {
        report.fatal.push({
          line: lineNo,
          message: `编号「${student.value}」与第 ${previous} 行重复`,
        });
      } else {
        studentIdLines.set(student.value, lineNo);
      }
    }

    if (name.length === 1) {
      report.warnings.push({ line: lineNo, message: `「${name}」为 1 字姓名，不参与自动匹配，请补全` });
    } else if (name.length > 6) {
      report.warnings.push({ line: lineNo, message: `「${name}」超过 6 字，可能是表格错位` });
    }

    members.push({
      name,
      studentId: student.value,
      gender: parseGender(parsed.gender),
      tags: parsed.tags,
      aliases: [],
      note: '',
    });
  });

  report.imported = members.length;
  return { members, report };
}
