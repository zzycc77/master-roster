// 打印模型（§5.6）：三种视图、字号公式、桌签 8 卡位分页。
// 屏幕预览与 #print-root 共用同一份 HTML；打印时只切换容器。

import { escapeHtml } from '../../ui/html.js';
import { GENDER_SYMBOL, genderKey } from '../../ui/gender.js';
import { seatCells, seatNumber } from './grid.js';

export const PAPER = {
  portrait: { width: 186, height: 273 },
  landscape: { width: 273, height: 186 },
  header: 10,
  podium: 12,
  rowGap: 2,
  maxCellW: 28,
  maxRowH: 18,
  minFontPt: 7,
  // 座位表下方的性别图例固定占位，保证密集布局仍是一页
  legend: 6,
};
export const CARDS_PER_PAGE = 8;
export const CARD_COLUMNS = 2;
export const CARD_ROWS = 4;
export const CARD_MM = { width: 90, height: 55 };

export function printMetrics({ rows, cols, orientation = 'portrait' }) {
  const paper = PAPER[orientation] || PAPER.portrait;
  const cellWmm = Math.min(PAPER.maxCellW, paper.width / cols);
  const rowHmm = Math.min(
    PAPER.maxRowH,
    (paper.height - PAPER.header - PAPER.podium - PAPER.legend - Math.max(0, rows - 1) * PAPER.rowGap) / rows,
  );
  const fontPtRaw = Math.min(12, (cellWmm - 3) / 1.5);
  return {
    orientation,
    pageWmm: paper.width,
    pageHmm: paper.height,
    cellWmm: Math.round(cellWmm * 100) / 100,
    rowHmm: Math.floor(rowHmm * 100) / 100,
    fontPt: Math.round(fontPtRaw * 10) / 10,
    fontPtRaw,
    printable: fontPtRaw >= PAPER.minFontPt,
  };
}

export function rejectionMessage(rows, cols, metrics) {
  return `当前 ${rows} 行 × ${cols} 列，纵向字号 ${metrics.fontPt}pt 不可读，请改用横版或减少列数`;
}

export function buildCardPages(entries, perPage = CARDS_PER_PAGE) {
  const pages = [];
  for (let i = 0; i < entries.length; i += perPage) {
    const slots = entries.slice(i, i + perPage);
    while (slots.length < perPage) slots.push(null);
    pages.push({ slots });
  }
  return pages;
}

export function toPrintModel(view, theme = 'color', assignment = null, roster, grid, options = {}) {
  const { orientation = 'portrait', date = '' } = options;
  const members = new Map((roster?.members || []).map((member) => [member.id, member]));
  const seats = assignment?.seats || {};
  const rosterName = roster?.name || '名册';
  const locked = new Set(assignment?.constraints?.lockedFrontIds || []);

  if (view === 'cards') {
    const entries = seatCells(grid).map((cell) => {
      const memberId = seats[`${cell.r}:${cell.c}`];
      if (!memberId) return null;
      return {
        memberId,
        name: members.get(memberId)?.name || '已删除成员',
        number: seatNumber(grid, cell.r, cell.c),
      };
    }).filter(Boolean);
    return {
      kind: 'cards',
      view,
      theme,
      title: `${rosterName}-桌签-${date}`,
      date,
      rosterName,
      perPage: CARDS_PER_PAGE,
      pages: buildCardPages(entries),
      total: entries.length,
    };
  }

  const top = view === 'top';
  const metrics = printMetrics({ rows: grid.rows, cols: grid.cols, orientation });
  const rowsOut = [];
  for (let dr = 0; dr < grid.rows; dr += 1) {
    const row = [];
    for (let dc = 0; dc < grid.cols; dc += 1) {
      const r = top ? grid.rows - 1 - dr : dr;
      const c = top ? grid.cols - 1 - dc : dc;
      const type = grid.cells[r][c];
      const memberId = type === 'seat' ? (seats[`${r}:${c}`] || null) : null;
      const member = memberId ? members.get(memberId) : null;
      row.push({
        type,
        r,
        c,
        displayR: dr,
        displayC: dc,
        number: type === 'seat' ? seatNumber(grid, r, c) : 0,
        memberId,
        name: member?.name || (memberId ? '已删除成员' : ''),
        gender: member?.gender || 'X',
        locked: memberId ? locked.has(memberId) : false,
      });
    }
    rowsOut.push(row);
  }

  return {
    kind: 'seats',
    view,
    theme,
    orientation,
    title: `${rosterName}-${top ? '讲台俯视图' : '学生正视图'}-${date}`,
    date,
    rosterName,
    metrics,
    podium: top ? 'bottom' : 'top',
    rows: rowsOut,
    viewLabel: top ? '讲台俯视图' : '学生正视图',
  };
}

function renderSeatCell(cell, metrics) {
  if (cell.type === 'aisle') return '<div class="print-aisle" aria-hidden="true"></div>';
  if (cell.type === 'blocked') {
    return `<div class="print-blocked" style="height:${metrics.rowHmm}mm">禁用</div>`;
  }
  const classes = ['print-seat', `g-${genderKey(cell.gender)}`];
  if (!cell.memberId) classes.push('is-empty');
  if (cell.locked) classes.push('is-locked');
  return `
    <div class="${classes.join(' ')}" style="height:${metrics.rowHmm}mm;font-size:${metrics.fontPt}pt">
      <span class="print-seat__no">${cell.number}</span>
      ${cell.memberId
        ? `<span class="print-seat__name">${escapeHtml(cell.name)}${cell.locked ? '*' : ''}</span>
           <span class="print-seat__gender">${GENDER_SYMBOL[genderKey(cell.gender)]}</span>`
        : '<span class="print-seat__empty">空</span>'}
    </div>
  `;
}

function renderSeatSheet(model) {
  const { metrics } = model;
  const podium = '<div class="print-podium">讲 台</div>';
  const body = model.rows.map((row) => row.map((cell) => renderSeatCell(cell, metrics)).join('')).join('');
  return `
    <div class="sheet sheet--seats${model.theme === 'mono' ? ' is-mono' : ''}" data-orientation="${model.orientation}">
      <div class="print-head">
        <span class="print-head__title">${escapeHtml(model.rosterName)} · ${escapeHtml(model.viewLabel)}</span>
        <span class="print-head__date">${escapeHtml(model.date)}</span>
      </div>
      ${model.podium === 'top' ? podium : ''}
      <div class="print-grid" style="grid-template-columns:repeat(${model.rows[0]?.length || 1}, ${metrics.cellWmm}mm)">
        ${body}
      </div>
      ${model.podium === 'bottom' ? podium : ''}
      <ul class="print-legend print-legend--gender" aria-label="性别图例">
        <li><span class="g-M">${GENDER_SYMBOL.M}</span> 男</li>
        <li><span class="g-F">${GENDER_SYMBOL.F}</span> 女</li>
        <li><span class="g-X">${GENDER_SYMBOL.X}</span> 未填</li>
      </ul>
    </div>
  `;
}

function renderCardPage(model, page, index) {
  const slots = page.slots.map((entry) => {
    if (!entry) return '<div class="blank" aria-hidden="true"></div>';
    return `
      <div class="card">
        <div class="card__half"><span>${escapeHtml(entry.name)}</span></div>
        <div class="card__half card__half--flip"><span>${escapeHtml(entry.name)}</span></div>
      </div>
    `;
  }).join('');
  return `
    <div class="sheet sheet--cards${model.theme === 'mono' ? ' is-mono' : ''}" data-page="${index + 1}">
      <span class="cards-cut" aria-hidden="true"></span>
      ${slots}
    </div>
  `;
}

export function renderPrintHtml(model) {
  if (model.kind === 'cards') {
    return model.pages.map((page, index) => renderCardPage(model, page, index)).join('');
  }
  return renderSeatSheet(model);
}
