// 排座求解与校验（§5.2–5.4）。结果只有 ok / failed；failed 的 seats 恒为 {}。
// 随机洗牌用固定种子的 PRNG，保证同一输入重复求解得到同一座位。

import { createId } from '../../schema.js';
import { FRONT_ROWS, keyOf, seatCells } from './grid.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function shuffled(list, rand) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function positionsOf(assignment) {
  const positions = new Map();
  for (const [key, memberId] of Object.entries(assignment.seats || {})) {
    if (memberId == null) continue;
    const [r, c] = key.split(':').map(Number);
    positions.set(memberId, { r, c });
  }
  return positions;
}

// 同一 row 且 |Δc| = 1，或同一 col 且 |Δr| = 1；斜对角不算相邻。
export function isAdjacent(a, b) {
  if (a.r === b.r && Math.abs(a.c - b.c) === 1) return true;
  if (a.c === b.c && Math.abs(a.r - b.r) === 1) return true;
  return false;
}

// 只校验落库的 constraints；违反的对以 [Id, Id] 返回。
export function validateAssignment(assignment, grid) {
  const positions = positionsOf(assignment);
  const violations = [];
  const pairs = assignment?.constraints?.conflictPairs || [];
  for (const [a, b] of pairs) {
    const pa = positions.get(a);
    const pb = positions.get(b);
    if (!pa || !pb) continue;
    if (isAdjacent(pa, pb)) violations.push([a, b]);
  }
  return { ok: violations.length === 0, violations };
}

function failedAssignment({ grid, layoutId, constraints, reason, attempts, now, assignmentId }) {
  return {
    id: assignmentId,
    layoutId,
    seats: {},
    constraints,
    solve: { status: 'failed', reason, attempts },
    createdAt: now,
  };
}

export function solve({
  grid,
  memberIds,
  lockedFrontIds = [],
  conflictPairs = [],
  layoutId = '',
  maxAttempts = 200,
  seed = 0,
  now = Date.now(),
  assignmentId = createId(),
}) {
  const members = [...new Set(memberIds)];
  const memberSet = new Set(members);
  const locked = [...new Set(lockedFrontIds)].filter((id) => memberSet.has(id));
  const pairs = conflictPairs
    .filter((pair) => Array.isArray(pair) && pair.length === 2)
    .filter(([a, b]) => a !== b && memberSet.has(a) && memberSet.has(b))
    .map(([a, b]) => [a, b]);
  const constraints = { lockedFrontIds: locked, conflictPairs: pairs };
  const cells = seatCells(grid);

  if (cells.length < members.length) {
    return failedAssignment({
      grid, layoutId, constraints, reason: 'no-seat', attempts: 0, now, assignmentId,
    });
  }

  const frontSeats = cells.filter((cell) => cell.r < FRONT_ROWS);
  if (frontSeats.length < locked.length) {
    return failedAssignment({
      grid, layoutId, constraints, reason: 'front-capacity', attempts: 0, now, assignmentId,
    });
  }

  const adjacency = new Map();
  for (const [a, b] of pairs) {
    if (!adjacency.has(a)) adjacency.set(a, new Set());
    if (!adjacency.has(b)) adjacency.set(b, new Set());
    adjacency.get(a).add(b);
    adjacency.get(b).add(a);
  }

  const baseSeed = hashSeed(`${seed}|${grid.rows}x${grid.cols}|${members.join(',')}`);
  const lockedSet = new Set(locked);

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const rand = mulberry32((baseSeed + attempt * 2654435761) >>> 0);
    const seats = {};
    for (const cell of cells) seats[keyOf(cell.r, cell.c)] = null;

    const placed = new Map();
    const freeFront = shuffled(frontSeats, rand);
    // 锁定名单同样受互斥约束：两个互斥成员都在锁定名单时，也不能挨着落座。
    let lockedBlocked = false;
    for (const memberId of shuffled(locked, rand)) {
      const conflicts = adjacency.get(memberId);
      let pickIndex = -1;
      for (let i = freeFront.length - 1; i >= 0; i -= 1) {
        const cell = freeFront[i];
        let fits = true;
        if (conflicts) {
          for (const neighbor of conflicts) {
            const position = placed.get(neighbor);
            if (position && isAdjacent({ r: cell.r, c: cell.c }, position)) {
              fits = false;
              break;
            }
          }
        }
        if (fits) {
          pickIndex = i;
          break;
        }
      }
      if (pickIndex === -1) {
        lockedBlocked = true;
        break;
      }
      const [cell] = freeFront.splice(pickIndex, 1);
      seats[keyOf(cell.r, cell.c)] = memberId;
      placed.set(memberId, { r: cell.r, c: cell.c });
    }
    if (lockedBlocked) continue;

    const rest = shuffled(members.filter((id) => !lockedSet.has(id)), rand);
    let blockedAt = -1;
    for (let i = 0; i < rest.length; i += 1) {
      const memberId = rest[i];
      const conflicts = adjacency.get(memberId);
      const candidates = cells.filter((cell) => {
        const key = keyOf(cell.r, cell.c);
        if (seats[key] !== null) return false;
        if (!conflicts) return true;
        for (const neighbor of conflicts) {
          const position = placed.get(neighbor);
          if (position && isAdjacent({ r: cell.r, c: cell.c }, position)) return false;
        }
        return true;
      });
      if (!candidates.length) {
        blockedAt = i;
        break;
      }
      const pick = candidates[Math.floor(rand() * candidates.length)];
      seats[keyOf(pick.r, pick.c)] = memberId;
      placed.set(memberId, { r: pick.r, c: pick.c });
    }

    if (blockedAt === -1) {
      const assignment = {
        id: assignmentId,
        layoutId,
        seats,
        constraints,
        solve: { status: 'ok', reason: null, attempts: attempt },
        createdAt: now,
      };
      // 兜底：任何返回 ok 的解都必须通过互斥全量校验。
      if (validateAssignment(assignment, grid).ok) return assignment;
    }
  }

  return failedAssignment({
    grid, layoutId, constraints, reason: 'conflict-unsat', attempts: maxAttempts, now, assignmentId,
  });
}

// §2.6：删除成员时清掉座位、锁定名单、互斥对里的引用，避免备份再导入被 L3 拒绝。
export function purgeMemberRefs(assignments, layoutIds, memberId) {
  const ids = new Set(layoutIds);
  let touched = 0;
  for (const assignment of assignments) {
    if (!ids.has(assignment.layoutId)) continue;
    const seats = assignment.seats || {};
    for (const key of Object.keys(seats)) {
      if (seats[key] === memberId) seats[key] = null;
    }
    assignment.seats = seats;
    const constraints = assignment.constraints || { lockedFrontIds: [], conflictPairs: [] };
    constraints.lockedFrontIds = (constraints.lockedFrontIds || []).filter((id) => id !== memberId);
    constraints.conflictPairs = (constraints.conflictPairs || [])
      .filter((pair) => !pair.includes(memberId));
    assignment.constraints = constraints;
    touched += 1;
  }
  return touched;
}

// §5.4：seatCols 循环移位一格，行号不变；空座保持为空，不参与移位。
export function rotateColumns(assignment, grid, dir = 'right') {
  const cols = grid.seatCols;
  const seats = {};
  for (let r = 0; r < grid.rows; r += 1) {
    for (let c = 0; c < grid.cols; c += 1) {
      if (grid.cells[r][c] === 'seat') seats[keyOf(r, c)] = null;
    }
  }
  if (cols.length < 2) {
    return { ...assignment, seats: { ...assignment.seats } };
  }
  for (let r = 0; r < grid.rows; r += 1) {
    for (let i = 0; i < cols.length; i += 1) {
      const from = cols[i];
      if (grid.cells[r][from] !== 'seat') continue;
      const memberId = assignment.seats?.[keyOf(r, from)];
      if (memberId == null) continue;
      const toIndex = dir === 'left'
        ? (i - 1 + cols.length) % cols.length
        : (i + 1) % cols.length;
      const to = cols[toIndex];
      if (grid.cells[r][to] !== 'seat') seats[keyOf(r, from)] = memberId;
      else seats[keyOf(r, to)] = memberId;
    }
  }
  return { ...assignment, seats };
}
