// §3 文本匹配流水线：normalize → splitSegments → buildIndex → anchorStudentId
// → scanName → resolve → aggregate。matchFiles 复用同一索引。

import { clip, normalizeText, splitSegments } from './text.js';
import { cleanFileName, findKeyInName } from './filenames.js';
import { aliasList } from '../../schema.js';

export { normalizeText, splitSegments };

// §3.6 C 的 weak 后缀白名单。
export const WEAK_SUFFIXES = new Set([
  '同学', '老师', '妈妈', '爸爸', '父亲', '母亲', '家长', '本人',
  '已交', '已阅', '收到', '接龙', '作业', '作文', '完成', '好了', '打卡',
  // 「张三已完成 / 已提交 / 已接龙 / 已读 / 已回」都是家长常用回执后缀。
  '已完成', '已提交', '已接龙', '已读', '已回', 'ok',
]);

const TRANSITION_CHAR = /[\p{Script=Han}A-Za-z0-9]/u;
const HAN_RUN = /^\p{Script=Han}{1,3}/u;
const DEFAULT_MAX_INPUT_CHARS = 200_000;

function now() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

// §3.4 建索引：只收姓名与别名，长度 ≥ 2；学号单独一张表。
function buildIndex(members) {
  const index = new Map();
  const studentIdMap = new Map();

  const put = (key, memberId, via) => {
    const existing = index.get(key);
    if (existing) {
      if (!existing.memberIds.includes(memberId)) existing.memberIds.push(memberId);
      return;
    }
    index.set(key, { key, memberIds: [memberId], via, hasLongerKey: false });
  };

  for (const member of members) {
    if (!member || !member.id) continue;
    const studentId = String(member.studentId || '');
    if (/^\d{4,12}$/.test(studentId)) studentIdMap.set(studentId, member.id);

    const name = normalizeText(member.name).replace(/\n/g, ' ').trim();
    if (name.length >= 2) put(name, member.id, 'name');

    for (const alias of aliasList(member.aliases)) {
      const key = normalizeText(alias).replace(/\n/g, ' ').trim();
      if (key.length >= 2) put(key, member.id, 'alias');
    }
  }

  const keys = [...index.keys()];
  for (const key of keys) {
    index.get(key).hasLongerKey = keys.some(
      (other) => other.length > key.length && other.startsWith(key),
    );
  }
  const sortedKeys = keys.sort((a, b) => b.length - a.length || a.localeCompare(b));

  return { index, studentIdMap, sortedKeys };
}

function isWeak(text, position, keyLength) {
  const run = text.slice(position + keyLength).match(HAN_RUN);
  if (!run) return false;
  const chars = run[0];
  for (let length = 1; length <= chars.length; length += 1) {
    if (WEAK_SUFFIXES.has(chars.slice(0, length))) return false;
  }
  return true;
}

export function buildMatcher({ members = [] } = {}) {
  const { index, studentIdMap, sortedKeys } = buildIndex(members);

  // §3.5 学号锚定：4–12 位数字串命中才锚定，段级、一次。
  function anchorStudentId(cleaned) {
    const pattern = /\d{4,12}/g;
    let match = pattern.exec(cleaned);
    while (match) {
      const memberId = studentIdMap.get(match[0]);
      if (memberId) return { memberId, studentId: match[0] };
      match = pattern.exec(cleaned);
    }
    return null;
  }

  // §3.6 姓名扫描：最长优先消费，hasLongerKey 时做右邻保护；
// 右邻是汉字且落在后缀白名单里则放行（「张一已阅」不算被「张一一」包裹）。
  function scanName(cleaned) {
    const hits = [];
    let position = 0;
    while (position < cleaned.length) {
      let matched = false;
      for (const key of sortedKeys) {
        if (!cleaned.startsWith(key, position)) continue;
        const entry = index.get(key);
        if (entry.hasLongerKey) {
          const next = cleaned[position + key.length] || '';
          if (next && TRANSITION_CHAR.test(next)) {
            // 白名单放行只认汉字右邻；字母数字右邻仍按 §3.6 B 拦截。
            const whitelisted = /\p{Script=Han}/u.test(next) && !isWeak(cleaned, position, key.length);
            if (!whitelisted) continue;
          }
        }
        hits.push({ key, entry, position, weak: isWeak(cleaned, position, key.length) });
        position += key.length;
        matched = true;
        break;
      }
      if (!matched) position += 1;
    }
    return hits;
  }

  function blankResult(source) {
    return {
      source,
      completed: [],
      ambiguous: [],
      unrecognized: [],
      weak: [],
      stats: { segments: 0, matched: 0, durationMs: 0 },
    };
  }

  // §3.7 / §3.8：按 memberId 聚合，重复只加 occurrenceCount。
  function collect(source, items, allowWeak, startedAt) {
    const completedMap = new Map();
    const ambiguousMap = new Map();
    const unrecognized = [];
    const weak = [];
    let matchedSegments = 0;

    const addCompleted = (memberId, via, evidence, weakHit) => {
      const existing = completedMap.get(memberId);
      if (existing) {
        existing.occurrenceCount += 1;
        existing.weak = existing.weak && weakHit;
        if (via === 'studentId') existing.via = 'studentId';
        return;
      }
      completedMap.set(memberId, {
        memberId,
        via,
        evidence,
        occurrenceCount: 1,
        weak: weakHit,
      });
    };

    const addAmbiguous = (entry, evidence) => {
      const record = ambiguousMap.get(entry.key)
        || { key: entry.key, candidateMemberIds: [...entry.memberIds], evidence: [] };
      if (record.evidence.length < 3 && !record.evidence.includes(evidence)) {
        record.evidence.push(evidence);
      }
      ambiguousMap.set(entry.key, record);
    };

    for (const item of items) {
      const evidence = clip(item.evidence ?? item.raw, 40);
      const anchor = anchorStudentId(item.cleaned);
      const hits = scanName(item.cleaned);

      if (anchor) {
        // 已锚定段仍扫描，但姓名命中只作参考，不计完成、不进歧义。
        addCompleted(anchor.memberId, 'studentId', evidence, false);
        matchedSegments += 1;
        continue;
      }

      if (!hits.length) {
        if (item.cleaned.length >= 2) {
          unrecognized.push({ ordinal: item.ordinal, text: item.unrecognizedText ?? item.cleaned });
        }
        continue;
      }

      matchedSegments += 1;
      for (const hit of hits) {
        const entry = hit.entry;
        if (entry.memberIds.length > 1) {
          addAmbiguous(entry, evidence);
          continue;
        }
        addCompleted(entry.memberIds[0], entry.via, evidence, hit.weak);
        if (allowWeak && hit.weak) weak.push({ memberId: entry.memberIds[0], evidence });
      }
    }

    return {
      source,
      completed: [...completedMap.values()],
      ambiguous: [...ambiguousMap.values()],
      unrecognized,
      weak: allowWeak ? weak : [],
      stats: {
        segments: items.length,
        matched: matchedSegments,
        durationMs: Math.max(0, now() - startedAt),
      },
    };
  }

  function matchAll(rawText, opts = {}) {
    const startedAt = now();
    const allowWeak = opts.allowWeak !== false;
    const maxChars = Number(opts.maxInputChars) > 0 ? Number(opts.maxInputChars) : DEFAULT_MAX_INPUT_CHARS;
    let text = String(rawText ?? '');
    if (text.length > maxChars) text = text.slice(0, maxChars);

    const segments = splitSegments(text, {
      studentIds: new Set(studentIdMap.keys()),
      maxIndexDigits: 3,
    }).map((segment) => ({
      ordinal: segment.ordinal,
      raw: segment.raw,
      cleaned: segment.cleaned,
    }));

    return collect('text', segments, allowWeak, startedAt);
  }

  function matchFiles(files = []) {
    const startedAt = now();
    const items = files.map((file, position) => ({
      ordinal: position + 1,
      raw: String(file?.name ?? ''),
      cleaned: cleanFileName(file?.name),
      unrecognizedText: String(file?.name ?? ''),
    }));
    const result = blankResult('files');
    const completedMap = new Map();
    const ambiguousMap = new Map();
    let matchedFiles = 0;

    const addCompleted = (memberId, via, evidence) => {
      const existing = completedMap.get(memberId);
      if (existing) {
        existing.occurrenceCount += 1;
        return;
      }
      completedMap.set(memberId, {
        memberId,
        via,
        evidence: clip(evidence, 40),
        occurrenceCount: 1,
        weak: false,
      });
    };

    for (const item of items) {
      const found = item.cleaned ? findKeyInName(item.cleaned, sortedKeys) : null;
      if (!found) {
        result.unrecognized.push({ ordinal: item.ordinal, text: item.unrecognizedText });
        continue;
      }
      matchedFiles += 1;
      const entry = index.get(found.key);
      if (entry.memberIds.length > 1) {
        const record = ambiguousMap.get(found.key)
          || { key: found.key, candidateMemberIds: [...entry.memberIds], evidence: [] };
        const evidence = clip(item.unrecognizedText, 40);
        if (record.evidence.length < 3 && !record.evidence.includes(evidence)) {
          record.evidence.push(evidence);
        }
        ambiguousMap.set(found.key, record);
        continue;
      }
      addCompleted(entry.memberIds[0], entry.via, item.unrecognizedText);
    }

    result.completed = [...completedMap.values()];
    result.ambiguous = [...ambiguousMap.values()];
    result.weak = [];
    result.stats = {
      segments: items.length,
      matched: matchedFiles,
      durationMs: Math.max(0, now() - startedAt),
    };
    return result;
  }

  function matchSegment(segmentText) {
    const normalized = normalizeText(segmentText).replace(/\n/g, ' ').trim();
    const cleaned = normalized.replace(/^@+/, '').trim();
    const evidence = clip(normalized, 40);
    const anchor = anchorStudentId(cleaned);
    if (anchor) {
      return [{
        memberId: anchor.memberId,
        candidateMemberIds: [],
        via: 'studentId',
        key: anchor.studentId,
        evidence,
        weak: false,
      }];
    }
    return scanName(cleaned).map((hit) => ({
      memberId: hit.entry.memberIds.length === 1 ? hit.entry.memberIds[0] : null,
      candidateMemberIds: hit.entry.memberIds.length > 1 ? [...hit.entry.memberIds] : [],
      via: hit.entry.via,
      key: hit.key,
      evidence,
      weak: hit.weak,
    }));
  }

  return {
    matchAll,
    matchFiles,
    matchSegment,
    anchorStudentId,
  };
}
