// 45 人样例名册。学号 22030101–22030145 连续，女 24 / 男 21；
// 含两个张伟、张一 / 张一一、生僻字沈翀 / 赵筠，以及被接龙覆盖的 14 人。
export const DEMO_ROSTER = {
  name: '高一（3）班',
  members: [
    { name: '张一', studentId: '22030101', gender: 'M', tags: [], aliases: [] },
    { name: '张一一', studentId: '22030102', gender: 'F', tags: ['前排照顾'], aliases: [] },
    { name: '王梓轩', studentId: '22030103', gender: 'M', tags: [], aliases: ['轩轩妈妈', '王总'] },
    { name: '李四', studentId: '22030104', gender: 'M', tags: [], aliases: [] },
    { name: '张伟', studentId: '22030105', gender: 'M', tags: [], aliases: [] },
    { name: '李思远', studentId: '22030106', gender: 'M', tags: [], aliases: ['思远爸爸'] },
    { name: '陈嘉怡', studentId: '22030107', gender: 'F', tags: [], aliases: [] },
    { name: '刘子涵', studentId: '22030108', gender: 'F', tags: [], aliases: [] },
    { name: '沈翀', studentId: '22030109', gender: 'F', tags: ['前排照顾'], aliases: [] },
    { name: '赵筠', studentId: '22030110', gender: 'F', tags: [], aliases: [] },
    { name: '周雨桐', studentId: '22030111', gender: 'F', tags: [], aliases: [] },
    { name: '吴浩然', studentId: '22030112', gender: 'M', tags: ['体育委员'], aliases: [] },
    { name: '徐若曦', studentId: '22030113', gender: 'F', tags: [], aliases: [] },
    { name: '何佳琪', studentId: '22030114', gender: 'F', tags: ['前排照顾'], aliases: [] },
    { name: '郑一鸣', studentId: '22030115', gender: 'M', tags: [], aliases: [] },
    { name: '孙雨欣', studentId: '22030116', gender: 'F', tags: [], aliases: [] },
    { name: '马俊杰', studentId: '22030117', gender: 'M', tags: [], aliases: [] },
    { name: '朱佳颖', studentId: '22030118', gender: 'F', tags: [], aliases: [] },
    { name: '胡文涛', studentId: '22030119', gender: 'M', tags: [], aliases: [] },
    { name: '郭雅静', studentId: '22030120', gender: 'F', tags: [], aliases: [] },
    { name: '林志强', studentId: '22030121', gender: 'M', tags: [], aliases: [] },
    { name: '高欣怡', studentId: '22030122', gender: 'F', tags: [], aliases: [] },
    { name: '罗嘉豪', studentId: '22030123', gender: 'M', tags: [], aliases: [] },
    { name: '梁诗涵', studentId: '22030124', gender: 'F', tags: [], aliases: [] },
    { name: '谢明轩', studentId: '22030125', gender: 'M', tags: [], aliases: [] },
    { name: '唐雨萱', studentId: '22030126', gender: 'F', tags: [], aliases: [] },
    { name: '张伟', studentId: '22030127', gender: 'M', tags: [], aliases: [] },
    { name: '许晨阳', studentId: '22030128', gender: 'M', tags: [], aliases: [] },
    { name: '邓雅雯', studentId: '22030129', gender: 'F', tags: [], aliases: [] },
    { name: '冯子豪', studentId: '22030130', gender: 'M', tags: [], aliases: [] },
    { name: '曹欣然', studentId: '22030131', gender: 'F', tags: [], aliases: [] },
    { name: '彭诗琪', studentId: '22030132', gender: 'F', tags: [], aliases: [] },
    { name: '董浩', studentId: '22030133', gender: 'M', tags: [], aliases: [] },
    { name: '袁莉', studentId: '22030134', gender: 'F', tags: [], aliases: [] },
    { name: '潘悦', studentId: '22030135', gender: 'F', tags: [], aliases: [] },
    { name: '蒋雯', studentId: '22030136', gender: 'F', tags: [], aliases: [] },
    { name: '蔡骏', studentId: '22030137', gender: 'M', tags: [], aliases: [] },
    { name: '余静', studentId: '22030138', gender: 'F', tags: [], aliases: [] },
    { name: '杜鹃', studentId: '22030139', gender: 'F', tags: [], aliases: [] },
    { name: '戴维', studentId: '22030140', gender: 'M', tags: [], aliases: [] },
    { name: '邵兵', studentId: '22030141', gender: 'M', tags: [], aliases: [] },
    { name: '汪琴', studentId: '22030142', gender: 'F', tags: [], aliases: [] },
    { name: '石磊', studentId: '22030143', gender: 'M', tags: [], aliases: [] },
    { name: '贾茹', studentId: '22030144', gender: 'F', tags: [], aliases: [] },
    { name: '欧阳文博', studentId: '22030145', gender: 'M', tags: [], aliases: [] },
  ],
};

// §7.2 的 19 行接龙原文，保留重发、学号、家属昵称、同名与全角序号。
export const DEMO_CHECK_TEXT = `1. 张一一已阅
2. 张一 已阅
3. 22030105 张伟
4. 张伟
5. 轩轩妈妈 收到
6. 王总接龙
7. 王梓轩
8. @李四 ✅
9. ９. 沈翀（已交）
10、赵筠
  11.  张伟  
12. 明天带跳绳
13. 陈嘉怡 🌹
14. 刘子涵 👍
15. 周雨桐 已阅
16. 吴浩然
17. 徐若曦 收到
18. 何佳琪 🌹
19. 郑一鸣 已阅`;

// §7.2 的预期数字，单测直接断言。
export const DEMO_CHECK_EXPECTED = {
  completed: 14,
  completedNames: [
    '张一一', '张一', '张伟', '王梓轩', '李四', '沈翀', '赵筠',
    '陈嘉怡', '刘子涵', '周雨桐', '吴浩然', '徐若曦', '何佳琪', '郑一鸣',
  ],
  ambiguous: 1,
  ambiguousKey: '张伟',
  ambiguousEvidence: 2,
  unrecognized: 1,
  unrecognizedText: '明天带跳绳',
  weak: 0,
  missing: 31,
};
