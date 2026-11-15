// 订阅式 store。全量重渲染当前页，不做 diff；写入失败回到 lastGoodRaw。

import { SCHEMA_VERSION, defaultWorkspace } from './schema.js';
import {
  KEY_WS,
  defaultStorage,
  readRaw,
  readSnapshot,
  removeSnapshot,
  tryWrite,
  writeMeta,
  writeWorkspace,
} from './storage.js';

function parseWorkspace(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.rosters) && parsed.settings) {
      return parsed;
    }
  } catch {
    // 损坏的旧值不覆盖、不迁移，退回空工作区，等下一次写入替换。
  }
  return null;
}

// 快照只回填 rosters / practice / settings / activeRosterId，归档类数据一律为空。
function workspaceFromSnapshot(snap) {
  if (!snap || !Array.isArray(snap.rosters)) return null;
  const settings = snap.settings && typeof snap.settings === 'object' ? snap.settings : {};
  return {
    schema: snap.schema ?? SCHEMA_VERSION,
    savedAt: Number(snap.savedAt) || 0,
    rosters: snap.rosters,
    checks: [],
    layouts: [],
    assignments: [],
    settings: {
      ...settings,
      activeRosterId: snap.activeRosterId ?? settings.activeRosterId ?? null,
      lastRoute: settings.lastRoute || '#/roster',
      recentRosterIds: [],
      draw: null,
    },
    practice: snap.practice ?? null,
  };
}

// §2.5 ⑤ 的恢复提示原文，常驻界面而不是只弹一次 toast。
export function formatSavedAt(value) {
  const ms = Number(value) || 0;
  if (!ms) return '未知时刻';
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '未知时刻';
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function recoveryNotice(recovery, readOnly = false) {
  if (!recovery) return '';
  const truncated = recovery.truncated
    ? `快照按上限截断，仅保留前 ${recovery.keptMembers} 人。`
    : '';
  const tail = readOnly ? '当前无法写回本机存储，请立即导出备份。' : '';
  return `已恢复到 ${formatSavedAt(recovery.savedAt)} 的进度，核对归档未包含在内。${truncated}${tail}`;
}

export function createStore({ storage = defaultStorage(), saveDelay = 300 } = {}) {
  let lastGoodRaw = readRaw(storage);
  let state = parseWorkspace(lastGoodRaw);
  let recovery = null;
  let readOnly = false;
  let failure = null;
  let pending = false;
  let timer = null;
  const subs = new Set();

  if (state) {
    // §2.5 ⑤：主 key 存在且可解析，快照只是上次崩溃的残留，直接清掉。
    removeSnapshot(storage);
  } else {
    const snap = readSnapshot(storage);
    const restored = workspaceFromSnapshot(snap);
    if (restored) {
      state = restored;
      recovery = {
        savedAt: restored.savedAt,
        truncated: Boolean(snap.truncated),
        keptMembers: Number(snap.keptMembers) || 0,
      };
      // 写主 key 成功后才删快照；失败则保留快照并置只读。
      // 这里不走 tryWrite 的配额分支——那条分支失败时会删快照，与 §2.5 ⑤ 相反。
      const raw = JSON.stringify(restored);
      try {
        storage.setItem(KEY_WS, raw);
        writeMeta(storage, { length: raw.length, savedAt: restored.savedAt });
        lastGoodRaw = raw;
        removeSnapshot(storage);
      } catch {
        readOnly = true;
      }
    } else {
      state = defaultWorkspace();
    }
  }

  function emit(event = null) {
    for (const fn of subs) {
      try {
        fn(state, event);
      } catch (error) {
        console.error(error);
      }
    }
  }

  function scheduleSave() {
    pending = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      flush();
    }, saveDelay);
  }

  function flush() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!pending || readOnly) return null;
    pending = false;

    const raw = JSON.stringify(state);
    const result = tryWrite(raw, { storage, lastGoodRaw, state });
    if (result.ok) {
      lastGoodRaw = raw;
      failure = null;
      emit({ type: 'saved', result });
      return result;
    }

    failure = { reason: result.reason, readOnly: Boolean(result.readOnly) };
    if (result.readOnly) {
      // 写回 lastGoodRaw 也失败：主 key 可能已缺失，内存里的 state 是唯一进度。
      // 保留快照、停止继续写盘，切只读让老师先导出备份。
      readOnly = true;
      emit({ type: 'write-error', result });
      return result;
    }

    // 失败回滚不靠深拷贝：用上次成功写入的字符串重建 state。
    state = parseWorkspace(lastGoodRaw) || defaultWorkspace();
    emit({ type: 'write-error', result });
    return result;
  }

  return {
    getState() {
      return state;
    },
    getLastGoodRaw() {
      return lastGoodRaw;
    },
    getRecovery() {
      return recovery;
    },
    getWriteFailure() {
      return failure;
    },
    isReadOnly() {
      return readOnly;
    },
    setReadOnly(value) {
      const next = Boolean(value);
      if (next === readOnly) return;
      readOnly = next;
      emit({ type: 'readonly', value: next });
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    commit(mutator) {
      if (readOnly) return false;
      mutator(state);
      state.savedAt = Date.now();
      scheduleSave();
      emit();
      return true;
    },
    // 立即落盘并返回真实写入结果，供「保存成功才提示成功」的调用方使用。
    commitAndFlush(mutator) {
      if (readOnly) return { ok: false, reason: 'readonly' };
      mutator(state);
      state.savedAt = Date.now();
      scheduleSave();
      emit();
      const result = flush();
      if (result && result.ok) return { ok: true, result };
      return { ok: false, reason: result?.reason || 'error' };
    },
    flush,
    replaceWorkspace(next) {
      if (readOnly) return { ok: false, reason: 'readonly' };
      const result = writeWorkspace(next, { storage, lastGoodRaw });
      if (!result.ok) {
        failure = { reason: result.reason, readOnly: Boolean(result.readOnly) };
        if (result.readOnly) readOnly = true;
        emit({ type: 'write-error', result });
        return result;
      }
      if (
        result.data.rosters.length !== next.rosters.length
        || result.data.checks.length !== next.checks.length
      ) {
        return { ok: false, reason: 'error', error: new Error('回读校验失败') };
      }

      lastGoodRaw = result.raw;
      state = result.data;
      failure = null;
      pending = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      emit({ type: 'imported' });
      return result;
    },
  };
}
