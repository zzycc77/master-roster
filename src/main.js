// 启动、路由、全局交互。已有页面：名册工作台与收齐核对。

import { BUILD, SCHEMA_VERSION, createRoster } from './schema.js';
import { KEY_WS, LIMIT_SOFT, readMeta } from './storage.js';
import { createStore, recoveryNotice } from './store.js';
import {
  cascadeSummary,
  exportBackup,
  importBackupFile,
  openMemberEditor,
  openPasteImport,
  renderDrawer,
  renderMemberTable,
} from './modules/roster/view.js';
import {
  handleCheckAction,
  handleCheckDrop,
  handleCheckFiles,
  handleCheckInput,
  renderCheckPage,
} from './modules/check/view.js';
import {
  fitSeatsPreview,
  handleSeatsAction,
  handleSeatsChange,
  handleSeatsPointerCancel,
  handleSeatsPointerDown,
  handleSeatsPointerMove,
  handleSeatsPointerUp,
  latestAssignment,
  renderSeatsPage,
} from './modules/seats/view.js';
import { purgeMemberRefs } from './modules/seats/solve.js';
import { currentPool, handleDrawAction, renderDrawPage } from './modules/draw/view.js';
import {
  PRESET_KEYS,
  applyTheme,
  normalizeHex,
  readThemePref,
  resolveTheme,
  saveThemePref,
} from './theme.js';
import { confirmDialog, openModal, promptDialog } from './ui/confirm.js';
import { escapeHtml } from './ui/html.js';
import { demoMembers, demoHealFailureText, fillEmptyDemoRoster, healEmptyDemoRoster } from './modules/roster/demo.js';
import { ROUTE_CHECK, ROUTE_DRAW, ROUTE_ROSTER, ROUTE_SEATS, onRouteChange } from './ui/router.js';
import { toast } from './ui/toast.js';
import { DEMO_ROSTER } from '../demo/sample-roster.js';
import { markTourSeen, tourBodyHtml } from './ui/tour.js';

const store = createStore();
const ui = {
  drawer: false,
  check: { mode: 'text', text: '', draft: null, stale: false, lastFileCount: 0, expanded: false },
  seats: {
    loadedRosterId: null,
    layoutId: null,
    loadedLayoutId: null,
    draft: null,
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
  draw: {
    loadedRosterId: null,
    section: 'pick',
    count: 5,
    noRepeat: true,
    picked: [],
    by: 'count',
    value: 6,
    gender: true,
    tags: [],
    result: null,
  },
  theme: readThemePref(),
  themeOpen: false,
};

// 主题只换主色三件套，必须在第一次渲染前落到 :root 上。
applyTheme(resolveTheme(ui.theme));

function activeRoster(state) {
  return state.rosters.find((roster) => roster.id === state.settings.activeRosterId)
    || state.rosters[0]
    || null;
}

function cascadeDelete(state, rosterIds) {
  const ids = new Set(rosterIds);
  state.rosters = state.rosters.filter((roster) => !ids.has(roster.id));
  state.checks = state.checks.filter((record) => !ids.has(record.rosterId));
  const layoutIds = new Set(
    state.layouts.filter((layout) => ids.has(layout.rosterId)).map((layout) => layout.id),
  );
  state.layouts = state.layouts.filter((layout) => !ids.has(layout.rosterId));
  state.assignments = state.assignments.filter((item) => !layoutIds.has(item.layoutId));

  if (state.settings.activeRosterId && ids.has(state.settings.activeRosterId)) {
    state.settings.activeRosterId = state.rosters[0]?.id || null;
  }
  state.settings.recentRosterIds = state.settings.recentRosterIds.filter((id) => !ids.has(id));
  if (state.settings.draw && ids.has(state.settings.draw.rosterId)) state.settings.draw = null;
}

function selectRoster(id) {
  store.commit((state) => {
    if (!state.rosters.some((roster) => roster.id === id)) return;
    state.settings.activeRosterId = id;
    state.settings.recentRosterIds = [
      id,
      ...state.settings.recentRosterIds.filter((item) => item !== id),
    ].slice(0, 3);
  });
}

function loadDemo() {
  const existing = store.getState().rosters.find((roster) => roster.origin === 'demo');
  if (existing?.members?.length) {
    selectRoster(existing.id);
    toast('演示样例已存在，已切换过去');
    return;
  }
  if (existing) {
    const written = fillEmptyDemoRoster(store, existing.id, { activate: true });
    toast(written.ok ? '样例名册为空，已补种 45 人' : '写入本机存储失败，样例未保存', { danger: !written.ok });
    return;
  }
  const roster = createRoster({ name: DEMO_ROSTER.name, origin: 'demo' });
  roster.members = demoMembers();
  const written = store.commitAndFlush((state) => {
    state.rosters.push(roster);
    state.settings.activeRosterId = roster.id;
    state.settings.recentRosterIds = [roster.id];
  });
  if (!written.ok) {
    toast('写入本机存储失败，样例未保存', { danger: true });
    return;
  }
  toast('已载入 45 人样例名册');
}

async function createRosterFlow() {
  const name = await promptDialog({
    title: '新建名册',
    label: '名册名称',
    placeholder: '如 高一（3）班、3 号楼、周末活动',
    confirmText: '创建',
    validate: (value) => (value ? '' : '名册名称不能为空'),
  });
  if (!name) return;

  const roster = createRoster({ name });
  const written = store.commitAndFlush((state) => {
    state.rosters.push(roster);
    state.settings.activeRosterId = roster.id;
    state.settings.recentRosterIds = [roster.id];
  });
  if (!written.ok) {
    toast('写入本机存储失败，名册未创建', { danger: true });
    return;
  }
  ui.drawer = false;
  render();
  toast('名册已创建');
}

async function renameRosterFlow(rosterId) {
  const roster = store.getState().rosters.find((item) => item.id === rosterId);
  if (!roster) return;
  const name = await promptDialog({
    title: '名册改名',
    label: '名册名称',
    value: roster.name,
    confirmText: '保存',
    validate: (value) => (value ? '' : '名册名称不能为空'),
  });
  if (!name || name === roster.name) return;

  const written = store.commitAndFlush((state) => {
    const target = state.rosters.find((item) => item.id === rosterId);
    if (!target) return;
    target.name = name;
    target.updatedAt = Date.now();
  });
  if (!written.ok) {
    toast('写入本机存储失败，改名未保存', { danger: true });
    return;
  }
  toast('名册已改名');
}

async function deleteRosterFlow(rosterId) {
  const state = store.getState();
  const roster = state.rosters.find((item) => item.id === rosterId);
  if (!roster) return;
  const summary = cascadeSummary(state, [rosterId]);
  const parts = [`删除「${roster.name}」（${roster.members.length} 人）`];
  if (summary.checks > 0) parts.push(`并删除 ${summary.checks} 条核对记录`);
  const ok = await confirmDialog({
    title: '删除名册',
    message: `${parts.join('，')}。此操作不可撤销。`,
    confirmText: '删除',
    danger: true,
  });
  if (!ok) return;

  const written = store.commitAndFlush((next) => cascadeDelete(next, [rosterId]));
  if (!written.ok) {
    toast('写入本机存储失败，名册未删除', { danger: true });
    return;
  }
  const remaining = store.getState().rosters;
  if (!remaining.length) ui.drawer = true;
  render();
  toast('名册已删除');
}

async function clearDemoFlow() {
  const state = store.getState();
  const demoRosters = state.rosters.filter((roster) => roster.origin === 'demo');
  if (!demoRosters.length) return;
  const ids = demoRosters.map((roster) => roster.id);
  const summary = cascadeSummary(state, ids);
  const memberCount = demoRosters.reduce((sum, roster) => sum + roster.members.length, 0);
  const modified = demoRosters.some((roster) => roster.members.length !== DEMO_ROSTER.members.length);
  const extra = modified ? '其中样例名册已被修改，清除会一并删除你添加的内容。' : '';
  const parts = [`将删除 ${demoRosters.length} 个样例名册（共 ${memberCount} 人）`];
  if (summary.checks > 0) parts.push(`并删除 ${summary.checks} 条相关核对记录`);
  const ok = await confirmDialog({
    title: '清除演示样例',
    message: `${parts.join('，')}。${extra}用户名册及其数据会保留。`,
    confirmText: '清除',
    danger: true,
  });
  if (!ok) return;

  const written = store.commitAndFlush((next) => cascadeDelete(next, ids));
  if (!written.ok) {
    toast('写入本机存储失败，样例未清除', { danger: true });
    return;
  }
  toast('演示样例已清除');
}

async function deleteMemberFlow(rosterId, memberId) {
  const roster = store.getState().rosters.find((item) => item.id === rosterId);
  const member = roster?.members.find((item) => item.id === memberId);
  if (!roster || !member) return;
  const ok = await confirmDialog({
    title: '删除成员',
    message: `从「${roster.name}」删除「${member.name}」。`,
    confirmText: '删除',
    danger: true,
  });
  if (!ok) return;

  const written = store.commitAndFlush((state) => {
    const target = state.rosters.find((item) => item.id === rosterId);
    if (!target) return;
    target.members = target.members.filter((item) => item.id !== memberId);
    target.updatedAt = Date.now();
    const layoutIds = state.layouts
      .filter((layout) => layout.rosterId === rosterId)
      .map((layout) => layout.id);
    purgeMemberRefs(state.assignments, layoutIds, memberId);
    // 抽人池与本轮结果同样不能留下已删除成员。
    if (state.settings.draw && state.settings.draw.rosterId === rosterId) {
      state.settings.draw.remaining = state.settings.draw.remaining.filter((id) => id !== memberId);
    }
  });
  if (!written.ok) {
    toast('写入本机存储失败，成员未删除', { danger: true });
    return;
  }
  // 排座页的草稿约束同样不能留下已删除成员。
  ui.seats.lockedFrontIds = ui.seats.lockedFrontIds.filter((item) => item !== memberId);
  ui.seats.conflictPairs = ui.seats.conflictPairs.filter((pair) => !pair.includes(memberId));
  ui.draw.picked = ui.draw.picked.filter((item) => item !== memberId);
  if (ui.draw.result && ui.draw.result.rosterId === rosterId) ui.draw.result = null;
  toast('成员已删除');
}

// §2.5 ⑤：恢复提示必须常驻界面，不能只弹一次 toast。
function renderRecoveryBanner() {
  const recovery = store.getRecovery();
  if (!recovery) return '';
  return `
    <div class="statusbar statusbar--warn">
      <span>${escapeHtml(recoveryNotice(recovery, store.isReadOnly()))}</span>
    </div>
  `;
}

function renderStatus(state, meta) {
  const recovered = renderRecoveryBanner();
  if (recovered) return recovered;

  const failure = store.getWriteFailure();
  if (failure) {
    const head = failure.reason === 'soft' || failure.reason === 'total'
      ? '本机存储空间不足，改动未保存。'
      : '存储写入失败，改动未保存。';
    return `
      <div class="statusbar statusbar--warn">
        <span>${head}请先导出备份，再删除不需要的名册。</span>
      </div>
    `;
  }

  if (store.isReadOnly()) {
    return `
      <div class="statusbar statusbar--warn">
        <span>另一个窗口已更新数据，当前页转为只读。</span>
        <button class="btn btn--sm" type="button" data-action="reload-page">刷新以继续</button>
      </div>
    `;
  }

  const length = Number(meta?.length || 0);
  const percent = (length / LIMIT_SOFT) * 100;
  if (percent >= 90) {
    return `
      <div class="statusbar statusbar--warn">
        <span>本机存储已用 ${percent.toFixed(1)}%。请先导出备份，再删除不需要的名册。</span>
      </div>
    `;
  }
  return '';
}

function emptyState() {
  return `
    <section class="empty">
      <p class="empty__eyebrow">名册事务台</p>
      <h1 class="empty__title">先把名册放进来</h1>
      <p class="empty__text">姓名和编号只保存在这台设备的浏览器里。</p>
      <div class="empty__actions">
        <button class="btn btn--primary btn--lg" type="button" data-action="load-demo">载入演示样例</button>
        <button class="btn btn--lg" type="button" data-action="create-roster">新建名册</button>
      </div>
    </section>
  `;
}

function seatsEntryState(state, roster) {
  const layouts = state.layouts.filter((layout) => layout.rosterId === roster.id);
  if (!layouts.length) return '还没有布局';
  return layouts.some((layout) => latestAssignment(state, layout.id))
    ? '已生成座位'
    : `${layouts.length} 个布局，尚未生成`;
}

function checkEntryState(state, roster) {
  const count = state.checks.filter((record) => record.rosterId === roster.id).length;
  return count ? `${count} 条记录` : '还没有核对记录';
}

function renderWorkbench(state, roster) {
  const readOnly = store.isReadOnly();
  return `
    <section class="page">
      <header class="page__head page__head--actions">
        <div class="page__actions">
          <button class="btn btn--primary" type="button" data-action="paste-import"${readOnly ? ' disabled' : ''}>粘贴导入</button>
          <button class="btn" type="button" data-action="add-member"${readOnly ? ' disabled' : ''}>添加成员</button>
        </div>
      </header>
      <div class="table-wrap">${renderMemberTable(roster, readOnly)}</div>
    </section>
  `;
}

// 左栏顶部只负责打开名册抽屉，不再兼作回工作台的入口。
function renderTopbar(roster) {
  return `
    <button class="roster-switch" type="button" data-action="open-drawer">
      <span class="roster-switch__label">当前名册</span>
      <span class="roster-switch__name">${roster ? escapeHtml(roster.name) : '打开名册管理'}</span>
      ${roster ? `<span class="roster-switch__meta">${roster.members.length} 人</span>` : ''}
      <span class="roster-switch__switch">切换 ▾</span>
    </button>
  `;
}

function renderNav(state, roster) {
  const hash = window.location.hash;
  const items = [
    { route: ROUTE_ROSTER, action: 'goto-roster', label: '名册' },
    {
      route: ROUTE_SEATS,
      action: 'goto-seats',
      label: '排座与桌签',
      sub: roster ? seatsEntryState(state, roster) : '',
    },
    {
      route: ROUTE_CHECK,
      action: 'goto-check',
      label: '收齐核对',
      sub: roster ? checkEntryState(state, roster) : '',
    },
    {
      route: ROUTE_DRAW,
      action: 'goto-draw',
      label: '抽人分组',
      sub: roster ? `${currentPool(state, roster).length} 人可抽` : '',
    },
  ];
  return `
    <nav class="app-nav__items" aria-label="功能导航">
      ${items.map((item) => `
        <button class="app-nav__item${hash === item.route ? ' is-active' : ''}" type="button"
          data-action="${item.action}"${hash === item.route ? ' aria-current="page"' : ''}>
          <span class="app-nav__title">${item.label}</span>
          ${item.sub ? `<span class="app-nav__state">${escapeHtml(item.sub)}</span>` : ''}
        </button>
      `).join('')}
    </nav>
  `;
}

const checkCtx = { store, ui, render };
const seatsCtx = { store, ui, render };
const drawCtx = { store, ui, render };

function render() {
  const state = store.getState();
  const meta = readMeta();
  const roster = activeRoster(state);
  const onCheck = window.location.hash === ROUTE_CHECK;
  const onSeats = window.location.hash === ROUTE_SEATS;
  const onDraw = window.location.hash === ROUTE_DRAW;

  let content = emptyState();
  if (onCheck) content = renderCheckPage(checkCtx);
  else if (onSeats) content = renderSeatsPage(seatsCtx);
  else if (onDraw) content = renderDrawPage(drawCtx);
  else if (roster) content = renderWorkbench(state, roster);

  const app = document.getElementById('app');
  app.innerHTML = `
    <div class="app${ui.drawer ? ' is-drawer-open' : ''}">
      <aside class="app-nav">
        ${renderTopbar(roster)}
        ${renderNav(state, roster)}
      </aside>
      <div class="app-body">
        ${renderStatus(state, meta)}
        <main class="main">${content}</main>
      </div>
      ${ui.drawer
        ? `<div class="drawer-backdrop" data-action="close-drawer"></div>
           <aside class="drawer" aria-label="名册管理">${renderDrawer(state, meta, store.isReadOnly(), { pref: ui.theme, open: ui.themeOpen })}</aside>`
        : ''}
    </div>
  `;
  fitSeatsPreview();
}

const READ_ONLY_ACTIONS = new Set([
  'open-drawer',
  'close-drawer',
  'reload-page',
  'export-backup',
  'goto-check',
  'goto-seats',
  'goto-draw',
  'goto-roster',
  'draw-mode',
  'draw-by',
  'draw-tag',
  'copy-groups',
  'run-check',
  'clear-check-text',
  'load-demo-check',
  'check-mode',
  'copy-reminder',
  'resolve-ambiguous',
  'weak-to-unknown',
  'mark-done',
  'mark-undo',
  'view-record',
  'switch-layout',
  'seat-tap',
  'toggle-seats-members',
  'locate-member',
  'select-unseated',
  'seats-view',
  'seats-theme',
  'seats-orientation',
  'print-seats',
  'focus-layout',
  'focus-locked',
  'focus-pairs',
  'theme-preset',
  'theme-custom-open',
  'open-tour',
]);

async function handleAction(action, id, element) {
  if (store.isReadOnly() && !READ_ONLY_ACTIONS.has(action)) {
    toast('当前页为只读，请刷新后再操作', { danger: true });
    return;
  }
  if (action === 'goto-check') {
    window.location.hash = ROUTE_CHECK;
    return;
  }
  if (action === 'goto-seats') {
    window.location.hash = ROUTE_SEATS;
    return;
  }
  if (action === 'goto-draw') {
    window.location.hash = ROUTE_DRAW;
    return;
  }
  if (action === 'goto-roster') {
    window.location.hash = ROUTE_ROSTER;
    return;
  }
  if (await handleDrawAction(action, element?.dataset || {}, drawCtx)) return;
  if (await handleSeatsAction(action, element?.dataset || {}, seatsCtx)) return;
  if (await handleCheckAction(action, element?.dataset || {}, checkCtx)) return;

  const roster = activeRoster(store.getState());
  switch (action) {
    case 'open-drawer':
      ui.drawer = true;
      render();
      break;
    case 'close-drawer':
      ui.drawer = false;
      render();
      break;
    case 'theme-preset': {
      const preset = element?.dataset?.preset;
      if (!PRESET_KEYS.includes(preset)) break;
      ui.theme = { preset, customHex: null };
      saveThemePref(ui.theme);
      applyTheme(resolveTheme(ui.theme));
      render();
      break;
    }
    case 'theme-custom-open':
      ui.themeOpen = !ui.themeOpen;
      render();
      break;
    case 'reload-page':
      window.location.reload();
      break;
    case 'load-demo':
      loadDemo();
      break;
    case 'create-roster':
      await createRosterFlow();
      break;
    case 'select-roster':
      selectRoster(id);
      break;
    case 'rename-roster':
      await renameRosterFlow(id);
      break;
    case 'delete-roster':
      await deleteRosterFlow(id);
      break;
    case 'clear-demo':
      await clearDemoFlow();
      break;
    case 'add-member':
      if (roster) openMemberEditor(store, roster.id);
      break;
    case 'edit-member':
      if (roster) openMemberEditor(store, roster.id, id);
      break;
    case 'delete-member':
      if (roster) await deleteMemberFlow(roster.id, id);
      break;
    case 'paste-import':
      if (roster) openPasteImport(store, roster.id);
      break;
    case 'export-backup':
      exportBackup(store.getState());
      break;
    case 'open-tour':
      openTour();
      break;
    default:
      break;
  }
}

document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  handleAction(target.dataset.action, target.dataset.id, target);
});

document.addEventListener('input', (event) => {
  handleCheckInput(event, ui);
});

document.addEventListener('change', (event) => {
  const themeInput = event.target.closest?.('[data-role="theme-custom"]');
  if (themeInput) {
    const hex = normalizeHex(themeInput.value);
    if (!hex) return;
    ui.theme = { preset: 'custom', customHex: hex };
    saveThemePref(ui.theme);
    applyTheme(resolveTheme(ui.theme));
    ui.themeOpen = true;
    render();
    return;
  }
  if (handleSeatsChange(event, seatsCtx)) return;
  const input = event.target.closest('[data-role="check-files"], [data-role="check-folder"]');
  if (input) {
    handleCheckFiles(input, checkCtx);
    return;
  }
  const backup = event.target.closest('[data-role="backup-file"]');
  if (!backup || !backup.files || !backup.files.length) return;
  const file = backup.files[0];
  importBackupFile(store, file).finally(() => {
    backup.value = '';
  });
});

document.addEventListener('pointerdown', (event) => {
  handleSeatsPointerDown(event, seatsCtx);
});

document.addEventListener('pointermove', (event) => {
  handleSeatsPointerMove(event, seatsCtx);
});

document.addEventListener('pointerup', (event) => {
  handleSeatsPointerUp(event, seatsCtx);
});

document.addEventListener('pointercancel', () => {
  handleSeatsPointerCancel(seatsCtx);
});

document.addEventListener('dragover', (event) => {
  if (event.target.closest?.('[data-dropzone]')) event.preventDefault();
});

document.addEventListener('drop', (event) => {
  handleCheckDrop(event, checkCtx).catch((error) => {
    console.error(error);
    toast('拖入的文件读取失败，请改用「选择文件」', { danger: true });
  });
});

store.subscribe(() => {
  render();
});

function normalizeRoute() {
  const hash = window.location.hash;
  if (hash === ROUTE_ROSTER || hash === ROUTE_CHECK || hash === ROUTE_SEATS || hash === ROUTE_DRAW) return;
  // 未知页面一律回到名册。
  window.history.replaceState(null, '', ROUTE_ROSTER);
}

onRouteChange(() => {
  normalizeRoute();
  // 不刷新直接进核对页时也要自愈；只补人数，不抢占当前名册。
  if (window.location.hash === ROUTE_CHECK) healActiveDemoRoster();
  render();
});

window.addEventListener('storage', (event) => {
  if (event.key === KEY_WS && event.newValue !== null && !store.isReadOnly()) {
    store.setReadOnly(true);
    toast('另一个窗口已更新数据，当前页转为只读', { danger: true });
  }
});

window.addEventListener('resize', () => fitSeatsPreview());

window.addEventListener('pagehide', () => store.flush());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') store.flush();
});

function openTour() {
  // 打开即记下，关闭方式（按钮、遮罩、Esc）都不再自动出现。
  markTourSeen(window.localStorage);
  openModal({
    title: '使用说明',
    body: tourBodyHtml(),
    actions: [{ label: '知道了', primary: true }],
  });
}

// 使用说明只在抽屉里按需打开；启动不再自动弹窗。

// 启动自愈：旧版本留下的 0 成员样例名册先补种，避免核对页按空名册把整段接龙判成未识别。
function healActiveDemoRoster() {
  const roster = activeRoster(store.getState());
  if (!roster || roster.origin !== 'demo' || roster.members?.length) return;
  const healed = healEmptyDemoRoster(store, roster);
  if (!healed.ok) toast(demoHealFailureText(healed.reason), { danger: true });
}

const emptyDemo = store.getState().rosters.find((roster) => roster.origin === 'demo' && !roster.members?.length);
if (emptyDemo) fillEmptyDemoRoster(store, emptyDemo.id);

console.info(`[名册事务台] build ${BUILD} · schema v${SCHEMA_VERSION}`);

normalizeRoute();
render();
