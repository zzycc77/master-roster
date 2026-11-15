// 备份文件的四层校验：外壳 → 形状 → 引用 → 上限。任一层失败即整体拒绝。

import { BACKUP_FORMAT, ROUTES, SCHEMA_VERSION } from './schema.js';

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_ROSTERS = 50;
export const MAX_MEMBERS_PER_ROSTER = 2000;
export const MAX_CHECKS = 5000;

const CELL_TYPES = new Set(['seat', 'aisle', 'blocked']);
const GENDERS = new Set(['M', 'F', 'X']);
const ORIGINS = new Set(['user', 'demo']);
const SOURCES = new Set(['text', 'files']);
const VIAS = new Set(['name', 'alias', 'studentId', 'manual']);

function fail(layer, message) {
  return { ok: false, layer, message };
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStrArray = (v) => Array.isArray(v) && v.every(isStr);

function checkMember(m, path) {
  if (!isObject(m)) return `${path} 不是对象`;
  if (!isStr(m.id) || !m.id) return `${path}.id 缺失`;
  if (!isStr(m.name)) return `${path}.name 类型错误`;
  if (!isStr(m.studentId)) return `${path}.studentId 类型错误`;
  if (!GENDERS.has(m.gender)) return `${path}.gender 取值错误`;
  if (!isStrArray(m.tags)) return `${path}.tags 类型错误`;
  // 旧数据可能把别名存成逗号分隔的单串，导入时照样接受，读入后再拆成数组。
  if (!isStrArray(m.aliases) && !isStr(m.aliases)) return `${path}.aliases 类型错误`;
  if (!isStr(m.note)) return `${path}.note 类型错误`;
  return null;
}

function checkShape(data) {
  for (const field of ['rosters', 'checks', 'layouts', 'assignments']) {
    if (!Array.isArray(data[field])) return `data.${field} 缺失或不是数组`;
  }
  if (!isObject(data.settings)) return 'data.settings 缺失或不是对象';
  if (data.schema != null && !Number.isInteger(data.schema)) return 'data.schema 类型错误';

  for (let i = 0; i < data.rosters.length; i += 1) {
    const r = data.rosters[i];
    const p = `data.rosters[${i}]`;
    if (!isObject(r)) return `${p} 不是对象`;
    if (!isStr(r.id) || !r.id) return `${p}.id 缺失`;
    if (!isStr(r.name)) return `${p}.name 类型错误`;
    if (!Array.isArray(r.members)) return `${p}.members 不是数组`;
    if (!ORIGINS.has(r.origin)) return `${p}.origin 取值错误`;
    if (!isNum(r.createdAt) || !isNum(r.updatedAt)) return `${p} 时间字段类型错误`;
    for (let j = 0; j < r.members.length; j += 1) {
      const err = checkMember(r.members[j], `${p}.members[${j}]`);
      if (err) return err;
    }
  }

  for (let i = 0; i < data.checks.length; i += 1) {
    const c = data.checks[i];
    const p = `data.checks[${i}]`;
    if (!isObject(c)) return `${p} 不是对象`;
    if (!isStr(c.id) || !c.id) return `${p}.id 缺失`;
    if (!isStr(c.rosterId) || !c.rosterId) return `${p}.rosterId 缺失`;
    if (!isStr(c.title)) return `${p}.title 类型错误`;
    if (!isStr(c.date)) return `${p}.date 类型错误`;
    if (!isNum(c.createdAt)) return `${p}.createdAt 类型错误`;
    if (!SOURCES.has(c.source)) return `${p}.source 取值错误`;
    if (!Array.isArray(c.entries)) return `${p}.entries 不是数组`;
    if (!Array.isArray(c.ambiguous)) return `${p}.ambiguous 不是数组`;
    if (!isStrArray(c.unrecognized)) return `${p}.unrecognized 类型错误`;
    if (!isStrArray(c.rosterMemberIds)) return `${p}.rosterMemberIds 类型错误`;
    if (!ORIGINS.has(c.origin)) return `${p}.origin 取值错误`;

    for (let j = 0; j < c.entries.length; j += 1) {
      const e = c.entries[j];
      const ep = `${p}.entries[${j}]`;
      if (!isObject(e)) return `${ep} 不是对象`;
      if (!isStr(e.memberId) || !e.memberId) return `${ep}.memberId 缺失`;
      if (!VIAS.has(e.via)) return `${ep}.via 取值错误`;
      if (!isStr(e.evidence)) return `${ep}.evidence 类型错误`;
      if (!Number.isInteger(e.occurrenceCount) || e.occurrenceCount < 1) {
        return `${ep}.occurrenceCount 取值错误`;
      }
      if (typeof e.weak !== 'boolean') return `${ep}.weak 类型错误`;
    }

    for (let j = 0; j < c.ambiguous.length; j += 1) {
      const a = c.ambiguous[j];
      const ap = `${p}.ambiguous[${j}]`;
      if (!isObject(a)) return `${ap} 不是对象`;
      if (!isStr(a.key)) return `${ap}.key 类型错误`;
      if (!isStrArray(a.candidateMemberIds)) return `${ap}.candidateMemberIds 类型错误`;
      if (!isStrArray(a.evidence)) return `${ap}.evidence 类型错误`;
    }
  }

  for (let i = 0; i < data.layouts.length; i += 1) {
    const layout = data.layouts[i];
    const p = `data.layouts[${i}]`;
    if (!isObject(layout)) return `${p} 不是对象`;
    if (!isStr(layout.id) || !layout.id) return `${p}.id 缺失`;
    if (!isStr(layout.rosterId) || !layout.rosterId) return `${p}.rosterId 缺失`;
    if (!isStr(layout.name)) return `${p}.name 类型错误`;
    if (!Number.isInteger(layout.rows) || layout.rows < 1 || layout.rows > 20) {
      return `${p}.rows 超出 1–20`;
    }
    if (!Number.isInteger(layout.cols) || layout.cols < 1 || layout.cols > 14) {
      return `${p}.cols 超出 1–14`;
    }
    if (!Array.isArray(layout.cells) || layout.cells.length !== layout.rows) {
      return `${p}.cells 行列数与声明不符`;
    }
    for (let r = 0; r < layout.cells.length; r += 1) {
      const row = layout.cells[r];
      if (!Array.isArray(row) || row.length !== layout.cols) {
        return `${p}.cells 行列数与声明不符`;
      }
      for (const cell of row) {
        if (!CELL_TYPES.has(cell)) return `${p}.cells 单元格取值错误`;
      }
    }
    if (!isNum(layout.createdAt)) return `${p}.createdAt 类型错误`;
  }

  for (let i = 0; i < data.assignments.length; i += 1) {
    const a = data.assignments[i];
    const p = `data.assignments[${i}]`;
    if (!isObject(a)) return `${p} 不是对象`;
    if (!isStr(a.id) || !a.id) return `${p}.id 缺失`;
    if (!isStr(a.layoutId) || !a.layoutId) return `${p}.layoutId 缺失`;
    if (!isObject(a.seats)) return `${p}.seats 类型错误`;
    for (const [key, value] of Object.entries(a.seats)) {
      if (!/^\d+:\d+$/.test(key)) return `${p}.seats 键名「${key}」不合法`;
      if (value !== null && !isStr(value)) return `${p}.seats.${key} 类型错误`;
    }
    if (!isObject(a.constraints)) return `${p}.constraints 类型错误`;
    if (!isStrArray(a.constraints.lockedFrontIds)) return `${p}.constraints.lockedFrontIds 类型错误`;
    if (
      !Array.isArray(a.constraints.conflictPairs)
      || !a.constraints.conflictPairs.every((pair) => isStrArray(pair) && pair.length === 2)
    ) {
      return `${p}.constraints.conflictPairs 类型错误`;
    }
    if (!isObject(a.solve)) return `${p}.solve 类型错误`;
    if (a.solve.status !== 'ok' && a.solve.status !== 'failed') return `${p}.solve.status 取值错误`;
    if (!(a.solve.reason === null || isStr(a.solve.reason))) return `${p}.solve.reason 类型错误`;
    if (!Number.isInteger(a.solve.attempts)) return `${p}.solve.attempts 类型错误`;
    if (!isNum(a.createdAt)) return `${p}.createdAt 类型错误`;
  }

  const s = data.settings;
  if (!(s.activeRosterId === null || isStr(s.activeRosterId))) return 'data.settings.activeRosterId 类型错误';
  if (!ROUTES.includes(s.lastRoute)) return 'data.settings.lastRoute 取值错误';
  if (!isStrArray(s.recentRosterIds)) return 'data.settings.recentRosterIds 类型错误';
  if (s.draw !== null) {
    if (!isObject(s.draw)) return 'data.settings.draw 类型错误';
    if (!isStr(s.draw.rosterId)) return 'data.settings.draw.rosterId 类型错误';
    if (!isStrArray(s.draw.remaining)) return 'data.settings.draw.remaining 类型错误';
    if (typeof s.draw.noRepeat !== 'boolean') return 'data.settings.draw.noRepeat 类型错误';
  }

  return null;
}

function checkReferences(data) {
  const rosterById = new Map();
  for (const roster of data.rosters) {
    if (rosterById.has(roster.id)) return `data.rosters 中 id「${roster.id}」重复`;
    rosterById.set(roster.id, roster);
  }

  const memberIdsByRoster = new Map();
  for (const roster of data.rosters) {
    const set = new Set();
    for (const member of roster.members) {
      if (set.has(member.id)) return `名册「${roster.name}」中成员 id「${member.id}」重复`;
      set.add(member.id);
    }
    memberIdsByRoster.set(roster.id, set);
  }

  const checkEntityIds = (list, label) => {
    const seen = new Set();
    for (const item of list) {
      if (seen.has(item.id)) return `data.${label} 中 id「${item.id}」重复`;
      seen.add(item.id);
    }
    return null;
  };
  const layoutDup = checkEntityIds(data.layouts, 'layouts');
  if (layoutDup) return layoutDup;
  const assignmentDup = checkEntityIds(data.assignments, 'assignments');
  if (assignmentDup) return assignmentDup;
  const checkDup = checkEntityIds(data.checks, 'checks');
  if (checkDup) return checkDup;

  for (let i = 0; i < data.checks.length; i += 1) {
    const c = data.checks[i];
    const roster = rosterById.get(c.rosterId);
    if (!roster) return `data.checks[${i}].rosterId 指向不存在的名册`;
    const members = memberIdsByRoster.get(roster.id);
    const snapshot = new Set(c.rosterMemberIds);

    for (let j = 0; j < c.entries.length; j += 1) {
      const id = c.entries[j].memberId;
      if (!members.has(id) && !snapshot.has(id)) {
        return `data.checks[${i}].entries[${j}].memberId 指向不存在的成员`;
      }
    }
    for (let j = 0; j < c.ambiguous.length; j += 1) {
      for (const id of c.ambiguous[j].candidateMemberIds) {
        if (!members.has(id) && !snapshot.has(id)) {
          return `data.checks[${i}].ambiguous[${j}].candidateMemberIds 指向不存在的成员`;
        }
      }
    }
  }

  const layoutById = new Map();
  for (let i = 0; i < data.layouts.length; i += 1) {
    const layout = data.layouts[i];
    if (!rosterById.has(layout.rosterId)) {
      return `data.layouts[${i}].rosterId 指向不存在的名册`;
    }
    layoutById.set(layout.id, layout);
  }

  for (let i = 0; i < data.assignments.length; i += 1) {
    const assignment = data.assignments[i];
    const layout = layoutById.get(assignment.layoutId);
    if (!layout) return `data.assignments[${i}].layoutId 指向不存在的布局`;
    const members = memberIdsByRoster.get(layout.rosterId) || new Set();
    for (const [key, memberId] of Object.entries(assignment.seats)) {
      if (memberId !== null && !members.has(memberId)) {
        return `data.assignments[${i}].seats.${key} 指向不存在的成员`;
      }
    }
    for (const memberId of assignment.constraints.lockedFrontIds) {
      if (!members.has(memberId)) {
        return `data.assignments[${i}].constraints.lockedFrontIds 指向不存在的成员`;
      }
    }
    for (const pair of assignment.constraints.conflictPairs) {
      if (!Array.isArray(pair) || pair.some((memberId) => !members.has(memberId))) {
        return `data.assignments[${i}].constraints.conflictPairs 指向不存在的成员`;
      }
    }
  }

  const settings = data.settings;
  if (settings.activeRosterId !== null && !rosterById.has(settings.activeRosterId)) {
    return 'data.settings.activeRosterId 指向不存在的名册';
  }
  for (const id of settings.recentRosterIds) {
    if (!rosterById.has(id)) return 'data.settings.recentRosterIds 指向不存在的名册';
  }
  if (settings.draw !== null && !rosterById.has(settings.draw.rosterId)) {
    return 'data.settings.draw.rosterId 指向不存在的名册';
  }

  return null;
}

function checkLimits(data, fileSize) {
  if (fileSize > MAX_FILE_BYTES) return '文件过大，可能是错误文件';
  if (data.rosters.length > MAX_ROSTERS) return `名册数 ${data.rosters.length} 超过 ${MAX_ROSTERS}`;
  for (const roster of data.rosters) {
    if (roster.members.length > MAX_MEMBERS_PER_ROSTER) {
      return `名册「${roster.name}」成员数 ${roster.members.length} 超过 ${MAX_MEMBERS_PER_ROSTER}`;
    }
  }
  if (data.checks.length > MAX_CHECKS) return `核对记录 ${data.checks.length} 条超过 ${MAX_CHECKS}`;
  return null;
}

/**
 * @param {unknown} backup 已 JSON.parse 的备份对象
 * @param {{ fileSize?: number, schema?: number }} options fileSize 按文件字节判，只用于 L4
 */
export function validateBackup(backup, { fileSize = 0, schema = SCHEMA_VERSION } = {}) {
  // L1 外壳
  if (!isObject(backup)) return fail(1, '不是本应用的备份文件');
  if (backup.format !== BACKUP_FORMAT) return fail(1, '不是本应用的备份文件');
  if (!Number.isInteger(backup.schema)) return fail(1, '不是本应用的备份文件');
  if (backup.schema > schema) return fail(1, '备份来自更新版本');
  if (!isObject(backup.data)) return fail(1, '不是本应用的备份文件');

  // L2 形状
  const shapeError = checkShape(backup.data);
  if (shapeError) return fail(2, shapeError);

  // L3 引用
  const refError = checkReferences(backup.data);
  if (refError) return fail(3, refError);

  // L4 上限
  const limitError = checkLimits(backup.data, fileSize);
  if (limitError) return fail(4, limitError);

  return { ok: true, data: backup.data };
}
