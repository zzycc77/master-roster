// 已有页面：#/roster 名册工作台、#/check 收齐核对、#/seats 排座与桌签、#/draw 抽人分组；其余 hash 一律回到名册。
export const ROUTE_ROSTER = '#/roster';
export const ROUTE_CHECK = '#/check';
export const ROUTE_SEATS = '#/seats';
export const ROUTE_DRAW = '#/draw';

export function onRouteChange(fn) {
  window.addEventListener('hashchange', fn);
}
