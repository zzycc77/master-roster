// 常量、默认值与 id 生成。id 为 8 位小写 base36，本地生成。

export const SCHEMA_VERSION = 1;
export const BUILD = '0.2.0';
export const ROUTES = ['#/roster', '#/check', '#/seats', '#/draw'];
export const GENDERS = ['M', 'F', 'X'];
export const BACKUP_FORMAT = 'rosterdesk-backup';

export function createId() {
  const bytes = new Uint8Array(8);
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (const byte of bytes) out += (byte % 36).toString(36);
  return out;
}

export function defaultWorkspace() {
  return {
    schema: SCHEMA_VERSION,
    savedAt: 0,
    rosters: [],
    checks: [],
    layouts: [],
    assignments: [],
    settings: {
      activeRosterId: null,
      lastRoute: '#/roster',
      recentRosterIds: [],
      draw: null,
    },
  };
}

export function createRoster({ name, origin = 'user' } = {}) {
  const now = Date.now();
  return {
    id: createId(),
    name: name || '未命名名册',
    members: [],
    createdAt: now,
    updatedAt: now,
    origin,
  };
}

export function createMember({
  name,
  studentId = '',
  gender = 'X',
  tags = [],
  aliases = [],
  note = '',
} = {}) {
  return {
    id: createId(),
    name: name || '',
    studentId,
    gender,
    tags: [...tags],
    aliases: aliasList(aliases),
    note,
  };
}

// 别名统一读成字符串数组：旧数据可能是逗号分隔的单串，读入时拆开。
export function aliasList(value) {
  const source = Array.isArray(value)
    ? value
    : String(value ?? '').split(/[,，、;；#\s]+/);
  const seen = new Set();
  const out = [];
  for (const item of source) {
    if (typeof item !== 'string') continue;
    const text = item.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}
