/* ============================================================
   健康档案 · 指标库（P3）：77 项定义，从旧站 metrics.js 迁移
   ★ 判定必需字段 + 简短说明；长篇科普不搬（控制单文件体积）
   ★ target = 维持性血透常用控制目标（参考 KDIGO/KDOQI 与中国血液净化 SOP），
     不是化验单健康人参考区间，也不是个人医嘱
   ★ 派生指标（computed）由 calc 现算，不入库
   ============================================================ */
import { METRICS } from './metricsData.js';

export { METRICS };
export const METRIC_BY_ID = new Map(METRICS.map(m => [m.id, m]));

/** 派生指标定义：id → 计算函数名（实现在 calc.js，这里只声明依赖）
 *  ★ 注意：spKt/V 与 URR **不在这里** —— 它们早在指标库里就是正式指标
 *    （`metricsData.js` 的「透析充分性」分类，`target` 1.2 / 65）。
 *    它们只是缺"值来源"：化验单上通常没有这一行，得由透前/透后尿素氮算出来。
 *    所以 `calc.metricSeries` 对这两个 id 特判走 `labAdequacy`，而不是往这里加一份
 *    重复定义 —— 加过一版，下拉里立刻出现两个同名项，且 desc 取到的是另一份。
 *  ★ 2026-12-10：指标库里与这里重名 / 同 id 的 5 项已删（tsat、ca_corr、caip、bmi、uf_rate）。
 *    不删的话下拉里有两个「校正钙」「转铁蛋白饱和度」，手填值还会被现算值静默替换；
 *    uf_rate 声称"自动计算"但 calc 从没产出过它，是纯手填的派生量，违反铁律一。
 *    这四项的说明文字挪进 desc，别丢。 */
export const COMPUTED = [
  { id: 'ca_corr', name: '校正钙', unit: 'mmol/L', dec: 2, cat: '骨代谢/CKD-MBD', target: [2.10, 2.55], deps: ['ca', 'alb'], fn: 'caCorrected',
    desc: '自动按白蛋白校正，比原始血钙更可靠' },
  { id: 'ca_p', name: '钙磷乘积', unit: 'mg²/dL²', dec: 0, cat: '骨代谢/CKD-MBD', target: [null, 55], deps: ['ca', 'p'], fn: 'caProduct',
    desc: '自动计算：血钙×4.008、血磷×3.097 换成 mg/dL 后相乘（血磷不乘4）。一般希望 <55；帕立骨化醇说明书把持续 >65 作为减量/停药线' },
  { id: 'tsat_calc', name: '转铁蛋白饱和度', unit: '%', dec: 1, cat: '铁代谢', target: [20, 45], deps: ['fe', 'tibc', 'uibc'], fn: 'tsat',
    desc: '自动计算：血清铁 ÷ 总铁结合力。原单没报总铁结合力时，按恒等式 TIBC = 血清铁 + 未饱和铁结合力 推算；<20% 提示缺铁' },
  { id: 'bmi_calc', name: 'BMI', unit: 'kg/m²', dec: 1, cat: '体重与血压', target: [18.5, 24], deps: ['drywt', 'height'], fn: 'bmi',
    desc: '自动计算：干体重 ÷ 身高²（身高在「目标设置·数据」的基本信息里填）。透析患者 BMI 略高一点通常更有利，<18.5 才需要担心营养不良' }
];

/** 分类顺序（报告按此分组） */
export const CATS = [...new Set(METRICS.map(m => m.cat))];

/** 取指标定义（含派生） */
export function metricOf(id) {
  return METRIC_BY_ID.get(id) || COMPUTED.find(c => c.id === id) || null;
}

/** 有效目标：个人 overrides 优先，其次指标库 target */
export function targetOf(id, overrides) {
  const ov = overrides && overrides[id];
  if (Array.isArray(ov) && ov.length === 2) return ov;
  const m = metricOf(id);
  return m && Array.isArray(m.target) ? m.target : null;
}

/** 格式化指标值 */
export function fmtMetric(id, v) {
  if (v == null) return '—';
  const m = metricOf(id);
  const dec = m ? m.dec : 1;
  return Number(v).toFixed(dec);
}

/** 目标文案 */
export function targetText(id, overrides) {
  const t = targetOf(id, overrides);
  if (!t) return '无统一目标';
  const m = metricOf(id);
  const f = v => v == null ? '' : Number(v).toFixed(m ? m.dec : 1);
  if (t[0] != null && t[1] != null) return `${f(t[0])}–${f(t[1])}`;
  if (t[1] != null) return `≤${f(t[1])}`;
  return `≥${f(t[0])}`;
}