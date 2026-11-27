import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildMatcher,
  normalizeText,
  splitSegments,
} from '../src/modules/check/match.js';
import { cleanFileName } from '../src/modules/check/filenames.js';
import {
  addManualCompletion,
  aliasConflict,
  createCheckRecord,
  memberCheckHistory,
  missingMembers,
  removeCompletion,
  rosterSnapshotChanged,
  todayISO,
} from '../src/modules/check/record.js';
import { DEMO_CHECK_EXPECTED, DEMO_CHECK_TEXT, DEMO_ROSTER } from '../demo/sample-roster.js';

function member(id, name, extra = {}) {
  return {
    id,
    name,
    studentId: '',
    gender: 'X',
    tags: [],
    aliases: [],
    note: '',
    ...extra,
  };
}

test('§3.2 normalizeText：全角转半角、零宽、引号、空白折叠，保留换行与顿号', () => {
  const raw = '　９．\u200B 张三 “已阅”  ‘收到’  「好的」\u3000\u00A0 李四\n10、王五';
  const text = normalizeText(raw);
  assert.equal(text, '9. 张三 "已阅" \'收到\' "好的" 李四\n10、王五');
  assert.ok(text.includes('、'), '顿号 U+3001 不参与半角转换');
});

test('§3.3 splitSegments：剥接龙序号、学号不剥、emoji 与标点切段', () => {
  const segments = splitSegments('1. 张一一已阅\n22030105 张伟\n8. @李四 ✅\n10、赵筠', {
    studentIds: new Set(['22030105']),
    maxIndexDigits: 3,
  });
  assert.deepEqual(
    segments.map((item) => item.cleaned),
    ['张一一已阅', '22030105 张伟', '李四', '赵筠'],
  );
  assert.equal(segments[0].ordinal, 1);
  assert.equal(segments[3].ordinal, 4);
});

test('§11.1 判据1 最长优先扫描：张一一已阅只算张一一，张一留在未完成', () => {
  const matcher = buildMatcher({
    members: [member('a', '张一'), member('b', '张一一')],
  });
  const result = matcher.matchAll('张一一已阅', { allowWeak: true });

  assert.equal(result.completed.length, 1);
  assert.equal(result.completed[0].memberId, 'b');
  assert.ok(!result.completed.some((item) => item.memberId === 'a'));
  assert.equal(result.weak.length, 0);
});

test('§11.1 补：张一 张一一 两人都完成', () => {
  const matcher = buildMatcher({
    members: [member('a', '张一'), member('b', '张一一')],
  });
  const result = matcher.matchAll('张一 张一一', { allowWeak: true });
  assert.deepEqual(result.completed.map((item) => item.memberId).sort(), ['a', 'b']);
});

test('§11.1 补：hasLongerKey 命中遇白名单后缀放行，张一已阅算张一', () => {
  const matcher = buildMatcher({
    members: [member('a', '张一'), member('b', '张一一')],
  });
  const result = matcher.matchAll('张一已阅\n张一妈妈收到', { allowWeak: true });

  assert.equal(result.completed.length, 1);
  assert.equal(result.completed[0].memberId, 'a');
  assert.equal(result.completed[0].occurrenceCount, 2);
  assert.equal(result.completed[0].weak, false);
  assert.equal(result.weak.length, 0);
  assert.equal(result.unrecognized.length, 0);
});

test('§11.1 补：hasLongerKey 命中非白名单右邻仍拦截，张一心不误吃', () => {
  const matcher = buildMatcher({
    members: [member('a', '张一'), member('b', '张一一')],
  });
  const result = matcher.matchAll('张一心收作业', { allowWeak: true });

  assert.equal(result.completed.length, 0);
  assert.equal(result.unrecognized.length, 1);
});

test('§11.1 补：张一一 连发三次 → 1 人 occurrenceCount 3', () => {
  const matcher = buildMatcher({
    members: [member('a', '张一'), member('b', '张一一')],
  });
  const result = matcher.matchAll('张一一\n张一一\n张一一', { allowWeak: true });
  assert.equal(result.completed.length, 1);
  assert.equal(result.completed[0].memberId, 'b');
  assert.equal(result.completed[0].occurrenceCount, 3);
});

test('§11.2 判据2 同名歧义：张伟已交 → 0 完成、1 条待确认、候选 a/b', () => {
  const matcher = buildMatcher({
    members: [
      member('a', '张伟', { studentId: '22030105', gender: 'M' }),
      member('b', '张伟', { studentId: '22030127', gender: 'M' }),
    ],
  });
  const result = matcher.matchAll('张伟已交', { allowWeak: false });

  assert.equal(result.completed.length, 0);
  assert.equal(result.ambiguous.length, 1);
  assert.deepEqual(result.ambiguous[0].candidateMemberIds.sort(), ['a', 'b']);
});

test('§11.2 判据2 学号锚定：22030105 张伟 → 完成 a，且无待确认', () => {
  const matcher = buildMatcher({
    members: [
      member('a', '张伟', { studentId: '22030105', gender: 'M' }),
      member('b', '张伟', { studentId: '22030127', gender: 'M' }),
    ],
  });
  const result = matcher.matchAll('22030105 张伟', { allowWeak: false });

  assert.equal(result.completed.length, 1);
  assert.equal(result.completed[0].memberId, 'a');
  assert.equal(result.completed[0].via, 'studentId');
  assert.equal(result.ambiguous.length, 0);
});

test('§3.5 锚定段内出现的其他人名不计完成', () => {
  const matcher = buildMatcher({
    members: [
      member('a', '张三', { studentId: '22030101' }),
      member('b', '李娜'),
    ],
  });
  const result = matcher.matchAll('22030101 张三 帮 李娜 交', { allowWeak: false });
  assert.deepEqual(result.completed.map((item) => item.memberId), ['a']);
});

test('§11.3 判据3 重复提交去重：李四 ×3 → 1 人 3 次', () => {
  const matcher = buildMatcher({ members: [member('a', '李四')] });
  const result = matcher.matchAll('李四\n李四\n李四', { allowWeak: false });
  assert.equal(result.completed.length, 1);
  assert.equal(result.completed[0].occurrenceCount, 3);
});

test('§3.6 weak：非白名单后缀标记疑似，白名单与分隔符不标记，allowWeak:false 恒空', () => {
  const matcher = buildMatcher({ members: [member('a', '张三')] });

  const suspicious = matcher.matchAll('张三阿姨已交', { allowWeak: true });
  assert.equal(suspicious.completed.length, 1);
  assert.equal(suspicious.completed[0].weak, true);
  assert.equal(suspicious.weak.length, 1);
  assert.equal(suspicious.weak[0].memberId, 'a');

  const whitelisted = matcher.matchAll('张三同学已交', { allowWeak: true });
  assert.equal(whitelisted.completed.length, 1);
  assert.equal(whitelisted.completed[0].weak, false);
  assert.equal(whitelisted.weak.length, 0);

  const separated = matcher.matchAll('张三 阿姨', { allowWeak: true });
  assert.equal(separated.completed[0].weak, false);

  const off = matcher.matchAll('张三阿姨已交', { allowWeak: false });
  assert.equal(off.completed[0].weak, true);
  assert.deepEqual(off.weak, []);
});

test('§7 演示接龙：14 完成 / 1 待确认（2 处原句）/ 1 未识别 / weak 0 / 未完成 31', () => {
  const members = DEMO_ROSTER.members.map((item, index) => member(`m${index}`, item.name, {
    studentId: item.studentId,
    gender: item.gender,
    tags: item.tags,
    aliases: item.aliases,
  }));
  const matcher = buildMatcher({ members });
  const result = matcher.matchAll(DEMO_CHECK_TEXT, { allowWeak: true });
  const nameOf = (id) => members.find((item) => item.id === id)?.name;

  assert.equal(result.stats.segments, 19);
  assert.equal(result.completed.length, DEMO_CHECK_EXPECTED.completed);
  assert.deepEqual(
    result.completed.map((item) => nameOf(item.memberId)).sort(),
    [...DEMO_CHECK_EXPECTED.completedNames].sort(),
  );
  const zhangwei = result.completed.find((item) => nameOf(item.memberId) === '张伟');
  assert.equal(members.find((item) => item.id === zhangwei.memberId).studentId, '22030105');

  assert.equal(result.ambiguous.length, DEMO_CHECK_EXPECTED.ambiguous);
  assert.equal(result.ambiguous[0].key, DEMO_CHECK_EXPECTED.ambiguousKey);
  assert.equal(result.ambiguous[0].evidence.length, DEMO_CHECK_EXPECTED.ambiguousEvidence);
  assert.equal(result.ambiguous[0].candidateMemberIds.length, 2);

  assert.equal(result.unrecognized.length, DEMO_CHECK_EXPECTED.unrecognized);
  assert.equal(result.unrecognized[0].text, DEMO_CHECK_EXPECTED.unrecognizedText);
  assert.equal(result.weak.length, DEMO_CHECK_EXPECTED.weak);

  const record = createCheckRecord({
    roster: { id: 'r1', name: DEMO_ROSTER.name, members, origin: 'demo' },
    title: '演示核对',
    source: 'text',
    completed: result.completed,
    ambiguous: result.ambiguous,
    unrecognized: result.unrecognized,
  });
  assert.equal(missingMembers(record, { members }).length, DEMO_CHECK_EXPECTED.missing);
  // 未保存的草稿用 completed 字段，缺交统计必须同样可算。
  assert.equal(missingMembers({
    completed: result.completed,
    rosterMemberIds: members.map((item) => item.id),
  }, { members }).length, DEMO_CHECK_EXPECTED.missing);
  assert.equal(record.origin, 'demo');
  assert.equal(record.unrecognized[0], '明天带跳绳');
});

test('§4.3 文件名六例', () => {
  assert.equal(cleanFileName('张三(1).docx'), '张三');
  assert.equal(cleanFileName('张三-作文.docx'), '张三');
  assert.equal(cleanFileName('3 张三.docx'), '张三');

  const pair = buildMatcher({
    members: [member('a', '张三'), member('b', '张三丰')],
  });
  const hitPair = pair.matchFiles([{ name: '张三丰.docx' }]);
  assert.deepEqual(hitPair.completed.map((item) => item.memberId), ['b']);

  const onlyShort = buildMatcher({ members: [member('a', '张三')] });
  const wrapped = onlyShort.matchFiles([{ name: '张三丰.docx' }]);
  assert.equal(wrapped.completed.length, 0);
  assert.equal(wrapped.unrecognized.length, 1);

  const onlyLong = buildMatcher({ members: [member('b', '张三丰')] });
  const missing = onlyLong.matchFiles([{ name: '张三.docx' }]);
  assert.equal(missing.completed.length, 0);
  assert.equal(missing.unrecognized.length, 1);
});

test('§4 文件名：重复文件聚合同一人，歧义文件名进待确认', () => {
  const matcher = buildMatcher({
    members: [
      member('a', '张三'),
      member('b', '张伟', { studentId: '22030105' }),
      member('c', '张伟', { studentId: '22030127' }),
    ],
  });
  const result = matcher.matchFiles([
    { name: '张三-作文.docx' },
    { name: '张三 作业.docx' },
    { name: '张伟(1).docx' },
    { name: '无关文件.docx' },
  ]);
  assert.equal(result.source, 'files');
  assert.equal(result.completed.length, 1);
  assert.equal(result.completed[0].memberId, 'a');
  assert.equal(result.completed[0].occurrenceCount, 2);
  assert.equal(result.completed[0].evidence, '张三-作文.docx');
  assert.equal(result.ambiguous.length, 1);
  assert.deepEqual(result.ambiguous[0].candidateMemberIds.sort(), ['b', 'c']);
  assert.deepEqual(result.unrecognized.map((item) => item.text), ['无关文件.docx']);

  const longName = `${'很长的名字'.repeat(8)}.docx`;
  const longResult = matcher.matchFiles([{ name: longName }]);
  assert.equal(longResult.unrecognized[0].text, longName, '草稿保留完整文件名');
  assert.equal(createCheckRecord({
    roster: { id: 'r', name: '班', origin: 'user', members: [] },
    source: 'files',
    unrecognized: longResult.unrecognized,
  }).unrecognized[0].length, 40, '落库时才截断到 40 字');
});

test('§4.4 文件零读取：伪 File 的正文读取方法抛错也不影响匹配', () => {
  const matcher = buildMatcher({ members: [member('a', '张三')] });
  const pseudoFile = {
    name: '张三.docx',
    size: 10,
    text() { throw new Error('禁止读取正文'); },
    arrayBuffer() { throw new Error('禁止读取正文'); },
    stream() { throw new Error('禁止读取正文'); },
  };
  const result = matcher.matchFiles([pseudoFile]);
  assert.equal(result.completed.length, 1);
  assert.equal(result.completed[0].memberId, 'a');
});

test('§2.1 CheckRecord：结构、evidence 与未识别截断、occurrenceCount 保底', () => {
  const roster = {
    id: 'r1',
    name: '测试班',
    origin: 'user',
    members: [member('a', '张三'), member('b', '李四')],
  };
  const longEvidence = '很长的原句'.repeat(20);
  const record = createCheckRecord({
    roster,
    title: '',
    date: '',
    source: 'text',
    completed: [
      { memberId: 'a', via: 'manual', evidence: longEvidence, occurrenceCount: 0, weak: true },
    ],
    ambiguous: [
      { key: '张伟', candidateMemberIds: ['a', 'b'], evidence: ['e1', 'e2', 'e3', 'e4'] },
    ],
    unrecognized: Array.from({ length: 35 }, (_, index) => ({ ordinal: index, text: `未识别${index}` })),
  });

  assert.equal(record.rosterId, 'r1');
  assert.equal(record.title, '测试班 收齐核对');
  assert.equal(record.date, todayISO());
  assert.equal(record.source, 'text');
  assert.equal(record.origin, 'user');
  assert.deepEqual(record.rosterMemberIds, ['a', 'b']);
  assert.equal(record.entries[0].evidence.length, 40);
  assert.equal(record.entries[0].occurrenceCount, 1);
  assert.equal(record.entries[0].weak, true);
  assert.equal(record.ambiguous[0].evidence.length, 3);
  assert.equal(record.unrecognized.length, 30);
  assert.equal(record.unrecognized[0], '未识别0');
});

test('§2.1 按人汇总：参与次数、缺交次数、最近一次缺交取最新记录', () => {
  const records = [
    { id: 'r1', date: '2026-09-01', createdAt: 100, rosterMemberIds: ['a', 'b'], entries: [{ memberId: 'a' }] },
    { id: 'r2', date: '2026-09-08', createdAt: 200, rosterMemberIds: ['a', 'b'], entries: [] },
    { id: 'r3', date: '2026-09-15', createdAt: 300, rosterMemberIds: ['a'], entries: [] },
    // 补录的旧日期即使保存更晚，也不算「最近一次」。
    { id: 'r4', date: '2026-09-10', createdAt: 400, rosterMemberIds: ['a'], entries: [] },
  ];
  assert.deepEqual(memberCheckHistory(records, 'a'), {
    participated: 4,
    missing: 3,
    lastMissingDate: '2026-09-15',
  });
  assert.deepEqual(memberCheckHistory(records, 'b'), {
    participated: 2,
    missing: 2,
    lastMissingDate: '2026-09-08',
  });
});

test('§2.1 按人汇总：无记录与旧记录无快照都不伪造参与或缺失', () => {
  assert.deepEqual(memberCheckHistory([], 'a'), { participated: 0, missing: 0, lastMissingDate: '' });
  assert.deepEqual(memberCheckHistory(null, 'a'), { participated: 0, missing: 0, lastMissingDate: '' });
  assert.deepEqual(memberCheckHistory([{ date: '2026-01-01', createdAt: 50, entries: [] }], 'a'), {
    participated: 0,
    missing: 0,
    lastMissingDate: '',
  });
});

test('§2.1 按人汇总：旧记录不把中途转入的成员算成缺交', () => {
  const records = [
    { id: 'old', date: '2026-02-01', createdAt: 100, entries: [] },
    { id: 'r1', date: '2026-09-01', createdAt: 200, rosterMemberIds: ['old'], entries: [] },
    {
      id: 'r2',
      date: '2026-09-08',
      createdAt: 300,
      rosterMemberIds: ['old', 'transfer'],
      entries: [{ memberId: 'transfer' }],
    },
  ];
  assert.deepEqual(memberCheckHistory(records, 'transfer'), {
    participated: 1,
    missing: 0,
    lastMissingDate: '',
  });
  assert.deepEqual(memberCheckHistory(records, 'old'), {
    participated: 2,
    missing: 2,
    lastMissingDate: '2026-09-08',
  });
});

test('别名：旧数据逗号分隔串读成多条，并参与匹配', () => {
  const matcher = buildMatcher({
    members: [member('a', '张三', { aliases: '小张，阿三、三哥' })],
  });
  const result = matcher.matchAll('小张已阅\n阿三已阅\n三哥已阅', { allowWeak: true });
  assert.equal(result.completed.length, 1);
  assert.equal(result.completed[0].memberId, 'a');
  assert.equal(result.completed[0].occurrenceCount, 3);
});

test('§3.8 记住别名：他人已用称呼拒绝，自己已用则忽略', () => {
  const roster = {
    members: [
      member('a', '李四'),
      member('b', '王五', { aliases: ['小李'] }),
    ],
  };
  const taken = aliasConflict(roster, 'b', '李四');
  assert.equal(taken.same, false);
  assert.equal(taken.owner.id, 'a');

  const own = aliasConflict(roster, 'b', '小李');
  assert.equal(own.same, true);

  assert.equal(aliasConflict(roster, 'b', '小五'), null);
});

test('9 已完成后缀不判疑似：已完成/已提交/已接龙/已读/已回/ok', () => {
  const matcher = buildMatcher({ members: [member('a', '张三')] });
  ['张三已完成', '张三已提交', '张三已接龙', '张三已读', '张三已回', '张三ok'].forEach((text) => {
    const result = matcher.matchAll(text, { allowWeak: true });
    assert.equal(result.completed.length, 1, text);
    assert.equal(result.completed[0].weak, false, text);
    assert.equal(result.weak.length, 0, text);
  });

  // 不在词表里的后缀仍按疑似处理，避免误伤放开。
  assert.equal(matcher.matchAll('张三阿姨已交', { allowWeak: true }).completed[0].weak, true);
});

test('3 改为未完成：removeCompletion 撤回条目，回来可再次标记已交', () => {
  const completed = [
    { memberId: 'a', via: 'manual', evidence: '手工标记已交', occurrenceCount: 1, weak: false },
    { memberId: 'b', via: 'name', evidence: '李四已交', occurrenceCount: 1, weak: false },
  ];
  assert.equal(removeCompletion(completed, 'a'), true);
  assert.deepEqual(completed.map((item) => item.memberId), ['b']);
  assert.equal(removeCompletion(completed, 'a'), false, '重复撤回不报错也不改动');

  completed.push({ memberId: 'a', via: 'manual', evidence: '手工标记已交', occurrenceCount: 1, weak: false });
  const roster = { id: 'r1', name: '测试班', members: [member('a', '张三'), member('b', '李四')] };
  const draft = { rosterMemberIds: ['a', 'b'], completed, ambiguous: [], unrecognized: [] };
  assert.equal(missingMembers(draft, roster).length, 0);
  removeCompletion(draft.completed, 'b');
  // 存记录按最终状态落库：撤回后未完成名单立即反映出来。
  assert.deepEqual(missingMembers(draft, roster).map((item) => item.id), ['b']);
  const record = createCheckRecord({
    roster,
    title: '测试班 收齐核对',
    source: 'text',
    completed: draft.completed,
    ambiguous: [],
    unrecognized: [],
  });
  assert.deepEqual(record.entries.map((item) => item.memberId), ['a']);
});

test('4 核对草稿成员快照与当前名册人数不一致时提示重核', () => {
  const draft = { rosterMemberIds: ['a', 'b'] };
  assert.equal(rosterSnapshotChanged(draft, { members: [member('a', 'x'), member('b', 'y')] }), false);
  assert.equal(rosterSnapshotChanged(draft, { members: [member('a', 'x')] }), true);
  assert.equal(rosterSnapshotChanged({ completed: [] }, { members: [] }), false, '没有快照时不误报');
  // 人数不变但成员 id 集合变了（整批换 id / 删一个加一个）也要失效。
  assert.equal(
    rosterSnapshotChanged(draft, { members: [member('a', 'x'), member('c', 'y')] }),
    true,
    '同人数不同 id 应判定失效',
  );
});

test('§2.1 手工指认：同人只加 occurrenceCount，新条目 via=manual，evidence 截断 40 字', () => {
  const completed = [];
  const first = addManualCompletion(completed, 'a', '手工标记已交');
  assert.equal(first.memberId, 'a');
  assert.equal(first.via, 'manual');
  assert.equal(first.occurrenceCount, 1);
  assert.equal(first.weak, false);

  const again = addManualCompletion(completed, 'a', '第二次提交');
  assert.equal(again, first, '同人复用同一条目，不另开一条');
  assert.equal(again.occurrenceCount, 2);
  assert.equal(again.evidence, '手工标记已交', 'evidence 保持首次记录');

  const long = addManualCompletion(completed, 'b', '很长的原句'.repeat(20));
  assert.equal(long.evidence.length, 40);
  assert.equal(completed.length, 2);
});

test('§3.4 一字姓名与一字别名不建索引，学号不足 4 位不锚定', () => {
  const matcher = buildMatcher({
    members: [
      member('a', '张'),
      member('b', '李四', { aliases: ['四'] }),
      member('c', '王五', { studentId: '123' }),
    ],
  });
  const result = matcher.matchAll('张已交\n四已交\n123', { allowWeak: false });
  assert.equal(result.completed.length, 0, '一字姓名、一字别名、3 位学号都认不出人');
  assert.equal(result.unrecognized.length, 3);
  // 同一份名册里完整的两字姓名仍正常命中，排除「整个匹配器失效」的误读。
  assert.deepEqual(
    matcher.matchAll('李四已交', { allowWeak: false }).completed.map((item) => item.memberId),
    ['b'],
  );
});

test('§3.1 超长输入按 maxInputChars 截断后再匹配', () => {
  const matcher = buildMatcher({ members: [member('a', '张三')] });
  const text = `${'甲'.repeat(50)}张三`;
  const truncated = matcher.matchAll(text, { maxInputChars: 10 });
  assert.equal(truncated.completed.length, 0, '截断后尾部的姓名匹配不到');
  assert.equal(truncated.unrecognized.length, 1);
  const kept = matcher.matchAll(text, { maxInputChars: 60 });
  assert.deepEqual(kept.completed.map((item) => item.memberId), ['a']);
});

test('§4.3 文件名清洗补：副本/copy/第N组前缀/v2/尾号/剥空回退，左右包裹拒绝', () => {
  assert.equal(cleanFileName('张三-副本.docx'), '张三');
  assert.equal(cleanFileName('张三 copy.docx'), '张三');
  assert.equal(cleanFileName('第2组-张三.docx'), '张三');
  assert.equal(cleanFileName('张三 v2.docx'), '张三');
  assert.equal(cleanFileName('张三 12.docx'), '张三');
  assert.equal(cleanFileName('作文.docx'), '作文', '噪声词剥空后回退原词');

  const matcher = buildMatcher({ members: [member('a', '张三')] });
  const wrapped = matcher.matchFiles([{ name: '甲张三乙.docx' }]);
  assert.equal(wrapped.completed.length, 0, '被更长汉字串包裹的姓名拒绝认领');
  assert.equal(wrapped.unrecognized.length, 1);
  const separated = matcher.matchFiles([{ name: '甲-张三-乙.docx' }]);
  assert.deepEqual(
    separated.completed.map((item) => item.memberId),
    ['a'],
    '分隔符隔开的同名仍可认',
  );
});
