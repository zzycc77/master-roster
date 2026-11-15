import test from 'node:test';
import assert from 'node:assert/strict';

import { aliasList, createMember, createRoster, defaultWorkspace } from '../src/schema.js';
import { validateBackup } from '../src/validate.js';

function fixture() {
  const workspace = defaultWorkspace();
  const roster = createRoster({ name: '测试班' });
  roster.members.push(createMember({ name: '张三', studentId: '22030111', gender: 'M' }));
  roster.members.push(createMember({ name: '李四', studentId: '22030112', gender: 'F' }));
  workspace.rosters.push(roster);

  const layout = {
    id: 'lay00001',
    rosterId: roster.id,
    name: '默认布局',
    rows: 2,
    cols: 2,
    cells: [['seat', 'seat'], ['seat', 'aisle']],
    createdAt: 1,
  };
  workspace.layouts.push(layout);

  workspace.checks.push({
    id: 'chk00001',
    rosterId: roster.id,
    title: '交作业',
    date: '2026-11-14',
    createdAt: 1,
    source: 'text',
    entries: [{
      memberId: roster.members[0].id,
      via: 'name',
      evidence: '张三',
      occurrenceCount: 1,
      weak: false,
    }],
    ambiguous: [],
    unrecognized: ['明天带跳绳'],
    rosterMemberIds: roster.members.map((member) => member.id),
    origin: 'user',
  });

  workspace.assignments.push({
    id: 'asg00001',
    layoutId: layout.id,
    seats: { '0:0': roster.members[0].id, '0:1': null },
    constraints: { lockedFrontIds: [], conflictPairs: [] },
    solve: { status: 'ok', reason: null, attempts: 1 },
    createdAt: 1,
  });

  workspace.settings.activeRosterId = roster.id;
  workspace.settings.recentRosterIds = [roster.id];

  return {
    workspace,
    roster,
    layout,
    backup: {
      format: 'rosterdesk-backup',
      schema: 1,
      exportedAt: '2026-11-14T00:00:00.000Z',
      app: { name: 'rosterdesk', build: '0.1.0' },
      data: workspace,
    },
  };
}

test('合法备份通过四层校验', () => {
  const { backup } = fixture();
  const result = validateBackup(backup, { fileSize: 1024 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.data, backup.data);
});

test('别名：数组原样保留，旧逗号串拆成多条并去重', () => {
  assert.deepEqual(aliasList(['小张', '阿三']), ['小张', '阿三']);
  assert.deepEqual(aliasList('小张，阿三、三哥;小张'), ['小张', '阿三', '三哥']);
  assert.deepEqual(aliasList(''), []);
  assert.deepEqual(createMember({ name: '张三', aliases: '小张，阿三' }).aliases, ['小张', '阿三']);
});

test('导入备份：旧数据别名是逗号串时照样通过校验', () => {
  const { backup } = fixture();
  backup.data.rosters[0].members[0].aliases = '小张，阿三';
  const result = validateBackup(backup, { fileSize: 1024 });
  assert.equal(result.ok, true);
});

test('L1：缺 format', () => {
  const { backup } = fixture();
  backup.format = 'other';
  const result = validateBackup(backup);
  assert.equal(result.ok, false);
  assert.equal(result.layer, 1);
  assert.equal(result.message, '不是本应用的备份文件');
});

test('L1：schema 高于当前版本', () => {
  const { backup } = fixture();
  backup.schema = 2;
  const result = validateBackup(backup);
  assert.equal(result.layer, 1);
  assert.equal(result.message, '备份来自更新版本');
});

test('L2：layouts 的 cells 行列数与声明不符', () => {
  const { backup, layout } = fixture();
  layout.cells = [['seat', 'seat']];
  const result = validateBackup(backup);
  assert.equal(result.layer, 2);
  assert.ok(result.message.includes('cells 行列数与声明不符'));
});

test('L2：字段类型错误', () => {
  const { backup } = fixture();
  backup.data.rosters[0].members[0].gender = 'Z';
  const result = validateBackup(backup);
  assert.equal(result.layer, 2);
  assert.ok(result.message.includes('gender'));
});

test('L3：checks 的 rosterId 指向不存在的名册', () => {
  const { backup } = fixture();
  backup.data.checks[0].rosterId = 'missing1';
  const result = validateBackup(backup);
  assert.equal(result.layer, 3);
  assert.ok(result.message.includes('指向不存在的名册'));
});

test('L3：assignment 的座位指向不存在的成员', () => {
  const { backup } = fixture();
  backup.data.assignments[0].seats['0:0'] = 'member99';
  const result = validateBackup(backup);
  assert.equal(result.layer, 3);
  assert.ok(result.message.includes('指向不存在的成员'));
});

test('L4：文件超过 20 MiB', () => {
  const { backup } = fixture();
  const result = validateBackup(backup, { fileSize: 20 * 1024 * 1024 + 1 });
  assert.equal(result.layer, 4);
  assert.equal(result.message, '文件过大，可能是错误文件');
});

test('L4：名册数超过 50', () => {
  const { backup } = fixture();
  while (backup.data.rosters.length <= 50) {
    backup.data.rosters.push(createRoster({ name: `名册${backup.data.rosters.length}` }));
  }
  const result = validateBackup(backup);
  assert.equal(result.layer, 4);
  assert.ok(result.message.includes('超过 50'));
});

test('层序固定：同时缺 format 与 cells 尺寸错，先报 L1', () => {
  const { backup, layout } = fixture();
  backup.format = 'other';
  layout.cells = [];
  const result = validateBackup(backup);
  assert.equal(result.layer, 1);
});
