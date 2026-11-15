import { layoutChecks } from './layout.mjs';
import { uiChecks } from './ui.mjs';
import { printChecks } from './print.mjs';

// 顺序即输出顺序：先快的布局/交互，最后跑需要导出 PDF 的打印项。
export const checks = [...layoutChecks, ...uiChecks, ...printChecks];
