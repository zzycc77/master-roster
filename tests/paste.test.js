import test from 'node:test';
import assert from 'node:assert/strict';

import { parsePaste } from '../src/modules/roster/paste.js';

const HEADER_SAMPLE = `姓名\t学号\t性别
张一一\t22030102\t女
张一\t22030101\t男
张伟\t22030105\t男
张伟\t22030127\t男
李四\t22030104\t男
沈翀\t22030109\t女
赵筠\t22030110\t女`;

const PLAIN_SAMPLE = `张三,22030111,男

李四,22030104

张
`;

test('9.4 表头 + 制表符：导入 7 人，两个张伟并存', () => {
  const { members, report } = parsePaste(HEADER_SAMPLE);

  assert.equal(members.length, 7);
  assert.equal(report.imported, 7);
  assert.equal(report.fatal.length, 0);
  assert.equal(members.filter((member) => member.name === '张伟').length, 2);
  assert.ok(!members.some((member) => member.name === '姓名'));
  assert.equal(members[0].name, '张一一');
  assert.equal(members[0].studentId, '22030102');
  assert.equal(members[0].gender, 'F');
  assert.equal(members[2].gender, 'M');
  assert.ok(members.every((member) => /^\d{8}$/.test(member.studentId)));
});

test('9.4 无表头 + 逗号：导入 3 人，空行丢弃，缺性别落 X，1 字姓名警告', () => {
  const { members, report } = parsePaste(PLAIN_SAMPLE);

  assert.equal(members.length, 3);
  assert.deepEqual(members.map((member) => member.name), ['张三', '李四', '张']);
  assert.equal(report.dropped.filter((item) => item.reason === '空行').length, 2);
  assert.equal(members.find((member) => member.name === '李四').gender, 'X');
  assert.equal(members.find((member) => member.name === '李四').studentId, '22030104');
  const warning = report.warnings.find((item) => item.line === 5);
  assert.ok(warning && warning.message.includes('1 字姓名'));
});

test('重复学号触发 fatal，整批不导入', () => {
  const { report } = parsePaste('张三,22030111,男\n李四,22030111,女');
  assert.equal(report.fatal.length, 1);
  assert.ok(report.fatal[0].message.includes('22030111'));
});

test('学号非纯数字清空并警告，不阻止导入', () => {
  const { members, report } = parsePaste('姓名,学号,性别\n张三,22O30117,男');
  assert.equal(report.fatal.length, 0);
  assert.equal(members.length, 1);
  assert.equal(members[0].studentId, '');
  assert.ok(report.warnings.some((item) => item.message.includes('4–12 位数字')));
});

test('表头「学生学号」按学号列处理，「学生姓名」仍按姓名列', () => {
  const byStudentId = parsePaste('姓名,学生学号,性别\n张三,22030111,男');
  assert.equal(byStudentId.members.length, 1);
  assert.equal(byStudentId.members[0].name, '张三');
  assert.equal(byStudentId.members[0].studentId, '22030111');

  const byStudentName = parsePaste('学生姓名,学号,性别\n李四,22030112,女');
  assert.equal(byStudentName.members[0].name, '李四');
  assert.equal(byStudentName.members[0].studentId, '22030112');
});

test('单列粘贴：整行就是一个姓名，不切分', () => {
  const { members } = parsePaste('张三\n李四\n欧阳文博');
  assert.deepEqual(members.map((member) => member.name), ['张三', '李四', '欧阳文博']);
});

test('1 行首序号剥离：1. / 1.无空格 / 1、 / 1) 都只留姓名', () => {
  const { members } = parsePaste('1. 张三\n2.李四\n3、王五\n4) 赵六');
  assert.deepEqual(members.map((member) => member.name), ['张三', '李四', '王五', '赵六']);
  assert.ok(members.every((member) => member.studentId === ''));
});

test('2 表头在前 3 行内查找：标题行与「姓名」两字都不导入', () => {
  const { members, report } = parsePaste('高一(3)班 名单\n姓名\t学号\t性别\n张三\t22030111\t男\n李四\t22030112\t女');
  assert.deepEqual(members.map((member) => member.name), ['张三', '李四']);
  assert.ok(!members.some((member) => member.name === '姓名'));
  assert.equal(report.fatal.length, 0);
  assert.ok(report.dropped.some((item) => item.line === 1 && item.reason.includes('标题行')));
});

test('2 无表头：含表头词的行跳过并计入警告，前面已有数据就不当表头', () => {
  const { members, report } = parsePaste('张三,22030111\n姓名,学号\n李四,22030112');
  assert.deepEqual(members.map((member) => member.name), ['张三', '李四']);
  const warning = report.warnings.find((item) => item.line === 2);
  assert.ok(warning && warning.message.includes('表头'));
});

test('6 11 位以 1 开头的数字不推断为学号，表头明确映射时才收', () => {
  const plain = parsePaste('张三,13800138000,男');
  assert.equal(plain.members[0].name, '张三');
  assert.equal(plain.members[0].studentId, '');

  const mapped = parsePaste('姓名,学号\n张三,13800138000');
  assert.equal(mapped.members[0].studentId, '13800138000');
});
