// §2.1 CheckRecord 的构造、缺交统计与手工指认辅助。

import { aliasList, createId } from '../../schema.js';
import { clip, normalizeText } from './text.js';

const VIAS = new Set(['name', 'alias', 'studentId', 'manual']);

export function todayISO(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function createCheckRecord({
  roster,
  title,
  date,
  createdAt = Date.now(),
  source,
  completed = [],
  ambiguous = [],
  unrecognized = [],
}) {
  return {
    id: createId(),
    rosterId: roster.id,
    title: String(title || '').trim() || `${roster.name} 收齐核对`,
    date: date || todayISO(),
    createdAt,
    source: source === 'files' ? 'files' : 'text',
    entries: completed.map((entry) => ({
      memberId: entry.memberId,
      via: VIAS.has(entry.via) ? entry.via : 'name',
      evidence: clip(entry.evidence, 40),
      occurrenceCount: Math.max(1, Number(entry.occurrenceCount) || 1),
      weak: Boolean(entry.weak),
    })),
    ambiguous: ambiguous.map((item) => ({
      key: item.key,
      candidateMemberIds: [...item.candidateMemberIds],
      evidence: item.evidence.slice(0, 3).map((text) => clip(text, 40)),
    })),
    unrecognized: unrecognized.slice(0, 30).map((item) => clip(
      typeof item === 'string' ? item : item.text,
      40,
    )),
    rosterMemberIds: roster.members.map((member) => member.id),
    origin: roster.origin === 'demo' ? 'demo' : 'user',
  };
}

export function missingMembers(record, roster) {
  const entries = record.entries || record.completed || [];
  const done = new Set(entries.map((entry) => entry.memberId));
  const snapshot = new Set(record.rosterMemberIds || []);
  return roster.members.filter((member) => snapshot.has(member.id) && !done.has(member.id));
}

// 手工指认 / 歧义点选：同一人只加 occurrenceCount。
export function addManualCompletion(completed, memberId, evidence) {
  const existing = completed.find((entry) => entry.memberId === memberId);
  if (existing) {
    existing.occurrenceCount += 1;
    return existing;
  }
  const entry = {
    memberId,
    via: 'manual',
    evidence: clip(evidence, 40),
    occurrenceCount: 1,
    weak: false,
  };
  completed.push(entry);
  return entry;
}

// 「改为未完成」：撤回该人的已完成条目，返回是否真的移除了。
export function removeCompletion(completed, memberId) {
  const index = completed.findIndex((entry) => entry.memberId === memberId);
  if (index < 0) return false;
  completed.splice(index, 1);
  return true;
}

// §2.1：按成员汇总跨记录的参与与缺交情况，只读现有记录，不改存储格式。
export function memberCheckHistory(records, memberId) {
  if (!memberId) return { participated: 0, missing: 0, lastMissingDate: '' };
  let participated = 0;
  let missing = 0;
  let lastMissingDate = '';
  let lastMissingAt = -Infinity;
  for (const record of records || []) {
    // 没有参与者快照的旧记录无法判断谁在名单里，宁可跳过，也不能把中途转入的人算成缺交。
    const snapshot = Array.isArray(record?.rosterMemberIds) ? record.rosterMemberIds : [];
    if (!snapshot.includes(memberId)) continue;
    participated += 1;
    const entries = record.entries || record.completed || [];
    if (entries.some((entry) => entry.memberId === memberId)) continue;
    missing += 1;
    // 以核对日期为准；同一天再按保存时间取更晚的一条。
    const date = String(record.date || '');
    const at = Number(record.createdAt) || 0;
    if (date > lastMissingDate || (date === lastMissingDate && at >= lastMissingAt)) {
      lastMissingAt = at;
      lastMissingDate = date;
    }
  }
  return { participated, missing, lastMissingDate };
}

// 草稿生成时的成员快照与当前名册人数不一致：提示老师重新核对。
export function rosterSnapshotChanged(draft, roster) {
  const snapshot = draft?.rosterMemberIds;
  if (!Array.isArray(snapshot)) return false;
  const current = (roster?.members || []).map((member) => member.id);
  if (snapshot.length !== current.length) return true;
  const currentIds = new Set(current);
  return snapshot.some((id) => !currentIds.has(id));
}

// §3.8：别名写入前检查该串是否已是任何 key。
export function aliasConflict(roster, memberId, text) {
  const target = normalizeText(text).trim();
  if (!target) return null;
  for (const member of roster.members) {
    const keys = [member.name, ...aliasList(member.aliases)];
    for (const key of keys) {
      if (normalizeText(key).trim() !== target) continue;
      return { owner: member, same: member.id === memberId };
    }
  }
  return null;
}
