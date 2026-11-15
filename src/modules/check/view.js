// 收齐核对页：宽版三栏（未完成 / 已完成 / 未识别），待确认条、催交复制、
// 指认归入、记住别名、存为 CheckRecord 与历史复盘。

import { buildMatcher } from './match.js';
import { cleanFileName } from './filenames.js';
import {
  addManualCompletion,
  aliasConflict,
  createCheckRecord,
  memberCheckHistory,
  missingMembers,
  removeCompletion,
  rosterSnapshotChanged,
  todayISO,
} from './record.js';
import { aliasList } from '../../schema.js';
import { escapeHtml } from '../../ui/html.js';
import { confirmDialog, openModal } from '../../ui/confirm.js';
import { toast } from '../../ui/toast.js';
import { DEMO_CHECK_TEXT } from '../../../demo/sample-roster.js';
import { healEmptyDemoRoster, demoHealFailureText, ensureDemoRosterForCheck } from '../roster/demo.js';

const VIA_LABEL = { name: '姓名', alias: '别名', studentId: '编号', manual: '指认' };

function activeRoster(state) {
  return state.rosters.find((roster) => roster.id === state.settings.activeRosterId)
    || state.rosters[0]
    || null;
}

function memberName(members, memberId) {
  return members.find((member) => member.id === memberId)?.name || '已删除成员';
}

function draftFromResult(result, roster) {
  return {
    source: result.source,
    rosterId: roster.id,
    completed: result.completed.map((entry) => ({ ...entry })),
    ambiguous: result.ambiguous.map((item) => ({
      key: item.key,
      candidateMemberIds: [...item.candidateMemberIds],
      evidence: [...item.evidence],
    })),
    unrecognized: result.unrecognized.map((item) => ({ ordinal: item.ordinal, text: item.text })),
    rosterMemberIds: roster.members.map((member) => member.id),
  };
}

function todayLabel() {
  return todayISO();
}

function renderNoRoster() {
  return `
    <section class="check-page">
      <header class="page__head">
        <div>
          <h1 class="page__title">先放一份名册进来</h1>
        </div>
        <div class="page__actions">
          <button class="btn btn--ghost" type="button" data-action="goto-roster">返回名册</button>
        </div>
      </header>
      <section class="empty">
        <p class="empty__text">姓名和编号只保存在这台设备的浏览器里。</p>
        <div class="empty__actions">
          <button class="btn btn--primary btn--lg" type="button" data-action="load-demo">载入演示样例</button>
          <button class="btn btn--lg" type="button" data-action="create-roster">新建名册</button>
        </div>
      </section>
    </section>
  `;
}

function renderHeader(roster, checks, readOnly) {
  return `
    <header class="page__head check-head">
      <div>
        <h1 class="page__title">收齐核对</h1>
        <p class="page__lead">${roster.members.length} 人 · ${checks.length} 条核对记录</p>
      </div>
      <div class="page__actions">
        <button class="btn btn--ghost" type="button" data-action="goto-roster">返回名册</button>
        <button class="btn" type="button" data-action="load-demo-check"${readOnly ? ' disabled' : ''}>载入演示接龙（样例）</button>
      </div>
    </header>
  `;
}

function renderModes(mode) {
  return `
    <div class="check-modes" role="group" aria-label="核对方式">
      <button type="button" class="check-mode${mode === 'text' ? ' is-active' : ''}" data-action="check-mode" data-mode="text" aria-pressed="${mode === 'text'}">文本核对</button>
      <button type="button" class="check-mode${mode === 'files' ? ' is-active' : ''}" data-action="check-mode" data-mode="files" aria-pressed="${mode === 'files'}">文件核对</button>
    </div>
  `;
}

function renderTextInput(ui, hasDraft, readOnly) {
  const text = ui.check.text || '';
  if (hasDraft && !ui.check.expanded) {
    return `
      <section class="check-input check-input--collapsed">
        <div class="check-input__bar">
          <span class="check-input__summary">接龙文本 · ${text.length} 字</span>
          <div class="page__actions">
            <button class="btn btn--sm" type="button" data-action="check-expand">展开</button>
            <button class="btn btn--sm" type="button" data-action="run-check"${readOnly ? ' disabled' : ''}>重新核对</button>
            <button class="btn btn--sm btn--ghost" type="button" data-action="clear-check-text"${readOnly ? ' disabled' : ''}>清空</button>
          </div>
        </div>
      </section>
    `;
  }
  return `
    <section class="check-input">
      <div class="check-input__head">
        <h2>粘贴接龙文本</h2>
        <span class="muted" data-role="check-count">${text.length} 字</span>
      </div>
      <textarea class="check-textarea" data-role="check-text" rows="8" placeholder="粘贴群接龙或多行签到，如：1. 张三已阅">${escapeHtml(text)}</textarea>
      <div class="check-input__foot">
        <div class="page__actions">
          ${hasDraft ? '<button class="btn btn--sm" type="button" data-action="check-expand">收起</button>' : ''}
          <button class="btn btn--ghost" type="button" data-action="clear-check-text"${readOnly ? ' disabled' : ''}>清空</button>
          <button class="btn${hasDraft ? '' : ' btn--primary'}" type="button" data-action="run-check"${readOnly ? ' disabled' : ''}>${hasDraft ? '重新核对' : '核对'}</button>
        </div>
      </div>
    </section>
  `;
}

function renderFileInput(ui, hasDraft, readOnly) {
  const supportsDrop = typeof DataTransferItem !== 'undefined'
    && typeof DataTransferItem.prototype?.webkitGetAsEntry === 'function';
  const lastCount = ui.check.lastFileCount || 0;

  if (hasDraft && !ui.check.expanded) {
    return `
      <section class="check-input check-input--collapsed">
        <div class="check-input__bar">
          <span class="check-input__summary">已比对 ${lastCount} 个文件名</span>
          <div class="page__actions">
            <button class="btn btn--sm" type="button" data-action="check-expand">展开</button>
            <button class="btn btn--sm btn--ghost" type="button" data-action="clear-check-text"${readOnly ? ' disabled' : ''}>清空</button>
          </div>
        </div>
      </section>
    `;
  }

  return `
    <section class="check-drop${supportsDrop ? '' : ' check-drop--no-drag'}" data-dropzone>
      ${supportsDrop
        ? '<p class="check-drop__title">把文件夹或文件拖到这里，只比对文件名</p>'
        : '<p class="check-drop__title">手机上请先选中文件再核对</p>'}
      <div class="page__actions">
        <label class="btn${hasDraft ? '' : ' btn--primary'} btn--file${readOnly ? ' is-disabled' : ''}">
          选择文件
          <input type="file" multiple data-role="check-files"${readOnly ? ' disabled' : ''} hidden>
        </label>
        <label class="btn btn--file${readOnly ? ' is-disabled' : ''}">
          选择文件夹
          <input type="file" webkitdirectory data-role="check-folder"${readOnly ? ' disabled' : ''} hidden>
        </label>
        ${hasDraft ? '<button class="btn btn--sm" type="button" data-action="check-expand">收起</button>' : ''}
      </div>
    </section>
  `;
}

function renderSummary(draft, missing, readOnly) {
  const weakCount = draft.completed.filter((entry) => entry.weak).length;
  return `
    <section class="check-summary">
      <div class="check-summary__counts">
        <span class="check-summary__item"><strong>已完成 ${draft.completed.length}</strong></span>
        <span class="check-summary__item">待确认 ${draft.ambiguous.length}</span>
        <span class="check-summary__item">未识别 ${draft.unrecognized.length}</span>
        <span class="check-summary__item">未完成 ${missing.length}</span>
        ${weakCount ? `<span class="check-summary__item check-summary__item--warn">疑似 ${weakCount}</span>` : ''}
        <span class="check-summary__source">${draft.source === 'files' ? '来源：文件名' : '来源：文本'}</span>
      </div>
      <button class="btn btn--primary" type="button" data-action="save-check"${readOnly ? ' disabled' : ''}>存为记录</button>
    </section>
  `;
}

function renderPending(draft, members, readOnly) {
  return `
    <section class="check-pending">
      <header class="check-col__head">
        <h2>待确认</h2>
        <span class="check-count">${draft.ambiguous.length}</span>
      </header>
      <ul class="check-list">
        ${draft.ambiguous.map((item) => `
          <li class="check-pending__item">
            <div class="check-pending__top">
              <span class="check-pending__key">${escapeHtml(item.key)}</span>
              <span class="muted">${item.candidateMemberIds.length} 位候选</span>
            </div>
            <p class="check-item__evidence">${item.evidence.map((text) => `「${escapeHtml(text)}」`).join(' ')}</p>
            <div class="check-pending__candidates">
              ${item.candidateMemberIds.map((memberId) => {
                const person = members.find((entry) => entry.id === memberId);
                const meta = person?.studentId || (person ? '无编号' : '已删除');
                return `<button class="btn btn--sm" type="button" data-action="resolve-ambiguous" data-key="${escapeHtml(item.key)}" data-member="${escapeHtml(memberId)}"${readOnly ? ' disabled' : ''}>${escapeHtml(person?.name || '已删除成员')} · ${escapeHtml(meta)}</button>`;
              }).join('')}
            </div>
          </li>
        `).join('')}
      </ul>
    </section>
  `;
}

function renderTodo(missing, draft, readOnly) {
  const empty = !missing.length;
  return `
    <section class="check-col check-col--todo">
      <header class="check-col__head">
        <h2>未完成</h2>
        <span class="check-count check-count--lg">${missing.length}</span>
        <button class="btn btn--sm" type="button" data-action="copy-reminder"${empty && !draft ? ' disabled' : ''}>复制催交</button>
      </header>
      ${empty
        ? '<p class="check-col__empty">全员已交。</p>'
        : `<ul class="check-list check-list--todo">${missing.map((member) => `
            <li class="check-list__row">
              <span class="check-list__name">${escapeHtml(member.name)}</span>
              <span class="check-list__meta">${escapeHtml(member.studentId || '无编号')}</span>
              ${readOnly ? '' : `<button class="btn btn--ghost btn--sm" type="button" data-action="mark-done" data-member="${escapeHtml(member.id)}">标记已交</button>`}
            </li>
          `).join('')}</ul>`}
    </section>
  `;
}

function renderDone(draft, members, readOnly) {
  const order = new Map(members.map((member, index) => [member.id, index]));
  const entries = [...draft.completed].sort((a, b) => (
    (order.get(a.memberId) ?? 999) - (order.get(b.memberId) ?? 999)
  ));
  return `
    <section class="check-col check-col--done">
      <header class="check-col__head">
        <h2>已完成</h2>
        <span class="check-count">${entries.length}</span>
      </header>
      ${entries.length
        ? `<ul class="check-list">${entries.map((entry) => `
            <li class="check-item">
              <div class="check-item__top">
                <span class="check-item__name">${escapeHtml(memberName(members, entry.memberId))}</span>
                <span class="check-chip">${VIA_LABEL[entry.via] || '姓名'}</span>
                ${entry.occurrenceCount > 1 ? `<span class="check-chip check-chip--count">×${entry.occurrenceCount}</span>` : ''}
                ${entry.weak ? '<span class="check-chip check-chip--weak">疑似</span>' : ''}
              </div>
              <p class="check-item__evidence">${escapeHtml(entry.evidence)}</p>
              ${readOnly
                ? ''
                : `<div class="check-item__tools">
                    <button class="btn btn--ghost btn--sm" type="button" data-action="mark-undo" data-member="${escapeHtml(entry.memberId)}">改为未完成</button>
                    ${entry.weak
                      ? `<button class="btn btn--ghost btn--sm" type="button" data-action="weak-to-unknown" data-member="${escapeHtml(entry.memberId)}">改为未识别</button>`
                      : ''}
                  </div>`}
            </li>
          `).join('')}</ul>`
        : '<p class="check-col__empty">还没有匹配到的人。</p>'}
    </section>
  `;
}

function renderUnknown(draft, readOnly) {
  return `
    <section class="check-col check-col--unknown">
      <header class="check-col__head">
        <h2>未识别</h2>
        <span class="check-count">${draft.unrecognized.length}</span>
      </header>
      ${draft.unrecognized.length
        ? `<ul class="check-list">${draft.unrecognized.map((item, index) => `
            <li class="check-item">
              <div class="check-item__top">
                <span class="check-item__text">${escapeHtml(item.text)}</span>
                <button class="btn btn--sm" type="button" data-action="assign-unknown" data-index="${index}"${readOnly ? ' disabled' : ''}>指认</button>
              </div>
            </li>
          `).join('')}</ul>`
        : '<p class="check-col__empty">没有对不上号的内容。</p>'}
    </section>
  `;
}

function renderResults(draft, roster, readOnly) {
  const missing = missingMembers(draft, roster);
  const changed = rosterSnapshotChanged(draft, roster);
  return `
    ${changed ? '<p class="check-alert" role="alert">名册已变化，请重新核对</p>' : ''}
    ${renderSummary(draft, missing, readOnly)}
    <div class="check-results">
      ${renderTodo(missing, draft, readOnly)}
      ${draft.ambiguous.length ? renderPending(draft, roster.members, readOnly) : ''}
      ${renderDone(draft, roster.members, readOnly)}
      ${renderUnknown(draft, readOnly)}
    </div>
  `;
}

function renderEmptyResults() {
  return `
    <div class="check-results check-results--empty">
      <section class="check-col check-col--todo">
        <header class="check-col__head">
          <h2>未完成</h2>
          <span class="check-count check-count--lg">0</span>
        </header>
        <p class="check-col__empty">尚未核对</p>
      </section>
      <section class="check-col check-col--done">
        <header class="check-col__head">
          <h2>已完成</h2>
          <span class="check-count">0</span>
        </header>
        <p class="check-col__empty">还没有结果</p>
      </section>
      <section class="check-col check-col--unknown">
        <header class="check-col__head">
          <h2>未识别</h2>
          <span class="check-count">0</span>
        </header>
        <p class="check-col__empty">还没有内容</p>
      </section>
    </div>
  `;
}

function renderHistory(records, roster) {
  return `
    <section class="check-history">
      <div class="check-history__head">
        <h2>核对记录</h2>
        <span class="muted">${records.length} 条</span>
      </div>
      ${records.length
        ? `<ul class="check-history__list">${records.map((record) => {
          const missing = missingMembers(record, roster).length;
          return `
            <li class="check-history__row">
              <div class="check-history__main">
                <span class="check-history__title">${escapeHtml(record.title)}</span>
                <span class="check-history__meta">${escapeHtml(record.date)} · 已完成 ${record.entries.length} · 未完成 ${missing} · ${record.source === 'files' ? '文件名' : '文本'}</span>
              </div>
              <div class="check-history__actions">
                <button class="btn btn--sm" type="button" data-action="view-record" data-id="${escapeHtml(record.id)}">查看</button>
                <button class="btn btn--sm btn--ghost" type="button" data-action="delete-record" data-id="${escapeHtml(record.id)}">删除</button>
              </div>
            </li>
          `;
        }).join('')}</ul>`
        : '<p class="muted check-history__empty">还没有记录</p>'}
    </section>
  `;
}

// 按人汇总跨记录：只显示参与过核对的人，行内文字 + 三个数字，不做仪表盘。
function renderMemberHistory(records, roster) {
  const rows = roster.members
    .map((member) => ({ member, stats: memberCheckHistory(records, member.id) }))
    .filter((row) => row.stats.participated > 0);
  const legacy = records.filter((record) => !Array.isArray(record.rosterMemberIds)).length;
  return `
    <section class="check-history check-history--members">
      <div class="check-history__head">
        <h2>按人缺交</h2>
        <span class="muted">${rows.length} 人有记录</span>
      </div>
      ${rows.length
        ? `<ul class="check-member-history">${rows.map(({ member, stats }) => `
            <li class="check-member-history__row">
              <span class="check-member-history__name">${escapeHtml(member.name)}</span>
              <span class="check-member-history__meta">参与 ${stats.participated} 次 · 缺 ${stats.missing} 次 · 最近缺交 ${stats.missing ? escapeHtml(stats.lastMissingDate) : '无'}</span>
            </li>
          `).join('')}</ul>`
        : '<p class="muted check-history__empty">暂无记录</p>'}
      ${legacy ? `<p class="muted check-member-history__note">另有 ${legacy} 条旧记录未记录参与者，无法判断谁在名单里，未计入按人统计</p>` : ''}
    </section>
  `;
}

export function renderCheckPage({ store, ui }) {
  const state = store.getState();
  const roster = activeRoster(state);
  if (!roster) return renderNoRoster();

  const readOnly = store.isReadOnly();
  const records = state.checks
    .filter((record) => record.rosterId === roster.id)
    .sort((a, b) => b.createdAt - a.createdAt);
  // 切换名册、或成员 id 集合变了（人数相同也可能整批换过 id），旧结果不能继续用。
  if (
    ui.check.draft
    && (ui.check.draft.rosterId !== roster.id || rosterSnapshotChanged(ui.check.draft, roster))
  ) {
    ui.check.draft = null;
    ui.check.stale = true;
  }
  const draft = ui.check.draft;
  const mode = ui.check.mode === 'files' ? 'files' : 'text';

  const activeId = state.settings.activeRosterId;
  const missingActive = Boolean(activeId) && !state.rosters.some((item) => item.id === activeId);

  return `
    <section class="check-page">
      ${renderHeader(roster, records, readOnly)}
      ${readOnly ? '<p class="check-alert" role="alert">当前为只读状态，无法补种样例名册或保存核对记录；请刷新页面后重试。</p>' : ''}
      ${missingActive ? `<p class="check-alert" role="alert">原当前名册已不存在，已临时切换到「${escapeHtml(roster.name)}」（${roster.members.length} 人）；如不是你要的名册，请到名册管理重新选择。</p>` : ''}
      ${ui.check.stale ? '<p class="check-alert" role="alert">名册已变化，请重新核对。</p>' : ''}
      ${roster.members.length ? '' : `
        <section class="empty check-empty-roster">
          <p class="empty__text">当前名册「${escapeHtml(roster.name)}」还没有成员，核对需要先有一份名单。</p>
          <div class="empty__actions">
            <button class="btn btn--primary" type="button" data-action="load-demo-check"${readOnly ? ' disabled' : ''}>载入演示样例</button>
            <button class="btn" type="button" data-action="goto-roster">去添加成员</button>
          </div>
        </section>
      `}
      ${renderModes(mode)}
      ${mode === 'text'
        ? renderTextInput(ui, Boolean(draft), readOnly)
        : renderFileInput(ui, Boolean(draft), readOnly)}
      ${draft ? renderResults(draft, roster, readOnly) : renderEmptyResults()}
      ${renderHistory(records, roster)}
      ${renderMemberHistory(records, roster)}
    </section>
  `;
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // http 下 clipboard API 不可用，走下面的回退。
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function runTextCheck({ store, ui, render }, overrideText) {
  let roster = activeRoster(store.getState());
  if (!roster) return;
  // 空样例名册先补种，保证「载入演示接龙」和手动粘贴都能直接出结果。
  const healed = healEmptyDemoRoster(store, roster);
  roster = healed.roster;
  if (!healed.ok) {
    toast(demoHealFailureText(healed.reason), { danger: true });
    return;
  }
  const area = document.querySelector('[data-role="check-text"]');
  const text = typeof overrideText === 'string'
    ? overrideText
    : (area ? area.value : ui.check.text);
  if (!text.trim()) {
    toast('先粘贴接龙文本', { danger: true });
    return;
  }
  ui.check.text = text;
  const result = buildMatcher({ members: roster.members }).matchAll(text, { allowWeak: true });
  ui.check.draft = draftFromResult(result, roster);
  ui.check.stale = false;
  ui.check.mode = 'text';
  ui.check.expanded = false;
  render();
}

function applyFiles({ store, ui, render }, names) {
  let roster = activeRoster(store.getState());
  if (!roster) return;
  const healed = healEmptyDemoRoster(store, roster);
  roster = healed.roster;
  if (!healed.ok) {
    toast(demoHealFailureText(healed.reason), { danger: true });
    return;
  }
  if (!names.length) {
    toast('没有拿到文件名', { danger: true });
    return;
  }
  const result = buildMatcher({ members: roster.members })
    .matchFiles(names.map((name) => ({ name })));
  ui.check.draft = draftFromResult(result, roster);
  ui.check.stale = false;
  ui.check.mode = 'files';
  ui.check.lastFileCount = names.length;
  ui.check.expanded = false;
  render();
  toast(`已比对 ${names.length} 个文件名`);
}

export async function loadDemoCheck(ctx) {
  const { store } = ctx;
  const current = activeRoster(store.getState());
  // 演示接龙的名字只对样例名册有意义，非样例名册先说明再执行，避免静默得到大量未识别。
  if (current?.members.length && current.origin !== 'demo') {
    const ok = await confirmDialog({
      title: '演示接龙只适配样例名册',
      message: `当前名册「${current.name}」不是样例名册，演示接龙里的姓名与它对不上，继续会得到大量未识别和全员未完成。仍要载入演示接龙吗？`,
      confirmText: '仍然载入',
    });
    if (!ok) return;
  }
  let switched = null;
  // 当前名册为空时先拿到一份可核对的样例名册：已有完整样例就切过去，没有才新建。
  if (!current || !current.members.length) {
    switched = ensureDemoRosterForCheck(store);
    if (!switched.ok) {
      toast(demoHealFailureText(switched.reason), { danger: true });
      return;
    }
  }
  ctx.ui.check.text = DEMO_CHECK_TEXT;
  ctx.ui.check.mode = 'text';
  runTextCheck(ctx, DEMO_CHECK_TEXT);
  if (switched?.switched) toast('已切换到样例名册并载入演示接龙');
}

async function copyReminder({ store, ui, render }) {
  const roster = activeRoster(store.getState());
  const draft = ui.check.draft;
  if (!roster || !draft) return;
  const missing = missingMembers(draft, roster);
  if (!missing.length) {
    toast('全员已交');
    return;
  }
  const text = `${missing.map((member) => `@${member.name}`).join(' ')} 尚未提交`;
  const ok = await copyText(text);
  toast(ok ? '已复制催交话术' : '复制失败，请手动选择名单', { danger: !ok });
  render();
}

function resolveAmbiguous({ store, ui, render }, key, memberId) {
  const draft = ui.check.draft;
  if (!draft) return;
  const record = draft.ambiguous.find((item) => item.key === key);
  if (!record) return;
  const evidence = record.evidence[0] || record.key;
  addManualCompletion(draft.completed, memberId, evidence);
  draft.ambiguous = draft.ambiguous.filter((item) => item.key !== key);
  render();
  toast('已归入所选成员');
}

function markDone({ store, ui, render }, memberId) {
  const roster = activeRoster(store.getState());
  const draft = ui.check.draft;
  if (!roster || !draft) return;
  const member = roster.members.find((item) => item.id === memberId);
  if (!member) return;
  addManualCompletion(draft.completed, memberId, '手工标记已交');
  render();
  toast(`已标记「${member.name}」已交`);
}

// 写完可撤回：把该人从已完成移回未完成。
function markUndo({ ui, render }, memberId) {
  const draft = ui.check.draft;
  if (!draft) return;
  if (!removeCompletion(draft.completed, memberId)) return;
  render();
  toast('已改回未完成');
}

function weakToUnknown({ store, ui, render }, memberId) {
  const draft = ui.check.draft;
  if (!draft) return;
  const entry = draft.completed.find((item) => item.memberId === memberId && item.weak);
  if (!entry) return;
  draft.completed = draft.completed.filter((item) => item !== entry);
  if (draft.unrecognized.length < 30 && !draft.unrecognized.some((item) => item.text === entry.evidence)) {
    draft.unrecognized.push({ ordinal: 0, text: entry.evidence });
  }
  render();
  toast('已改为未识别');
}

function openSaveCheck({ store, ui, render }) {
  const roster = activeRoster(store.getState());
  const draft = ui.check.draft;
  if (!roster || !draft) return;

  openModal({
    title: '存为核对记录',
    body: `
      <label class="field">
        <span class="field__label">事项名</span>
        <input class="input" name="title" value="${escapeHtml(`${roster.name} 收齐核对`)}" autocomplete="off">
      </label>
      <label class="field">
        <span class="field__label">日期</span>
        <input class="input" name="date" type="date" value="${todayLabel()}">
      </label>
    `,
    actions: [
      { label: '取消' },
      {
        label: '保存',
        primary: true,
        onClick: (api) => {
          const read = (name) => api.body.querySelector(`[name="${name}"]`);
          const title = read('title').value.trim();
          const date = read('date').value;
          if (!title) {
            api.setError('事项名不能为空');
            return false;
          }
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            api.setError('日期格式应为 YYYY-MM-DD');
            return false;
          }
          const record = createCheckRecord({
            roster,
            title,
            date,
            source: draft.source,
            completed: draft.completed,
            ambiguous: draft.ambiguous,
            unrecognized: draft.unrecognized,
          });
          const saved = store.commitAndFlush((state) => {
            state.checks.push(record);
          });
          if (!saved.ok) {
            // 落盘失败时保留草稿，老师可以导出备份后重试，不会丢这次核对。
            api.setError(saved.reason === 'readonly'
              ? '当前页为只读，请刷新后重试'
              : '写入本机存储失败，草稿已保留；请先导出备份再重试');
            return false;
          }
          ui.check.draft = null;
          render();
          toast(`已保存「${record.title}」，未完成 ${missingMembers(record, roster).length} 人`);
          return true;
        },
      },
    ],
  });
}

function openAssignUnknown({ store, ui, render }, index) {
  const roster = activeRoster(store.getState());
  const draft = ui.check.draft;
  const item = draft?.unrecognized[index];
  if (!roster || !item) return;
  if (store.isReadOnly()) {
    toast('当前页为只读，请刷新后再操作', { danger: true });
    return;
  }

  openModal({
    title: '指认未识别项',
    body: `
      <p class="modal__text">「${escapeHtml(item.text)}」归入哪位成员？</p>
      <label class="field">
        <span class="field__label">成员</span>
        <select class="input" name="member">
          ${roster.members.map((member) => `<option value="${escapeHtml(member.id)}">${escapeHtml(member.name)}${member.studentId ? ` · ${escapeHtml(member.studentId)}` : ''}</option>`).join('')}
        </select>
      </label>
      <label class="check-remember">
        <input type="checkbox" name="remember">
        <span>记住该别名，下次自动识别</span>
      </label>
    `,
    actions: [
      { label: '取消' },
      {
        label: '归入',
        primary: true,
        onClick: (api) => {
          const memberId = api.body.querySelector('[name="member"]').value;
          const remember = api.body.querySelector('[name="remember"]').checked;
          const aliasText = draft.source === 'files' ? cleanFileName(item.text) : item.text.trim();

          if (remember) {
            if (aliasText.length < 2) {
              api.setError('该称呼太短，至少 2 个字才能用于自动识别');
              return false;
            }
            const conflict = aliasConflict(roster, memberId, aliasText);
            if (conflict && !conflict.same) {
              api.setError(`该称呼已被「${conflict.owner.name}」使用`);
              return false;
            }
            if (!conflict) {
              const saved = store.commitAndFlush((state) => {
                const target = state.rosters.find((entry) => entry.id === roster.id);
                const member = target?.members.find((entry) => entry.id === memberId);
                if (!member) return;
                const aliases = aliasList(member.aliases);
                if (!aliases.includes(aliasText)) aliases.push(aliasText);
                member.aliases = aliases;
                target.updatedAt = Date.now();
              });
              if (!saved.ok) {
                api.setError(saved.reason === 'readonly'
                  ? '当前页为只读，请刷新后重试'
                  : '别名写入本机存储失败，未保存');
                return false;
              }
            }
          }

          addManualCompletion(draft.completed, memberId, item.text);
          const position = draft.unrecognized.indexOf(item);
          if (position >= 0) draft.unrecognized.splice(position, 1);
          render();
          toast('已归入所选成员');
          return true;
        },
      },
    ],
  });
}

export function openRecordView(store, recordId) {
  const state = store.getState();
  const record = state.checks.find((item) => item.id === recordId);
  if (!record) return;
  const roster = state.rosters.find((item) => item.id === record.rosterId);
  const members = roster?.members || [];
  const missing = roster ? missingMembers(record, roster) : [];

  const done = record.entries.map((entry) => `
    <li class="check-item">
      <div class="check-item__top">
        <span class="check-item__name">${escapeHtml(memberName(members, entry.memberId))}</span>
        <span class="check-chip">${VIA_LABEL[entry.via] || '姓名'}</span>
        ${entry.occurrenceCount > 1 ? `<span class="check-chip check-chip--count">×${entry.occurrenceCount}</span>` : ''}
        ${entry.weak ? '<span class="check-chip check-chip--weak">疑似</span>' : ''}
      </div>
      <p class="check-item__evidence">${escapeHtml(entry.evidence)}</p>
    </li>
  `).join('');

  const pending = record.ambiguous.map((item) => `
    <li class="check-pending__item">
      <div class="check-pending__top">
        <span class="check-pending__key">${escapeHtml(item.key)}</span>
        <span class="muted">候选：${item.candidateMemberIds.map((id) => escapeHtml(memberName(members, id))).join('、')}</span>
      </div>
      <p class="check-item__evidence">${item.evidence.map((text) => `「${escapeHtml(text)}」`).join(' ')}</p>
    </li>
  `).join('');

  openModal({
    title: record.title,
    body: `
      <p class="muted check-detail__meta">${escapeHtml(record.date)} · ${record.source === 'files' ? '文件名核对' : '文本核对'} · 已完成 ${record.entries.length} · 未完成 ${missing.length}</p>
      <section class="check-detail">
        <h3>未完成（${missing.length}）</h3>
        <p class="check-detail__names">${missing.length ? missing.map((member) => escapeHtml(member.name)).join('、') : '全员已交'}</p>
      </section>
      <section class="check-detail">
        <h3>已完成（${record.entries.length}）</h3>
        ${done ? `<ul class="check-list">${done}</ul>` : '<p class="muted">无</p>'}
      </section>
      <section class="check-detail">
        <h3>待确认（${record.ambiguous.length}）</h3>
        ${pending ? `<ul class="check-list">${pending}</ul>` : '<p class="muted">无</p>'}
      </section>
      <section class="check-detail">
        <h3>未识别（${record.unrecognized.length}）</h3>
        ${record.unrecognized.length
          ? `<p class="check-detail__names">${record.unrecognized.map((text) => escapeHtml(text)).join('、')}</p>`
          : '<p class="muted">无</p>'}
      </section>
    `,
    actions: [{ label: '关闭', primary: true }],
  });
}

export function handleCheckInput(event, ui) {
  const area = event.target.closest?.('[data-role="check-text"]');
  if (!area) return false;
  ui.check.text = area.value;
  const counter = document.querySelector('[data-role="check-count"]');
  if (counter) counter.textContent = `${area.value.length} 字`;
  return true;
}

export function handleCheckFiles(input, ctx) {
  const role = input.dataset.role;
  if (role !== 'check-files' && role !== 'check-folder') return false;
  const names = input.files ? [...input.files].map((file) => file.name) : [];
  input.value = '';
  applyFiles(ctx, names);
  return true;
}

async function walkEntry(entry, out) {
  if (!entry) return;
  if (entry.isFile) {
    out.push(entry.name);
    return;
  }
  if (!entry.isDirectory) return;
  const reader = entry.createReader();
  const readBatch = () => new Promise((resolve) => {
    reader.readEntries(resolve, () => resolve([]));
  });
  while (true) {
    const batch = await readBatch();
    if (!batch.length) break;
    for (const child of batch) await walkEntry(child, out);
  }
}

export async function handleCheckDrop(event, ctx) {
  const zone = event.target.closest?.('[data-dropzone]');
  if (!zone) return false;
  event.preventDefault();
  const transfer = event.dataTransfer;
  const names = [];
  const items = transfer?.items ? [...transfer.items] : [];
  const hasEntries = items.some((item) => typeof item.webkitGetAsEntry === 'function');
  if (hasEntries) {
    for (const item of items) {
      const entry = item.webkitGetAsEntry?.();
      if (entry) await walkEntry(entry, names);
    }
  } else if (transfer?.files) {
    names.push(...[...transfer.files].map((file) => file.name));
  }
  if (names.length) applyFiles(ctx, names);
  return true;
}

export async function handleCheckAction(action, dataset, ctx) {
  switch (action) {
    case 'run-check':
      if (ctx.store.isReadOnly()) {
        toast('只读状态下无法核对，请刷新页面后重试', { danger: true });
        return true;
      }
      runTextCheck(ctx);
      return true;
    case 'clear-check-text':
      if (ctx.store.isReadOnly()) {
        toast('只读状态下无法清空核对内容，请刷新页面后重试', { danger: true });
        return true;
      }
      ctx.ui.check.text = '';
      ctx.ui.check.draft = null;
      ctx.ui.check.stale = false;
      ctx.ui.check.expanded = false;
      ctx.render();
      return true;
    case 'check-expand':
      ctx.ui.check.expanded = !ctx.ui.check.expanded;
      ctx.render();
      return true;
    case 'load-demo-check':
      if (ctx.store.isReadOnly()) {
        toast('只读状态下无法补种样例名册，请刷新页面后重试', { danger: true });
        return true;
      }
      await loadDemoCheck(ctx);
      return true;
    case 'save-check':
      if (ctx.store.isReadOnly()) {
        toast('只读状态下无法保存核对记录，请刷新页面后重试', { danger: true });
        return true;
      }
      openSaveCheck(ctx);
      return true;
    case 'copy-reminder':
      await copyReminder(ctx);
      return true;
    case 'resolve-ambiguous':
      if (ctx.store.isReadOnly()) {
        toast('只读状态下无法确认候选人，请刷新页面后重试', { danger: true });
        return true;
      }
      resolveAmbiguous(ctx, dataset.key, dataset.member);
      return true;
    case 'assign-unknown':
      if (ctx.store.isReadOnly()) {
        toast('只读状态下无法指认，请刷新页面后重试', { danger: true });
        return true;
      }
      openAssignUnknown(ctx, Number(dataset.index));
      return true;
    case 'weak-to-unknown':
      if (ctx.store.isReadOnly()) {
        toast('只读状态下无法修改核对结果，请刷新页面后重试', { danger: true });
        return true;
      }
      weakToUnknown(ctx, dataset.member);
      return true;
    case 'mark-done':
      if (ctx.store.isReadOnly()) {
        toast('只读状态下无法标记已交，请刷新页面后重试', { danger: true });
        return true;
      }
      markDone(ctx, dataset.member);
      return true;
    case 'mark-undo':
      if (ctx.store.isReadOnly()) {
        toast('只读状态下无法改回未完成，请刷新页面后重试', { danger: true });
        return true;
      }
      markUndo(ctx, dataset.member);
      return true;
    case 'view-record':
      openRecordView(ctx.store, dataset.id);
      return true;
    case 'delete-record': {
      const record = ctx.store.getState().checks.find((item) => item.id === dataset.id);
      if (!record) return true;
      const ok = await confirmDialog({
        title: '删除核对记录',
        message: `「${record.title}」删除后不可恢复，按人缺交统计会同步更新。`,
        confirmText: '删除',
        danger: true,
      });
      if (!ok) return true;
      const saved = ctx.store.commitAndFlush((state) => {
        state.checks = state.checks.filter((item) => item.id !== record.id);
      });
      if (!saved.ok) {
        toast(saved.reason === 'readonly'
          ? '当前页为只读，请刷新后重试'
          : '删除失败，请导出备份后重试', { danger: true });
        return true;
      }
      ctx.render();
      toast('核对记录已删除');
      return true;
    }
    case 'check-mode':
      ctx.ui.check.mode = dataset.mode === 'files' ? 'files' : 'text';
      ctx.render();
      return true;
    default:
      return false;
  }
}
