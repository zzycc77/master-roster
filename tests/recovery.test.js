import test from 'node:test';
import assert from 'node:assert/strict';

import { createStore, formatSavedAt, recoveryNotice } from '../src/store.js';
import { KEY_SNAPSHOT, KEY_WS, buildSnapshot } from '../src/storage.js';

function mockStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  const failingKeys = new Set();
  let failNext = 0;
  return {
    get length() {
      return map.size;
    },
    key(index) {
      return [...map.keys()][index] ?? null;
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      if (failNext > 0 || failingKeys.has(key)) {
        if (failNext > 0) failNext -= 1;
        const error = new Error('quota exceeded');
        error.name = 'QuotaExceededError';
        throw error;
      }
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    failNext(count) {
      failNext = count;
    },
    failKeys(keys) {
      keys.forEach((key) => failingKeys.add(key));
    },
  };
}

const SAVED_AT = 1_760_000_000_000;

function snapshotSource() {
  return {
    schema: 1,
    rosters: [{
      id: 'r1',
      name: '一班',
      createdAt: 1,
      updatedAt: 2,
      origin: 'user',
      members: [{
        id: 'm1', name: '张伟', studentId: '22030105', gender: 'M', tags: [], aliases: [], note: '',
      }, {
        id: 'm2', name: '沈翀', studentId: '22030106', gender: 'F', tags: [], aliases: [], note: '',
      }],
    }],
    settings: { activeRosterId: 'r1', lastRoute: '#/check', recentRosterIds: ['r1'], draw: { rosterId: 'r1' } },
    practice: { round: 7 },
  };
}

function readableWorkspace() {
  return {
    schema: 1,
    savedAt: 100,
    rosters: [{
      id: 'r9',
      name: '现有名册',
      createdAt: 1,
      updatedAt: 2,
      origin: 'user',
      members: [{
        id: 'm9', name: '赵筠', studentId: '22030107', gender: 'F', tags: [], aliases: [], note: '',
      }],
    }],
    checks: [],
    layouts: [],
    assignments: [],
    settings: { activeRosterId: 'r9', lastRoute: '#/check', recentRosterIds: ['r9'], draw: null },
  };
}

// §11.6 崩溃窗口恢复：快照在、主 key 损坏。
test('崩溃窗口恢复：名册与练习进度回来，归档为空，界面提示未包含核对归档', () => {
  const snapRaw = buildSnapshot(snapshotSource(), { now: SAVED_AT });
  const storage = mockStorage({ [KEY_WS]: '{坏掉的主 key', [KEY_SNAPSHOT]: snapRaw });

  const store = createStore({ storage });
  const state = store.getState();

  assert.equal(state.rosters.length, 1);
  assert.equal(state.rosters[0].name, '一班');
  assert.equal(state.rosters[0].members.length, 2);
  assert.deepEqual(state.practice, { round: 7 });
  assert.deepEqual(state.checks, []);
  assert.deepEqual(state.layouts, []);
  assert.deepEqual(state.assignments, []);
  assert.equal(state.settings.draw, null);
  assert.deepEqual(state.settings.recentRosterIds, []);
  assert.equal(state.settings.activeRosterId, 'r1');

  const recovery = store.getRecovery();
  assert.equal(recovery.savedAt, SAVED_AT);
  assert.equal(recovery.truncated, false);

  const notice = recoveryNotice(recovery);
  assert.ok(notice.includes('已恢复到'));
  assert.ok(notice.includes('的进度，核对归档未包含在内'));

  // 写主 key 成功后才删快照。
  assert.equal(JSON.stringify(store.getState()), storage.getItem(KEY_WS));
  assert.equal(storage.getItem(KEY_SNAPSHOT), null);
});

// §11.6 快照清理：主 key 存在且可解析时启动。
test('快照清理：主 key 可解析时启动，残留快照被删除', () => {
  const snapRaw = buildSnapshot(snapshotSource(), { now: SAVED_AT });
  const workspace = readableWorkspace();
  const storage = mockStorage({
    [KEY_WS]: JSON.stringify(workspace),
    [KEY_SNAPSHOT]: snapRaw,
  });

  const store = createStore({ storage });

  assert.equal(storage.getItem(KEY_SNAPSHOT), null);
  assert.equal(store.getRecovery(), null);
  assert.equal(store.getState().rosters[0].name, '现有名册');
  assert.equal(store.isReadOnly(), false);
});

test('恢复写盘失败：保留快照并置只读，提示要求立即导出', () => {
  const snapRaw = buildSnapshot(snapshotSource(), { now: SAVED_AT });
  const storage = mockStorage({ [KEY_SNAPSHOT]: snapRaw });
  storage.failNext(Infinity);

  const store = createStore({ storage });

  assert.equal(store.isReadOnly(), true);
  assert.equal(storage.getItem(KEY_SNAPSHOT), snapRaw);
  assert.equal(store.getState().rosters[0].members.length, 2);
  assert.ok(recoveryNotice(store.getRecovery(), store.isReadOnly()).includes('请立即导出备份'));
});

test('写回失败：store 切只读、保留快照、内存进度不回滚', () => {
  const storage = mockStorage({ [KEY_WS]: JSON.stringify(readableWorkspace()) });
  const store = createStore({ storage });
  storage.failKeys([KEY_WS]); // 主 key 始终写不进，快照仍可写

  store.commit((state) => {
    state.rosters[0].members.push({
      id: 'm10', name: '新同学', studentId: '', gender: 'X', tags: [], aliases: [], note: '',
    });
  });
  const result = store.flush();

  assert.equal(result.ok, false);
  assert.equal(result.readOnly, true);
  assert.equal(store.isReadOnly(), true);
  assert.deepEqual(store.getWriteFailure(), { reason: 'quota', readOnly: true });
  assert.equal(store.getState().rosters[0].members.length, 2);
  assert.equal(JSON.parse(storage.getItem(KEY_SNAPSHOT)).rosters[0].members.length, 2);
});

test('8 commitAndFlush：真实落盘成功才返回 ok', () => {
  const storage = mockStorage({ [KEY_WS]: JSON.stringify(readableWorkspace()) });
  const store = createStore({ storage });

  const result = store.commitAndFlush((state) => {
    state.practice = { round: 9 };
  });

  assert.equal(result.ok, true);
  assert.equal(JSON.parse(storage.getItem(KEY_WS)).practice.round, 9);
});

test('8 commitAndFlush：写盘失败返回 ok:false 并切只读，不谎报成功', () => {
  const storage = mockStorage({ [KEY_WS]: JSON.stringify(readableWorkspace()) });
  const store = createStore({ storage });
  storage.failKeys([KEY_WS]);

  const result = store.commitAndFlush((state) => {
    state.rosters[0].name = '改坏了';
  });

  assert.equal(result.ok, false);
  assert.equal(store.isReadOnly(), true, '写不进就切只读，提示老师导出备份');
  assert.equal(store.getWriteFailure().reason, 'quota');
});

test('9 导入备份：replaceWorkspace 成功替换本机数据，挂起的延迟保存不再回写旧数据', () => {
  const original = JSON.stringify(readableWorkspace());
  const storage = mockStorage({ [KEY_WS]: original });
  const store = createStore({ storage, saveDelay: 60_000 });
  // 先做一次改动：只进内存与延迟保存队列，还没落盘。
  store.commit((state) => {
    state.checks.push({ id: 'chk-pending' });
  });

  const imported = readableWorkspace();
  imported.rosters[0].name = '导入班';
  const events = [];
  store.subscribe((state, event) => events.push(event?.type ?? 'change'));

  const result = store.replaceWorkspace(imported);
  assert.equal(result.ok, true);
  assert.equal(store.getState().rosters[0].name, '导入班');
  assert.equal(JSON.parse(storage.getItem(KEY_WS)).rosters[0].name, '导入班');
  assert.equal(events.includes('imported'), true);

  // 关键回归点：导入前 commit 挂起的保存已取消，flush 不会把旧 state 写回去覆盖导入结果。
  assert.equal(store.flush(), null, '挂起保存已随导入取消');
  const onDisk = JSON.parse(storage.getItem(KEY_WS));
  assert.equal(onDisk.rosters[0].name, '导入班');
  assert.deepEqual(onDisk.checks, [], '挂起的 chk-pending 没有落盘');
});

test('9 导入备份：只读时拒绝导入且不改动数据，写盘失败保留原数据', () => {
  const original = JSON.stringify(readableWorkspace());
  const storage = mockStorage({ [KEY_WS]: original });
  const store = createStore({ storage });

  store.setReadOnly(true);
  assert.equal(store.commit(() => {}), false, '只读时 commit 直接拒绝');
  assert.deepEqual(store.replaceWorkspace(readableWorkspace()), { ok: false, reason: 'readonly' });
  assert.equal(storage.getItem(KEY_WS), original);

  store.setReadOnly(false);
  storage.failNext(3); // 新值两次写入与快照写入都失败，写回旧值成功
  const failed = store.replaceWorkspace({ ...readableWorkspace(), rosters: [] });
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, 'quota');
  assert.equal(storage.getItem(KEY_WS), original, '主 key 写回旧值，不以缺失收尾');
  assert.equal(store.getState().rosters[0].name, '现有名册', '内存 state 不被替换');
  assert.equal(store.isReadOnly(), false);
});

test('§2.5 ⑤ 进度提示：formatSavedAt 兜底与快照截断话术', () => {
  assert.equal(formatSavedAt(0), '未知时刻');
  assert.equal(formatSavedAt('not-a-number'), '未知时刻');
  const date = new Date(2026, 10, 15, 9, 5);
  assert.equal(formatSavedAt(date.getTime()), '2026-11-15 09:05');
  assert.equal(recoveryNotice(null), '');

  const truncated = recoveryNotice({ savedAt: date.getTime(), truncated: true, keptMembers: 37 });
  assert.ok(truncated.includes('2026-11-15 09:05'));
  assert.ok(truncated.includes('仅保留前 37 人'));
  assert.ok(truncated.includes('核对归档未包含在内'));
  assert.equal(truncated.includes('请立即导出备份'), false, '非只读不带导出警告');
});
