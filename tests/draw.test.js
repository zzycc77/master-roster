import test from 'node:test';
import assert from 'node:assert/strict';

import { draw, drawNoRepeat, group } from '../src/modules/draw/group.js';
import { GROUP_SKINS, skinClass, skinForGroup } from '../src/modules/draw/skins.js';
import { currentPool, renderGroupCard, renderGroupResult } from '../src/modules/draw/view.js';
import { DEMO_ROSTER } from '../demo/sample-roster.js';

function demoMembers() {
  return DEMO_ROSTER.members.map((member, index) => ({
    ...member,
    id: `m${index + 1}`,
    tags: [...member.tags],
    aliases: [...member.aliases],
  }));
}

function flatGroups(groups) {
  return groups.flatMap((item) => item.memberIds);
}

test('抽人：45 人抽 5 人互不相同，且都在池内', () => {
  const ids = demoMembers().map((member) => member.id);
  const picked = draw(ids, 5);
  assert.equal(picked.length, 5);
  assert.equal(new Set(picked).size, 5);
  assert.ok(picked.every((id) => ids.includes(id)));
});

test('不重复抽取：池 45 抽 5 → 池 40，抽中者从池中移除', () => {
  const ids = demoMembers().map((member) => member.id);
  const { picked, remaining } = drawNoRepeat(ids, 5);
  assert.equal(picked.length, 5);
  assert.equal(remaining.length, 40);
  assert.equal(new Set([...picked, ...remaining]).size, 45);
  assert.ok(picked.every((id) => !remaining.includes(id)));
});

test('抽人池：沿用剩余池时剔除已删除成员，跨名册不串池', () => {
  const roster = { id: 'r1', members: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
  assert.deepEqual(currentPool({ settings: { draw: null } }, roster), ['a', 'b', 'c']);
  assert.deepEqual(
    currentPool({ settings: { draw: { rosterId: 'r2', remaining: ['z'] } } }, roster),
    ['a', 'b', 'c'],
    '保存的是别的名册的剩余池时，回到本名册全员',
  );
  assert.deepEqual(
    currentPool({ settings: { draw: { rosterId: 'r1', remaining: ['a', 'ghost', 'c'] } } }, roster),
    ['a', 'c'],
    '剩余池里已删除的成员不再参与抽取',
  );
});

test('分组：45 人 7 组，人数差 ≤1、无重复无遗漏、M/F 偏差 ≤1', () => {
  const members = demoMembers();
  const result = group({ members, by: 'count', value: 7, balance: { gender: true, tags: [] } });
  const ids = flatGroups(result.groups);
  assert.equal(result.groups.length, 7);
  assert.equal(ids.length, 45);
  assert.equal(new Set(ids).size, 45);
  assert.deepEqual([...ids].sort(), members.map((member) => member.id).sort());
  const sizes = result.groups.map((item) => item.memberIds.length);
  assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, `人数差 ${Math.max(...sizes) - Math.min(...sizes)}`);
  assert.ok(result.report.sizeSpread <= 1);
  assert.ok(result.report.genderDeviation <= 1, `性别偏差 ${result.report.genderDeviation}`);

  // 逐组复核 M/F 计数与理想值偏差 ≤1，含 X 的组不断言。
  const byId = new Map(members.map((member) => [member.id, member]));
  const totalM = members.filter((member) => member.gender === 'M').length;
  const totalF = members.filter((member) => member.gender === 'F').length;
  for (const item of result.groups) {
    const hasX = item.memberIds.some((id) => byId.get(id).gender === 'X');
    if (hasX) continue;
    const m = item.memberIds.filter((id) => byId.get(id).gender === 'M').length;
    const f = item.memberIds.filter((id) => byId.get(id).gender === 'F').length;
    assert.ok(Math.abs(m - totalM / 7) <= 1, `第 ${item.index + 1} 组 M=${m}`);
    assert.ok(Math.abs(f - totalF / 7) <= 1, `第 ${item.index + 1} 组 F=${f}`);
  }
});

test('分组：X 不参与性别均衡，只保证人数均衡', () => {
  const members = [
    ...Array.from({ length: 4 }, (_, i) => ({ id: `x${i}`, name: `未填${i}`, gender: 'X', tags: [] })),
    ...Array.from({ length: 3 }, (_, i) => ({ id: `m${i}`, name: `男${i}`, gender: 'M', tags: [] })),
    ...Array.from({ length: 3 }, (_, i) => ({ id: `f${i}`, name: `女${i}`, gender: 'F', tags: [] })),
  ];
  const result = group({ members, by: 'count', value: 2, balance: { gender: true, tags: [] } });
  const sizes = result.groups.map((item) => item.memberIds.length);
  assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1);
  assert.equal(flatGroups(result.groups).length, 10);
  assert.equal(result.report.genderDeviation, 0, '两组都含 X，不做性别偏差断言');
});

test('分组：按每组 6 人给建议 7 组或 8 组，不静默改口径', () => {
  const members = demoMembers();
  const result = group({ members, by: 'size', value: 6, balance: { gender: true, tags: [] } });
  assert.equal(result.warnings.length >= 1, true);
  assert.match(result.warnings[0], /45 人无法均分为每组 6 人。建议 7 组（6–7 人）或 8 组（5–6 人）。/);
  assert.deepEqual(result.report.suggestedGroups, [7, 8]);
  assert.ok(result.groups.length === 7 || result.groups.length === 8);
  const ids = flatGroups(result.groups);
  assert.equal(new Set(ids).size, 45);
});

test('分组：启用标签后标签计数尽量摊开，且不破坏人数与性别约束', () => {
  const members = demoMembers();
  const result = group({
    members,
    by: 'count',
    value: 7,
    balance: { gender: true, tags: ['前排照顾', '体育委员'] },
  });
  const byId = new Map(members.map((member) => [member.id, member]));
  for (const tag of ['前排照顾', '体育委员']) {
    const counts = result.groups.map((item) => item.memberIds
      .filter((id) => byId.get(id).tags.includes(tag)).length);
    assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, `${tag} 组间计数 ${counts.join(',')}`);
  }
  assert.ok(result.report.tagDeviation >= 0);
  assert.ok(result.report.sizeSpread <= 1);
  assert.ok(result.report.genderDeviation <= 1);
});

test('分组：关闭性别均衡后不按性别分桶，报告不再给 0 偏差', () => {
  const original = Math.random;
  // 固定随机：洗牌保持原顺序，便于看清确实没有按 M/F 分桶。
  Math.random = () => 0.999999;
  try {
    const members = [
      ...Array.from({ length: 4 }, (_, i) => ({ id: `m${i}`, name: `男${i}`, gender: 'M', tags: [] })),
      ...Array.from({ length: 4 }, (_, i) => ({ id: `f${i}`, name: `女${i}`, gender: 'F', tags: [] })),
    ];
    const result = group({ members, by: 'count', value: 2, balance: { gender: false, tags: [] } });
    assert.equal(result.report.genderEnabled, false);
    assert.equal(result.report.genderDeviation, null);
    assert.equal(result.report.tagDeviation, null);

    const byId = new Map(members.map((member) => [member.id, member]));
    const deviations = result.groups.map((item) => {
      const males = item.memberIds.filter((id) => byId.get(id).gender === 'M').length;
      return Math.abs(males - 2);
    });
    assert.ok(Math.max(...deviations) >= 2, `关闭后仍按性别发牌：偏差 ${deviations.join(',')}`);

    const html = renderGroupResult(result, byId);
    assert.ok(!html.includes('性别偏差'), '关闭性别均衡时报告不显示性别偏差');
    assert.ok(!html.includes('标签偏差'), '未启用标签时不显示标签偏差');
  } finally {
    Math.random = original;
  }
});

test('分组：性别关闭但标签开启时只优化标签，不把性别当约束', () => {
  const members = demoMembers();
  const result = group({
    members,
    by: 'count',
    value: 7,
    balance: { gender: false, tags: ['前排照顾', '体育委员'] },
  });
  assert.equal(result.report.genderDeviation, null);
  assert.equal(result.report.tagsEnabled, true);
  assert.ok(result.report.tagDeviation >= 0);

  const byId = new Map(members.map((member) => [member.id, member]));
  for (const tag of ['前排照顾', '体育委员']) {
    const counts = result.groups.map((item) => item.memberIds
      .filter((id) => byId.get(id).tags.includes(tag)).length);
    assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, `${tag} 组间计数 ${counts.join(',')}`);
  }
});

test('分组：性别均衡开启时报告仍是真实数值', () => {
  const members = demoMembers();
  const result = group({ members, by: 'count', value: 7, balance: { gender: true, tags: [] } });
  assert.equal(result.report.genderEnabled, true);
  assert.equal(typeof result.report.genderDeviation, 'number');
  assert.ok(result.report.genderDeviation <= 1);
  const html = renderGroupResult(result, new Map(members.map((member) => [member.id, member])));
  assert.ok(html.includes('性别偏差'));
});

test('分组：空名册只返回提示，不抛错', () => {
  const result = group({ members: [], by: 'count', value: 3 });
  assert.deepEqual(result.groups, []);
  assert.equal(result.warnings[0], '名册为空，先添加成员。');
});

test('分组：组数超过人数时收敛到每组 1 人并给出提示', () => {
  const members = [
    { id: 'a', name: 'A', gender: 'M', tags: [] },
    { id: 'b', name: 'B', gender: 'F', tags: [] },
  ];
  const result = group({ members, by: 'count', value: 5 });
  assert.equal(result.groups.length, 2);
  assert.match(result.warnings.join(' '), /最多分 2 组/);
  assert.equal(result.report.sizeSpread, 0);
});

test('分组卡片：固定 6 套色值与线型，不跟主题走', () => {
  assert.deepEqual(
    GROUP_SKINS.map((skin) => [skin.color, skin.style]),
    [
      ['#3a5f7a', 'solid'],
      ['#8a6420', 'dashed'],
      ['#2f6a4f', 'dotted'],
      ['#7a3d5c', 'long-dash'],
      ['#4a4f8a', 'dash-dot'],
      ['#5c5348', 'double'],
    ],
  );
  assert.deepEqual([0, 1, 5, 6].map((index) => skinForGroup(index).index), [1, 2, 6, 1]);
  assert.equal(skinForGroup(-1).index, 6);
});

test('分组卡片渲染：第 1、2、6、7 组落到第 1、2、6、1 套', () => {
  const members = new Map([
    ['a', { id: 'a', name: '甲', gender: 'M' }],
    ['b', { id: 'b', name: '乙', gender: 'F' }],
  ]);
  const cards = [0, 1, 5, 6].map((index) => renderGroupCard({ index, memberIds: ['a', 'b'] }, members));

  assert.match(cards[0], /draw-group--skin1/);
  assert.match(cards[0], /data-skin="1"/);
  assert.match(cards[0], /#3a5f7a/);
  assert.match(cards[1], /draw-group--skin2/);
  assert.match(cards[1], /#8a6420/);
  assert.match(cards[2], /draw-group--skin6/);
  assert.match(cards[2], /#5c5348/);
  assert.match(cards[3], /draw-group--skin1/);
  assert.match(cards[3], /data-skin="1"/);
  assert.match(cards[3], /第 7 组/);
  for (const card of cards) {
    assert.equal(card.includes('--accent'), false, '组色不应该用 accent');
  }
  assert.equal(skinClass(skinForGroup(6)), 'draw-group--skin1');
});
