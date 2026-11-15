// 存储读写、上限判定、配额失败路径与多页签辅助。
// 容量单位一律 UTF-16 码元（String.length），全文不折算字节。

import { BUILD, SCHEMA_VERSION } from './schema.js';

export const KEY_WS = 'rds:ws:v1';
export const KEY_META = 'rds:meta:v1';
export const KEY_SNAPSHOT = 'rds:snapshot:v1';
export const RDS_PREFIX = 'rds:';
export const LIMIT_SOFT = 2_000_000;
export const LIMIT_TOTAL = 2_300_000;
export const SNAPSHOT_MAX = 120_000;
export const SNAPSHOT_VERSION = 1;

export function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readRaw(storage = defaultStorage()) {
  if (!storage) return null;
  try {
    return storage.getItem(KEY_WS);
  } catch {
    return null;
  }
}

export function readMeta(storage = defaultStorage()) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(KEY_META);
    if (!raw) return null;
    const meta = JSON.parse(raw);
    return meta && typeof meta === 'object' ? meta : null;
  } catch {
    return null;
  }
}

export function readSnapshot(storage = defaultStorage()) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(KEY_SNAPSHOT);
    if (!raw) return null;
    const snap = JSON.parse(raw);
    return snap && typeof snap === 'object' && Array.isArray(snap.rosters) ? snap : null;
  } catch {
    return null;
  }
}

export function removeSnapshot(storage = defaultStorage()) {
  if (!storage) return false;
  try {
    storage.removeItem(KEY_SNAPSHOT);
    return true;
  } catch {
    return false;
  }
}

function snapshotSettings(settings) {
  // draw 与 recentRosterIds 不进快照：前者脱离主 key 不完整，后者只是界面记忆。
  const { draw, recentRosterIds, ...rest } = settings || {};
  return rest;
}

/**
 * 构造进度快照，只含 rosters / practice / settings / activeRosterId。
 * 按名册顺序、成员顺序装填；序列化后超过 SNAPSHOT_MAX 就停止加入后续成员，
 * 置 truncated 与 keptMembers。始终返回合法 JSON 字符串；连空壳都放不下时返回 null。
 */
export function buildSnapshot(state, { now = Date.now(), schema = SCHEMA_VERSION } = {}) {
  const source = Array.isArray(state?.rosters) ? state.rosters : [];
  const rosters = source.map((roster) => ({ ...roster, members: [] }));

  const make = (truncated, keptMembers) => ({
    v: SNAPSHOT_VERSION,
    savedAt: now,
    schema: state?.schema ?? schema,
    rosters,
    practice: state?.practice ?? null,
    settings: snapshotSettings(state?.settings),
    activeRosterId: state?.settings?.activeRosterId ?? null,
    truncated,
    keptMembers,
  });

  let keptMembers = 0;
  let truncated = false;

  outer: for (let i = 0; i < rosters.length; i += 1) {
    const members = Array.isArray(source[i]?.members) ? source[i].members : [];
    for (const member of members) {
      rosters[i].members.push(member);
      if (JSON.stringify(make(true, keptMembers + 1)).length > SNAPSHOT_MAX) {
        rosters[i].members.pop();
        truncated = true;
        break outer;
      }
      keptMembers += 1;
    }
  }

  const raw = JSON.stringify(make(truncated, keptMembers));
  return raw.length > SNAPSHOT_MAX ? null : raw;
}

// 遍历所有 rds: 前缀的 key，累加 key.length + value.length。
// rds:ws:v1 的值长度用传入的 wsLength 计（写入前估算时是待写字符串长度）。
export function totalOfRdsKeys(wsLength, storage = defaultStorage()) {
  if (!storage) return 0;
  let total = 0;
  let seenWs = false;
  let count = 0;
  try {
    count = storage.length;
  } catch {
    return 0;
  }
  for (let i = 0; i < count; i += 1) {
    let key = null;
    try {
      key = storage.key(i);
    } catch {
      key = null;
    }
    if (!key || !key.startsWith(RDS_PREFIX)) continue;
    if (key === KEY_WS) {
      seenWs = true;
      total += key.length + wsLength;
    } else {
      total += key.length + (storage.getItem(key) || '').length;
    }
  }
  if (!seenWs) total += KEY_WS.length + wsLength;
  return total;
}

function isQuotaError(error) {
  if (!error) return false;
  if (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
  if (error.code === 22 || error.code === 1014) return true;
  return /quota|storage/i.test(String(error.message || ''));
}

export function writeMeta(storage, { length, savedAt = Date.now(), schema = SCHEMA_VERSION } = {}) {
  try {
    storage.setItem(
      KEY_META,
      JSON.stringify({ schema, lastSavedAt: savedAt, length, build: BUILD }),
    );
  } catch {
    // meta 只是进度快照，写不进去不影响主数据。
  }
}

/**
 * 写入唯一主 key。两道门同向判定：超限且在增长才拦，缩容一律放行。
 * 配额错误按 §2.5 ② 的固定顺序处理：写快照 → 删主 key → 写新值 → 删快照；
 * 新值仍失败则写回 lastGoodRaw（重试一次）并删快照；写回也失败时保留快照并置 readOnly。
 *
 * @returns {{ ok: boolean, reason?: 'unavailable'|'soft'|'total'|'quota'|'error',
 *             length?: number, recovered?: boolean, restored?: boolean,
 *             snapshot?: 'written'|'skipped'|'skipped-total'|'skipped-size'|'failed',
 *             snapshotLength?: number, currentLength?: number, currentTotal?: number }}
 */
export function tryWrite(raw, options = {}) {
  const {
    storage = defaultStorage(),
    lastGoodRaw = null,
    state = null,
    now = Date.now(),
    schema = SCHEMA_VERSION,
  } = options;

  if (!storage) return { ok: false, reason: 'unavailable' };

  const value = String(raw);
  const currentLength = (readRaw(storage) || '').length;
  const currentTotal = totalOfRdsKeys(currentLength, storage);

  if (value.length > LIMIT_SOFT && value.length > currentLength) {
    return { ok: false, reason: 'soft', currentLength, currentTotal };
  }

  const nextTotal = totalOfRdsKeys(value.length, storage);
  if (nextTotal > LIMIT_TOTAL && nextTotal > currentTotal) {
    return { ok: false, reason: 'total', currentLength, currentTotal, nextTotal };
  }

  try {
    storage.setItem(KEY_WS, value);
    writeMeta(storage, { length: value.length, savedAt: now, schema });
    return { ok: true, length: value.length };
  } catch (error) {
    if (!isQuotaError(error)) return { ok: false, reason: 'error', error };

    // ② 配额失败路径：先把进度落到快照，再删主 key 让出配额。
    const snap = state ? buildSnapshot(state, { now, schema }) : null;
    let snapshotState = 'skipped';
    let snapshotLength = 0;
    if (snap) {
      snapshotLength = snap.length;
      if (snap.length + totalOfRdsKeys(currentLength, storage) > LIMIT_TOTAL) {
        // 快照本身会顶破总量上限：跳过，不能反过来把主 key 挤掉。
        snapshotState = 'skipped-total';
      } else {
        try {
          storage.setItem(KEY_SNAPSHOT, snap);
          snapshotState = 'written';
        } catch {
          snapshotState = 'failed';
        }
      }
    } else if (state) {
      snapshotState = 'skipped-size';
    }

    try {
      storage.removeItem(KEY_WS);
    } catch {
      // 删不掉也继续尝试写入，交给下面的 catch 兜底。
    }

    try {
      storage.setItem(KEY_WS, value);
      writeMeta(storage, { length: value.length, savedAt: now, schema });
      removeSnapshot(storage);
      return {
        ok: true,
        length: value.length,
        recovered: true,
        snapshot: snapshotState,
        snapshotLength,
      };
    } catch (secondError) {
      // 新值放不下：把内存里担保的旧值写回，不留主 key 缺失。
      let restored = false;
      if (lastGoodRaw != null) {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            storage.setItem(KEY_WS, lastGoodRaw);
            writeMeta(storage, { length: lastGoodRaw.length, savedAt: now, schema });
            restored = true;
            break;
          } catch {
            // 只有其他页签在这两步间抢占空间才会再失败，重试一次。
          }
        }
      }
      if (!restored) {
        // 删不掉也写不回：保留快照作为唯一进度，交给调用方切成只读。
        return {
          ok: false,
          reason: 'quota',
          error: secondError,
          restored: false,
          readOnly: true,
          snapshot: snapshotState,
          snapshotLength,
        };
      }
      // 主 key 已回到旧值，快照不再有价值。
      removeSnapshot(storage);
      return {
        ok: false,
        reason: 'quota',
        error: secondError,
        restored: true,
        snapshot: snapshotState,
        snapshotLength,
      };
    }
  }
}

/**
 * 导入路径专用：先把 next 序列化到内存，再走与日常写入相同的两道门与配额路径。
 * 暂存从不落盘，盘上始终只有 rds:ws:v1、rds:meta:v1，以及配额窗口内的快照。
 */
export function writeWorkspace(next, options = {}) {
  const raw = JSON.stringify(next);
  const check = JSON.parse(raw); // 内存自检，确认可回读
  const result = tryWrite(raw, { ...options, state: options.state ?? next });
  return { ...result, raw, data: check };
}
