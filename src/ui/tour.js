// 首页一次性使用说明。标记只放本地，不进备份，也不占用 rds: 前缀。
export const TOUR_KEY = 'rosterdesk:ui:tour:v1';

export function tourSeen(storage) {
  try {
    return storage?.getItem(TOUR_KEY) === '1';
  } catch {
    return false;
  }
}

export function markTourSeen(storage) {
  try {
    storage?.setItem(TOUR_KEY, '1');
  } catch {
    // 本地存储不可用时静默跳过，不阻断使用。
  }
}

export const TOUR_ITEMS = [
  {
    title: '名册',
    text: '一份名单反复用。姓名、编号、别名、标签，粘贴导入或逐个添加。',
  },
  {
    title: '收齐核对',
    text: '粘贴接龙或拖入文件，对照名册分出已交、待确认、未交，可存记录复盘。',
  },
  {
    title: '排座与桌签',
    text: '按行列排座位，可锁前排、避开冲突；桌签按 A4 八卡位打印。',
  },
  {
    title: '抽人与分组',
    text: '随机抽人且不重复；按组数或人数分组，可做性别与标签均衡。',
  },
];

export function tourBodyHtml() {
  return `
    <div class="tour">
      <dl class="tour__list">
        ${TOUR_ITEMS.map((item) => `
          <div class="tour__item">
            <dt class="tour__term">${item.title}</dt>
            <dd class="tour__desc">${item.text}</dd>
          </div>
        `).join('')}
      </dl>
      <p class="tour__privacy">数据只保存在这台设备的浏览器里，不上传。</p>
    </div>
  `;
}
