// 排座与桌签页：布局编辑/保存/切换、两条约束、求解、拖拽交换、整列轮换与撤销、
// 三种打印视图（学生正视图 / 讲台俯视图 / 桌签）。宽度按方案用满主区，不复用 760 窄版。

import { createId } from '../../schema.js';
import { escapeHtml } from '../../ui/html.js';
import { GENDER_SYMBOL, genderKey } from '../../ui/gender.js';
import { toast } from '../../ui/toast.js';
import { confirmDialog } from '../../ui/confirm.js';
import { todayISO } from '../check/record.js';
import {
  MAX_COLS,
  MAX_ROWS,
  canRotateColumns,
  cloneCells,
  createCells,
  gridFromCells,
  seatCells,
} from './grid.js';
import { rotateColumns, solve, validateAssignment } from './solve.js';
import {
  CARDS_PER_PAGE,
  printMetrics,
  rejectionMessage,
  renderPrintHtml,
  toPrintModel,
} from './print.js';

function activeRoster(state) {
  return state.rosters.find((roster) => roster.id === state.settings.activeRosterId)
    || state.rosters[0]
    || null;
}

export function latestAssignment(state, layoutId) {
  for (let i = state.assignments.length - 1; i >= 0; i -= 1) {
    if (state.assignments[i].layoutId === layoutId) return state.assignments[i];
  }
  return null;
}

function sameCells(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function defaultDraft(roster) {
  const rows = Math.min(MAX_ROWS, Math.max(1, Math.ceil((roster.members.length || 1) / 6)));
  return {
    name: `${roster.name} 布局`,
    rows,
    cols: 6,
    cells: createCells(rows, 6),
  };
}

function resetForRoster(ui, roster, state) {
  const seats = ui.seats;
  seats.loadedRosterId = roster.id;
  seats.layoutId = null;
  seats.loadedLayoutId = null;
  seats.draft = null;
  seats.lockedFrontIds = [];
  seats.conflictPairs = [];
  seats.selected = null;
  seats.drag = null;
  seats.locatedMemberId = null;
  seats.selectedUnseatedId = null;
  seats.membersOpen = null;
  seats.undo = [];
  seats.notice = null;
  seats.failure = null;
  seats.printError = '';
  seats.view = 'front';
  seats.theme = 'color';
  seats.orientation = 'portrait';
  const first = state.layouts
    .filter((layout) => layout.rosterId === roster.id)
    .sort((a, b) => a.createdAt - b.createdAt)[0];
  if (first) seats.layoutId = first.id;
}

function ensureSeatsState(ctx) {
  const state = ctx.store.getState();
  const roster = activeRoster(state);
  if (!roster) return null;
  const seats = ctx.ui.seats;

  if (seats.loadedRosterId !== roster.id) resetForRoster(ctx.ui, roster, state);

  if (seats.layoutId) {
    const saved = state.layouts.find((layout) => layout.id === seats.layoutId);
    if (!saved || saved.rosterId !== roster.id) {
      seats.layoutId = null;
      seats.loadedLayoutId = null;
    }
  }

  if (seats.layoutId && seats.loadedLayoutId !== seats.layoutId) {
    const layout = state.layouts.find((item) => item.id === seats.layoutId);
    seats.draft = {
      name: layout.name,
      rows: layout.rows,
      cols: layout.cols,
      cells: cloneCells(layout.cells),
    };
    const assignment = latestAssignment(state, layout.id);
    seats.lockedFrontIds = assignment ? [...assignment.constraints.lockedFrontIds] : [];
    seats.conflictPairs = assignment
      ? assignment.constraints.conflictPairs.map((pair) => [...pair])
      : [];
    seats.loadedLayoutId = layout.id;
    seats.undo = [];
    seats.selected = null;
    seats.locatedMemberId = null;
    seats.selectedUnseatedId = null;
    seats.membersOpen = null;
    seats.notice = null;
    seats.failure = null;
    seats.printError = '';
  }

  if (!seats.draft) {
    seats.draft = defaultDraft(roster);
    seats.loadedLayoutId = null;
  }
  return roster;
}

function savedLayout(state, ui) {
  return ui.seats.layoutId
    ? state.layouts.find((layout) => layout.id === ui.seats.layoutId) || null
    : null;
}

function draftGrid(ui) {
  return gridFromCells(ui.seats.draft.rows, ui.seats.draft.cols, ui.seats.draft.cells);
}

function layoutGrid(layout) {
  return gridFromCells(layout.rows, layout.cols, layout.cells);
}

export function isDirty(state, ui) {
  const layout = savedLayout(state, ui);
  const draft = ui.seats.draft;
  if (!layout) return true;
  return layout.name !== draft.name.trim()
    || layout.rows !== draft.rows
    || layout.cols !== draft.cols
    || !sameCells(layout.cells, draft.cells);
}

function frontSeatCount(grid) {
  return seatCells(grid).filter((cell) => cell.r < 2).length;
}

function memberName(roster, id) {
  return roster.members.find((member) => member.id === id)?.name || '已删除成员';
}

// 名册人数与已排座位数不一致时，返回还没入座的人数。
export function unseatedCount(members, assignment) {
  if (!assignment) return 0;
  const seated = new Set(Object.values(assignment.seats || {}).filter(Boolean));
  return members.filter((member) => !seated.has(member.id)).length;
}

function seatKeyOfMember(assignment, memberId) {
  for (const [key, id] of Object.entries(assignment.seats || {})) {
    if (id === memberId) return key;
  }
  return null;
}

// 排座页成员名单：未入座在上，已入座按座位号排序。
export function seatsMemberRows(roster, grid, assignment) {
  const unseated = [];
  const seated = [];
  for (const member of roster?.members || []) {
    const key = seatKeyOfMember(assignment, member.id);
    if (!key) {
      unseated.push({ member, seatNo: null });
    } else {
      seated.push({
        member,
        seatNo: grid?.numbers?.get(key) ?? null,
      });
    }
  }
  seated.sort((a, b) => (a.seatNo ?? 0) - (b.seatNo ?? 0));
  return { unseated, seated };
}

// 点空座落位只换这一格，不动其他已排好的同学；不合法时返回 null。
export function withMemberAtSeat(assignment, memberId, r, c, grid) {
  if (!assignment || !grid) return null;
  if (grid.cells[r]?.[c] !== 'seat') return null;
  const key = `${r}:${c}`;
  if (assignment.seats[key]) return null;
  if (seatKeyOfMember(assignment, memberId)) return null;
  return { ...assignment, seats: { ...assignment.seats, [key]: memberId } };
}

// 拖拽结束后的那次 click：只忽略正好落在落点座位、且紧随拖拽的那一次，
// 其它座位或过期后的点击照常处理，不会被这次拖拽吞掉。
export function shouldIgnoreSeatClick(guard, r, c, now = Date.now()) {
  if (!guard) return false;
  return guard.r === r && guard.c === c && now - guard.at <= 600;
}

function renderNoRoster() {
  return `
    <section class="seats-page">
      <header class="page__head">
        <div>
          <h1 class="page__title">先放一份名册进来</h1>
        </div>
        <div class="page__actions">
          <button class="btn btn--ghost" type="button" data-action="goto-roster">返回名册</button>
        </div>
      </header>
    </section>
  `;
}

function renderLayoutEditor(ui) {
  const draft = ui.seats.draft;
  const grid = draftGrid(ui);
  const aisleCols = new Set();
  for (let c = 0; c < draft.cols; c += 1) {
    if (draft.cells.every((row) => row[c] === 'aisle')) aisleCols.add(c);
  }
  const head = [
    '<span class="layout-cell layout-cell--corner" aria-hidden="true"></span>',
    ...Array.from({ length: draft.cols }, (_, c) => `
      <button class="layout-col${aisleCols.has(c) ? ' is-aisle' : ''}" type="button"
        data-action="toggle-aisle" data-c="${c}"
        title="把第 ${c + 1} 列设为走廊或座位">${c + 1}</button>
    `),
  ].join('');

  const rows = [];
  for (let r = 0; r < draft.rows; r += 1) {
    rows.push(`<span class="layout-cell layout-cell--row" aria-hidden="true">${r + 1}</span>`);
    for (let c = 0; c < draft.cols; c += 1) {
      const type = draft.cells[r][c];
      if (type === 'aisle') {
        rows.push('<span class="layout-cell layout-cell--aisle" title="走廊（整列）">走廊</span>');
      } else if (type === 'blocked') {
        rows.push(`<button class="layout-cell layout-cell--blocked" type="button"
          data-action="toggle-cell" data-r="${r}" data-c="${c}" title="点击改为座位">禁用</button>`);
      } else {
        const n = grid.numbers.get(`${r}:${c}`);
        rows.push(`<button class="layout-cell layout-cell--seat" type="button"
          data-action="toggle-cell" data-r="${r}" data-c="${c}" title="点击设为禁用座">${n}</button>`);
      }
    }
  }

  return `
    <div class="layout-editor" style="--layout-cols:${draft.cols}">
      ${head}
      ${rows.join('')}
    </div>
  `;
}

function renderLayoutPanel(ctx, roster, state, layouts) {
  const ui = ctx.ui;
  const draft = ui.seats.draft;
  const readOnly = ctx.store.isReadOnly();
  const dirty = isDirty(state, ui);
  const list = layouts.map((layout) => {
    const grid = layoutGrid(layout);
    const active = layout.id === ui.seats.layoutId;
    return `
      <li class="layout-list__row${active ? ' is-active' : ''}">
        <span class="layout-list__name">${escapeHtml(layout.name)}</span>
        <span class="muted">${layout.rows}×${layout.cols} · ${grid.seatCount} 座</span>
        <button class="btn btn--sm" type="button" data-action="switch-layout" data-id="${escapeHtml(layout.id)}"${active ? ' disabled' : ''}>${active ? '当前' : '切换'}</button>
      </li>
    `;
  }).join('');

  return `
    <section class="seats-panel" id="seats-layout-panel">
      <header class="seats-panel__head">
        <h2>行列布局</h2>
        <span class="muted">行 1–20 · 列 1–14</span>
      </header>
      <div class="seats-fields">
        <label class="seats-field seats-field--name">
          <span>布局名</span>
          <input class="input" data-role="layout-name" value="${escapeHtml(draft.name)}" autocomplete="off"${readOnly ? ' disabled' : ''}>
        </label>
        <label class="seats-field seats-field--num">
          <span>行</span>
          <input class="input" type="number" min="1" max="${MAX_ROWS}" data-role="layout-rows" value="${draft.rows}"${readOnly ? ' disabled' : ''}>
        </label>
        <label class="seats-field seats-field--num">
          <span>列</span>
          <input class="input" type="number" min="1" max="${MAX_COLS}" data-role="layout-cols" value="${draft.cols}"${readOnly ? ' disabled' : ''}>
        </label>
        <button class="btn btn--sm" type="button" data-action="apply-size"${readOnly ? ' disabled' : ''}>应用行列</button>
      </div>
      ${renderLayoutEditor(ui)}
      <ul class="seats-legend">
        <li><span class="seats-legend__swatch seats-legend__swatch--seat"></span>座位（编号格）</li>
        <li><span class="seats-legend__swatch seats-legend__swatch--blocked"></span>禁用</li>
        <li><span class="seats-legend__swatch seats-legend__swatch--aisle"></span>走廊（列头可点）</li>
      </ul>
      <div class="seats-panel__foot">
        <button class="btn btn--sm" type="button" data-action="save-layout"${readOnly ? ' disabled' : ''}>保存布局</button>
        <button class="btn btn--sm" type="button" data-action="new-layout"${readOnly ? ' disabled' : ''}>新建布局</button>
        <span class="muted">${dirty ? '有未保存的修改' : (ui.seats.layoutId ? '已保存' : '尚未保存')}</span>
      </div>
      <div class="layout-list-wrap">
        <h3>已保存布局</h3>
        ${list
          ? `<ul class="layout-list">${list}</ul>`
          : '<p class="muted seats-hint">还没有已保存的布局</p>'}
      </div>
    </section>
  `;
}

function renderConstraints(ctx, roster) {
  const ui = ctx.ui;
  const readOnly = ctx.store.isReadOnly();
  const locked = new Set(ui.seats.lockedFrontIds);
  const tagCount = roster.members.filter((member) => member.tags.includes('前排照顾')).length;
  const pairs = ui.seats.conflictPairs;

  return `
    <section class="seats-panel" id="seats-constraint-panel">
      <header class="seats-panel__head">
        <h2>约束</h2>
      </header>

      <div class="constraint-block" id="seats-locked-panel">
        <div class="constraint-head">
          <h3>锁定在前两排</h3>
          <span class="check-count" data-role="locked-count">${ui.seats.lockedFrontIds.length}</span>
        </div>
        <button class="btn btn--sm" type="button" data-action="add-front-tag"${tagCount && !readOnly ? '' : ' disabled'}>
          把标签为「前排照顾」的 ${tagCount} 人加入锁定名单
        </button>
        <div class="locked-list">
          ${roster.members.map((member) => `
            <label class="locked-item">
              <input type="checkbox" data-role="locked" data-id="${escapeHtml(member.id)}"${locked.has(member.id) ? ' checked' : ''}${readOnly ? ' disabled' : ''}>
              <span class="locked-item__name">${escapeHtml(member.name)}</span>
              <span class="muted">${escapeHtml(member.studentId || '无编号')}</span>
            </label>
          `).join('')}
        </div>
      </div>

      <div class="constraint-block" id="seats-pair-panel">
        <div class="constraint-head">
          <h3>互斥（左右、前后不相邻）</h3>
          <span class="check-count">${pairs.length}</span>
        </div>
        <div class="pair-builder">
          <select class="input" data-role="pair-a"${readOnly ? ' disabled' : ''}>
            ${roster.members.map((member) => `<option value="${escapeHtml(member.id)}">${escapeHtml(member.name)}</option>`).join('')}
          </select>
          <span class="pair-builder__arrow">↔</span>
          <select class="input" data-role="pair-b"${readOnly ? ' disabled' : ''}>
            ${roster.members.map((member, index) => `<option value="${escapeHtml(member.id)}"${index === 1 ? ' selected' : ''}>${escapeHtml(member.name)}</option>`).join('')}
          </select>
          <button class="btn btn--sm" type="button" data-action="add-pair"${readOnly ? ' disabled' : ''}>添加</button>
        </div>
        ${pairs.length
          ? `<ul class="pair-list">${pairs.map(([a, b], index) => `
              <li class="pair-list__row">
                <span>${escapeHtml(memberName(roster, a))} ↔ ${escapeHtml(memberName(roster, b))}</span>
                <button class="btn btn--sm btn--danger" type="button" data-action="remove-pair" data-index="${index}"${readOnly ? ' disabled' : ''}>移除</button>
              </li>
            `).join('')}</ul>`
          : '<p class="muted seats-hint">还没有互斥人员。</p>'}
      </div>
    </section>
  `;
}

function failureText(failure) {
  switch (failure.reason) {
    case 'no-seat':
      return `座位只有 ${failure.seatCount} 个，名册有 ${failure.memberCount} 人。请增加行数或列数，或减少禁用座位。`;
    case 'front-capacity':
      return `前两排只有 ${failure.frontCount} 个座位，需要前排照顾的有 ${failure.lockedCount} 人。请减少锁定人员，或增加行数。`;
    case 'conflict-unsat':
      return `尝试 ${failure.attempts} 次仍未找到满足全部互斥条件的分法（${failure.pairCount} 对互斥，${failure.seatCount} 个座位）。`;
    default:
      return '本次求解失败，未写出带冲突的座位，也没有放宽条件。';
  }
}

function renderFailure(failure) {
  if (!failure) return '';
  const actions = [];
  if (failure.reason === 'front-capacity') {
    actions.push('<button class="btn btn--sm" type="button" data-action="focus-locked">修改锁定人员</button>');
  }
  if (failure.reason === 'conflict-unsat') {
    actions.push('<button class="btn btn--sm" type="button" data-action="focus-pairs">减少互斥条件</button>');
  }
  if (failure.reason !== 'conflict-unsat') {
    actions.push('<button class="btn btn--sm" type="button" data-action="focus-layout">扩大布局</button>');
  } else {
    actions.push('<button class="btn btn--sm" type="button" data-action="focus-layout">扩大布局</button>');
  }
  return `
    <div class="seats-failure" role="alert">
      <p>${escapeHtml(failureText(failure))}</p>
      <div class="seats-failure__actions">${actions.join('')}</div>
    </div>
  `;
}

function renderNotice(ui) {
  if (!ui.seats.notice) return '';
  return `
    <div class="seats-notice">
      <span>${escapeHtml(ui.seats.notice.message)}</span>
      ${ui.seats.notice.undo
        ? '<button class="btn btn--sm" type="button" data-action="undo-seats">撤销轮换</button>'
        : ''}
    </div>
  `;
}

function seatColumnTemplate(grid) {
  return Array.from({ length: grid.cols }, (_, c) => (
    grid.cells.some((row) => row[c] === 'aisle') ? '14px' : 'minmax(40px, 1fr)'
  )).join(' ');
}

function renderSeatMap(ctx, roster, grid, assignment) {
  const ui = ctx.ui;
  const locked = new Set(assignment.constraints.lockedFrontIds);
  const selected = ui.seats.selected;
  const locatedId = ui.seats.locatedMemberId;
  const cells = [];
  for (let r = 0; r < grid.rows; r += 1) {
    for (let c = 0; c < grid.cols; c += 1) {
      const type = grid.cells[r][c];
      if (type === 'aisle') {
        cells.push('<div class="seat seat--aisle" aria-hidden="true"></div>');
        continue;
      }
      if (type === 'blocked') {
        cells.push('<div class="seat seat--blocked">禁用</div>');
        continue;
      }
      const memberId = assignment.seats[`${r}:${c}`] || null;
      const person = memberId ? roster.members.find((member) => member.id === memberId) : null;
      const isSelected = selected && selected.r === r && selected.c === c;
      const classes = ['seat', memberId ? 'seat--filled' : 'seat--empty'];
      if (isSelected) classes.push('is-selected');
      if (memberId && memberId === locatedId) classes.push('is-located');
      cells.push(`
        <button class="${classes.join(' ')}" type="button" data-action="seat-tap"
          data-r="${r}" data-c="${c}"${memberId ? ` data-member="${escapeHtml(memberId)}"` : ''}>
          <span class="seat__no">${grid.numbers.get(`${r}:${c}`)}</span>
          ${person
            ? `<span class="seat__name">${escapeHtml(person.name)}${locked.has(person.id) ? '*' : ''}</span>
               <span class="seat__gender g-${genderKey(person.gender)}">${GENDER_SYMBOL[genderKey(person.gender)]}</span>`
            : '<span class="seat__empty">空</span>'}
        </button>
      `);
    }
  }
  return `
    <div class="seats-scroll">
      <div class="seats-board">
        <div class="seats-podium">讲 台</div>
        <div class="seats-map" style="grid-template-columns:${seatColumnTemplate(grid)}">${cells.join('')}</div>
      </div>
    </div>
  `;
}

// 屏幕打印预览按容器宽度等比缩放；纸面 mm 与 @media print 不动。
export function fitSeatsPreview() {
  if (typeof document === 'undefined') return;
  const box = document.querySelector('.seats-preview');
  const inner = box?.querySelector('.seats-preview__inner');
  const sheet = inner?.querySelector('.sheet');
  if (!box || !inner || !sheet) return;
  inner.style.zoom = '1';
  const natural = sheet.getBoundingClientRect().width;
  const style = window.getComputedStyle(box);
  const available = box.clientWidth
    - parseFloat(style.paddingLeft || '0')
    - parseFloat(style.paddingRight || '0');
  if (!natural || available <= 0) return;
  const scale = Math.floor(Math.min(1, available / natural) * 1000) / 1000;
  inner.style.zoom = String(scale);
}

function seatsWide() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(min-width: 961px)').matches;
}

function renderMemberList(ctx, roster, grid, assignment) {
  const { unseated, seated } = seatsMemberRows(roster, grid, assignment);
  const selectedId = ctx.ui.seats.selectedUnseatedId;
  const locatedId = ctx.ui.seats.locatedMemberId;
  return `
    <aside class="seats-members" aria-label="成员名单">
      <header class="seats-members__head">
        <h3>成员名单</h3>
        <span class="muted">${unseated.length} 人未入座</span>
      </header>
      <section class="seats-members__group">
        <h4>未入座 · ${unseated.length}</h4>
        ${unseated.length
          ? `<ul class="seats-members__list">${unseated.map(({ member }) => `
              <li>
                <button class="seats-members__name${member.id === selectedId ? ' is-selected' : ''}" type="button"
                  data-action="select-unseated" data-id="${escapeHtml(member.id)}">${escapeHtml(member.name)}</button>
              </li>
            `).join('')}</ul>`
          : '<p class="seats-members__empty">全员已入座</p>'}
      </section>
      <section class="seats-members__group">
        <h4>已入座 · ${seated.length}</h4>
        ${seated.length
          ? `<ul class="seats-members__list">${seated.map(({ member, seatNo }) => `
              <li>
                <button class="seats-members__name${member.id === locatedId ? ' is-located' : ''}" type="button"
                  data-action="locate-member" data-id="${escapeHtml(member.id)}">
                  <span class="seats-members__check" aria-hidden="true">✓</span>
                  <span>${escapeHtml(member.name)}</span>
                  <span class="seats-members__seat-no">#${seatNo ?? '—'}</span>
                </button>
              </li>
            `).join('')}</ul>`
          : '<p class="seats-members__empty">还没有人入座</p>'}
      </section>
    </aside>
  `;
}

function renderResult(ctx, roster, state, layout, assignment) {
  const ui = ctx.ui;
  const readOnly = ctx.store.isReadOnly();
  const grid = layout ? layoutGrid(layout) : null;
  const rotate = grid ? canRotateColumns(grid) : { ok: false, reason: 'no-layout', message: '' };
  const validation = assignment && grid ? validateAssignment(assignment, grid) : null;
  const gap = assignment ? unseatedCount(roster.members, assignment) : 0;
  const membersOpen = Boolean(assignment) && (ui.seats.membersOpen ?? (gap > 0 && seatsWide()));
  const violationNames = validation?.violations
    .map(([a, b]) => `${memberName(roster, a)} ↔ ${memberName(roster, b)}`)
    .join('、');

  return `
    <section class="seats-result" id="seats-result-panel">
      <header class="seats-result__head">
        <div>
          <h2>座位表</h2>
        </div>
        <div class="page__actions">
          ${assignment
            ? `<button class="btn btn--sm btn--ghost" type="button" data-action="toggle-seats-members" aria-expanded="${membersOpen}">${membersOpen ? '收起名单' : '成员名单'}</button>`
            : ''}
          <button class="btn btn--sm" type="button" data-action="rotate-left"${rotate.ok && assignment && !readOnly ? '' : ' disabled'}>← 按列左移</button>
          <button class="btn btn--sm" type="button" data-action="rotate-right"${rotate.ok && assignment && !readOnly ? '' : ' disabled'}>按列右移 →</button>
          <button class="btn btn--sm" type="button" data-action="undo-seats"${ui.seats.undo.length && !readOnly ? '' : ' disabled'}>撤销</button>
          <button class="btn btn--sm${assignment ? '' : ' btn--primary'}" type="button" data-action="solve-seats"${readOnly ? ' disabled' : ''}>${assignment ? '重新排座' : '生成座位'}</button>
        </div>
      </header>
      ${renderFailure(ui.seats.failure)}
      ${renderNotice(ui)}
      ${assignment && gap > 0
        ? `<p class="seats-alert" role="alert">有 ${gap} 人未入座，重新排座后再打印</p>`
        : ''}
      ${assignment && !rotate.ok && rotate.reason === 'blocked-mismatch'
        ? `<p class="muted seats-hint">${escapeHtml(rotate.message)}</p>`
        : ''}
      ${assignment && grid
        ? `${membersOpen
             ? `<div class="seats-result__body">
                  ${renderMemberList(ctx, roster, grid, assignment)}
                  <div class="seats-result__map">${renderSeatMap(ctx, roster, grid, assignment)}</div>
                </div>`
             : renderSeatMap(ctx, roster, grid, assignment)}
           <p class="seats-validate${validation.ok ? '' : ' seats-validate--warn'}">${validation.ok
             ? `已排 ${Object.values(assignment.seats).filter(Boolean).length} 人 · 求解 ${assignment.solve.attempts} 轮 · 无互斥相邻。`
             : `有 ${validation.violations.length} 对互斥相邻：${escapeHtml(violationNames)}。座位已保存，不阻止。`}</p>
           <p class="seats-gender-legend" aria-label="性别图例">
             <span><span class="g-M">${GENDER_SYMBOL.M}</span> 男</span>
             <span><span class="g-F">${GENDER_SYMBOL.F}</span> 女</span>
             <span><span class="g-X">${GENDER_SYMBOL.X}</span> 未填</span>
           </p>`
        : ''}
    </section>
  `;
}

function printViewOf(ui) {
  return ['front', 'top', 'cards'].includes(ui.seats.view) ? ui.seats.view : 'front';
}

function buildModel(ctx, roster, layout, assignment) {
  const grid = layoutGrid(layout);
  return toPrintModel(
    printViewOf(ctx.ui),
    ctx.ui.seats.theme,
    assignment,
    roster,
    grid,
    { orientation: ctx.ui.seats.orientation, date: todayISO() },
  );
}

function renderPrintPanel(ctx, roster, layout, assignment) {
  const ui = ctx.ui;
  const view = printViewOf(ui);
  const theme = ui.seats.theme === 'mono' ? 'mono' : 'color';
  const orientation = ui.seats.orientation === 'landscape' ? 'landscape' : 'portrait';
  const model = layout && assignment ? buildModel(ctx, roster, layout, assignment) : null;
  let meta = '';
  let blocked = '';

  if (model && model.kind === 'seats') {
    const { metrics } = model;
    meta = `A4 ${orientation === 'landscape' ? '横版' : '纵向'} · 纸面 ${metrics.pageWmm}×${metrics.pageHmm}mm · 列宽 ${metrics.cellWmm}mm · 行高 ${metrics.rowHmm}mm · 字号 ${metrics.fontPt}pt`;
    if (!metrics.printable) blocked = rejectionMessage(model.rows.length, model.rows[0].length, metrics);
  } else if (model) {
    const last = model.pages[model.pages.length - 1];
    const blanks = last ? last.slots.filter((slot) => !slot).length : 0;
    meta = `${model.total} 张桌签 · ${model.pages.length} 页 · 每页 ${CARDS_PER_PAGE} 卡位（末页 ${blanks} 个空位）`;
  }

  return `
    <section class="seats-print" id="seats-print-panel">
      <header class="seats-print__head">
        <div>
          <h2>打印</h2>
        </div>
        <button class="btn btn--sm btn--primary" type="button" data-action="print-seats"${assignment ? '' : ' disabled'}>打印</button>
      </header>
      <div class="seats-print__toolbar">
        <div class="seats-toggle" role="group" aria-label="打印视图">
          <button class="seats-toggle__btn${view === 'front' ? ' is-active' : ''}" type="button" data-action="seats-view" data-view="front">学生正视图</button>
          <button class="seats-toggle__btn${view === 'top' ? ' is-active' : ''}" type="button" data-action="seats-view" data-view="top">讲台俯视图</button>
          <button class="seats-toggle__btn${view === 'cards' ? ' is-active' : ''}" type="button" data-action="seats-view" data-view="cards">桌签</button>
        </div>
        <div class="seats-toggle" role="group" aria-label="打印配色">
          <button class="seats-toggle__btn${theme === 'color' ? ' is-active' : ''}" type="button" data-action="seats-theme" data-theme="color">彩色</button>
          <button class="seats-toggle__btn${theme === 'mono' ? ' is-active' : ''}" type="button" data-action="seats-theme" data-theme="mono">黑白</button>
        </div>
        ${view !== 'cards'
          ? `<div class="seats-toggle" role="group" aria-label="纸张方向">
              <button class="seats-toggle__btn${orientation === 'portrait' ? ' is-active' : ''}" type="button" data-action="seats-orientation" data-orientation="portrait">纵向</button>
              <button class="seats-toggle__btn${orientation === 'landscape' ? ' is-active' : ''}" type="button" data-action="seats-orientation" data-orientation="landscape">横向</button>
            </div>`
          : ''}
      </div>
      ${meta ? `<p class="seats-print__meta">${escapeHtml(meta)}</p>` : ''}
      ${blocked ? `<p class="seats-failure" role="alert">${escapeHtml(blocked)}。横版可印。</p>` : ''}
      ${ui.seats.printError ? `<p class="seats-failure" role="alert">${escapeHtml(ui.seats.printError)}</p>` : ''}
      <div class="seats-preview">
        ${model ? `<div class="seats-preview__inner">${renderPrintHtml(model)}</div>` : ''}
      </div>
    </section>
  `;
}

function renderSeatsSummary(ctx, layout, state) {
  const ui = ctx.ui;
  const grid = layoutGrid(layout);
  const dirty = isDirty(state, ui);
  const open = dirty || Boolean(ui.seats.summaryOpen);
  return `
    <div class="seats-summary">
      <p class="seats-summary__text">布局 ${layout.rows}×${layout.cols} · ${grid.seatCount} 座 · ${dirty ? '有未保存的修改' : '已保存'} · 锁定 ${ui.seats.lockedFrontIds.length} 人 · 互斥 ${ui.seats.conflictPairs.length} 对</p>
      ${dirty ? '' : `<button class="btn btn--sm btn--ghost" type="button" data-action="toggle-seats-summary">${open ? '收起' : '改布局'}</button>`}
    </div>
  `;
}

export function renderSeatsPage(ctx) {
  const roster = ensureSeatsState(ctx);
  if (!roster) return renderNoRoster();
  const state = ctx.store.getState();
  const readOnly = ctx.store.isReadOnly();
  const layouts = state.layouts
    .filter((layout) => layout.rosterId === roster.id)
    .sort((a, b) => a.createdAt - b.createdAt);
  const layout = savedLayout(state, ctx.ui);
  const assignment = layout ? latestAssignment(state, layout.id) : null;
  const dirty = isDirty(state, ctx.ui);
  const showSetup = !assignment || dirty || Boolean(ctx.ui.seats.summaryOpen);

  return `
    <section class="seats-page">
      <header class="page__head">
        <div>
          <h1 class="page__title">排座与桌签</h1>
          <p class="page__lead">${roster.members.length} 人 · ${layouts.length} 个布局${assignment ? ' · 已生成座位' : ''}</p>
        </div>
        <div class="page__actions">
          <button class="btn btn--ghost" type="button" data-action="goto-roster">返回名册</button>
        </div>
      </header>
      ${assignment ? renderSeatsSummary(ctx, layout, state) : ''}
      ${showSetup ? `
        <div class="seats-setup">
          ${renderLayoutPanel(ctx, roster, state, layouts)}
          ${renderConstraints(ctx, roster)}
        </div>
      ` : ''}
      ${assignment
        ? `${renderResult(ctx, roster, state, layout, assignment)}
           ${renderPrintPanel(ctx, roster, layout, assignment)}`
        : `<div class="seats-actions">
             ${renderFailure(ctx.ui.seats.failure)}
             <button class="btn btn--primary" type="button" data-action="solve-seats"${readOnly ? ' disabled' : ''}>生成座位</button>
           </div>`}
    </section>
  `;
}

function pushUndo(ui, assignment) {
  ui.seats.undo.push({ seats: { ...assignment.seats } });
  if (ui.seats.undo.length > 20) ui.seats.undo.shift();
}

function replaceAssignment(state, assignment) {
  state.assignments = state.assignments.filter((item) => item.layoutId !== assignment.layoutId);
  state.assignments.push(assignment);
}

function persistLayout(ctx, roster, { announce = true } = {}) {
  const ui = ctx.ui;
  const state = ctx.store.getState();
  const draft = ui.seats.draft;
  const name = draft.name.trim() || `${roster.name} 布局`;
  const existing = ui.seats.layoutId
    ? state.layouts.find((layout) => layout.id === ui.seats.layoutId)
    : null;

  if (existing) {
    const geometryChanged = existing.rows !== draft.rows
      || existing.cols !== draft.cols
      || !sameCells(existing.cells, draft.cells);
    const changed = geometryChanged || existing.name !== name;
    if (!changed) return existing;
    const written = ctx.store.commitAndFlush((next) => {
      const target = next.layouts.find((layout) => layout.id === existing.id);
      if (!target) return;
      target.name = name;
      target.rows = draft.rows;
      target.cols = draft.cols;
      target.cells = cloneCells(draft.cells);
      if (geometryChanged) {
        next.assignments = next.assignments.filter((item) => item.layoutId !== target.id);
      }
    });
    if (!written.ok) {
      if (announce) toast('布局写入本机存储失败，修改仍在页面里', { danger: true });
      return null;
    }
    if (geometryChanged) {
      ui.seats.undo = [];
      ui.seats.notice = null;
      ui.seats.failure = null;
      ui.seats.selected = null;
      ui.seats.locatedMemberId = null;
      ui.seats.selectedUnseatedId = null;
    }
    ui.seats.draft.name = name;
    if (announce) toast(geometryChanged ? '布局已保存，旧座位已作废' : '布局已保存');
    return ctx.store.getState().layouts.find((layout) => layout.id === existing.id);
  }

  const layout = {
    id: createId(),
    rosterId: roster.id,
    name,
    rows: draft.rows,
    cols: draft.cols,
    cells: cloneCells(draft.cells),
    createdAt: Date.now(),
  };
  const written = ctx.store.commitAndFlush((next) => next.layouts.push(layout));
  if (!written.ok) {
    if (announce) toast('布局写入本机存储失败，未保存', { danger: true });
    return null;
  }
  ui.seats.layoutId = layout.id;
  ui.seats.loadedLayoutId = layout.id;
  ui.seats.draft.name = name;
  if (announce) toast('布局已保存');
  return layout;
}

function solveSeats(ctx) {
  const roster = ensureSeatsState(ctx);
  if (!roster) return;
  if (ctx.store.isReadOnly()) {
    toast('当前页为只读，请刷新后再操作', { danger: true });
    return;
  }
  const ui = ctx.ui;
  ui.seats.locatedMemberId = null;
  ui.seats.selectedUnseatedId = null;
  const layout = persistLayout(ctx, roster, { announce: false });
  if (!layout) {
    toast('布局保存失败，未开始排座', { danger: true });
    return;
  }
  const grid = layoutGrid(layout);
  const memberIds = roster.members.map((member) => member.id);
  // 每次点「重新排座」换一个种子：输入不变也能得到新结果；
  // 同一输入 + 同一种子仍可复现。
  ui.seats.solveSeed = (ui.seats.solveSeed || 0) + 1;
  const assignment = solve({
    grid,
    memberIds,
    lockedFrontIds: ui.seats.lockedFrontIds,
    conflictPairs: ui.seats.conflictPairs,
    layoutId: layout.id,
    seed: ui.seats.solveSeed,
  });

  if (assignment.solve.status === 'ok') {
    const written = ctx.store.commitAndFlush((state) => replaceAssignment(state, assignment));
    ui.seats.undo = [];
    ui.seats.selected = null;
    ui.seats.notice = null;
    ui.seats.failure = null;
    renderNow(ctx);
    if (!written.ok) {
      toast('排座结果写入本机存储失败，未保存', { danger: true });
      return;
    }
    toast(`已排 ${memberIds.length} 人 · ${assignment.solve.attempts} 轮`);
    return;
  }

  ui.seats.undo = [];
  ui.seats.selected = null;
  ui.seats.notice = null;
  ui.seats.failure = {
    reason: assignment.solve.reason,
    attempts: assignment.solve.attempts,
    seatCount: grid.seatCount,
    memberCount: memberIds.length,
    frontCount: frontSeatCount(grid),
    lockedCount: assignment.constraints.lockedFrontIds.length,
    pairCount: assignment.constraints.conflictPairs.length,
  };
  renderNow(ctx);
  toast('排座失败，未保存本次结果', { danger: true });
}

function renderNow(ctx) {
  if (typeof ctx.render === 'function') ctx.render();
}

function scrollToLocated() {
  if (typeof document === 'undefined') return;
  const el = document.querySelector('.seat.is-located');
  el?.scrollIntoView?.({ behavior: 'smooth', block: 'center', inline: 'center' });
}

function locateMember(ctx, memberId) {
  if (!ensureSeatsState(ctx)) return;
  ctx.ui.seats.locatedMemberId = memberId;
  ctx.ui.seats.selectedUnseatedId = null;
  renderNow(ctx);
  scrollToLocated();
}

function selectUnseated(ctx, memberId) {
  if (!ensureSeatsState(ctx)) return;
  const ui = ctx.ui;
  ui.seats.selectedUnseatedId = ui.seats.selectedUnseatedId === memberId ? null : memberId;
  ui.seats.locatedMemberId = null;
  renderNow(ctx);
}

function toggleMemberList(ctx) {
  const roster = ensureSeatsState(ctx);
  if (!roster) return;
  const state = ctx.store.getState();
  const layout = savedLayout(state, ctx.ui);
  const assignment = layout ? latestAssignment(state, layout.id) : null;
  if (!assignment) return;
  const gap = unseatedCount(roster.members, assignment);
  const open = ctx.ui.seats.membersOpen ?? (gap > 0 && seatsWide());
  ctx.ui.seats.membersOpen = !open;
  renderNow(ctx);
}

function fillEmptySeat(ctx, memberId, r, c) {
  const roster = ensureSeatsState(ctx);
  if (!roster) return;
  if (ctx.store.isReadOnly()) {
    toast('当前页为只读，请刷新后再操作', { danger: true });
    return;
  }
  const ui = ctx.ui;
  const state = ctx.store.getState();
  const layout = savedLayout(state, ui);
  const assignment = layout ? latestAssignment(state, layout.id) : null;
  const member = roster.members.find((item) => item.id === memberId);
  if (!layout || !assignment || !member) return;
  const grid = layoutGrid(layout);
  const next = withMemberAtSeat(assignment, memberId, r, c, grid);
  if (!next) {
    ui.seats.selectedUnseatedId = null;
    renderNow(ctx);
    return;
  }

  pushUndo(ui, assignment);
  const written = ctx.store.commitAndFlush((draft) => replaceAssignment(draft, next));
  if (!written.ok) {
    ui.seats.undo.pop();
    if (written.reason === 'readonly') replaceAssignment(ctx.store.getState(), assignment);
    ui.seats.selectedUnseatedId = null;
    ui.seats.notice = { message: '刚才那次落座未保存，已回到保存前的座位', undo: false };
    renderNow(ctx);
    toast('刚才那次落座未保存，已回到保存前的座位', { danger: true });
    return;
  }
  const seatNo = grid.numbers.get(`${r}:${c}`);
  ui.seats.selectedUnseatedId = null;
  ui.seats.locatedMemberId = memberId;
  ui.seats.selected = null;
  ui.seats.notice = null;
  renderNow(ctx);
  scrollToLocated();
  toast(`已把「${member.name}」放到 #${seatNo}`);
}

function swapSeats(ctx, from, to) {
  const roster = ensureSeatsState(ctx);
  if (!roster) return;
  if (ctx.store.isReadOnly()) {
    toast('当前页为只读，请刷新后再操作', { danger: true });
    return;
  }
  ctx.ui.seats.locatedMemberId = null;
  ctx.ui.seats.selectedUnseatedId = null;
  if (from.r === to.r && from.c === to.c) return;
  const state = ctx.store.getState();
  const layout = savedLayout(state, ctx.ui);
  const assignment = layout ? latestAssignment(state, layout.id) : null;
  if (!layout || !assignment) return;
  const grid = layoutGrid(layout);
  if (grid.cells[from.r]?.[from.c] !== 'seat' || grid.cells[to.r]?.[to.c] !== 'seat') {
    toast('只能和座位格交换', { danger: true });
    return;
  }

  const before = validateAssignment(assignment, grid);
  const beforeKeys = new Set(before.violations.map(([a, b]) => `${a}|${b}`));
  const seats = { ...assignment.seats };
  const keyFrom = `${from.r}:${from.c}`;
  const keyTo = `${to.r}:${to.c}`;
  const fromId = seats[keyFrom] || null;
  const toId = seats[keyTo] || null;
  if (!fromId && !toId) return;

  pushUndo(ctx.ui, assignment);
  seats[keyFrom] = toId;
  seats[keyTo] = fromId;
  const next = { ...assignment, seats };
  const written = ctx.store.commitAndFlush((draft) => replaceAssignment(draft, next));
  if (!written.ok) {
    // 写盘失败：撤销栈与内存都退回换座前，界面与磁盘保持一致。
    ctx.ui.seats.undo.pop();
    // 普通失败时 store 已按 lastGoodRaw 回滚；只剩只读分支仍留在内存，需要手动退回。
    if (written.reason === 'readonly') replaceAssignment(ctx.store.getState(), assignment);
    ctx.ui.seats.selected = null;
    ctx.ui.seats.notice = { message: '刚才那次换座未保存，已回到保存前的座位', undo: false };
    renderNow(ctx);
    toast('刚才那次换座未保存，已回到保存前的座位', { danger: true });
    return;
  }

  const after = validateAssignment(next, grid);
  const fresh = after.violations.filter(([a, b]) => !beforeKeys.has(`${a}|${b}`));
  const samePair = after.violations.find(([a, b]) => (
    (a === fromId && b === toId) || (a === toId && b === fromId)
  ));
  ctx.ui.seats.selected = null;
  ctx.ui.seats.notice = fresh.length
    ? {
      message: samePair
        ? `${memberName(roster, fromId)} ↔ ${memberName(roster, toId)} 现在是相邻的`
        : `交换后有 ${fresh.length} 对互斥人员变为相邻`,
      undo: false,
    }
    : null;
  renderNow(ctx);
}

function rotateSeats(ctx, dir) {
  const roster = ensureSeatsState(ctx);
  if (!roster) return;
  if (ctx.store.isReadOnly()) {
    toast('当前页为只读，请刷新后再操作', { danger: true });
    return;
  }
  ctx.ui.seats.locatedMemberId = null;
  ctx.ui.seats.selectedUnseatedId = null;
  const state = ctx.store.getState();
  const layout = savedLayout(state, ctx.ui);
  const assignment = layout ? latestAssignment(state, layout.id) : null;
  if (!layout || !assignment) return;
  const grid = layoutGrid(layout);
  const check = canRotateColumns(grid);
  if (!check.ok) {
    toast(check.message, { danger: true });
    return;
  }

  const before = validateAssignment(assignment, grid);
  const beforeKeys = new Set(before.violations.map(([a, b]) => `${a}|${b}`));
  const next = rotateColumns(assignment, grid, dir);
  pushUndo(ctx.ui, assignment);
  const written = ctx.store.commitAndFlush((draft) => replaceAssignment(draft, next));
  if (!written.ok) {
    // 写盘失败：撤销栈与内存都退回轮换前，界面与磁盘保持一致。
    ctx.ui.seats.undo.pop();
    // 普通失败时 store 已按 lastGoodRaw 回滚；只剩只读分支仍留在内存，需要手动退回。
    if (written.reason === 'readonly') replaceAssignment(ctx.store.getState(), assignment);
    ctx.ui.seats.selected = null;
    ctx.ui.seats.notice = { message: '刚才那次轮换未保存，已回到保存前的座位', undo: false };
    renderNow(ctx);
    toast('刚才那次轮换未保存，已回到保存前的座位', { danger: true });
    return;
  }

  const after = validateAssignment(next, grid);
  const fresh = after.violations.filter(([a, b]) => !beforeKeys.has(`${a}|${b}`));
  ctx.ui.seats.selected = null;
  ctx.ui.seats.notice = fresh.length
    ? { message: `轮换后有 ${fresh.length} 对互斥人员变为相邻`, undo: true }
    : null;
  renderNow(ctx);
}

function undoSeats(ctx) {
  const ui = ctx.ui;
  const state = ctx.store.getState();
  const layout = savedLayout(state, ui);
  const assignment = layout ? latestAssignment(state, layout.id) : null;
  const entry = ui.seats.undo.pop();
  if (!entry || !assignment) return;
  if (ctx.store.isReadOnly()) {
    toast('当前页为只读，请刷新后再操作', { danger: true });
    return;
  }
  const next = { ...assignment, seats: { ...entry.seats } };
  const written = ctx.store.commitAndFlush((draft) => replaceAssignment(draft, next));
  ui.seats.selected = null;
  ui.seats.locatedMemberId = null;
  ui.seats.selectedUnseatedId = null;
  ui.seats.notice = null;
  renderNow(ctx);
  toast(written.ok ? '已撤销' : '撤销结果写入失败，座位未改变', { danger: !written.ok });
}

function applySize(ctx) {
  const ui = ctx.ui;
  const rowsInput = document.querySelector('[data-role="layout-rows"]');
  const colsInput = document.querySelector('[data-role="layout-cols"]');
  if (!rowsInput || !colsInput) return;
  const rows = Math.min(MAX_ROWS, Math.max(1, Number(rowsInput.value) || ui.seats.draft.rows));
  const cols = Math.min(MAX_COLS, Math.max(1, Number(colsInput.value) || ui.seats.draft.cols));
  const draft = ui.seats.draft;
  const oldAisle = new Set();
  for (let c = 0; c < draft.cols; c += 1) {
    if (draft.cells.every((row) => row[c] === 'aisle')) oldAisle.add(c);
  }
  const cells = createCells(rows, cols);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if (oldAisle.has(c)) cells[r][c] = 'aisle';
      else if (r < draft.rows && c < draft.cols) cells[r][c] = draft.cells[r][c];
    }
  }
  ui.seats.draft = { ...draft, rows, cols, cells };
  ui.seats.selected = null;
  ui.seats.locatedMemberId = null;
  ui.seats.selectedUnseatedId = null;
  ui.seats.notice = null;
  renderNow(ctx);
}

function toggleCell(ctx, r, c) {
  const cells = ctx.ui.seats.draft.cells;
  if (!cells[r] || cells[r][c] === undefined || cells[r][c] === 'aisle') return;
  cells[r][c] = cells[r][c] === 'seat' ? 'blocked' : 'seat';
  ctx.ui.seats.selected = null;
  ctx.ui.seats.locatedMemberId = null;
  ctx.ui.seats.selectedUnseatedId = null;
  renderNow(ctx);
}

function toggleAisle(ctx, col) {
  const draft = ctx.ui.seats.draft;
  if (col < 0 || col >= draft.cols) return;
  const isAisle = draft.cells.every((row) => row[col] === 'aisle');
  for (let r = 0; r < draft.rows; r += 1) {
    draft.cells[r][col] = isAisle ? 'seat' : 'aisle';
  }
  ctx.ui.seats.selected = null;
  ctx.ui.seats.locatedMemberId = null;
  ctx.ui.seats.selectedUnseatedId = null;
  renderNow(ctx);
}

async function confirmDiscardDraft(ctx) {
  if (!isDirty(ctx.store.getState(), ctx.ui)) return true;
  return (await confirmDialog({
    title: '放弃未保存的布局修改？',
    message: '当前布局还有未保存的修改，切换或新建会丢掉这些修改。',
    confirmText: '放弃修改',
    cancelText: '取消',
    danger: true,
  })) === true;
}

async function switchLayout(ctx, layoutId) {
  if (!(await confirmDiscardDraft(ctx))) return;
  const ui = ctx.ui;
  ui.seats.layoutId = layoutId;
  ui.seats.loadedLayoutId = null;
  ui.seats.drag = null;
  ui.seats.locatedMemberId = null;
  ui.seats.selectedUnseatedId = null;
  ui.seats.membersOpen = null;
  ensureSeatsState(ctx);
  renderNow(ctx);
}

async function newLayout(ctx, roster) {
  if (!(await confirmDiscardDraft(ctx))) return;
  const ui = ctx.ui;
  const count = ctx.store.getState().layouts.filter((layout) => layout.rosterId === roster.id).length;
  ui.seats.layoutId = null;
  ui.seats.loadedLayoutId = null;
  ui.seats.draft = defaultDraft(roster);
  ui.seats.draft.name = count ? `${roster.name} 布局 ${count + 1}` : `${roster.name} 布局`;
  ui.seats.lockedFrontIds = [];
  ui.seats.conflictPairs = [];
  ui.seats.selected = null;
  ui.seats.drag = null;
  ui.seats.locatedMemberId = null;
  ui.seats.selectedUnseatedId = null;
  ui.seats.membersOpen = null;
  ui.seats.undo = [];
  ui.seats.notice = null;
  ui.seats.failure = null;
  ui.seats.printError = '';
  renderNow(ctx);
  toast('已新建空白布局，保存后可切回旧布局');
}

function updateLockedCount() {
  const el = document.querySelector('[data-role="locked-count"]');
  if (el) el.textContent = String(document.querySelectorAll('[data-role="locked"]:checked').length);
}

function addFrontTag(ctx, roster) {
  const tagged = roster.members
    .filter((member) => member.tags.includes('前排照顾'))
    .map((member) => member.id);
  if (!tagged.length) return;
  const set = new Set(ctx.ui.seats.lockedFrontIds);
  for (const id of tagged) set.add(id);
  ctx.ui.seats.lockedFrontIds = [...set];
  renderNow(ctx);
  toast(`已加入 ${tagged.length} 人`);
}

function addPair(ctx) {
  const a = document.querySelector('[data-role="pair-a"]')?.value;
  const b = document.querySelector('[data-role="pair-b"]')?.value;
  if (!a || !b || a === b) {
    toast('请选择两位不同的成员', { danger: true });
    return;
  }
  const pairs = ctx.ui.seats.conflictPairs;
  if (pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) {
    toast('这对组合已在互斥名单里');
    return;
  }
  pairs.push([a, b]);
  renderNow(ctx);
}

function focusPanel(id) {
  const el = document.getElementById(id);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function doPrint(ctx) {
  const roster = ensureSeatsState(ctx);
  if (!roster) return;
  const ui = ctx.ui;
  const state = ctx.store.getState();
  const layout = savedLayout(state, ui);
  const assignment = layout ? latestAssignment(state, layout.id) : null;
  if (!layout || !assignment) {
    toast('先生成座位再打印', { danger: true });
    return;
  }
  const model = buildModel(ctx, roster, layout, assignment);
  if (model.kind === 'seats' && !model.metrics.printable) {
    const message = rejectionMessage(model.rows.length, model.rows[0].length, model.metrics);
    ui.seats.printError = `${message}。横版可印。`;
    renderNow(ctx);
    toast('纵向放不下，未打印；可改用横版', { danger: true });
    return;
  }
  ui.seats.printError = '';

  const root = document.getElementById('print-root');
  if (!root) return;
  const orientation = model.kind === 'cards' ? 'portrait' : model.orientation;
  root.className = `print-root${model.theme === 'mono' ? ' is-mono' : ''}`;
  root.innerHTML = `<style>@page{size:A4 ${orientation};margin:12mm}</style>${renderPrintHtml(model)}`;
  const previousTitle = document.title;
  document.title = model.title;
  const cleanup = () => {
    root.innerHTML = '';
    root.className = '';
    document.title = previousTitle;
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
}

export async function handleSeatsAction(action, dataset, ctx) {
  if (typeof window !== 'undefined' && window.location.hash !== '#/seats') return false;
  const roster = ensureSeatsState(ctx);
  if (!roster) return false;

  switch (action) {
    case 'toggle-cell':
      toggleCell(ctx, Number(dataset.r), Number(dataset.c));
      return true;
    case 'toggle-aisle':
      toggleAisle(ctx, Number(dataset.c));
      return true;
    case 'apply-size':
      applySize(ctx);
      return true;
    case 'save-layout':
      persistLayout(ctx, roster);
      renderNow(ctx);
      return true;
    case 'switch-layout':
      await switchLayout(ctx, dataset.id);
      return true;
    case 'new-layout':
      await newLayout(ctx, roster);
      return true;
    case 'add-front-tag':
      addFrontTag(ctx, roster);
      return true;
    case 'add-pair':
      addPair(ctx);
      return true;
    case 'remove-pair':
      ctx.ui.seats.conflictPairs.splice(Number(dataset.index), 1);
      renderNow(ctx);
      return true;
    case 'solve-seats':
      solveSeats(ctx);
      return true;
    case 'toggle-seats-summary':
      ctx.ui.seats.summaryOpen = !ctx.ui.seats.summaryOpen;
      renderNow(ctx);
      return true;
    case 'rotate-left':
      rotateSeats(ctx, 'left');
      return true;
    case 'rotate-right':
      rotateSeats(ctx, 'right');
      return true;
    case 'undo-seats':
      undoSeats(ctx);
      return true;
    case 'seat-tap':
      handleSeatTap(ctx, Number(dataset.r), Number(dataset.c), dataset.member);
      return true;
    case 'toggle-seats-members':
      toggleMemberList(ctx);
      return true;
    case 'locate-member':
      locateMember(ctx, dataset.id);
      return true;
    case 'select-unseated':
      selectUnseated(ctx, dataset.id);
      return true;
    case 'seats-view':
      ctx.ui.seats.view = ['front', 'top', 'cards'].includes(dataset.view) ? dataset.view : 'front';
      ctx.ui.seats.printError = '';
      renderNow(ctx);
      return true;
    case 'seats-theme':
      ctx.ui.seats.theme = dataset.theme === 'mono' ? 'mono' : 'color';
      renderNow(ctx);
      return true;
    case 'seats-orientation':
      ctx.ui.seats.orientation = dataset.orientation === 'landscape' ? 'landscape' : 'portrait';
      ctx.ui.seats.printError = '';
      renderNow(ctx);
      return true;
    case 'print-seats':
      doPrint(ctx);
      return true;
    case 'focus-layout':
      focusPanel('seats-layout-panel');
      return true;
    case 'focus-locked':
      focusPanel('seats-locked-panel');
      return true;
    case 'focus-pairs':
      focusPanel('seats-pair-panel');
      return true;
    default:
      return false;
  }
}

function handleSeatTap(ctx, r, c, memberId) {
  const guard = ctx.ui.seats.clickGuard;
  if (guard) {
    ctx.ui.seats.clickGuard = null;
    if (shouldIgnoreSeatClick(guard, r, c)) return;
  }
  const state = ctx.store.getState();
  const layout = savedLayout(state, ctx.ui);
  const assignment = layout ? latestAssignment(state, layout.id) : null;
  if (!layout || !assignment) return;
  const grid = layoutGrid(layout);
  if (grid.cells[r]?.[c] !== 'seat') return;

  if (ctx.ui.seats.selectedUnseatedId) {
    if (memberId) {
      ctx.ui.seats.selectedUnseatedId = null;
      renderNow(ctx);
      return;
    }
    fillEmptySeat(ctx, ctx.ui.seats.selectedUnseatedId, r, c);
    return;
  }

  const selected = ctx.ui.seats.selected;
  if (!selected) {
    if (!memberId) {
      toast('空座位不能作为起点；先点一位学生', { danger: true });
      return;
    }
    ctx.ui.seats.selected = { r, c };
    renderNow(ctx);
    return;
  }
  if (selected.r === r && selected.c === c) {
    ctx.ui.seats.selected = null;
    renderNow(ctx);
    return;
  }
  const from = selected;
  ctx.ui.seats.selected = null;
  swapSeats(ctx, from, { r, c });
}

export function handleSeatsChange(event, ctx) {
  const locked = event.target.closest?.('[data-role="locked"]');
  if (locked) {
    const id = locked.dataset.id;
    const set = new Set(ctx.ui.seats.lockedFrontIds);
    if (locked.checked) set.add(id);
    else set.delete(id);
    ctx.ui.seats.lockedFrontIds = [...set];
    updateLockedCount();
    return true;
  }
  const name = event.target.closest?.('[data-role="layout-name"]');
  if (name) {
    ctx.ui.seats.draft.name = name.value;
    return true;
  }
  return false;
}

function cellAtPoint(x, y) {
  const el = document.elementFromPoint(x, y)?.closest?.('.seat[data-r]');
  if (!el) return null;
  return { r: Number(el.dataset.r), c: Number(el.dataset.c), member: el.dataset.member || '' };
}

function clearDropHighlight() {
  document.querySelectorAll('.seat.is-drop-target').forEach((el) => el.classList.remove('is-drop-target'));
}

// 触控只走点选两步交换，不启动拖拽，避免座位图横向滚动时误换座。
export function shouldStartSeatDrag(pointerType) {
  return pointerType !== 'touch';
}

export function handleSeatsPointerDown(event, ctx) {
  // 新的按下代表新的意图：先清掉上一次拖拽留下的 click 守卫，避免吞掉真实点击。
  ctx.ui.seats.clickGuard = null;
  if (!shouldStartSeatDrag(event.pointerType)) return false;
  const seat = event.target.closest?.('.seat[data-action="seat-tap"][data-member]');
  if (!seat) return false;
  try {
    seat.setPointerCapture?.(event.pointerId);
  } catch (error) {
    // Safari 在合成事件上可能拒绝捕获，拖拽仍可靠 document 上的 pointermove/up。
  }
  ctx.ui.seats.drag = {
    from: { r: Number(seat.dataset.r), c: Number(seat.dataset.c) },
    moved: false,
    startX: event.clientX,
    startY: event.clientY,
    pointerId: event.pointerId,
  };
  return true;
}

export function handleSeatsPointerMove(event, ctx) {
  const drag = ctx.ui.seats.drag;
  if (!drag) return false;
  if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 6) {
    drag.moved = true;
  }
  if (!drag.moved) return false;
  clearDropHighlight();
  const target = cellAtPoint(event.clientX, event.clientY);
  if (target && !(target.r === drag.from.r && target.c === drag.from.c)) {
    const el = document.querySelector(`.seat[data-r="${target.r}"][data-c="${target.c}"]`);
    if (el) el.classList.add('is-drop-target');
  }
  return true;
}

export function handleSeatsPointerUp(event, ctx) {
  const drag = ctx.ui.seats.drag;
  if (!drag) return false;
  ctx.ui.seats.drag = null;
  clearDropHighlight();
  if (!drag.moved) return false;
  const target = cellAtPoint(event.clientX, event.clientY);
  if (!target) return true;
  if (target.r === drag.from.r && target.c === drag.from.c) return true;
  // 拖拽已换座、页面已重绘；给落点座位设短时守卫，挡住紧随其后的那次 click。
  ctx.ui.seats.clickGuard = { r: target.r, c: target.c, at: Date.now() };
  swapSeats(ctx, drag.from, { r: target.r, c: target.c });
  return true;
}

export function handleSeatsPointerCancel(ctx) {
  ctx.ui.seats.drag = null;
  clearDropHighlight();
}
