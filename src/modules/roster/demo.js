// 样例名册的种子与自愈：旧版本可能留下 0 成员的 demo 名册。
// 核对侧会按空名单建匹配器，整段接龙都会落到未识别，所以任何入口都先补种。

import { createMember, createRoster } from '../../schema.js';
import { DEMO_ROSTER } from '../../../demo/sample-roster.js';

export function demoMembers() {
  return DEMO_ROSTER.members.map((member) => createMember(member));
}

// 只补 0 成员的样例名册；老师改过的样例不动。activate 只在「载入演示样例」时打开。
export function fillEmptyDemoRoster(store, rosterId, { activate = false } = {}) {
  return store.commitAndFlush((state) => {
    const target = state.rosters.find((roster) => roster.id === rosterId);
    if (!target || target.members?.length) return;
    target.members = demoMembers();
    target.updatedAt = Date.now();
    if (!activate) return;
    state.settings.activeRosterId = target.id;
    state.settings.recentRosterIds = [
      target.id,
      ...state.settings.recentRosterIds.filter((item) => item !== target.id),
    ].slice(0, 3);
  });
}

// 核对前兜底：当前名册是空样例就地补种，返回补种后的名册与结果（失败要能让界面说清原因）。
export function healEmptyDemoRoster(store, roster) {
  if (!roster) return { roster, ok: true, reason: null };
  if (roster.members?.length) return { roster, ok: true, reason: null };
  if (roster.origin !== 'demo') return { roster, ok: false, reason: 'not-demo' };
  const written = fillEmptyDemoRoster(store, roster.id);
  const next = store.getState().rosters.find((item) => item.id === roster.id) || roster;
  if (written.ok && next.members?.length) return { roster: next, ok: true, reason: null };
  return { roster: next, ok: false, reason: written.reason || 'error' };
}

export function demoHealFailureText(reason) {
  if (reason === 'readonly') return '样例名册补种失败：当前为只读状态，写入被拒绝';
  if (reason === 'quota' || reason === 'soft' || reason === 'total') {
    return '样例名册补种失败：本机存储空间不足';
  }
  if (reason === 'not-demo') return '当前名册为空且不是样例名册，请先添加成员或载入演示样例';
  return '样例名册补种失败：本机存储写入失败';
}

function activateRoster(store, rosterId) {
  const written = store.commitAndFlush((state) => {
    state.settings.activeRosterId = rosterId;
    state.settings.recentRosterIds = [
      rosterId,
      ...state.settings.recentRosterIds.filter((item) => item !== rosterId),
    ].slice(0, 3);
  });
  const roster = store.getState().rosters.find((item) => item.id === rosterId) || null;
  return { ok: written.ok, reason: written.reason || null, roster, created: false, switched: true };
}

// 「载入演示接龙」时拿到一份能直接核对的样例名册：
// 1) 已有成员完整的样例 → 切过去，不再新建；2) 只有空样例 → 就地补种；3) 一份都没有 → 新建 45 人。
// 这样当前名册是 0 人的普通名册时也不会停在「不是样例名册」的死路。
export function ensureDemoRosterForCheck(store) {
  const state = store.getState();
  const complete = state.rosters.find((roster) => roster.origin === 'demo' && roster.members?.length);
  if (complete) {
    if (state.settings.activeRosterId === complete.id) {
      return { ok: true, reason: null, roster: complete, created: false, switched: false };
    }
    return activateRoster(store, complete.id);
  }
  const empty = state.rosters.find((roster) => roster.origin === 'demo');
  if (empty) {
    const filled = fillEmptyDemoRoster(store, empty.id, { activate: true });
    const next = store.getState().rosters.find((item) => item.id === empty.id) || empty;
    if (!filled.ok || !next.members?.length) {
      return { ok: false, reason: filled.reason || 'error', roster: next, created: false, switched: false };
    }
    return { ok: true, reason: null, roster: next, created: false, switched: true };
  }
  const roster = createRoster({ name: DEMO_ROSTER.name, origin: 'demo' });
  roster.members = demoMembers();
  const written = store.commitAndFlush((state) => {
    state.rosters.push(roster);
    state.settings.activeRosterId = roster.id;
    state.settings.recentRosterIds = [
      roster.id,
      ...state.settings.recentRosterIds.filter((item) => item !== roster.id),
    ].slice(0, 3);
  });
  if (!written.ok) {
    return { ok: false, reason: written.reason || 'error', roster: null, created: false, switched: false };
  }
  return { ok: true, reason: null, roster, created: true, switched: true };
}
