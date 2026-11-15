// 名册抽屉与成员编辑、粘贴导入、备份导出导入。

import { BUILD, SCHEMA_VERSION, aliasList, createMember } from '../../schema.js';
import { LIMIT_SOFT } from '../../storage.js';
import { MAX_FILE_BYTES, validateBackup } from '../../validate.js';
import { openModal, confirmDialog } from '../../ui/confirm.js';
import { escapeHtml } from '../../ui/html.js';
import { toast } from '../../ui/toast.js';
import { PRESETS, PRESET_KEYS, resolveTheme } from '../../theme.js';
import { GENDER_LABEL, GENDER_SYMBOL, genderKey } from '../../ui/gender.js';
import { parsePaste } from './paste.js';

function splitList(text) {
  return String(text || '')
    .split(/[,，、;；#\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function memberRow(member, readOnly) {
  const key = genderKey(member.gender);
  const tags = (member.tags || []).filter(Boolean);
  return `
    <tr>
      <td class="cell-name">${escapeHtml(member.name)}</td>
      <td class="cell-num${member.studentId ? '' : ' cell-num--empty'}">${escapeHtml(member.studentId || '—')}</td>
      <td class="cell-gender"><span class="gender g-${key}">${GENDER_SYMBOL[key]} ${GENDER_LABEL[key]}</span></td>
      <td class="cell-tags${tags.length ? '' : ' cell-tags--empty'}">${tags.length
        ? tags.map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('')
        : '<span class="muted">—</span>'}</td>
      <td class="cell-actions">
        <button class="btn btn--ghost btn--sm" type="button" data-action="edit-member" data-id="${escapeHtml(member.id)}"${readOnly ? ' disabled' : ''}>编辑</button>
        <button class="btn btn--ghost btn--sm" type="button" data-action="delete-member" data-id="${escapeHtml(member.id)}"${readOnly ? ' disabled' : ''}>删除</button>
      </td>
    </tr>
  `;
}

export function genderSummary(roster) {
  const total = roster.members.length;
  const unfilled = roster.members.filter((member) => genderKey(member.gender) === 'X').length;
  return { total, unfilled };
}

export function renderMemberTable(roster, readOnly = false) {
  const { total, unfilled } = genderSummary(roster);
  const rows = roster.members.length
    ? roster.members.map((member) => memberRow(member, readOnly)).join('')
    : '<tr><td colspan="5" class="muted table__empty">还没有成员</td></tr>';
  return `
    <div class="table-meta">
      <span>成员 ${total}</span>
      ${unfilled ? `<span class="muted">${unfilled} 人未填性别</span>` : ''}
    </div>
    <table class="table table--members">
      <colgroup>
        <col class="col-name">
        <col class="col-num">
        <col class="col-gender">
        <col class="col-tags">
        <col class="col-actions">
      </colgroup>
      <thead>
        <tr><th>姓名</th><th>编号</th><th>性别</th><th>标签</th><th>操作</th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function rosterList(state, activeId, readOnly) {
  if (!state.rosters.length) {
    return '<p class="muted drawer__empty">还没有名册。</p>';
  }
  return state.rosters.map((roster) => `
    <div class="roster-item${roster.id === activeId ? ' is-active' : ''}">
      <button class="roster-item__main" type="button" data-action="select-roster" data-id="${escapeHtml(roster.id)}"${readOnly ? ' disabled' : ''}>
        <span class="roster-item__name">${escapeHtml(roster.name)}</span>
        <span class="roster-item__meta">${roster.members.length} 人${roster.origin === 'demo' ? ' · 样例' : ''}</span>
      </button>
      <div class="roster-item__tools">
        <button class="btn btn--ghost btn--sm" type="button" data-action="rename-roster" data-id="${escapeHtml(roster.id)}"${readOnly ? ' disabled' : ''}>改名</button>
        <button class="btn btn--ghost btn--sm" type="button" data-action="delete-roster" data-id="${escapeHtml(roster.id)}"${readOnly ? ' disabled' : ''}>删除</button>
      </div>
    </div>
  `).join('');
}

export function renderDrawer(state, meta, readOnly = false, themeUi = {}) {
  const active = state.rosters.find((roster) => roster.id === state.settings.activeRosterId)
    || state.rosters[0]
    || null;
  const demoCount = state.rosters.filter((roster) => roster.origin === 'demo').length;
  const length = Number(meta?.length || 0);
  const percent = Math.min(100, (length / LIMIT_SOFT) * 100);
  const theme = resolveTheme(themeUi.pref);
  const customOpen = Boolean(themeUi.open);

  return `
    <div class="drawer__head">
      <div>
        <p class="drawer__eyebrow">名册事务台</p>
        <h2 class="drawer__title">名册管理</h2>
      </div>
      <button class="modal__close" type="button" data-action="close-drawer" aria-label="关闭名册管理">×</button>
    </div>

    <section class="drawer__section">
      <div class="drawer__section-head">
        <h3>全部名册</h3>
        <button class="btn btn--sm" type="button" data-action="create-roster"${readOnly ? ' disabled' : ''}>新建名册</button>
      </div>
      <div class="roster-list">${rosterList(state, active?.id, readOnly)}</div>
    </section>

    <section class="drawer__section">
      <div class="drawer__section-head">
        <h3>使用说明</h3>
        <button class="btn btn--sm" type="button" data-action="open-tour">打开</button>
      </div>
    </section>

    <section class="drawer__section">
      <h3>备份</h3>
      <p class="muted drawer__note">只导出到本机文件，不上传。导入会覆盖当前全部数据。</p>
      <div class="drawer__actions">
        <button class="btn" type="button" data-action="export-backup">导出备份</button>
        ${readOnly
          ? '<button class="btn" type="button" disabled>导入备份</button>'
          : `<label class="btn btn--file">
              导入备份
              <input type="file" accept=".json,application/json" data-role="backup-file" hidden>
            </label>`}
      </div>
    </section>

    <section class="drawer__section">
      <h3>外观</h3>
      <p class="muted drawer__note">只换主色；性别、危险和打印配色不受影响。</p>
      <div class="theme-row" role="group" aria-label="主色预设">
        ${PRESET_KEYS.map((key) => {
          const preset = PRESETS[key];
          const selected = theme.preset === key;
          return `
            <button class="theme-option${selected ? ' is-active' : ''}" type="button"
              data-action="theme-preset" data-preset="${key}" aria-pressed="${selected}">
              <span class="theme-option__chip" style="--chip:${preset.accent}"></span>
              <span class="theme-option__name">${preset.label}</span>
            </button>
          `;
        }).join('')}
        <button class="theme-option${theme.preset === 'custom' ? ' is-active' : ''}" type="button"
          data-action="theme-custom-open" aria-pressed="${theme.preset === 'custom'}" aria-expanded="${customOpen}">
          <span class="theme-option__chip theme-option__chip--custom"></span>
          <span class="theme-option__name">自选</span>
        </button>
      </div>
      ${customOpen ? `
        <div class="theme-custom">
          <label class="theme-custom__label">
            <span>取色</span>
            <input class="theme-custom__input" type="color" data-role="theme-custom" aria-label="自选主色"
              value="${escapeHtml(theme.customHex || theme.accent)}">
          </label>
        </div>
      ` : ''}
      <div class="theme-preview">
        <span class="btn btn--sm btn--primary theme-preview__btn" aria-hidden="true">粘贴导入</span>
        <span class="tag" aria-hidden="true">标签</span>
      </div>
      ${theme.adjusted ? '<p class="theme-note">已自动加深，保证按钮上的字能看清。</p>' : ''}
    </section>

    <section class="drawer__section drawer__section--foot">
      <div class="storage">
        <div class="storage__line">
          <span>本机存储</span>
          <span class="storage__value">已用 ${percent.toFixed(1)}%</span>
        </div>
        <div class="storage__bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent.toFixed(1)}">
          <span style="width:${percent.toFixed(1)}%"></span>
        </div>
        <p class="muted drawer__note">数据只保存在这台设备的浏览器里。</p>
        <p class="muted drawer__note">构建 ${BUILD} · 数据格式 v${SCHEMA_VERSION}</p>
      </div>
      ${demoCount ? `
        <button class="btn btn--danger btn--sm" type="button" data-action="clear-demo"${readOnly ? ' disabled' : ''}>
          清除演示样例（${demoCount} 个名册）
        </button>
      ` : ''}
    </section>
  `;
}

export function openMemberEditor(store, rosterId, memberId = null) {
  const roster = store.getState().rosters.find((item) => item.id === rosterId);
  if (!roster) return;
  const editing = memberId ? roster.members.find((item) => item.id === memberId) : null;
  const draft = editing || createMember({ name: '' });

  openModal({
    title: editing ? '编辑成员' : '添加成员',
    body: `
      <label class="field">
        <span class="field__label">姓名</span>
        <input class="input" name="name" value="${escapeHtml(draft.name)}" autocomplete="off">
      </label>
      <div class="field-row">
        <label class="field">
          <span class="field__label">编号</span>
          <input class="input" name="studentId" inputmode="numeric" value="${escapeHtml(draft.studentId)}" placeholder="4–12 位数字，如学号、工号、门牌，可留空">
        </label>
        <label class="field">
          <span class="field__label">性别</span>
          <select class="input" name="gender">
            <option value="M"${draft.gender === 'M' ? ' selected' : ''}>男</option>
            <option value="F"${draft.gender === 'F' ? ' selected' : ''}>女</option>
            <option value="X"${draft.gender === 'X' ? ' selected' : ''}>未填</option>
          </select>
        </label>
      </div>
      <label class="field">
        <span class="field__label">标签</span>
        <input class="input" name="tags" value="${escapeHtml(draft.tags.join('，'))}" placeholder="用逗号分隔，如 前排照顾">
      </label>
      <div class="field">
        <span class="field__label">别名</span>
        <div class="alias-list" data-alias-list>${aliasList(draft.aliases).map((alias) => `
          <div class="alias-row">
            <input class="input" data-alias-input value="${escapeHtml(alias)}" placeholder="常用称呼或简称" autocomplete="off">
            <button class="btn btn--ghost btn--sm" type="button" data-alias-remove>删除</button>
          </div>`).join('')}</div>
        <div class="alias-actions">
          <button class="btn btn--sm" type="button" data-alias-add>添加别名</button>
        </div>
        <p class="field-hint">别名用于之后核对，可逐条添加或删除。</p>
      </div>
      <label class="field">
        <span class="field__label">备注</span>
        <textarea class="input" name="note" rows="2" placeholder="不参与匹配">${escapeHtml(draft.note)}</textarea>
      </label>
      <p class="field-hint">备注不参与匹配，标签先仅展示。</p>
    `,
    actions: [
      { label: '取消' },
      {
        label: '保存',
        primary: true,
        onClick: async (api) => {
          const read = (name) => api.body.querySelector(`[name="${name}"]`);
          const name = read('name').value.trim();
          const studentId = read('studentId').value.trim();
          if (!name) {
            api.setError('姓名不能为空');
            return false;
          }
          if (studentId && !/^\d{4,12}$/.test(studentId)) {
            api.setError('编号需为 4–12 位数字，或留空');
            return false;
          }
          const duplicated = roster.members.some(
            (item) => item.studentId && item.studentId === studentId && item.id !== draft.id,
          );
          if (studentId && duplicated) {
            api.setError('该编号已被本名册其他成员使用');
            return false;
          }

          const sameName = roster.members.some(
            (item) => item.name === name && item.id !== draft.id,
          );
          if (sameName) {
            const ok = await confirmDialog({
              title: '存在同名成员',
              message: `「${name}」与名册中已有成员同名。同名可以并存，仍要保存吗？`,
              confirmText: '继续保存',
              stack: true,
            });
            if (!ok) return false;
          }

          const next = {
            name,
            studentId,
            gender: read('gender').value,
            tags: splitList(read('tags').value),
            aliases: aliasList([...api.body.querySelectorAll('[data-alias-input]')].map((el) => el.value)),
            note: read('note').value.trim(),
          };

          const saved = store.commitAndFlush((state) => {
            const target = state.rosters.find((item) => item.id === rosterId);
            if (!target) return;
            if (editing) {
              const member = target.members.find((item) => item.id === editing.id);
              if (member) Object.assign(member, next);
            } else {
              target.members.push(createMember(next));
            }
            target.updatedAt = Date.now();
          });
          if (!saved.ok) {
            api.setError(saved.reason === 'readonly'
              ? '当前页为只读，请刷新后重试'
              : '写入本机存储失败，修改未保存');
            return false;
          }
          toast(editing ? '成员已更新' : '成员已添加');
          return true;
        },
      },
    ],
    onMount(api) {
      const list = api.body.querySelector('[data-alias-list]');
      const addButton = api.body.querySelector('[data-alias-add]');
      if (!list || !addButton) return;
      addButton.addEventListener('click', () => {
        const row = document.createElement('div');
        row.className = 'alias-row';
        row.innerHTML = `
          <input class="input" data-alias-input placeholder="常用称呼或简称" autocomplete="off">
          <button class="btn btn--ghost btn--sm" type="button" data-alias-remove>删除</button>
        `;
        list.append(row);
        row.querySelector('input')?.focus();
      });
      list.addEventListener('click', (event) => {
        if (!event.target.closest('[data-alias-remove]')) return;
        event.target.closest('.alias-row')?.remove();
      });
    },
  });
}

function reportHtml(parsed, { conflicts = [], sameNames = [], baseCount = 0 } = {}) {
  const { report } = parsed;
  const dropped = report.dropped.slice(0, 5)
    .map((item) => (item.reason === '空行' ? `第 ${item.line} 行空行` : `第 ${item.line} 行${item.reason}`));
  const warnings = report.warnings.slice(0, 5).map((item) => `第 ${item.line} 行：${item.message}`);
  const fatal = [...report.fatal, ...conflicts];
  const totalAfter = baseCount + parsed.members.length;

  const lines = [];
  lines.push(`<p class="report__summary">读取 ${report.totalLines} 行，将追加 ${parsed.members.length} 人，导入后共 ${totalAfter} 人。</p>`);
  if (parsed.members.length) {
    const preview = parsed.members.slice(0, 5).map((member) => member.name).join('、');
    const more = parsed.members.length > 5 ? ` 等 ${parsed.members.length} 人` : '';
    lines.push(`<p class="report__line">解析出的姓名（前 5 个）：${escapeHtml(preview)}${more}。</p>`);
  }
  if (report.dropped.length) {
    const more = report.dropped.length > dropped.length ? ` 等 ${report.dropped.length} 行` : '';
    lines.push(`<p class="report__line">丢弃 ${report.dropped.length} 行：${escapeHtml(dropped.join('、'))}${more}。</p>`);
  }
  if (warnings.length) {
    const more = report.warnings.length > warnings.length ? ` 等 ${report.warnings.length} 条` : '';
    lines.push(`<p class="report__line report__line--warn">警告 ${report.warnings.length} 条：${escapeHtml(warnings.join('；'))}${more}。</p>`);
  }
  if (sameNames.length) {
    const sample = [...new Set(sameNames)].slice(0, 5).map((name) => `「${name}」`).join('、');
    lines.push(`<p class="report__line report__line--warn">同名 ${sameNames.length} 人：${escapeHtml(sample)}与名册中已有成员同名，将作为新成员追加。</p>`);
  }
  if (fatal.length) {
    lines.push(`<p class="report__line report__line--error">无法导入：${escapeHtml(fatal.map((item) => item.message).join('；'))}</p>`);
  }
  return lines.join('');
}

export function openPasteImport(store, rosterId) {
  const roster = store.getState().rosters.find((item) => item.id === rosterId);
  if (!roster) return;

  const existingIds = new Map(
    roster.members.filter((member) => member.studentId).map((member) => [member.studentId, member.name]),
  );
  const existingNames = new Set(roster.members.map((member) => member.name));
  let pendingMembers = [];
  let fatalCount = 0;

  const modal = openModal({
    title: `粘贴导入 · ${roster.name}`,
    body: `
      <label class="field">
        <span class="field__label">粘贴名单或表格</span>
        <textarea class="input textarea" name="paste" rows="9" placeholder="支持 Excel 复制的制表符表格，也可直接粘贴一列姓名"></textarea>
      </label>
      <div class="report" data-role="report"></div>
    `,
    actions: [
      { label: '取消' },
      {
        label: '追加到名册',
        primary: true,
        onClick: () => {
          if (fatalCount || !pendingMembers.length) return false;
          const totalBefore = roster.members.length;
          const members = pendingMembers.map((member) => createMember(member));
          const saved = store.commitAndFlush((state) => {
            const target = state.rosters.find((item) => item.id === rosterId);
            if (!target) return;
            target.members.push(...members);
            target.updatedAt = Date.now();
          });
          if (!saved.ok) {
            toast(saved.reason === 'readonly'
              ? '当前页为只读，请刷新后重试'
              : '写入本机存储失败，未追加；请先导出备份再重试', { danger: true });
            return false;
          }
          toast(`已追加 ${members.length} 人，导入后共 ${totalBefore + members.length} 人`);
          return true;
        },
      },
    ],
    onMount(api) {
      const textarea = api.body.querySelector('textarea');
      const reportEl = api.body.querySelector('[data-role="report"]');
      const confirmButton = api.el.querySelector('.modal__actions .btn--primary');

      const update = () => {
        const parsed = parsePaste(textarea.value);
        const conflicts = parsed.members
          .filter((member) => member.studentId && existingIds.has(member.studentId))
          .map((member) => ({
            line: 0,
            message: `编号「${member.studentId}」已存在于当前名册（${existingIds.get(member.studentId)}）`,
          }));
        const sameNames = parsed.members
          .filter((member) => existingNames.has(member.name))
          .map((member) => member.name);
        pendingMembers = parsed.members;
        fatalCount = parsed.report.fatal.length + conflicts.length;
        reportEl.innerHTML = textarea.value.trim()
          ? reportHtml(parsed, { conflicts, sameNames, baseCount: roster.members.length })
          : '<p class="muted">粘贴后这里会显示导入报告，确认前不会写入。</p>';
        if (confirmButton) confirmButton.disabled = Boolean(fatalCount) || !pendingMembers.length;
      };

      textarea.addEventListener('input', update);
      update();
    },
  });

  return modal;
}

export function cascadeSummary(state, rosterIds) {
  const ids = new Set(rosterIds);
  const layouts = state.layouts.filter((layout) => ids.has(layout.rosterId));
  const layoutIds = new Set(layouts.map((layout) => layout.id));
  return {
    checks: state.checks.filter((record) => ids.has(record.rosterId)).length,
    layouts: layouts.length,
    assignments: state.assignments.filter((assignment) => layoutIds.has(assignment.layoutId)).length,
  };
}

// 备份内容只有工作区数据；主题不写入备份，也不使用 rds: 前缀。
export function buildBackup(state) {
  return {
    format: 'rosterdesk-backup',
    schema: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    app: { name: 'rosterdesk', build: BUILD },
    data: state,
  };
}

export function exportBackup(state) {
  const backup = buildBackup(state);
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  const fileName = `名册事务台-备份-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.json`;

  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('备份已导出');
}

export async function importBackupFile(store, file) {
  if (!file) return;
  if (file.size > MAX_FILE_BYTES) {
    toast('文件过大，可能是错误文件', { danger: true });
    return;
  }

  let backup = null;
  try {
    backup = JSON.parse(await file.text());
  } catch {
    toast('不是本应用的备份文件', { danger: true });
    return;
  }

  const result = validateBackup(backup, { fileSize: file.size });
  if (!result.ok) {
    toast(result.message, { danger: true });
    return;
  }

  const data = result.data;
  const ok = await confirmDialog({
    title: '导入备份',
    message: `导入会用备份覆盖本机当前全部数据（${data.rosters.length} 个名册、${data.checks.length} 条核对记录），当前数据不会保留。`,
    confirmText: '覆盖导入',
    danger: true,
  });
  if (!ok) return;

  const written = store.replaceWorkspace(data);
  if (!written.ok) {
    const message = written.reason === 'soft' || written.reason === 'total'
      ? '存储空间不足，请先导出并删除旧记录'
      : '导入失败，原数据未改动';
    toast(message, { danger: true });
    return;
  }
  window.location.reload();
}
