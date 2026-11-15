import test from 'node:test';
import assert from 'node:assert/strict';

import {
  KEY_META,
  KEY_SNAPSHOT,
  KEY_WS,
  LIMIT_SOFT,
  SNAPSHOT_MAX,
  buildSnapshot,
  totalOfRdsKeys,
  tryWrite,
  writeWorkspace,
} from '../src/storage.js';
import { defaultWorkspace } from '../src/schema.js';
import { validateBackup } from '../src/validate.js';

function mockStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  const ops = [];
  const failingKeys = new Set();
  let failNext = 0;
  return {
    ops,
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
      ops.push({ type: 'set', key, value: String(value) });
      map.set(key, String(value));
    },
    removeItem(key) {
      ops.push({ type: 'remove', key });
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

const big = (length, char = 'x') => char.repeat(length);

test('正常写入：主 key 与 meta 的 length 都按码元计', () => {
  const storage = mockStorage();
  const raw = `${'x'.repeat(48)}😀`; // 48 个 BMP 字符 + 1 个 emoji（2 码元）
  const result = tryWrite(raw, { storage, lastGoodRaw: null });

  assert.equal(result.ok, true);
  assert.equal(storage.getItem(KEY_WS), raw);
  const meta = JSON.parse(storage.getItem(KEY_META));
  assert.equal(meta.length, 50);
  assert.equal(meta.length, raw.length);
});

test('软上限：1,900,000 → 2,100,000 被拒，原值不动', () => {
  const oldRaw = big(1_900_000);
  const storage = mockStorage({ [KEY_WS]: oldRaw });
  const result = tryWrite(big(2_100_000), { storage, lastGoodRaw: oldRaw });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'soft');
  assert.equal(storage.getItem(KEY_WS).length, 1_900_000);
});

test('软上限：2,100,000 → 2,050,000 缩容放行', () => {
  const oldRaw = big(2_100_000);
  const storage = mockStorage({ [KEY_WS]: oldRaw });
  const result = tryWrite(big(2_050_000), { storage, lastGoodRaw: oldRaw });

  assert.equal(result.ok, true);
  assert.equal(storage.getItem(KEY_WS).length, 2_050_000);
});

test('软上限：空库导入 2,100,000 被拒', () => {
  const storage = mockStorage();
  const result = tryWrite(big(2_100_000), { storage, lastGoodRaw: null });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'soft');
  assert.equal(storage.getItem(KEY_WS), null);
});

test('软上限：当前 2,450,000 导入 2,250,000 放行', () => {
  const oldRaw = big(2_450_000);
  const storage = mockStorage({ [KEY_WS]: oldRaw });
  const result = tryWrite(big(2_250_000), { storage, lastGoodRaw: oldRaw });

  assert.equal(result.ok, true);
});

test('总量上限：同域其他 rds: key 占 50 万，主 key 增长到 190 万被拒', () => {
  const oldRaw = big(1_500_000);
  const storage = mockStorage({
    [KEY_WS]: oldRaw,
    'rds:other': big(500_000),
  });
  const result = tryWrite(big(1_900_000), { storage, lastGoodRaw: oldRaw });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'total');
  assert.equal(storage.getItem(KEY_WS).length, 1_500_000);
});

test('总量上限：同样的 190 万写入，其他 key 为 0 时放行', () => {
  const storage = mockStorage();
  const result = tryWrite(big(1_900_000), { storage, lastGoodRaw: null });

  assert.equal(result.ok, true);
});

test('总量上限：合计 2,450,000 → 2,400,000，仍超 230 万但在缩容，放行', () => {
  const oldRaw = big(2_450_000);
  const storage = mockStorage({ [KEY_WS]: oldRaw });
  const result = tryWrite(big(2_400_000), { storage, lastGoodRaw: oldRaw });

  assert.equal(result.ok, true);
  assert.equal(result.length, 2_400_000);
});

test('配额失败：第一次 setItem 抛错，先删后写成功，主 key 为新值', () => {
  const oldRaw = 'old-value';
  const storage = mockStorage({ [KEY_WS]: oldRaw });
  storage.failNext(1);

  const result = tryWrite('new-value', { storage, lastGoodRaw: oldRaw });

  assert.equal(result.ok, true);
  assert.equal(result.recovered, true);
  assert.equal(storage.getItem(KEY_WS), 'new-value');
});

test('配额失败：两次都抛错，主 key 写回 lastGoodRaw，与旧值逐字相同', () => {
  const oldRaw = 'old-value-逐字相同';
  const storage = mockStorage({ [KEY_WS]: oldRaw });
  storage.failNext(2);

  const result = tryWrite('new-value', { storage, lastGoodRaw: oldRaw });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'quota');
  assert.equal(storage.getItem(KEY_WS), oldRaw);
});

// §11.6 存储原子性 + 2.5 ②：写快照 → 删主 key → 写新值 → 删快照。
function snapshotState() {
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
      }],
    }],
    settings: {
      activeRosterId: 'r1', lastRoute: '#/check', recentRosterIds: ['r1'], draw: { rosterId: 'r1' },
    },
    practice: { round: 2 },
  };
}

test('配额失败顺序：先写快照，再删主 key，再写新值，成功后快照被删', () => {
  const oldRaw = '{"old":true}';
  const storage = mockStorage({ [KEY_WS]: oldRaw });
  storage.failNext(1);

  const result = tryWrite('{"new":true}', {
    storage, lastGoodRaw: oldRaw, state: snapshotState(), now: 1_760_000_000_000,
  });

  assert.equal(result.ok, true);
  assert.equal(result.recovered, true);
  assert.equal(result.snapshot, 'written');

  const keys = storage.ops.map((op) => `${op.type}:${op.key}`);
  assert.deepEqual(keys.slice(0, 3), [`set:${KEY_SNAPSHOT}`, `remove:${KEY_WS}`, `set:${KEY_WS}`]);
  assert.equal(storage.getItem(KEY_SNAPSHOT), null);

  const snap = JSON.parse(storage.ops[0].value);
  assert.equal(snap.savedAt, 1_760_000_000_000);
  assert.equal(snap.activeRosterId, 'r1');
  assert.deepEqual(snap.practice, { round: 2 });
  assert.equal(snap.rosters[0].members.length, 1);
  assert.equal('checks' in snap, false);
  assert.equal('layouts' in snap, false);
  assert.equal('draw' in snap.settings, false);
  assert.equal('recentRosterIds' in snap.settings, false);
});

test('配额失败：新值仍写不进，写回 lastGoodRaw 并删快照，不以 key 缺失收尾', () => {
  const oldRaw = 'old-value';
  const storage = mockStorage({ [KEY_WS]: oldRaw });
  storage.failNext(3); // 初次写、快照写、新值写都抛错

  const result = tryWrite('new-value', {
    storage, lastGoodRaw: oldRaw, state: snapshotState(),
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'quota');
  assert.equal(result.restored, true);
  assert.equal(storage.getItem(KEY_WS), oldRaw);
  assert.equal(storage.getItem(KEY_SNAPSHOT), null);
});

test('配额失败：写回 lastGoodRaw 也失败，保留快照并交给调用方切只读', () => {
  const oldRaw = '{"old":true}';
  const storage = mockStorage({ [KEY_WS]: oldRaw });
  storage.failKeys([KEY_WS]); // 主 key 的每次写入都失败，快照仍可写

  const result = tryWrite('{"new":true}', {
    storage, lastGoodRaw: oldRaw, state: snapshotState(), now: 1_760_000_000_000,
  });

  assert.equal(result.ok, false);
  assert.equal(result.restored, false);
  assert.equal(result.readOnly, true);
  assert.equal(storage.getItem(KEY_WS), null);

  const kept = storage.getItem(KEY_SNAPSHOT);
  assert.ok(kept, '快照必须保留');
  const snap = JSON.parse(kept);
  assert.equal(snap.rosters[0].members.length, 1);
});

test('配额失败：快照会顶破总量上限时跳过快照，不挤占主 key', () => {
  const oldRaw = big(2_400_000);
  const storage = mockStorage({ [KEY_WS]: oldRaw });
  storage.failNext(1);

  const result = tryWrite(big(2_290_000), {
    storage, lastGoodRaw: oldRaw, state: snapshotState(),
  });

  assert.equal(result.ok, true);
  assert.equal(result.snapshot, 'skipped-total');
  assert.equal(
    storage.ops.filter((op) => op.type === 'set' && op.key === KEY_SNAPSHOT).length,
    0,
  );
  assert.equal(storage.getItem(KEY_SNAPSHOT), null);
  assert.equal(storage.getItem(KEY_WS).length, 2_290_000);
});

// §11.6 快照上界：500 人、每条备注 200 字。
test('快照上界：500 人加 200 字备注，≤ 120,000 码元、truncated 且仍可 parse', () => {
  const members = Array.from({ length: 500 }, (_, index) => ({
    id: `m${index}`,
    name: `同学${index}`,
    studentId: String(22030000 + index),
    gender: 'M',
    tags: [],
    aliases: [],
    note: '备'.repeat(200),
  }));
  const state = {
    schema: 1,
    rosters: [{
      id: 'r1', name: '五百人', createdAt: 1, updatedAt: 2, origin: 'user', members,
    }],
    settings: { activeRosterId: 'r1', lastRoute: '#/check', recentRosterIds: ['r1'], draw: null },
  };

  const raw = buildSnapshot(state, { now: 1_760_000_000_000 });
  const snap = JSON.parse(raw);

  assert.ok(raw.length <= SNAPSHOT_MAX);
  assert.equal(snap.truncated, true);
  assert.ok(snap.keptMembers < 500);
  assert.equal(snap.keptMembers, snap.rosters[0].members.length);
  assert.equal(snap.rosters.length, 1);
});

test('totalOfRdsKeys 累加 key 名与值，主 key 用待写长度', () => {
  const storage = mockStorage({
    [KEY_WS]: big(10),
    'rds:other': big(20),
    'not-rds': big(1000),
  });

  assert.equal(totalOfRdsKeys(10, storage), KEY_WS.length + 10 + 'rds:other'.length + 20);
  assert.equal(totalOfRdsKeys(30, storage), KEY_WS.length + 30 + 'rds:other'.length + 20);
});

test('导入写入：writeWorkspace 回读校验后写盘，暂存不落第三个 key', () => {
  const storage = mockStorage();
  const next = {
    schema: 1,
    savedAt: 0,
    rosters: [],
    checks: [],
    layouts: [],
    assignments: [],
    settings: { activeRosterId: null, lastRoute: '#/check', recentRosterIds: [], draw: null },
  };

  const result = writeWorkspace(next, { storage, lastGoodRaw: null });

  assert.equal(result.ok, true);
  assert.deepEqual(result.data, next);
  assert.equal(storage.length, 2); // ws + meta
  assert.ok(storage.getItem(KEY_WS).length <= LIMIT_SOFT);
});

test('备份往返：数据写入后从主 key 读回，与备份 data 逐字一致', () => {
  const storage = mockStorage();
  const backup = {
    format: 'rosterdesk-backup',
    schema: 1,
    exportedAt: '2026-11-14T00:00:00.000Z',
    app: { name: 'rosterdesk', build: '0.1.0' },
    data: defaultWorkspace(),
  };

  const validated = validateBackup(JSON.parse(JSON.stringify(backup)));
  assert.equal(validated.ok, true);

  const result = writeWorkspace(validated.data, { storage, lastGoodRaw: null });
  assert.equal(result.ok, true);
  assert.equal(storage.getItem(KEY_WS), JSON.stringify(backup.data));
});
