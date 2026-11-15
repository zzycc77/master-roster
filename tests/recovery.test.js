import test from 'node:test';
import assert from 'node:assert/strict';

import { createStore, recoveryNotice } from '../src/store.js';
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
