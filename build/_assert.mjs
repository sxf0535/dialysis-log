/* 断言小工具（给 build/verify_*.mjs 共用；不带 verify_ 前缀，run_tests 不会把它当脚本跑）

   ★ 2026-12-10：原来的「无 NaN」断言写成 !JSON.stringify(x).includes('NaN')。
     JSON.stringify 把 NaN 序列化成 null，所以那三个字永远不会出现 —— 4 条断言恒真，
     是装饰不是检查。改成递归找非有限数（NaN 与 ±Infinity 都算）。 */
export function hasBadNumber(v, seen = new Set()) {
  if (typeof v === 'number') return !Number.isFinite(v);
  if (!v || typeof v !== 'object') return false;
  if (seen.has(v)) return false;            // 环引用
  seen.add(v);
  if (Array.isArray(v)) return v.some(x => hasBadNumber(x, seen));
  return Object.values(v).some(x => hasBadNumber(x, seen));
}

/** v 里（含嵌套）没有任何 NaN / Infinity */
export const noNaN = v => !hasBadNumber(v);
