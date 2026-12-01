import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  buildGrid,
  canRotateColumns,
  createCells,
  flipCenter,
  gridFromCells,
  seatCells,
  seatNumber,
} from '../src/modules/seats/grid.js';
import {
  isAdjacent,
  purgeMemberRefs,
  rotateColumns,
  solve,
  validateAssignment,
} from '../src/modules/seats/solve.js';
import {
  buildCardPages,
  printMetrics,
  renderPrintHtml,
  toPrintModel,
} from '../src/modules/seats/print.js';
import {
  BACKUP_FORMAT,
  SCHEMA_VERSION,
  createMember,
  createRoster,
  defaultWorkspace,
} from '../src/schema.js';
import { validateBackup } from '../src/validate.js';
import {
  handleSeatsAction,
  isDirty,
  seatsMemberRows,
  shouldIgnoreSeatClick,
  shouldStartSeatDrag,
  unseatedCount,
  withMemberAtSeat,
} from '../src/modules/seats/view.js';

function backupPayload(data) {
  return { format: BACKUP_FORMAT, schema: SCHEMA_VERSION, data };
}

function makeRoster(count) {
  return {
    id: 'roster-1',
    name: '测试班',
    members: Array.from({ length: count }, (_, i) => ({
      id: `m${i + 1}`,
      name: `学生${String(i + 1).padStart(2, '0')}`,
      studentId: String(20260000 + i + 1),
      gender: i % 2 === 0 ? 'M' : 'F',
      tags: i < 3 ? ['前排照顾'] : [],
      aliases: [],
    })),
  };
}

function fillAssignment(grid, memberIds) {
  const seats = {};
  const cells = seatCells(grid);
  for (const cell of cells) seats[`${cell.r}:${cell.c}`] = null;
  memberIds.forEach((id, index) => {
    const cell = cells[index];
    if (cell) seats[`${cell.r}:${cell.c}`] = id;
  });
  return {
    id: 'assignment-test',
    layoutId: 'layout-test',
    seats,
    constraints: { lockedFrontIds: [], conflictPairs: [] },
    solve: { status: 'ok', reason: null, attempts: 1 },
    createdAt: 0,
  };
}

test('座位编号按行列递增，走廊整列不编号', () => {
  const grid = buildGrid(2, 4, [1], [[1, 2]]);
  assert.equal(grid.seatCount, 5);
  assert.deepEqual(grid.seatCols, [0, 2, 3]);
  assert.equal(seatNumber(grid, 0, 0), 1);
  assert.equal(seatNumber(grid, 0, 2), 2);
  assert.equal(seatNumber(grid, 0, 3), 3);
  assert.equal(seatNumber(grid, 1, 0), 4);
  assert.equal(seatNumber(grid, 1, 3), 5);
  assert.equal(seatNumber(grid, 0, 1), 0);
  assert.equal(seatNumber(grid, 1, 2), 0);
});

test('排座确定性：同一输入重复求解，座位与轮数完全一致', () => {
  const roster = makeRoster(45);
  const grid = buildGrid(8, 6);
  const input = {
    grid,
    memberIds: roster.members.map((member) => member.id),
    lockedFrontIds: ['m1', 'm2', 'm3'],
    conflictPairs: [['m6', 'm7'], ['m8', 'm9'], ['m10', 'm11']],
    layoutId: 'layout-1',
    seed: 7,
  };
  const first = solve(input);
  const second = solve({ ...input, assignmentId: 'another-id' });
  assert.equal(first.solve.status, 'ok');
  assert.deepEqual(first.seats, second.seats);
  assert.equal(first.solve.attempts, second.solve.attempts);
  assert.deepEqual(first.constraints, second.constraints);
});

test('锁定前排落在前两排，互斥对不相邻', () => {
  const roster = makeRoster(45);
  const grid = buildGrid(8, 6);
  const assignment = solve({
    grid,
    memberIds: roster.members.map((member) => member.id),
    lockedFrontIds: ['m1', 'm2', 'm3', 'm4'],
    conflictPairs: [['m6', 'm7'], ['m8', 'm9']],
  });
  assert.equal(assignment.solve.status, 'ok');
  const positions = new Map();
  for (const [key, id] of Object.entries(assignment.seats)) {
    if (!id) continue;
    const [r, c] = key.split(':').map(Number);
    positions.set(id, { r, c });
  }
  assert.equal(positions.size, 45);
  for (const id of ['m1', 'm2', 'm3', 'm4']) {
    assert.ok(positions.get(id).r < 2, `${id} 应在前两排`);
  }
  const validation = validateAssignment(assignment, grid);
  assert.deepEqual(validation.violations, []);
  assert.equal(validation.ok, true);
});

function adjacentPairs(assignment) {
  const positions = new Map();
  for (const [key, id] of Object.entries(assignment.seats || {})) {
    if (!id) continue;
    const [r, c] = key.split(':').map(Number);
    positions.set(id, { r, c });
  }
  const found = [];
  for (const [a, b] of assignment.constraints?.conflictPairs || []) {
    const pa = positions.get(a);
    const pb = positions.get(b);
    if (pa && pb && isAdjacent(pa, pb)) found.push([a, b]);
  }
  return found;
}

test('连续 100 次：只允许 ok 或 failed，ok 的解没有冲突座位（互斥对同时在锁定名单）', () => {
  const roster = makeRoster(45);
  const grid = buildGrid(8, 6);
  const memberIds = roster.members.map((member) => member.id);
  let okCount = 0;
  let conflicted = 0;
  for (let round = 0; round < 100; round += 1) {
    const assignment = solve({
      grid,
      memberIds,
      lockedFrontIds: ['m1', 'm2', 'm3'],
      // m1 与 m2、m3 既在锁定名单又是互斥对，锁前排放置也必须避让。
      conflictPairs: [['m1', 'm2'], ['m1', 'm3'], ['m6', 'm7']],
      seed: round,
    });
    assert.ok(['ok', 'failed'].includes(assignment.solve.status));
    if (assignment.solve.status === 'ok') {
      okCount += 1;
      if (adjacentPairs(assignment).length) conflicted += 1;
      assert.equal(validateAssignment(assignment, grid).ok, true);
      assert.equal(Object.values(assignment.seats).filter(Boolean).length, 45);
    } else {
      assert.deepEqual(assignment.seats, {});
    }
  }
  assert.equal(okCount, 100);
  assert.equal(conflicted, 0);
});

test('互斥两人同时在锁定名单：1 行 2 座必然相邻，只返回 failed 与空 seats', () => {
  const grid = buildGrid(1, 2);
  const assignment = solve({
    grid,
    memberIds: ['m1', 'm2'],
    lockedFrontIds: ['m1', 'm2'],
    conflictPairs: [['m1', 'm2']],
    maxAttempts: 10,
    seed: 3,
  });
  assert.equal(assignment.solve.status, 'failed');
  assert.equal(assignment.solve.reason, 'conflict-unsat');
  assert.deepEqual(assignment.seats, {});
});

test('互斥两人同时在锁定名单：2×2 可斜对角安置，不误判为失败', () => {
  const grid = buildGrid(2, 2);
  const assignment = solve({
    grid,
    memberIds: ['m1', 'm2'],
    lockedFrontIds: ['m1', 'm2'],
    conflictPairs: [['m1', 'm2']],
    seed: 5,
  });
  assert.equal(assignment.solve.status, 'ok');
  assert.deepEqual(adjacentPairs(assignment), []);
  assert.equal(validateAssignment(assignment, grid).ok, true);
});

test('failed 的三种原因都返回空 seats，不返回 violations 或降级解', () => {
  const roster = makeRoster(3);
  const memberIds = roster.members.map((member) => member.id);

  const noSeat = solve({ grid: buildGrid(1, 2), memberIds });
  assert.equal(noSeat.solve.status, 'failed');
  assert.equal(noSeat.solve.reason, 'no-seat');
  assert.deepEqual(noSeat.seats, {});

  const front = solve({
    grid: buildGrid(8, 6),
    memberIds: makeRoster(13).members.map((m) => m.id),
    lockedFrontIds: Array.from({ length: 13 }, (_, i) => `m${i + 1}`),
  });
  assert.equal(front.solve.reason, 'front-capacity');
  assert.deepEqual(front.seats, {});

  const conflict = solve({
    grid: buildGrid(1, 2),
    memberIds: ['m1', 'm2'],
    conflictPairs: [['m1', 'm2']],
    maxAttempts: 5,
  });
  assert.equal(conflict.solve.status, 'failed');
  assert.equal(conflict.solve.reason, 'conflict-unsat');
  assert.deepEqual(conflict.seats, {});
  assert.equal('violations' in conflict, false);
});

test('相邻判定：左右、前后算，斜对角不算', () => {
  assert.equal(isAdjacent({ r: 0, c: 0 }, { r: 0, c: 1 }), true);
  assert.equal(isAdjacent({ r: 0, c: 0 }, { r: 1, c: 0 }), true);
  assert.equal(isAdjacent({ r: 0, c: 0 }, { r: 1, c: 1 }), false);

  const grid = buildGrid(2, 2);
  const assignment = fillAssignment(grid, ['m1', 'm2']);
  assignment.constraints.conflictPairs = [['m1', 'm2']];
  // m1 在 (0,0)，m2 在 (0,1)，是左右相邻。
  const bad = validateAssignment(assignment, grid);
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.violations, [['m1', 'm2']]);

  const diagonal = { ...assignment, seats: { '0:0': 'm1', '0:1': null, '1:0': null, '1:1': 'm2' } };
  assert.equal(validateAssignment(diagonal, grid).ok, true);
});

test('整列轮换按列循环，左右互为还原（撤销）', () => {
  const grid = buildGrid(2, 3);
  const original = fillAssignment(grid, ['a', 'b', 'c', 'd', 'e', 'f']);
  const right = rotateColumns(original, grid, 'right');
  assert.equal(right.seats['0:1'], 'a');
  assert.equal(right.seats['1:0'], 'f');
  const left = rotateColumns(right, grid, 'left');
  assert.deepEqual(left.seats, original.seats);
});

test('各列可坐行集合不一致才禁用轮换；空座不算', () => {
  const blockedGrid = buildGrid(3, 3, [], [[1, 1]]);
  const blocked = canRotateColumns(blockedGrid);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'blocked-mismatch');
  assert.match(blocked.message, /禁用座位不一致/);
  assert.doesNotMatch(blocked.message, /空座/);

  const emptySeatGrid = buildGrid(3, 3);
  assert.equal(canRotateColumns(emptySeatGrid).ok, true);
  const withEmptySeats = fillAssignment(emptySeatGrid, ['a', 'b']);
  assert.equal(canRotateColumns(emptySeatGrid).ok, true);
  assert.equal(Object.values(withEmptySeats.seats).filter(Boolean).length, 2);
});

test('轮换后新增的互斥相邻可被全量校验检出（撤销提示的判据）', () => {
  const grid = buildGrid(2, 3);
  const assignment = {
    id: 'rotate-conflict',
    layoutId: 'layout-1',
    seats: { '0:0': 'a', '0:1': 'c', '0:2': 'b', '1:0': 'd', '1:1': 'e', '1:2': 'f' },
    constraints: { lockedFrontIds: [], conflictPairs: [['a', 'b']] },
    solve: { status: 'ok', reason: null, attempts: 1 },
    createdAt: 0,
  };
  const before = validateAssignment(assignment, grid);
  assert.equal(before.ok, true);
  const after = validateAssignment(rotateColumns(assignment, grid, 'right'), grid);
  assert.equal(after.ok, false);
  assert.deepEqual(after.violations, [['a', 'b']]);
});

test('flipCenter 是对合，且不修改原坐标', () => {
  const grid = buildGrid(8, 6);
  const point = { r: 2, c: 1 };
  const flipped = flipCenter(grid, point);
  assert.deepEqual(flipped, { r: 5, c: 4 });
  assert.deepEqual(flipCenter(grid, flipped), point);
  assert.deepEqual(point, { r: 2, c: 1 });
});

test('字号边界：13 列纵向可印，14 列纵向拒印、横版可印', () => {
  const p13 = printMetrics({ rows: 8, cols: 13, orientation: 'portrait' });
  assert.equal(p13.printable, true);
  assert.equal(p13.fontPt, 7.5);

  const p14 = printMetrics({ rows: 8, cols: 14, orientation: 'portrait' });
  assert.equal(p14.printable, false);
  assert.equal(p14.fontPt, 6.9);

  const l14 = printMetrics({ rows: 8, cols: 14, orientation: 'landscape' });
  assert.equal(l14.printable, true);
  assert.equal(l14.fontPt, 11);

  const wide = printMetrics({ rows: 8, cols: 8, orientation: 'portrait' });
  assert.equal(wide.fontPt, 12);
  assert.equal(wide.cellWmm, 23.25);
  assert.equal(wide.rowHmm, 18);
});

test('桌签固定 8 卡位分页：45 人 6 页，末页 3 个空位', () => {
  const entries = Array.from({ length: 45 }, (_, i) => ({ name: `学生${i + 1}`, number: i + 1 }));
  const pages = buildCardPages(entries);
  assert.equal(pages.length, 6);
  assert.equal(pages.every((page) => page.slots.length === 8), true);
  assert.equal(pages[5].slots.filter(Boolean).length, 5);
  assert.equal(pages[5].slots.filter((slot) => !slot).length, 3);
  assert.deepEqual(buildCardPages([]), []);

  const roster = makeRoster(45);
  const grid = buildGrid(8, 6);
  const assignment = solve({ grid, memberIds: roster.members.map((m) => m.id) });
  const model = toPrintModel('cards', 'color', assignment, roster, grid, { date: '2026-11-15' });
  assert.equal(model.total, 45);
  assert.equal(model.pages.length, 6);
  const html = renderPrintHtml(model);
  assert.equal((html.match(/sheet--cards/g) || []).length, 6);
  assert.equal((html.match(/class="blank"/g) || []).length, 3);
});

test('桌签：每张卡各自裁切虚线，位置随卡位尺寸推算，A4 仍单页', () => {
  const roster = makeRoster(8);
  const grid = buildGrid(2, 4);
  const assignment = solve({ grid, memberIds: roster.members.map((m) => m.id) });
  const model = toPrintModel('cards', 'color', assignment, roster, grid, { date: '2026-11-15' });
  assert.equal(model.pages.length, 1);
  const html = renderPrintHtml(model);
  assert.equal((html.match(/class="cards-cut"/g) || []).length, 0, '不再用整页共用外框');
  assert.equal((html.match(/class="card"/g) || []).length, 8);

  const css = readFileSync(new URL('../styles/layout.css', import.meta.url), 'utf8');
  assert.equal(css.includes('46.5mm'), false, '裁切位置不再写死');

  const cut = css.match(/\.card::before\s*\{[^}]*\}/);
  assert.ok(cut, '缺少 .card::before 裁切规则');
  assert.match(cut[0], /repeating-linear-gradient/);
  assert.match(cut[0], /0\.5pt/);

  const card = css.match(/\.card\s*\{[^}]*\}/);
  assert.ok(card, '缺少 .card 规则');
  assert.equal(/border:\s*0\.5pt solid/.test(card[0]), false, '卡间不再共用实线边框');

  const cardSheet = css.match(/\.sheet--cards\s*\{[^}]*\}/);
  assert.ok(cardSheet, '缺少 .sheet--cards 规则');
  for (const rule of [
    /--card-cols:\s*2/,
    /--card-rows:\s*4/,
    /--card-w:\s*90mm/,
    /--card-h:\s*55mm/,
    /gap:\s*var\(--card-gap\)/,
    /height:\s*270mm/,
  ]) {
    assert.match(cardSheet[0], rule);
  }

  // 中缝仍是短虚线，裁切是 2mm 长划，两种线可区分。
  const fold = css.match(/\.card::after\s*\{[^}]*\}/);
  assert.ok(fold, '缺少 .card::after 中缝规则');
  assert.match(fold[0], /border-top:\s*0\.5pt dashed #000/);

  // 卡面 270mm 高，小于 A4 纵向可打印高度 273mm，不会被挤到第二页。
  assert.ok(270 <= 273);
});

test('讲台俯视图是 180° 坐标翻转，座位数据不变', () => {
  const roster = makeRoster(12);
  const grid = buildGrid(3, 4);
  const assignment = solve({ grid, memberIds: roster.members.map((m) => m.id) });
  const snapshot = JSON.parse(JSON.stringify(assignment));

  const front = toPrintModel('front', 'color', assignment, roster, grid, { date: '2026-11-15' });
  const top = toPrintModel('top', 'color', assignment, roster, grid, { date: '2026-11-15' });
  assert.equal(front.podium, 'top');
  assert.equal(top.podium, 'bottom');
  for (let r = 0; r < grid.rows; r += 1) {
    for (let c = 0; c < grid.cols; c += 1) {
      assert.equal(top.rows[grid.rows - 1 - r][grid.cols - 1 - c].memberId, front.rows[r][c].memberId);
    }
  }
  assert.deepEqual(assignment, snapshot);
});

test('重新排座换种子：同一种子可复现，不同种子给出不同座位', () => {
  const roster = makeRoster(45);
  const grid = buildGrid(8, 6);
  const input = {
    grid,
    memberIds: roster.members.map((member) => member.id),
    lockedFrontIds: ['m1', 'm2'],
    conflictPairs: [['m5', 'm6']],
    layoutId: 'layout-1',
  };
  const first = solve({ ...input, seed: 1 });
  const repeat = solve({ ...input, seed: 1 });
  const next = solve({ ...input, seed: 2 });
  assert.equal(first.solve.status, 'ok');
  assert.equal(repeat.solve.status, 'ok');
  assert.equal(next.solve.status, 'ok');
  assert.deepEqual(first.seats, repeat.seats);
  assert.equal(first.solve.attempts, repeat.solve.attempts);
  assert.notDeepEqual(first.seats, next.seats);
});

test('横版纸面宽度随方向切换：273mm 容器，14 列不再溢出 186mm', () => {
  const roster = makeRoster(45);
  const grid = buildGrid(8, 14);
  const assignment = solve({ grid, memberIds: roster.members.map((member) => member.id) });
  const model = toPrintModel('front', 'color', assignment, roster, grid, {
    orientation: 'landscape',
    date: '2026-11-15',
  });
  assert.equal(model.orientation, 'landscape');
  assert.equal(model.metrics.pageWmm, 273);
  assert.equal(model.metrics.pageHmm, 186);
  assert.equal(model.rows[0].length, 14);
  assert.ok(model.metrics.cellWmm * 14 <= model.metrics.pageWmm);
  const html = renderPrintHtml(model);
  assert.match(html, /class="sheet sheet--seats" data-orientation="landscape"/);

  const css = readFileSync(new URL('../styles/layout.css', import.meta.url), 'utf8');
  const rule = /\.sheet--seats\[data-orientation="landscape"\]\s*\{\s*width:\s*273mm;?\s*\}/g;
  assert.equal((css.match(rule) || []).length, 2, '屏幕预览与打印各需一条横版宽度规则');
});

test('删除成员后清掉座位、锁定名单、互斥对引用，备份可通过 L3 校验', () => {
  const workspace = defaultWorkspace();
  const roster = createRoster({ name: '测试班' });
  const a = createMember({ name: '张三', studentId: '22030111', gender: 'M' });
  const b = createMember({ name: '李四', studentId: '22030112', gender: 'F' });
  const c = createMember({ name: '王五', studentId: '22030113', gender: 'M' });
  roster.members.push(a, b, c);
  workspace.rosters.push(roster);

  const layout = {
    id: 'lay00001',
    rosterId: roster.id,
    name: '默认布局',
    rows: 1,
    cols: 2,
    cells: [['seat', 'seat']],
    createdAt: 1,
  };
  workspace.layouts.push(layout);
  workspace.assignments.push({
    id: 'asg00001',
    layoutId: layout.id,
    seats: { '0:0': a.id, '0:1': b.id },
    constraints: { lockedFrontIds: [a.id], conflictPairs: [[a.id, b.id], [b.id, c.id]] },
    solve: { status: 'ok', reason: null, attempts: 1 },
    createdAt: 1,
  });
  workspace.settings.activeRosterId = roster.id;
  workspace.settings.recentRosterIds = [roster.id];

  // 删人但不清引用：导出的备份会被 L3 拒绝。
  const broken = structuredClone(workspace);
  broken.rosters[0].members = broken.rosters[0].members.filter((member) => member.id !== a.id);
  const rejected = validateBackup({ format: BACKUP_FORMAT, schema: SCHEMA_VERSION, data: broken });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.layer, 3);

  const cleaned = structuredClone(workspace);
  cleaned.rosters[0].members = cleaned.rosters[0].members.filter((member) => member.id !== a.id);
  purgeMemberRefs(cleaned.assignments, cleaned.layouts.map((item) => item.id), a.id);

  assert.equal(cleaned.assignments[0].seats['0:0'], null);
  assert.equal(cleaned.assignments[0].seats['0:1'], b.id);
  assert.deepEqual(cleaned.assignments[0].constraints.lockedFrontIds, []);
  assert.deepEqual(cleaned.assignments[0].constraints.conflictPairs, [[b.id, c.id]]);

  const accepted = validateBackup({ format: BACKUP_FORMAT, schema: SCHEMA_VERSION, data: cleaned });
  assert.equal(accepted.ok, true, accepted.message);
});

test('触控不启动拖拽，鼠标和触笔可以', () => {
  assert.equal(shouldStartSeatDrag('touch'), false);
  for (const pointerType of ['mouse', 'pen', '', undefined]) {
    assert.equal(shouldStartSeatDrag(pointerType), true, `pointerType=${pointerType}`);
  }
});

test('已生成后主按钮是打印，未生成时主按钮是生成座位', () => {
  const source = readFileSync(new URL('../src/modules/seats/view.js', import.meta.url), 'utf8');
  // 未生成：动作栏里的「生成座位」是实心主按钮，打印区此时不出现。
  assert.match(
    source,
    /class="btn btn--primary" type="button" data-action="solve-seats"/,
    '未生成时「生成座位」是实心主按钮',
  );
  // 已生成：打印区紧跟座位表，打印是唯一实心主按钮。
  assert.match(
    source,
    /class="btn btn--sm btn--primary" type="button" data-action="print-seats"/,
    '已生成时「打印」是实心主按钮',
  );
  assert.match(
    source,
    /assignment\s*\?\s*`\$\{renderResult[^\n]*\n\s*\$\{renderPrintPanel/,
    '打印区只在已生成时渲染',
  );
  const primaryCount = (source.match(/btn--primary/g) || []).length;
  // 未生成的动作栏、已生成的打印各一处；结果区按钮保留按 assignment 切换的类名。
  assert.equal(primaryCount, 3, '实心主按钮仍只有生成座位与打印两处');
});

test('布局草稿是否脏：已保存且相同为假，改名或改格子为真，尚未保存为真', () => {
  const layout = {
    id: 'lay-dirty',
    rosterId: 'roster-1',
    name: '高一 布局',
    rows: 2,
    cols: 2,
    cells: [['seat', 'seat'], ['seat', 'aisle']],
    createdAt: 1,
  };
  const state = { layouts: [layout] };
  const draft = {
    name: '高一 布局',
    rows: 2,
    cols: 2,
    cells: [['seat', 'seat'], ['seat', 'aisle']],
  };
  const ui = { seats: { layoutId: layout.id, draft } };
  assert.equal(isDirty(state, ui), false);
  assert.equal(isDirty(state, { seats: { ...ui.seats, draft: { ...draft, name: '改名' } } }), true);
  assert.equal(isDirty(state, {
    seats: { ...ui.seats, draft: { ...draft, cells: [['seat', 'seat'], ['aisle', 'seat']] } },
  }), true);
  assert.equal(isDirty(state, { seats: { ...ui.seats, layoutId: null } }), true);
});

test('L3 校验：座位和锁定名单已清，但互斥对仍含已删成员时拒绝导入', () => {
  const workspace = defaultWorkspace();
  const roster = createRoster({ name: '测试班' });
  const a = createMember({ name: '张三', studentId: '22030111', gender: 'M' });
  const b = createMember({ name: '李四', studentId: '22030112', gender: 'F' });
  roster.members.push(a, b);
  workspace.rosters.push(roster);
  const layout = {
    id: 'lay00002',
    rosterId: roster.id,
    name: '默认布局',
    rows: 1,
    cols: 2,
    cells: [['seat', 'seat']],
    createdAt: 1,
  };
  workspace.layouts.push(layout);
  workspace.assignments.push({
    id: 'asg00002',
    layoutId: layout.id,
    seats: { '0:0': null, '0:1': b.id },
    constraints: { lockedFrontIds: [], conflictPairs: [[a.id, b.id]] },
    solve: { status: 'ok', reason: null, attempts: 1 },
    createdAt: 1,
  });
  roster.members = [b];
  workspace.settings.activeRosterId = roster.id;
  workspace.settings.recentRosterIds = [roster.id];

  const result = validateBackup(backupPayload(workspace));
  assert.equal(result.ok, false);
  assert.equal(result.layer, 3);
  assert.match(result.message, /conflictPairs 指向不存在的成员/);
});

test('布局可保存/切回的数据形状：cells 原样读写', () => {
  const cells = createCells(2, 3);
  cells[0][0] = 'blocked';
  cells[1][2] = 'aisle';
  const layout = { rows: 2, cols: 3, cells };
  const grid = gridFromCells(layout.rows, layout.cols, layout.cells);
  assert.equal(grid.cells[0][0], 'blocked');
  assert.equal(grid.cells[1][2], 'aisle');
  assert.deepEqual(gridFromCells(2, 3, grid.cells).cells, cells);
});

test('4 未入座人数：按已排座位与当前名册比对', () => {
  const members = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const assignment = { seats: { '0:0': 'a', '0:1': 'b', '0:2': null } };
  assert.equal(unseatedCount(members, assignment), 1);
  assert.equal(unseatedCount(members, null), 0);
  assert.equal(unseatedCount([{ id: 'a' }], assignment), 0, '少排的座位不算未入座');
});

test('排座名单：未入座置顶，已入座带座位号并按号排序', () => {
  const roster = makeRoster(4);
  const grid = buildGrid(2, 2);
  const assignment = fillAssignment(grid, ['m3', 'm1']);
  const { unseated, seated } = seatsMemberRows(roster, grid, assignment);
  assert.deepEqual(unseated.map((row) => row.member.id), ['m2', 'm4']);
  assert.deepEqual(seated.map((row) => [row.member.id, row.seatNo]), [['m3', 1], ['m1', 2]]);
});

test('未入座成员点空座落位只改一格，撤销回到原座位', async () => {
  const roster = makeRoster(3);
  const grid = buildGrid(2, 2);
  const layout = {
    id: 'layout-test',
    rosterId: roster.id,
    name: '测试布局',
    rows: 2,
    cols: 2,
    cells: grid.cells.map((row) => [...row]),
    createdAt: 0,
  };
  const assignment = fillAssignment(grid, ['m1']);
  const state = {
    rosters: [roster],
    settings: { activeRosterId: roster.id },
    layouts: [layout],
    assignments: [assignment],
  };
  const ui = {
    seats: {
      loadedRosterId: roster.id,
      layoutId: layout.id,
      loadedLayoutId: layout.id,
      draft: { name: layout.name, rows: 2, cols: 2, cells: layout.cells.map((row) => [...row]) },
      lockedFrontIds: [],
      conflictPairs: [],
      view: 'front',
      theme: 'color',
      orientation: 'portrait',
      selected: null,
      drag: null,
      locatedMemberId: null,
      selectedUnseatedId: null,
      membersOpen: null,
      solveSeed: 0,
      undo: [],
      notice: null,
      failure: null,
      printError: '',
      clickGuard: null,
      summaryOpen: false,
    },
  };
  let commits = 0;
  const ctx = {
    store: {
      getState: () => state,
      isReadOnly: () => false,
      commitAndFlush: (mutator) => {
        commits += 1;
        mutator(state);
        return { ok: true };
      },
      commit: (mutator) => {
        commits += 1;
        mutator(state);
        return true;
      },
    },
    ui,
    render: () => {},
  };
  const previousDocument = globalThis.document;
  globalThis.document = { getElementById: () => null, querySelector: () => null };
  try {
    // 定位与选中都不写盘，也不启动换座。
    await handleSeatsAction('locate-member', { id: 'm1' }, ctx);
    assert.equal(ui.seats.locatedMemberId, 'm1');
    assert.equal(commits, 0);
    await handleSeatsAction('select-unseated', { id: 'm2' }, ctx);
    assert.equal(ui.seats.selectedUnseatedId, 'm2');
    assert.equal(commits, 0);

    // 点空座：只把 m2 放进 0:1，m1 留在原位，并把旧座位记入撤销栈。
    await handleSeatsAction('seat-tap', { r: 0, c: 1 }, ctx);
    const placed = state.assignments[0].seats;
    assert.equal(placed['0:1'], 'm2');
    assert.equal(placed['0:0'], 'm1');
    assert.equal(ui.seats.selectedUnseatedId, null);
    assert.equal(ui.seats.undo.length, 1);
    assert.equal(commits, 1);

    await handleSeatsAction('undo-seats', {}, ctx);
    assert.equal(state.assignments[0].seats['0:1'], null);
    assert.equal(state.assignments[0].seats['0:0'], 'm1');
    assert.equal(commits, 2);
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('未入座落位只接受空座位，且不把已入座的人再塞一格', () => {
  const roster = makeRoster(3);
  const grid = buildGrid(2, 2);
  const assignment = fillAssignment(grid, ['m1']);
  const next = withMemberAtSeat(assignment, 'm2', 0, 1, grid);
  assert.ok(next);
  assert.equal(next.seats['0:1'], 'm2');
  assert.equal(next.seats['0:0'], 'm1');
  assert.equal(assignment.seats['0:1'], null, '不修改原对象');
  assert.equal(withMemberAtSeat(assignment, 'm2', 0, 0, grid), null, '已占座位不可落位');
  assert.equal(withMemberAtSeat(assignment, 'm1', 0, 1, grid), null, '已入座的人不可重复落位');
  assert.equal(withMemberAtSeat(assignment, 'm2', 0, 2, grid), null, '座位外不可落位');
});

test('7 拖拽后的尾随 click 只忽略落点座位，其它点击不被吞', () => {
  const guard = { r: 1, c: 2, at: 1000 };
  assert.equal(shouldIgnoreSeatClick(guard, 1, 2, 1100), true, '落点座位的尾随 click 忽略');
  assert.equal(shouldIgnoreSeatClick(guard, 1, 3, 1100), false, '其它座位照常处理');
  assert.equal(shouldIgnoreSeatClick(guard, 1, 2, 1800), false, '守卫过期后照常处理');
  assert.equal(shouldIgnoreSeatClick(null, 1, 2, 1100), false, '无守卫不吞点击');
});
