// 分组卡片的固定 6 套外观：左边线 4px + 标题点。
// 这套色不跟屏幕主题走，也不走 --accent；超过 6 组循环使用。

export const GROUP_SKINS = [
  { index: 1, name: '青灰蓝', color: '#3a5f7a', style: 'solid' },
  { index: 2, name: '金赭', color: '#8a6420', style: 'dashed' },
  { index: 3, name: '松绿', color: '#2f6a4f', style: 'dotted' },
  { index: 4, name: '绛红', color: '#7a3d5c', style: 'long-dash' },
  { index: 5, name: '石蓝', color: '#4a4f8a', style: 'dash-dot' },
  { index: 6, name: '褐灰', color: '#5c5348', style: 'double' },
];

export const GROUP_SKIN_COUNT = GROUP_SKINS.length;

// 组序号从 0 开始：第 1 组 → 第 1 套，第 7 组 → 第 1 套。
export function skinForGroup(index) {
  const safe = Number.isFinite(Number(index)) ? Math.trunc(Number(index)) : 0;
  return GROUP_SKINS[((safe % GROUP_SKIN_COUNT) + GROUP_SKIN_COUNT) % GROUP_SKIN_COUNT];
}

export function skinClass(skin) {
  return `draw-group--skin${skin.index}`;
}
