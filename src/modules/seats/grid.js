// 座位网格（§5.1）与坐标系（§5.5）：只做纯计算，不碰存储与 DOM。

export const MAX_ROWS = 20;
export const MAX_COLS = 14;
export const FRONT_ROWS = 2;

export function createCells(rows, cols, fill = 'seat') {
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => fill));
}

function finishGrid(rows, cols, cells) {
  const seatCols = [];
  for (let c = 0; c < cols; c += 1) {
    if (cells.some((row) => row[c] === 'seat')) seatCols.push(c);
  }
  const numbers = new Map();
  let n = 0;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (cells[r][c] === 'seat') {
        n += 1;
        numbers.set(`${r}:${c}`, n);
      }
    }
  }
  return { rows, cols, cells, seatCols, seatCount: n, numbers };
}

// aisle 是整列（列索引），blocked 是单元格（[r, c]）。
export function buildGrid(rows, cols, aisles = [], blocked = []) {
  const aisleSet = new Set(aisles);
  const blockedSet = new Set(blocked.map(([r, c]) => `${r}:${c}`));
  const cells = [];
  for (let r = 0; r < rows; r += 1) {
    const row = [];
    for (let c = 0; c < cols; c += 1) {
      if (aisleSet.has(c)) row.push('aisle');
      else if (blockedSet.has(`${r}:${c}`)) row.push('blocked');
      else row.push('seat');
    }
    cells.push(row);
  }
  return finishGrid(rows, cols, cells);
}

export function gridFromCells(rows, cols, cells) {
  return finishGrid(rows, cols, cells.map((row) => [...row]));
}

export function cloneCells(cells) {
  return cells.map((row) => [...row]);
}

export function seatCells(grid) {
  const out = [];
  for (let r = 0; r < grid.rows; r += 1) {
    for (let c = 0; c < grid.cols; c += 1) {
      if (grid.cells[r][c] === 'seat') out.push({ r, c, n: grid.numbers.get(`${r}:${c}`) });
    }
  }
  return out;
}

// 非座位格返回 0；编号只用于展示，不落库。
export function seatNumber(grid, r, c) {
  return grid.numbers.get(`${r}:${c}`) || 0;
}

export function keyOf(r, c) {
  return `${r}:${c}`;
}

// 讲台俯视图：坐标映射，不改数据；flipCenter(flipCenter(p)) === p。
export function flipCenter(grid, point) {
  return {
    r: grid.rows - 1 - point.r,
    c: grid.cols - 1 - point.c,
  };
}

function columnRows(grid, col) {
  const rows = [];
  for (let r = 0; r < grid.rows; r += 1) {
    if (grid.cells[r][col] === 'seat') rows.push(r);
  }
  return rows.join(',');
}

// §5.4：只有 blocked 造成的「可坐行集合不一致」才禁用；空座不算差异。
export function canRotateColumns(grid) {
  if (grid.seatCols.length < 2) {
    return { ok: false, reason: 'single-column', message: '至少需要 2 个座位列才能整列轮换。' };
  }
  const base = columnRows(grid, grid.seatCols[0]);
  const mismatch = grid.seatCols.some((col) => columnRows(grid, col) !== base);
  if (mismatch) {
    return {
      ok: false,
      reason: 'blocked-mismatch',
      message: '各列的禁用座位不一致，整列轮换不可用，请先统一布局。',
    };
  }
  return { ok: true, reason: null, message: '' };
}
