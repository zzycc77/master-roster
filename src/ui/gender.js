// 性别符号与称呼共用一份：工作台、座位表、打印都从这里取，避免各页符号不一致。
export const GENDER_SYMBOL = { M: '▲', F: '●', X: '■' };
export const GENDER_LABEL = { M: '男', F: '女', X: '未填' };

export function genderKey(gender) {
  return gender === 'M' || gender === 'F' ? gender : 'X';
}
