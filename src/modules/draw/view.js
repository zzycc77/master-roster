// §6 / §8.2–8.3：抽人分组页。抽人与分组共用当前名册成员，不复制名单。
import { draw, drawNoRepeat, group } from './group.js';
import { skinClass, skinForGroup } from './skins.js';
import { escapeHtml } from '../../ui/html.js';
import { toast } from '../../ui/toast.js';
import { confirmDialog } from '../../ui/confirm.js';

const GENDER_MARK = { M: '男', F: '女', X: '未填' };

function activeRoster(state) {
  return state.rosters.find((roster) => roster.id === state.settings.activeRosterId)
    || state.rosters[0]
    || null;
}

function ensureDrawState(ctx) {
  const state = ctx.store.getState();
  const roster = activeRoster(state);
  const ui = ctx.ui;
  if (!roster) return null;
  if (ui.draw.loadedRosterId !== roster.id) {
    const saved = state.settings.draw;
    ui.draw.loadedRosterId = roster.id;
    ui.draw.picked = [];
    ui.draw.result = null;
    ui.draw.noRepeat = saved && saved.rosterId === roster.id ? saved.noRepeat !== false : true;
    ui.draw.count = Math.min(Math.max(1, ui.draw.count), Math.max(1, roster.members.length));
  }
  return roster;
}

export function currentPool(state, roster) {
  const saved = state.settings.draw;
  if (!saved || saved.rosterId !== roster.id) return roster.members.map((member) => member.id);
  const existing = new Set(roster.members.map((member) => member.id));
  return saved.remaining.filter((id) => existing.has(id));
}

function captureInputs(ctx) {
  const ui = ctx.ui;
  const count = document.querySelector('[data-role="draw-count"]');
  if (count) {
    const value = Math.round(Number(count.value));
    if (Number.isFinite(value)) ui.draw.count = Math.max(1, value);
  }
  const noRepeat = document.querySelector('[data-role="draw-norepeat"]');
  if (noRepeat) ui.draw.noRepeat = noRepeat.checked;
  const value = document.querySelector('[data-role="group-value"]');
  if (value) {
    const parsed = Math.round(Number(value.value));
    if (Number.isFinite(parsed)) ui.draw.value = Math.max(1, parsed);
  }
  const gender = document.querySelector('[data-role="group-gender"]');
  if (gender) ui.draw.gender = gender.checked;
}

function renderEmpty(ctx) {
  const state = ctx.store.getState();
  return `
    <section class="draw-page">
      <header class="page__head">
        <div>
          <h1 class="page__title">先放一份名册进来</h1>
        </div>
        <div class="page__actions">
          <button class="btn btn--ghost" type="button" data-action="goto-roster">返回名册</button>
          ${state.rosters.length ? '' : '<button class="btn btn--primary" type="button" data-action="load-demo">载入演示名册</button>'}
        </div>
      </header>
    </section>
  `;
}

function renderPicked(ctx, roster) {
  const ui = ctx.ui;
  const members = new Map(roster.members.map((member) => [member.id, member]));
  const picked = ui.draw.picked.filter((id) => members.has(id));
  if (!picked.length) return '';
  return `
    <div class="draw-picked" aria-live="polite">
      <p class="draw-picked__label">本轮抽中 ${picked.length} 人</p>
      <ol class="draw-picked__list">
        ${picked.map((id) => {
    const member = members.get(id);
    return `<li class="draw-picked__item"><span class="draw-picked__name">${escapeHtml(member.name)}</span><span class="draw-picked__meta">${GENDER_MARK[member.gender] || '未填'}${member.studentId ? ` · ${escapeHtml(member.studentId)}` : ''}</span></li>`;
  }).join('')}
      </ol>
    </div>
  `;
}

function renderPick(ctx, roster, readOnly) {
  const ui = ctx.ui;
  const state = ctx.store.getState();
  const pool = currentPool(state, roster);
  const total = roster.members.length;
  const count = Math.min(Math.max(1, ui.draw.count || 1), Math.max(1, total));
  return `
    <section class="draw-panel" aria-label="随机抽人">
      <div class="draw-controls">
        <label class="draw-field">
          <span class="draw-field__label">抽取人数</span>
          <input class="draw-field__input" type="number" min="1" max="${Math.max(1, total)}" step="1"
            data-role="draw-count" value="${count}"${readOnly ? ' disabled' : ''}>
        </label>
        <label class="draw-check">
          <input type="checkbox" data-role="draw-norepeat"${ui.draw.noRepeat ? ' checked' : ''}${readOnly ? ' disabled' : ''}>
          <span>本轮不重复抽取</span>
        </label>
        <span class="draw-pool">本轮剩余 <strong>${pool.length}</strong> / ${total} 人</span>
      </div>
      <div class="page__actions draw-actions">
        <button class="btn btn--primary" type="button" data-action="draw-pick"${readOnly || !total ? ' disabled' : ''}>抽人</button>
        <button class="btn" type="button" data-action="draw-reset"${readOnly || !total ? ' disabled' : ''}>重置本轮</button>
      </div>
      ${renderPicked(ctx, roster)}
    </section>
  `;
}

function renderGroupCard(item, members) {
  const list = item.memberIds.map((id) => members.get(id)).filter(Boolean);
  const gender = { M: 0, F: 0, X: 0 };
  for (const member of list) gender[member.gender === 'M' || member.gender === 'F' ? member.gender : 'X'] += 1;
  const meta = ['M', 'F', 'X']
    .filter((key) => gender[key] > 0)
    .map((key) => `${GENDER_MARK[key]} ${gender[key]}`)
    .join(' · ');
  const skin = skinForGroup(item.index);
  return `
    <article class="draw-group ${skinClass(skin)}" data-skin="${skin.index}" style="--group-color:${skin.color}">
      <header class="draw-group__head">
        <h3 class="draw-group__title"><span class="draw-group__dot" aria-hidden="true"></span>第 ${item.index + 1} 组</h3>
        <span class="draw-group__count">${list.length} 人</span>
      </header>
      <p class="draw-group__meta">${meta}</p>
      <ul class="draw-group__names">
        ${list.map((member) => `<li>${escapeHtml(member.name)}</li>`).join('')}
      </ul>
    </article>
  `;
}

function formatNumber(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function renderGroupResult(result, members) {
  const { groups, report, warnings } = result;
  const sizes = groups.map((item) => item.memberIds.length);
  const range = sizes.length ? `${Math.min(...sizes)}–${Math.max(...sizes)} 人` : '0 人';
  const summary = [`${groups.length} 组`, `每组 ${range}`];
  // 开关关掉时不显示偏差，避免「性别偏差 0」这种假数值。
  if (report.genderDeviation !== null && report.genderDeviation !== undefined) {
    summary.push(`性别偏差 ${formatNumber(report.genderDeviation)}`);
  }
  if (report.tagDeviation !== null && report.tagDeviation !== undefined) {
    summary.push(`标签偏差 ${formatNumber(report.tagDeviation)}`);
  }
  return `
    <div class="draw-result" aria-live="polite">
      <div class="draw-result__head">
        <div class="draw-result__title-row">
          <h2 class="draw-result__title">分组结果</h2>
          <span class="draw-result__state">仅本次显示，刷新即消失</span>
        </div>
        <p class="draw-report">${summary.join(' · ')}</p>
      </div>
      ${warnings.length ? `
        <div class="draw-warn" role="status">
          ${warnings.map((item) => `<p>${escapeHtml(item)}</p>`).join('')}
          ${report.suggestedGroups?.length ? `
            <div class="draw-warn__actions">
              ${report.suggestedGroups.map((count) => `
                <button class="btn btn--sm" type="button" data-action="use-groups" data-groups="${count}">用 ${count} 组</button>
              `).join('')}
            </div>
          ` : ''}
        </div>
      ` : ''}
      <div class="draw-groups">
        ${groups.map((item) => renderGroupCard(item, members)).join('')}
      </div>
    </div>
  `;
}

function renderGroup(ctx, roster, readOnly) {
  const ui = ctx.ui;
  const tags = [...new Set(roster.members.flatMap((member) => member.tags || []))].sort();
  const value = Math.max(1, ui.draw.value || 1);
  const result = ui.draw.result && ui.draw.result.rosterId === roster.id ? ui.draw.result : null;
  const members = new Map(roster.members.map((member) => [member.id, member]));
  const unfilled = roster.members.filter((member) => member.gender !== 'M' && member.gender !== 'F').length;
  return `
    <section class="draw-panel" aria-label="均衡分组">
      <div class="draw-controls draw-controls--wrap">
        <div class="draw-seg" role="group" aria-label="分组方式">
          <button class="draw-seg__btn${ui.draw.by === 'count' ? ' is-active' : ''}" type="button"
            data-action="draw-by" data-by="count" aria-pressed="${ui.draw.by === 'count'}">按组数</button>
          <button class="draw-seg__btn${ui.draw.by === 'size' ? ' is-active' : ''}" type="button"
            data-action="draw-by" data-by="size" aria-pressed="${ui.draw.by === 'size'}">按每组人数</button>
        </div>
        <label class="draw-field">
          <span class="draw-field__label">${ui.draw.by === 'size' ? '每组人数' : '组数'}</span>
          <input class="draw-field__input" type="number" min="1" max="${Math.max(1, roster.members.length)}" step="1"
            data-role="group-value" value="${value}"${readOnly ? ' disabled' : ''}>
        </label>
        <label class="draw-check">
          <input type="checkbox" data-role="group-gender"${ui.draw.gender !== false ? ' checked' : ''}${readOnly ? ' disabled' : ''}>
          <span>性别均衡</span>
        </label>
        ${unfilled
          ? `<span class="draw-note">${unfilled} 人未填，不参与均衡</span>`
          : ''}
      </div>
      ${tags.length ? `
        <div class="draw-tags">
          <span class="draw-tags__label">标签均衡</span>
          ${tags.map((tag) => `
            <button class="draw-tag${ui.draw.tags.includes(tag) ? ' is-active' : ''}" type="button"
              data-action="draw-tag" data-tag="${escapeHtml(tag)}" aria-pressed="${ui.draw.tags.includes(tag)}">${escapeHtml(tag)}</button>
          `).join('')}
        </div>
      ` : ''}
      <div class="page__actions draw-actions">
        <button class="btn${result ? '' : ' btn--primary'}" type="button" data-action="group-generate"${readOnly || !roster.members.length ? ' disabled' : ''}>${result ? '再生成' : '生成分组'}</button>
        <button class="btn${result ? ' btn--primary' : ''}" type="button" data-action="copy-groups"${result ? '' : ' disabled'}>复制文本</button>
      </div>
      ${result ? renderGroupResult(result, members) : ''}
    </section>
  `;
}

function renderPage(ctx) {
  const roster = ensureDrawState(ctx);
  if (!roster) return renderEmpty(ctx);
  const readOnly = ctx.store.isReadOnly();
  const ui = ctx.ui;
  return `
    <section class="draw-page">
      <header class="page__head">
        <div>
          <h1 class="page__title">抽人分组</h1>
          <p class="page__lead">${roster.members.length} 人</p>
        </div>
        <div class="page__actions">
          <button class="btn btn--ghost" type="button" data-action="goto-roster">返回名册</button>
        </div>
      </header>
      <div class="draw-modes" role="group" aria-label="抽人或分组">
        <button class="draw-mode${ui.draw.section === 'pick' ? ' is-active' : ''}" type="button"
          data-action="draw-mode" data-section="pick" aria-pressed="${ui.draw.section === 'pick'}">随机抽人</button>
        <button class="draw-mode${ui.draw.section === 'group' ? ' is-active' : ''}" type="button"
          data-action="draw-mode" data-section="group" aria-pressed="${ui.draw.section === 'group'}">均衡分组</button>
      </div>
      ${ui.draw.section === 'group' ? renderGroup(ctx, roster, readOnly) : renderPick(ctx, roster, readOnly)}
    </section>
  `;
}

function groupText(roster, result) {
  const members = new Map(roster.members.map((member) => [member.id, member]));
  const lines = [`${roster.name} · ${result.groups.length} 组`];
  for (const item of result.groups) {
    const names = item.memberIds.map((id) => members.get(id)?.name).filter(Boolean);
    lines.push(`第 ${item.index + 1} 组（${names.length} 人）：${names.join('、')}`);
  }
  return lines.join('\n');
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

export async function handleDrawAction(action, dataset, ctx) {
  const ui = ctx.ui;
  const ACTIONS = ['draw-mode', 'draw-by', 'draw-tag', 'draw-pick', 'draw-reset', 'group-generate', 'copy-groups', 'use-groups'];
  if (!ACTIONS.includes(action)) return false;
  const roster = ensureDrawState(ctx);
  if (!roster) return true;
  const state = ctx.store.getState();

  if (action === 'draw-mode') {
    captureInputs(ctx);
    ui.draw.section = dataset.section === 'group' ? 'group' : 'pick';
    ctx.render();
    return true;
  }
  if (action === 'draw-by') {
    captureInputs(ctx);
    ui.draw.by = dataset.by === 'size' ? 'size' : 'count';
    ctx.render();
    return true;
  }
  if (action === 'draw-tag') {
    const tag = dataset.tag;
    if (tag) {
      ui.draw.tags = ui.draw.tags.includes(tag)
        ? ui.draw.tags.filter((item) => item !== tag)
        : [...ui.draw.tags, tag];
    }
    ctx.render();
    return true;
  }
  if (action === 'draw-pick') {
    captureInputs(ctx);
    const pool = currentPool(state, roster);
    if (!pool.length) {
      toast('本轮已抽完，先重置本轮再抽', { danger: true });
      return true;
    }
    let count = Math.max(1, ui.draw.count);
    if (count > pool.length) {
      const ok = await confirmDialog({
        title: '人数不够',
        message: `本轮只剩 ${pool.length} 人，是否全部抽出？`,
        confirmText: '全部抽出',
        cancelText: '取消',
      });
      if (!ok) return true;
      count = pool.length;
    }
    const result = ui.draw.noRepeat ? drawNoRepeat(pool, count) : { picked: draw(pool, count), remaining: pool };
    ctx.store.commit((next) => {
      next.settings.draw = {
        rosterId: roster.id,
        remaining: result.remaining,
        noRepeat: ui.draw.noRepeat,
      };
    });
    ui.draw.picked = result.picked;
    ctx.render();
    return true;
  }
  if (action === 'draw-reset') {
    captureInputs(ctx);
    const remaining = roster.members.map((member) => member.id);
    const written = ctx.store.commitAndFlush((next) => {
      next.settings.draw = { rosterId: roster.id, remaining, noRepeat: ui.draw.noRepeat };
    });
    ui.draw.picked = [];
    ctx.render();
    toast(written.ok ? '本轮已重置，全员重新进入抽人池' : '重置结果写入失败，页面未改变', { danger: !written.ok });
    return true;
  }
  if (action === 'group-generate' || action === 'use-groups') {
    captureInputs(ctx);
    if (action === 'use-groups' && dataset.groups) {
      ui.draw.by = 'count';
      ui.draw.value = Math.max(1, Number(dataset.groups) || 1);
    }
    const result = group({
      members: roster.members,
      by: ui.draw.by,
      value: ui.draw.value,
      balance: { gender: ui.draw.gender !== false, tags: ui.draw.tags },
    });
    if (!result.groups.length) {
      toast(result.warnings[0] || '名册为空', { danger: true });
      return true;
    }
    ui.draw.result = { ...result, rosterId: roster.id };
    ctx.render();
    return true;
  }
  if (action === 'copy-groups') {
    const result = ui.draw.result && ui.draw.result.rosterId === roster.id ? ui.draw.result : null;
    if (!result) return true;
    const ok = await copyText(groupText(roster, result));
    toast(ok ? '分组文本已复制' : '复制失败，请手动选中复制', { danger: !ok });
    return true;
  }
  return false;
}

// 供测试与复制共用：把分组结果格式化成可粘贴文本。
export { groupText, renderPage as renderDrawPage, renderGroupCard, renderGroupResult };
