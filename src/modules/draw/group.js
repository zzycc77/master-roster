// §6：抽人与均衡分组。纯函数，无种子；测试只断言不变量，不断言具体分组。

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function uniqueIds(memberIds) {
  return [...new Set((memberIds || []).filter((id) => typeof id === 'string' && id))];
}

// §6.1：对池做 Fisher–Yates，取前 n；不重复抽取由 drawNoRepeat 负责。
export function draw(memberIds, n) {
  const pool = uniqueIds(memberIds);
  const count = Math.max(0, Math.min(Math.floor(Number(n) || 0), pool.length));
  shuffle(pool);
  return pool.slice(0, count);
}

// §6.1：抽中者从 remaining 移除；n 超过池时按池全出，UI 负责先确认。
export function drawNoRepeat(pool, n) {
  const ids = uniqueIds(pool);
  const count = Math.max(0, Math.min(Math.floor(Number(n) || 0), ids.length));
  shuffle(ids);
  return { picked: ids.slice(0, count), remaining: ids.slice(count) };
}

function groupQuotas(n, groupCount) {
  const capacity = new Array(groupCount).fill(Math.floor(n / groupCount));
  const extra = n % groupCount;
  const lucky = shuffle([...Array(groupCount).keys()]).slice(0, extra);
  for (const index of lucky) capacity[index] += 1;
  return capacity;
}

function tagListOf(member) {
  return Array.isArray(member.tags) ? member.tags.filter((tag) => typeof tag === 'string' && tag) : [];
}

// §6.3：M/F/X 分桶，桶内按标签数降序；每轮按当前方向逐组发一张，方向在首尾之间切换，跳过已满组。
function dealBuckets(groups, capacity, buckets, groupCount) {
  const forward = [...Array(groupCount).keys()];
  const backward = [...forward].reverse();
  for (const key of ['M', 'F', 'X']) {
    const bucket = buckets[key];
    if (!bucket.length) continue;
    let cursor = 0;
    let direction = Math.random() < 0.5 ? 1 : -1;
    while (cursor < bucket.length) {
      const order = direction === 1 ? forward : backward;
      let progress = false;
      for (const index of order) {
        if (cursor >= bucket.length) break;
        if (groups[index].memberIds.length >= capacity[index]) continue;
        groups[index].memberIds.push(bucket[cursor].id);
        cursor += 1;
        progress = true;
      }
      if (!progress) break;
      direction = -direction;
    }
  }
}

// 关闭性别均衡时只按容量顺序发牌，不按 M/F/X 分桶，避免悄悄施加性别约束。
function dealSequential(groups, capacity, members) {
  let cursor = 0;
  for (let index = 0; index < groups.length; index += 1) {
    while (groups[index].memberIds.length < capacity[index] && cursor < members.length) {
      groups[index].memberIds.push(members[cursor].id);
      cursor += 1;
    }
  }
}

// P1：仅统计 M/F，含 X 的组不做性别偏差断言。
function genderDeviationFrom(counts, groupCount) {
  let totalM = 0;
  let totalF = 0;
  for (const row of counts) {
    totalM += row.M;
    totalF += row.F;
  }
  const idealM = totalM / groupCount;
  const idealF = totalF / groupCount;
  let max = 0;
  for (const row of counts) {
    if (row.X > 0) continue;
    max = Math.max(max, Math.abs(row.M - idealM), Math.abs(row.F - idealF));
  }
  return max;
}

function tagScore(tagCounts) {
  let score = 0;
  for (const counts of tagCounts.values()) {
    for (const value of counts) score += value * value;
  }
  return score;
}

// P2 报告值：每个启用标签在组间计数的总体方差之和。
function tagVariance(tagCounts, groupCount) {
  let variance = 0;
  for (const counts of tagCounts.values()) {
    const mean = counts.reduce((sum, value) => sum + value, 0) / groupCount;
    variance += counts.reduce((sum, value) => sum + (value - mean) ** 2, 0) / groupCount;
  }
  return variance;
}

// §6.3 第 4 步：两组各出一人交换，P0 不破（等量交换）、P1 不降、标签平方和下降才接受。
function tagTwoOpt(groups, memberMap, enabledTags, tagCounts, counts, groupCount, enforceGender = true) {
  if (!enabledTags.length) return;
  let currentGender = enforceGender ? genderDeviationFrom(counts, groupCount) : null;
  const totals = { M: 0, F: 0 };
  for (const row of counts) {
    totals.M += row.M;
    totals.F += row.F;
  }
  const ideal = { M: totals.M / groupCount, F: totals.F / groupCount };

  for (let round = 0; round < 200; round += 1) {
    let improvement = null;
    for (let a = 0; a < groupCount && !improvement; a += 1) {
      for (let b = a + 1; b < groupCount && !improvement; b += 1) {
        const listA = groups[a].memberIds;
        const listB = groups[b].memberIds;
        for (let i = 0; i < listA.length && !improvement; i += 1) {
          for (let j = 0; j < listB.length; j += 1) {
            const memberA = memberMap.get(listA[i]);
            const memberB = memberMap.get(listB[j]);
            if (!memberA || !memberB) continue;
            const tagsA = tagListOf(memberA);
            const tagsB = tagListOf(memberB);
            if (tagsA.join('\u0000') === tagsB.join('\u0000')) continue;

            let delta = 0;
            for (const tag of enabledTags) {
              const hasA = tagsA.includes(tag);
              const hasB = tagsB.includes(tag);
              if (hasA === hasB) continue;
              const ca = tagCounts.get(tag)[a];
              const cb = tagCounts.get(tag)[b];
              const na = ca + (hasB ? 1 : -1);
              const nb = cb + (hasA ? 1 : -1);
              delta += na * na + nb * nb - (ca * ca + cb * cb);
            }
            if (delta >= 0) continue;

            let nextGender = currentGender;
            if (enforceGender && memberA.gender !== memberB.gender) {
              const nextCounts = counts.map((row, index) => {
                if (index !== a && index !== b) return row;
                const copy = { ...row };
                if (memberA.gender === 'M' || memberA.gender === 'F' || memberA.gender === 'X') {
                  copy[memberA.gender] -= 1;
                }
                if (memberB.gender === 'M' || memberB.gender === 'F' || memberB.gender === 'X') {
                  copy[memberB.gender] -= 1;
                }
                return copy;
              });
              if (memberB.gender === 'M' || memberB.gender === 'F' || memberB.gender === 'X') {
                nextCounts[a][memberB.gender] += 1;
              }
              if (memberA.gender === 'M' || memberA.gender === 'F' || memberA.gender === 'X') {
                nextCounts[b][memberA.gender] += 1;
              }
              let max = 0;
              for (let index = 0; index < groupCount; index += 1) {
                if (nextCounts[index].X > 0) continue;
                max = Math.max(
                  max,
                  Math.abs(nextCounts[index].M - ideal.M),
                  Math.abs(nextCounts[index].F - ideal.F),
                );
              }
              nextGender = max;
            }
            if (enforceGender && nextGender > currentGender + 1e-9) continue;

            improvement = { a, b, i, j, nextGender };
            break;
          }
        }
      }
    }
    if (!improvement) break;

    const { a, b, i, j } = improvement;
    const idA = groups[a].memberIds[i];
    const idB = groups[b].memberIds[j];
    const memberA = memberMap.get(idA);
    const memberB = memberMap.get(idB);
    groups[a].memberIds[i] = idB;
    groups[b].memberIds[j] = idA;
    for (const tag of enabledTags) {
      const hasA = tagListOf(memberA).includes(tag);
      const hasB = tagListOf(memberB).includes(tag);
      if (hasA === hasB) continue;
      tagCounts.get(tag)[a] += hasB ? 1 : -1;
      tagCounts.get(tag)[b] += hasA ? 1 : -1;
    }
    const update = (row, member, sign) => {
      if (member.gender === 'M' || member.gender === 'F' || member.gender === 'X') {
        row[member.gender] += sign;
      }
    };
    update(counts[a], memberA, -1);
    update(counts[a], memberB, 1);
    update(counts[b], memberB, -1);
    update(counts[b], memberA, 1);
    currentGender = improvement.nextGender;
  }
}

// §6.5：同输入不同输出；失败/异常输入返回 warnings，不吞掉。
export function group({ members, by = 'count', value = 1, balance = {} } = {}) {
  const list = [];
  const seen = new Set();
  for (const member of members || []) {
    if (!member || !member.id || seen.has(member.id)) continue;
    seen.add(member.id);
    list.push(member);
  }
  const n = list.length;
  const warnings = [];
  const suggestedGroups = [];
  const genderEnabled = balance.gender !== false;
  if (!n) {
    return {
      groups: [],
      report: {
        sizeSpread: 0,
        genderDeviation: genderEnabled ? 0 : null,
        tagDeviation: null,
        genderEnabled,
        tagsEnabled: false,
        suggestedGroups,
      },
      warnings: ['名册为空，先添加成员。'],
    };
  }

  const enabledTags = [...new Set((balance.tags || []).filter((tag) => typeof tag === 'string' && tag))];
  const rawValue = Math.round(Number(value) || 1);

  let groupCount;
  if (by === 'size') {
    const size = Math.max(1, rawValue);
    groupCount = Math.max(1, Math.min(n, Math.round(n / size)));
    if (n % size !== 0) {
      const lower = Math.max(1, Math.floor(n / size));
      const upper = Math.max(1, Math.ceil(n / size));
      const options = [...new Set([lower, upper])].map((count) => ({
        count,
        min: Math.floor(n / count),
        max: Math.ceil(n / count),
      }));
      suggestedGroups.push(...options.map((item) => item.count));
      const label = options
        .map((item) => `${item.count} 组（${item.min === item.max ? item.min : `${item.min}–${item.max}`} 人）`)
        .join('或 ');
      warnings.push(`${n} 人无法均分为每组 ${size} 人。建议 ${label}。`);
    }
  } else {
    groupCount = Math.max(1, Math.min(n, rawValue));
    if (rawValue > n) warnings.push(`${n} 人最多分 ${n} 组，已按 ${n} 组生成。`);
  }

  const capacity = groupQuotas(n, groupCount);
  const groups = Array.from({ length: groupCount }, (_, index) => ({ index, memberIds: [] }));

  const memberMap = new Map(list.map((member) => [member.id, member]));
  const ordered = shuffle([...list]).sort((a, b) => tagListOf(b).length - tagListOf(a).length);
  if (genderEnabled) {
    const buckets = { M: [], F: [], X: [] };
    for (const member of ordered) {
      const key = member.gender === 'M' || member.gender === 'F' ? member.gender : 'X';
      buckets[key].push(member);
    }
    dealBuckets(groups, capacity, buckets, groupCount);
  } else {
    dealSequential(groups, capacity, ordered);
  }

  const counts = groups.map(() => ({ M: 0, F: 0, X: 0 }));
  for (const groupItem of groups) {
    for (const id of groupItem.memberIds) {
      const member = memberMap.get(id);
      const key = member.gender === 'M' || member.gender === 'F' ? member.gender : 'X';
      counts[groupItem.index][key] += 1;
    }
  }
  const tagCounts = new Map(enabledTags.map((tag) => [tag, new Array(groupCount).fill(0)]));
  for (const groupItem of groups) {
    for (const id of groupItem.memberIds) {
      for (const tag of tagListOf(memberMap.get(id))) {
        if (tagCounts.has(tag)) tagCounts.get(tag)[groupItem.index] += 1;
      }
    }
  }

  // 只有启用标签时才做标签交换；性别约束是否保留由开关决定。
  if (enabledTags.length) {
    tagTwoOpt(groups, memberMap, enabledTags, tagCounts, counts, groupCount, genderEnabled);
  }

  const sizes = groups.map((item) => item.memberIds.length);
  const sizeSpread = Math.max(...sizes) - Math.min(...sizes);
  // 关闭性别均衡时不报偏差，避免出现「性别偏差 0」这种假数值。
  const genderDeviation = genderEnabled ? genderDeviationFrom(counts, groupCount) : null;
  const tagDeviation = enabledTags.length ? tagVariance(tagCounts, groupCount) : null;

  if (sizeSpread > 1) warnings.push(`人数差 ${sizeSpread} 人，超过 1 人。`);
  return {
    groups,
    report: {
      sizeSpread,
      genderDeviation,
      tagDeviation: tagDeviation === null ? null : Number(tagDeviation.toFixed(3)),
      genderEnabled,
      tagsEnabled: enabledTags.length > 0,
      suggestedGroups,
    },
    warnings,
  };
}
