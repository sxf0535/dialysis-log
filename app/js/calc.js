/* ============================================================
   健康档案 · calc：全部派生计算的唯一真相（v2 §3.5）
   ★ 派生值一律不入库。任何页面要派生值，只能调这里。
   ★ 已验证系数直接沿用：钙磷乘积 Ca×4.008 / P×3.097（曾错写×4）、
     TSAT 无 TIBC 时按 Fe+UIBC 恒等式回退。
   参考线来自公开指南与共识，非个人医嘱；只描述事实，不给建议。
   ============================================================ */
import { num } from './schema.js';

/** 四舍五入到 d 位（避免浮点误差；不用裸 toFixed 做运算） */
export function round(v, d = 1) {
  if (v == null || !Number.isFinite(v)) return null;
  const f = Math.pow(10, d);
  return Math.round(v * f) / f;
}
export function fmt(v, d = 1) {
  return v == null ? '—' : Number(v).toFixed(d);
}

/* ── 血压分级：顺序判定，命中即止（现有已验证正本） ──
   注意：不可写成并列区间，否则 130–139/85–89 会与"正常"重叠。 */
export function gradeBp(sys, dia) {
  const s = num(sys), d = num(dia);
  if (s == null || d == null) return { id: 'none', name: '—', lvl: 'none' };
  if (s >= 180 || d >= 110) return { id: 'g3', name: '3级高血压', lvl: 'bad' };
  if (s >= 160 || d >= 100) return { id: 'g2', name: '2级高血压', lvl: 'bad' };
  if (s >= 140 || d >= 90)  return { id: 'g1', name: '1级高血压', lvl: 'bad' };
  if (s < 90 || d < 60)     return { id: 'low', name: '偏低', lvl: 'warn' };
  if (s >= 120 || d >= 80)  return { id: 'hn', name: '正常高值', lvl: 'warn' };
  return { id: 'ok', name: '正常', lvl: 'ok' };
}
/** 平均动脉压 */
export function map(sys, dia) {
  const s = num(sys), d = num(dia);
  return s != null && d != null ? round(d + (s - d) / 3, 1) : null;
}

/* ── 容量：透析核心派生 ── */
/** 透析间期增重 kg = 透前体重 − 上次透后体重 */
export function idwg(preWt, lastPostWt) {
  const a = num(preWt), b = num(lastPostWt);
  return a != null && b != null ? round(a - b, 2) : null;
}
/** 间期增重占干体重 % ；参考 <5% */
export function idwgPct(preWt, lastPostWt, dryWt) {
  const g = idwg(preWt, lastPostWt), dw = num(dryWt);
  return g != null && dw ? round(g / dw * 100, 1) : null;
}
/** 拟脱水量 mL = (透前体重 − 干体重) × 1000 */
export function targetUf(preWt, dryWt) {
  const a = num(preWt), b = num(dryWt);
  return a != null && b != null ? round((a - b) * 1000, 0) : null;
}
/** 超滤率 mL/kg/h = 实际脱水(mL) ÷ 干体重(kg) ÷ 实际时长(h)；参考 ≤13 */
export function ufRate(actualUfMl, dryWt, hours) {
  const uf = num(actualUfMl), dw = num(dryWt), h = num(hours);
  return uf != null && dw && h ? round(uf / dw / h, 1) : null;
}

/**
 * 脱水量建议范围（参考线，不是医嘱）。
 *  三条约束取交集，hi 取最严的一条：
 *   - 超滤率 ≤13 mL/kg/h      → maxUfr = 13 × 干体重 × 时长
 *   - 单次脱水 ≤ 干体重 5%    → maxPct = 干体重 × 0.05 × 1000（硬上限）
 *   - 单次脱水 ≤ 干体重 3%    → comfy  （舒适线，仅作提示）
 *  need = 脱到干体重所需 mL = (透前体重 − 干体重) × 1000
 *  minHours = 若一定要脱 need，按超滤率上限反算的最短时长
 *  over = need 超出 hi 的量（>0 说明这次涨水/时长组合本身超限）
 */
export function ufAdvice(preWt, dryWt, hours, needMl = null) {
  const p = num(preWt), dw = num(dryWt), h = num(hours);
  const none = {
    need: null, maxUfr: null, maxPct: null, comfy: null,
    hi: null, hiBy: '', minHours: null, over: null
  };
  if (dw == null || !dw) return none;
  /* needMl 直接给（手填涨水量 ×1000）时优先用它；
     否则退回老口径 (透前体重 − 干体重) × 1000，兼容历史数据。 */
  const need = needMl != null && num(needMl) != null ? round(num(needMl), 0)
    : (p != null ? round((p - dw) * 1000, 0) : null);
  const maxUfr = h != null && h > 0 ? round(REF.ufRate * dw * h, 0) : null;
  const maxPct = round(dw * 0.05 * 1000, 0);
  const comfy = round(dw * 0.03 * 1000, 0);
  let hi, hiBy;
  if (maxUfr != null && maxUfr <= maxPct) { hi = maxUfr; hiBy = 'ufr'; }
  else if (maxUfr != null) { hi = maxPct; hiBy = 'pct'; }
  else { hi = maxPct; hiBy = 'pct'; }
  const minHours = need != null && need > 0 ? round(need / (REF.ufRate * dw), 1) : null;
  const over = need != null && hi != null && need > hi ? round(need - hi, 0) : null;
  return { need, maxUfr, maxPct, comfy, hi, hiBy, minHours, over };
}
/** 脱水偏差 mL = 实际 − 拟脱水；±300mL 内视为达标 */
export function ufDeviation(actualUfMl, targetUfMl) {
  const a = num(actualUfMl), b = num(targetUfMl);
  return a != null && b != null ? round(a - b, 0) : null;
}
/** 透后体重偏差 kg = 透后体重 − 干体重；±0.5kg */
export function postWtDeviation(postWt, dryWt) {
  const a = num(postWt), b = num(dryWt);
  return a != null && b != null ? round(a - b, 2) : null;
}
/** 体重下降 kg */
export function weightLoss(preWt, postWt) {
  const a = num(preWt), b = num(postWt);
  return a != null && b != null ? round(a - b, 2) : null;
}

/* ── 透析中低血压 IDH（共识口径：SBP 降 ≥20 或 MAP 降 ≥10，且伴症状） ── */
export function bpDrop(preSys, minSys) {
  const a = num(preSys), b = num(minSys);
  return a != null && b != null ? round(a - b, 0) : null;
}
/**
 * @param {object} p {preSys,preDia,minSys,minDia,symptoms:boolean}
 * @returns {{idh:boolean, severe:boolean, dropSys:number|null, dropMap:number|null}}
 */
export function idhJudge({ preSys, preDia, minSys, minDia, symptoms = false }) {
  const dropSys = bpDrop(preSys, minSys);
  const mPre = map(preSys, preDia), mMin = map(minSys, minDia);
  const dropMap = mPre != null && mMin != null ? round(mPre - mMin, 1) : null;
  const byDrop = (dropSys != null && dropSys >= 20) || (dropMap != null && dropMap >= 10);
  const severe = num(minSys) != null && num(minSys) < 90;
  return { idh: !!(byDrop && symptoms), severe, dropSys, dropMap };
}

/* ── 充分性 ── */
/** URR % = (透前BUN − 透后BUN) ÷ 透前BUN ×100；参考 ≥65，理想 70 */
export function urr(bunPre, bunPost) {
  const a = num(bunPre), b = num(bunPost);
  return a && b != null ? round((a - b) / a * 100, 1) : null;
}
/** 肌酐下降率 % = (透前肌酐 − 透后肌酐) ÷ 透前肌酐 ×100。
 *  ★ 2026-12-08：口径与 URR 相同（用户指定），但**不是**医学上的肌酐清除率
 *    （CrCl/Ccr 要 24h 尿量+尿肌酐或 Cockcroft-Gault，档案没有这些数据）。
 *    只是透前/透后配对的下降幅度，没有公认参考线，不参与达标判定。 */
export function creaDropRate(creaPre, creaPost) {
  const a = num(creaPre), b = num(creaPost);
  return a && b != null ? round((a - b) / a * 100, 1) : null;
}
/**
 * spKt/V Daugirdas 二代公式（机器值优先，此为无机器值时估算）
 * Kt/V = -ln(R - 0.008×t) + (4 - 3.5×R) × UF/W
 * R=透后/透前BUN，t=时长(h)，UF=超滤量(L)，W=透后体重(kg)
 */
export function spKtV(bunPre, bunPost, hours, ufMl, postWt) {
  const a = num(bunPre), b = num(bunPost), t = num(hours);
  const uf = num(ufMl), w = num(postWt);
  if (!a || b == null || !t || !w) return null;
  const R = b / a;
  const inner = R - 0.008 * t;
  if (inner <= 0) return null;
  const ufL = uf != null ? uf / 1000 : 0;
  return round(-Math.log(inner) + (4 - 3.5 * R) * (ufL / w), 2);
}

/* ── 化验派生（已验证系数，勿改） ── */
export function caCorrected(ca, alb) {
  const c = num(ca), a = num(alb);
  return c != null && a != null ? round(c + 0.02 * (40 - a), 2) : null;
}
/** 钙磷乘积 mg²/dL²：Ca mmol/L×4.008、P mmol/L×3.097（P 不是 ×4） */
export function caProduct(ca, p) {
  const c = num(ca), pp = num(p);
  return c != null && pp != null ? round(c * 4.008 * pp * 3.097, 0) : null;
}
/** TSAT %：无 TIBC 时按 TIBC = Fe + UIBC 恒等式回退 */
export function tsat(fe, tibc, uibc) {
  const f = num(fe); if (f == null) return null;
  const t = num(tibc), u = num(uibc);
  const den = t != null ? t : (u != null ? f + u : null);
  return den ? round(f / den * 100, 1) : null;
}
export function bmi(dryWt, heightCm) {
  const w = num(dryWt), h = num(heightCm);
  return w && h >= 100 ? round(w / Math.pow(h / 100, 2), 1) : null;
}

/* ── 参考线（只描述，不判断医疗决策） ── */
export const REF = {
  ufRate: 13,          // mL/kg/h
  idwgPct: 5,          // %
  urr: 65,             // %
  spKtV: 1.2,
  postWtDev: 0.5,      // kg
  ufDev: 300,          // mL
  bpPreTarget: { young: [140, 90], elder: [160, 90] },  // 参考，以医嘱为准
  caProduct: 55,
  bmi: [18.5, 24]
};

/** 统一状态判定：返回 ok/warn/bad + 说明文案（只陈述事实） */
export function judge(value, { lo = null, hi = null, nearPct = 0.12 } = {}) {
  const v = num(value);
  if (v == null) return { lvl: 'none', label: '—', dev: null };
  if ((lo == null || v >= lo) && (hi == null || v <= hi)) return { lvl: 'ok', label: '在目标内', dev: 0 };
  const dev = hi != null && v > hi ? v - hi : lo - v;
  const span = lo != null && hi != null ? hi - lo : Math.abs(hi != null ? hi : lo) * 0.5;
  const near = span > 0 && dev <= span * nearPct;
  return {
    lvl: near ? 'warn' : 'bad',
    label: hi != null && v > hi ? '高于上限' : '低于下限',
    dev: round(dev, 2)
  };
}

/* ════════════════════════════════════════════════════════════
   P1 · 日期口径与血压统计（趋势/报告的唯一计算源）
   ★ 一律用本地日期。toISOString().slice(0,10) 取的是 UTC 日，
     东八区 00:00–07:59 的记录会被算到前一天 —— 这是 P0 的隐患，此处修正。
   ════════════════════════════════════════════════════════════ */
const p2 = n => String(n).padStart(2, '0');

/** 本地日期键 YYYY-MM-DD */
export function dayKey(at) {
  const d = at instanceof Date ? at : new Date(at);
  if (!d || !isFinite(d.getTime())) return '';
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}
export function todayKey() { return dayKey(new Date()); }
/** 本地年月键 YYYY-MM（日历翻月用） */
export function monthKey(at) {
  const d = at instanceof Date ? at : new Date(at);
  if (!d || !isFinite(d.getTime())) return '';
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}`;
}
export function thisMonth() { return monthKey(new Date()); }
/** 年月键加减月数（跨年由 Date 自己进位，不手算） */
export function shiftMonth(ym, n) {
  const [y, m] = String(ym).split('-').map(Number);
  if (!y || !m) return '';
  return monthKey(new Date(y, m - 1 + (Number(n) || 0), 1));
}
/** 日期键加减天数（用本地正午构造，避开夏令时边界） */
export function addDays(key, n) {
  const [y, m, d] = String(key).split('-').map(Number);
  if (!y || !m || !d) return '';
  return dayKey(new Date(y, m - 1, d + n, 12));
}
/** b − a 的天数 */
export function dayDiff(a, b) {
  const pa = String(a).split('-').map(Number), pb = String(b).split('-').map(Number);
  if (pa.length < 3 || pb.length < 3) return 0;
  return Math.round((new Date(pb[0], pb[1] - 1, pb[2], 12) - new Date(pa[0], pa[1] - 1, pa[2], 12)) / 86400000);
}
/** 所在周的周一（ISO 周） */
export function weekStart(key) {
  const [y, m, d] = String(key).split('-').map(Number);
  if (!y || !m || !d) return '';
  const t = new Date(y, m - 1, d, 12);
  return addDays(key, -((t.getDay() + 6) % 7));
}
/** 12/04 形式的短标签
 *  ★ 2026-12-05：加格式守卫。原实现只看长度 >= 10 就按下标切，
 *    传入 "12/5 08:30"（日期+时间，10 字符）会切到时间部分 → "20/5" / "0/NaN"。
 *    现在只对真正的 YYYY-MM-DD 日期键做转换，其余原样返回。 */
export function mdLabel(key) {
  const s = String(key);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}` : s;
}
/** 带年份的轴标签：24/11/20
 *  ★ 2026-12-08：只有「月/日」时，1 月 10 日写成「1/10」、10 月 1 日写成「10/1」，
 *    在图上会被当成数值读（用户就把 10/1 看成了 10.1）。趋势图跨度常达数年，
 *    年份是必要的区分维度 —— 轴上改用这个，列表/卡片标题仍用 mdLabel（短）。 */
export function mdLabelY(key) {
  const s = String(key);
  return /^\d{4}-\d{2}-\d{2}/.test(s)
    ? `${s.slice(2, 4)}/${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`
    : s;
}
/** 时间戳（毫秒）；非法返回 null */
export function ts(at) {
  const d = at instanceof Date ? at : new Date(at);
  return d && isFinite(d.getTime()) ? d.getTime() : null;
}

/** 时间轴用：把时间戳拆成「几点」与「多久前」
 *  ★ 2026-12-05：时间轴原来一行只有一个 12/05 日期，同一天好几条看不出先后，
 *    也分不清「这是三天前还是三小时前」。算法集中放在这里，渲染层只负责拼串。
 *  ★ 自然日差而不是毫秒差：昨天 23:50 到今天 00:10 只隔 20 分钟，
 *    按毫秒算会说「20 分钟前」，但按日子看确实是「昨天」。 */
export function tlWhen(t, now) {
  if (t == null || !isFinite(t)) return { time: '', ago: '' };
  const d = new Date(t);
  const time = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  const cur = now == null ? Date.now() : now;
  const dd = dayDiff(dayKey(t), dayKey(cur));
  let ago;
  if (dd < 0) ago = '未来时间';
  else if (dd === 0) {
    const m = Math.floor((cur - t) / 60000);
    ago = m < 1 ? '刚刚' : (m < 60 ? `${m} 分钟前` : `${Math.floor(m / 60)} 小时前`);
  } else if (dd === 1) ago = '昨天';
  else if (dd < 7) ago = `${dd} 天前`;
  else if (dd < 30) ago = `${Math.floor(dd / 7)} 周前`;
  else if (dd < 365) ago = `${Math.floor(dd / 30)} 个月前`;
  else ago = `${Math.floor(dd / 365)} 年前`;
  return { time, ago };
}

/** 血压目标上限（医嘱可在 targets.bp = [高压上限, 低压上限] 覆盖） */
export const BP_TARGET = { sys: 140, dia: 90 };
/** 血压目标：用户自设（targets.bp）优先；否则按**年龄**取参考档；都没有才用默认 140/90。
 *  ★ 2026-12-06：以前 profile.birthYear 存了却没人读、REF.bpPreTarget 定义了也没人用，
 *    「出生年份」的 hint 写着"透前血压参考线按 60 岁分档"却恒用 140/90 —— 假承诺。
 *    现在真接上：≥60 岁用 elder [160,90]（老年透析患者收缩压目标普遍放宽），
 *    否则用 young [140,90]。仍是**参考线，不是医嘱**，可被 targets 覆盖。 */
export function bpTarget(targets, profile = null) {
  const t = targets && Array.isArray(targets.bp) ? targets.bp : null;
  const s = t ? num(t[0]) : null, d = t ? num(t[1]) : null;
  if (s != null && s > 0 && d != null && d > 0) return { sys: s, dia: d, from: 'user' };
  const by = num(profile && profile.birthYear);
  if (by != null && by > 1900) {
    const age = new Date().getFullYear() - by;
    const [ps, pd] = age >= 60 ? REF.bpPreTarget.elder : REF.bpPreTarget.young;
    return { sys: ps, dia: pd, from: 'age' };
  }
  return { sys: BP_TARGET.sys, dia: BP_TARGET.dia, from: 'default' };
}
/** 化验页用的有效目标：血压两项与血压页对齐，其余指标原样。
 *  ★ 2026-12-11：指标库里「收缩压（透前）/ 舒张压（透前）」写死 [110,140] / [70,90]，
 *    血压页却走 bpTarget（医嘱 → 年龄档 → 默认 140/90）—— 同一个人会在两个页面看到两套目标。
 *    这里让化验页也走 bpTarget：上限取 bpTarget；下限不设，因为血压页的达标口径只判上限
 *    （偏低由分级分布单列），化验页再设一个下限，两边的判定又会不一致。
 *    个人在化验页单独覆盖过该指标时（targets.sbp / targets.dbp），覆盖仍然优先。 */
export function labOverrides(overrides, profile = null) {
  const ov = Object.assign({}, overrides || {});
  const tg = bpTarget(overrides, profile);
  if (!Array.isArray(ov.sbp) || ov.sbp.length !== 2) ov.sbp = [null, tg.sys];
  if (!Array.isArray(ov.dbp) || ov.dbp.length !== 2) ov.dbp = [null, tg.dia];
  return ov;
}
/** 达标口径：高压 ≤ 上限 且 低压 ≤ 上限（偏低单独看分级分布，不在此排除）
 *  ★ 2026-12-11：原为严格 <，与化验页 judge（<=）在恰好等于上限时判定不一致；
 *    统一为 ≤（目标区间含边界语义），两页同口径。 */
export function bpOk(sys, dia, tg = BP_TARGET) {
  const s = num(sys), d = num(dia);
  if (s == null || d == null) return false;
  return s <= tg.sys && d <= tg.dia;
}

/** 只保留高压低压齐全的记录，按时间升序 */
export function bpValid(list) {
  return (list || [])
    .filter(r => r && num(r.sys) != null && num(r.dia) != null && ts(r.at) != null)
    .slice()
    .sort((a, b) => ts(a.at) - ts(b.at));
}

/** 取近 days 个自然日（含今天）；days 为空表示全部 */
export function bpWindow(list, days, today = todayKey()) {
  const rows = bpValid(list);
  if (!days) return rows;
  const from = addDays(today, -(days - 1));
  return rows.filter(r => { const k = dayKey(r.at); return k >= from && k <= today; });
}

const GRADE_IDS = ['ok', 'hn', 'g1', 'g2', 'g3', 'low'];
export const GRADE_ORDER = GRADE_IDS;

/** 一组血压的统计。分母 n = 高压低压齐全的记录数。 */
export function bpStats(list, tg = BP_TARGET) {
  const rows = bpValid(list);
  const n = rows.length;
  const grades = {}; GRADE_IDS.forEach(id => grades[id] = 0);
  if (!n) {
    return { n: 0, days: 0, sys: null, dia: null, hr: null, hrN: 0, mapMean: null,
      okN: 0, okRate: null, sysMin: null, sysMax: null, diaMin: null, diaMax: null,
      peak: null, trough: null, grades };
  }
  let ss = 0, ds = 0, hs = 0, hn = 0, ok = 0, ms = 0;
  let sysMin = Infinity, sysMax = -Infinity, diaMin = Infinity, diaMax = -Infinity;
  let peak = rows[0], trough = rows[0];
  const dayset = new Set();
  rows.forEach(r => {
    const s = num(r.sys), d = num(r.dia), h = num(r.hr);
    ss += s; ds += d; ms += d + (s - d) / 3;
    if (h != null) { hs += h; hn += 1; }
    if (bpOk(s, d, tg)) ok += 1;
    grades[gradeBp(s, d).id] += 1;
    if (s < sysMin) sysMin = s;
    if (s > sysMax) sysMax = s;
    if (d < diaMin) diaMin = d;
    if (d > diaMax) diaMax = d;
    if (s > num(peak.sys)) peak = r;
    if (s < num(trough.sys)) trough = r;
    dayset.add(dayKey(r.at));
  });
  return {
    n, days: dayset.size,
    sys: round(ss / n, 1), dia: round(ds / n, 1),
    hr: hn ? round(hs / hn, 1) : null, hrN: hn,
    mapMean: round(ms / n, 1),
    okN: ok, okRate: round(ok / n * 100, 1),
    sysMin, sysMax, diaMin, diaMax,
    peak: { at: peak.at, sys: num(peak.sys), dia: num(peak.dia) },
    trough: { at: trough.at, sys: num(trough.sys), dia: num(trough.dia) },
    grades
  };
}

/** 按日聚合（趋势用；日均值，空档日不补点，横轴按真实日期等比） */
export function bpDaily(list, tg = BP_TARGET, ctx = '') {
  const rows = bpValid(list).filter(r => !ctx || r.ctx === ctx);
  const map = new Map();
  rows.forEach(r => {
    const k = dayKey(r.at);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  });
  return Array.from(map.keys()).sort().map(k => {
    const g = map.get(k), st = bpStats(g, tg);
    return { date: k, n: g.length, sys: st.sys, dia: st.dia, hr: st.hr,
      okN: st.okN, okRate: st.okRate, sysMin: st.sysMin, sysMax: st.sysMax,
      diaMin: st.diaMin, diaMax: st.diaMax, grade: gradeBp(st.sys, st.dia) };
  });
}

/** 按周聚合（只列有记录的周，周一起算） */
export function bpWeekly(list, tg = BP_TARGET) {
  const rows = bpValid(list);
  const map = new Map();
  rows.forEach(r => {
    const k = weekStart(dayKey(r.at));
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  });
  return Array.from(map.keys()).sort().map(k => {
    const st = bpStats(map.get(k), tg);
    const en = addDays(k, 6);
    /* ★ 12-08：周标签起点带年份（26/12/7–12/13）。同一周跨年（12/28–1/3）时
       结束日也带年份，否则会看起来像「往回走」。 */
    const sameYear = String(k).slice(0, 4) === String(en).slice(0, 4);
    const label = `${mdLabelY(k)}–${sameYear ? mdLabel(en) : mdLabelY(en)}`;
    return { start: k, end: en, label,
      n: st.n, days: st.days, sys: st.sys, dia: st.dia, hr: st.hr, okN: st.okN, okRate: st.okRate };
  });
}

/** 按场景分组统计（顺序固定，只返回有记录的场景） */
export function bpByCtx(list, tg = BP_TARGET, ctxDefs = []) {
  const rows = bpValid(list);
  return ctxDefs.map(c => {
    const g = rows.filter(r => r.ctx === c.id);
    if (!g.length) return null;
    const st = bpStats(g, tg);
    return { id: c.id, name: c.name, n: st.n, sys: st.sys, dia: st.dia, okN: st.okN, okRate: st.okRate };
  }).filter(Boolean);
}

/** 同日透前/透后配对：两侧各取当日均值，要求透后晚于透前 */
export function bpPrePostPairs(list) {
  const rows = bpValid(list);
  const map = new Map();
  rows.forEach(r => {
    if (r.ctx !== 'preHD' && r.ctx !== 'postHD') return;
    const k = dayKey(r.at);
    if (!map.has(k)) map.set(k, { pre: [], post: [] });
    map.get(k)[r.ctx === 'preHD' ? 'pre' : 'post'].push(r);
  });
  const out = [];
  Array.from(map.keys()).sort().forEach(k => {
    const { pre, post } = map.get(k);
    if (!pre.length || !post.length) return;
    const lastPre = ts(pre[pre.length - 1].at), firstPost = ts(post[0].at);
    if (firstPost <= lastPre) return;                 // 时序不成立就不配对
    const a = bpStats(pre), b = bpStats(post);
    out.push({
      date: k, preN: pre.length, postN: post.length,
      preSys: a.sys, preDia: a.dia, postSys: b.sys, postDia: b.dia,
      dropSys: round(a.sys - b.sys, 1), dropDia: round(a.dia - b.dia, 1)
    });
  });
  return out;
}

/** 透前透后配对的汇总 */
export function prePostSummary(pairs) {
  const n = (pairs || []).length;
  if (!n) return { n: 0, preSys: null, preDia: null, postSys: null, postDia: null, dropSys: null, dropDia: null, downN: 0 };
  let a = 0, b = 0, c = 0, d = 0, down = 0;
  pairs.forEach(p => { a += p.preSys; b += p.preDia; c += p.postSys; d += p.postDia; if (p.dropSys > 0) down += 1; });
  return { n, preSys: round(a / n, 1), preDia: round(b / n, 1), postSys: round(c / n, 1), postDia: round(d / n, 1),
    dropSys: round((a - c) / n, 1), dropDia: round((b - d) / n, 1), downN: down };
}

/** 服药 / 未服药 / 未标注 三组对比（medTaken 三态，不把未标注当作未服药） */
export function bpMedSplit(list, tg = BP_TARGET) {
  const rows = bpValid(list);
  const taken = rows.filter(r => r.medTaken === true);
  const notTaken = rows.filter(r => r.medTaken === false);
  const unknown = rows.filter(r => r.medTaken !== true && r.medTaken !== false);
  const a = bpStats(taken, tg), b = bpStats(notTaken, tg);
  return {
    taken: a, notTaken: b, unknownN: unknown.length,
    diffSys: a.n && b.n ? round(a.sys - b.sys, 1) : null,
    diffDia: a.n && b.n ? round(a.dia - b.dia, 1) : null
  };
}

/** 透析日标记：有实际场次用实际日期，否则按排班推算（调用方须注明口径） */
export function dialysisMarks({ from, to, schedule = [], sessions = [] }) {
  /* ★ 2026-12-11：漏透不是"实际透析日"。原来只按日期取，漏透那场也算进去，
     血压趋势图上会被标成透析日；过滤后只剩真正做过的场次，全是漏透时退回排班推算。 */
  const actual = (sessions || []).filter(s => s && !isMissed(s)).map(s => String(s.date || '')).filter(d => d >= from && d <= to);
  if (actual.length) return { actual: true, dates: Array.from(new Set(actual)).sort() };
  const out = [];
  const span = dayDiff(from, to);
  if (span < 0 || span > 800) return { actual: false, dates: [] };
  for (let i = 0; i <= span; i++) {
    const k = addDays(from, i);
    const [y, m, d] = k.split('-').map(Number);
    if ((schedule || []).includes(new Date(y, m - 1, d, 12).getDay())) out.push(k);
  }
  return { actual: false, dates: out };
}

/* ════════════════════════════════════════════════════════════
   P2 · 排班与日历（透析板块唯一计算源）
   ★ 未来日期的排班日不算漏记 —— 还没到，不能算漏。
   ★ 漏透（missed）与漏记（排班日无记录）是两回事，分别统计。
   ════════════════════════════════════════════════════════════ */

/** 某日的排班信息：{isScheduled, shift, hours}。有 detail 用 detail，否则只看 schedule */
export function scheduleOf(profile, key) {
  const [y, m, d] = String(key).split('-').map(Number);
  if (!y || !m || !d) return { isScheduled: false, shift: '', hours: null };
  const dow = new Date(y, m - 1, d, 12).getDay();
  const det = (profile && profile.scheduleDetail) || {};
  const has = det[dow] || det[String(dow)];
  if (has) return { isScheduled: true, shift: has.shift || '', hours: num(has.hours) };
  const sch = (profile && profile.schedule) || [];
  return { isScheduled: sch.includes(dow), shift: '', hours: null };
}

/** 某月的日期网格（周一起算，含前后补齐格），每格带状态 */
export function monthGrid(year, month, { profile, sessions, today = todayKey() }) {
  const [y, m] = [Number(year), Number(month)];
  const daysInMonth = new Date(y, m, 0).getDate();
  const firstDow = new Date(y, m - 1, 1, 12).getDay();
  const lead = (firstDow + 6) % 7;              // 周一起算的前置空格
  const byDate = new Map();
  (sessions || []).forEach(s => { if (s.date) byDate.set(String(s.date), s); });

  const cells = [];
  for (let i = 0; i < lead; i++) cells.push({ blank: true });
  for (let d = 1; d <= daysInMonth; d++) {
    const key = `${y}-${p2(m)}-${p2(d)}`;
    const sch = scheduleOf(profile, key);
    const ses = byDate.get(key) || null;
    const isFuture = key > today;
    let state = 'none';
    if (ses) {
      /* ★ 2026-12-05：状态以时间戳为准，不单看存下来的 status ——
         upsertSession 不跑 normalize，刚写入的场次 status 可能还是旧值。
         进行中也是「已记录」，不再落进 done 里假装做完了；
         跨日还在 running 的（人忘了点结束）按 done 收口，只是时间未知。 */
      const ph = phaseOf(ses);
      if (isMissed(ses)) state = 'missed';
      else if (ph === 'running') state = 'running';
      else if (ses.status === 'partial') state = 'partial';
      else state = 'done';
    } else if (sch.isScheduled) {
      state = isFuture ? 'upcoming' : 'pending';   // 未来排班日 ≠ 漏记
    }
    /* 异常角标：超滤率超参考线 或 有低血压事件（只在已记录场次上判） */
    let flag = false;
    if (ses && state !== 'missed') {
      const dw = num(ses.rx && ses.rx.dryWt);
      const rate = ufRate(ses.post && ses.post.actualUf, dw, hoursOf(ses).h);
      if (rate != null && rate > REF.ufRate) flag = true;
      if ((ses.events || []).some(e => e.type === 'idh')) flag = true;
    }
    cells.push({
      blank: false, date: key, day: d, dow: new Date(y, m - 1, d, 12).getDay(),
      isToday: key === today, isFuture,
      isScheduled: sch.isScheduled, shift: sch.shift, hours: sch.hours,
      state, flag, session: ses
    });
  }
  while (cells.length % 7 !== 0) cells.push({ blank: true });
  return cells;
}

/** 月度小结。分母写清：应透 = 该月排班日数（统计口径见 asOf） */
export function monthSummary(year, month, { profile, sessions, today = todayKey(), countFuture = false }) {
  const cells = monthGrid(year, month, { profile, sessions, today }).filter(c => !c.blank);
  const inScope = countFuture ? cells : cells.filter(c => !c.isFuture);
  const scheduled = inScope.filter(c => c.isScheduled);
  const done = inScope.filter(c => c.state === 'done' || c.state === 'partial' || c.state === 'running');
  const missed = inScope.filter(c => c.state === 'missed');
  const pending = inScope.filter(c => c.state === 'pending');
  const flagged = inScope.filter(c => c.flag);
  // 非排班日却做了（临时加透）
  const extra = inScope.filter(c => !c.isScheduled && (c.state === 'done' || c.state === 'partial' || c.state === 'running'));
  return {
    scheduledN: scheduled.length, doneN: done.length, missedN: missed.length,
    pendingN: pending.length, flagN: flagged.length, extraN: extra.length,
    partialN: inScope.filter(c => c.state === 'partial').length,
    runningN: inScope.filter(c => c.state === 'running').length,
    scope: countFuture ? '全月' : '截至今天',
    // 完成率 = 应透日里做掉的比例。分母是应透次数，分子也只算排班日 ——
    // 临时加透不进分子（★ 2026-12-10：原来分子含加透，应透 5、实做 6 会算出 120%）。
    doneRate: scheduled.length ? round(done.filter(c => c.isScheduled).length / scheduled.length * 100, 1) : null
  };
}

/** 一次透析的派生汇总（五段表单与详情页共用；派生值一律不入库）
 *  @param {object} s 场次
 *  @param {object} ctx {dryWt, lastPost:{wt,date}|null}
 *  ★ 漏透场次一律返回空派生（没做就没有这些数）
 *  ★ 缺任一分母就该项为 null，不用 0 顶替
 */
export function sessionDerived(s, { dryWt = null, lastPost = null } = {}) {
  const empty = {
    missed: true, n: 0,
    idwg: null, idwgPct: null, targetUf: null, lastPostWt: null, lastPostDate: '',
    ufRate: null, ufDev: null, postDev: null, loss: null,
    preWt: null, postWt: null, actualUf: null, hours: null, dryWt: num(dryWt),
    ufRateJudge: { lvl: 'none', label: '—', dev: null },
    idwgJudge: { lvl: 'none', label: '—', dev: null },
    complete: false
  };
  if (!s || isMissed(s)) return empty;
  const pre = num(s.pre && s.pre.wt);
  const post = num(s.post && s.post.wt);
  const uf = num(s.post && s.post.actualUf);
  /* ★ 2026-12-11：时长统一走 hoursOf。原来直读 post.durationActual ——
     改了开始/结束时刻却没同步时长时，超滤率按旧时长算，而 Kt/V（labAdequacy）
     按时间窗算，同一场透析两个口径。这里不传计划时长：四项齐全的判定只认实际时长。 */
  const hrs = hoursOf(s).h;
  const dw = num(dryWt) != null ? num(dryWt) : num(s.rx && s.rx.dryWt);
  const lp = lastPost && num(lastPost.wt) != null ? num(lastPost.wt) : null;
  const tgt = num(s.rx && s.rx.targetUf) != null ? num(s.rx.targetUf) : targetUf(pre, dw);
  const rate = ufRate(uf, dw, hrs);
  /* 涨水量：新表单直接手填（pre.gain，kg），不再依赖上次透后体重。
     老数据没有 gain 时退回「透前体重 − 上次透后体重」，历史记录照旧能算。 */
  const gainManual = num(s.pre && s.pre.gain);
  const gainAuto = idwg(pre, lp);
  const gain = gainManual != null ? gainManual : gainAuto;
  const pct = gain != null && dw ? round(gain / dw * 100, 1) : null;
  return {
    missed: false,
    preWt: pre, postWt: post, actualUf: uf, hours: hrs, dryWt: dw,
    lastPostWt: lp, lastPostDate: (lastPost && lastPost.date) || '',
    idwg: gain,
    idwgManual: gainManual != null,
    idwgPct: pct,
    targetUf: tgt,
    ufRate: rate,
    ufDev: ufDeviation(uf, tgt),
    postDev: postWtDeviation(post, dw),
    loss: weightLoss(pre, post),
    ufRateJudge: judge(rate, { hi: REF.ufRate }),
    idwgJudge: pct == null ? { lvl: 'none', label: '—', dev: null } : judge(pct, { hi: REF.idwgPct }),
    /* 完整性按新表单的四项必填算：干体重 / 涨水量 / 脱水量 / 时长。
       涨水量老数据由透前−上次透后推得（gainAuto），同样算「有」；
       不再要求透前/透后体重——那两项表单已经不录了。 */
    complete: dw != null && gain != null && uf != null && hrs != null,
    n: [dw, gain, uf, hrs].filter(x => x != null).length
  };
}

/* ════════════════════════════════════════════════════════════
   P2-c · 透中监测、IDH、充分性、血压投影
   ════════════════════════════════════════════════════════════ */

/** 透中三点默认标签（SOP 常用监测时点；可加点） */
/** 一场透析的透中最低血压（含透前作为基线参考，但最低只取透中点）
 *  返回 {minSys, minDia, at, point} 或 null（没有任何透中血压） */
export function intraMin(s) {
  const list = (s && s.intra) || [];
  let best = null;
  list.forEach(p => {
    const sys = num(p.sys);
    if (sys == null) return;
    if (!best || sys < best.minSys) {
      best = { minSys: sys, minDia: num(p.dia), at: p.time || '', point: p.point || p.id || '', label: p.label || '' };
    }
  });
  return best;
}

/** 一场的 IDH 判定汇总（共识：SBP降≥20 或 MAP降≥10，且伴症状）
 *  症状来源：该透中点自身 symptoms 非空，或场次 events 里有 idh 事件。
 *  ★ 透前血压缺失 → 无法判降幅，返回 judgeable:false（不猜、不当作"无IDH"） */
export function sessionIdh(s) {
  const preSys = num(s && s.pre && s.pre.sys), preDia = num(s && s.pre && s.pre.dia);
  const mn = intraMin(s);
  const hasIdhEvent = ((s && s.events) || []).some(e => e && e.type === 'idh');
  if (!mn) {
    return { judgeable: false, reason: '无透中血压', idh: false, severe: false,
      dropSys: null, dropMap: null, minSys: null, minDia: null, symptom: hasIdhEvent, hasIdhEvent };
  }
  const symptomPoint = ((s && s.intra) || []).some(p =>
    num(p.sys) === mn.minSys && Array.isArray(p.symptoms) && p.symptoms.length > 0);
  const symptom = symptomPoint || hasIdhEvent;
  if (preSys == null) {
    return { judgeable: false, reason: '缺透前血压', idh: false,
      severe: mn.minSys < 90, dropSys: null, dropMap: null,
      minSys: mn.minSys, minDia: mn.minDia, symptom, hasIdhEvent };
  }
  const j = idhJudge({ preSys, preDia, minSys: mn.minSys, minDia: mn.minDia, symptoms: symptom });
  return Object.assign({ judgeable: true, reason: '', minSys: mn.minSys, minDia: mn.minDia,
    symptom, hasIdhEvent, at: mn.at, point: mn.point }, j);
}

/** 充分性：机器 spKt/V 优先，无则 Daugirdas 二代估算；URR 由 BUN 算 */
/* ★ 2026-12-06：原 adequacyOf(s) 已删（死链清理）。
   它读 s.adequacy.bunPre / bunPost / spKtV —— 那组字段 12-05 改快录后再没有写入入口，
   而充分性显示自「改为化验派生」起全部走 labAdequacy / adequacySeries，
   于是它每场白算一遍、产出无人消费。
   公式 urr() / spKtV() 未动 —— 它们由 labAdequacy 共用，是活链。
   原来打在 adequacyOf 上的 7 条断言（医生值优先 / Daugirdas 估算 / 达标判定 /
   除零防御 / 空数据）已等价迁到 verify_p2cd_calc.mjs 的 labAdequacy 上。 */

/** 血压投影：把场次的透前/透中/透后血压动态拼成 bp 记录（只读，不入库）
 *  ★ 不重复存：改场次血压后血压页立刻同步
 *  ★ 投影带 _proj:true 与 _sessionId，血压页不可直接编辑
 *  ★ 漏透场次不投影；缺高压或低压的点不投影
 *  @param sessions 场次数组  @param ownBp 已存的独立血压数组
 *  去重规则：同一时刻(分钟级)已有同值独立记录 → 不重复投影 */
export function projectBp(sessions, ownBp = []) {
  const out = [];
  const ownKeys = new Set((ownBp || []).map(b => {
    const t = ts(b.at);
    return t == null ? '' : `${Math.floor(t / 60000)}|${num(b.sys)}|${num(b.dia)}`;
  }));
  const push = (s, sys, dia, hr, ctx, at, label) => {
    const S = num(sys), D = num(dia);
    if (S == null || D == null) return;
    const t = ts(at);
    if (t == null) return;
    const key = `${Math.floor(t / 60000)}|${S}|${D}`;
    if (ownKeys.has(key)) return;
    ownKeys.add(key);      // 同场次内也不重复
    out.push({
      id: `proj_${s.id}_${ctx}_${Math.floor(t / 60000)}`,
      at: new Date(t).toISOString(),
      sys: S, dia: D, hr: num(hr), ctx,
      medTaken: null, note: '',
      _proj: true, _sessionId: s.id, _projLabel: label || ''
    });
  };
  (sessions || []).forEach(s => {
    if (!s || isMissed(s) || !s.date) return;
    const base = String(s.date);
    // 透前/透后时刻：按班次给默认时点（上午班 08:00/12:00，下午班 12:00/17:00）
    const am = s.shift === 'AM';
    const [by, bm, bd] = base.split('-').map(Number);
    const preAt = `${base}T${am ? '08' : '12'}:00:00`;
    const postAt = `${base}T${am ? '12' : '17'}:00:00`;
    push(s, s.pre && s.pre.sys, s.pre && s.pre.dia, s.pre && s.pre.hr, 'preHD', preAt, '透前');
    push(s, s.post && s.post.sys, s.post && s.post.dia, s.post && s.post.hr, 'postHD', postAt, '透后');
    (s.intra || []).forEach((p, i) => {
      const tm = /^\d{1,2}:\d{2}$/.test(String(p.time || '')) ? String(p.time) : null;
      /* ★ 2026-12-11：兜底分钟原来 i*5 直接拼进 HH:MM，i≥12 时分钟≥60 成非法时间戳被静默跳过；
         交给 Date 自然进位（10/14 点起 + i*5 分钟） */
      const at = tm ? `${base}T${tm.length === 4 ? '0' + tm : tm}:00` : new Date(by, bm - 1, bd, am ? 10 : 14, i * 5).toISOString();
      push(s, p.sys, p.dia, p.hr, 'intraHD', at, p.label || '透中');
    });
  });
  out.sort((a, b) => ts(a.at) - ts(b.at));
  return out;
}

/** 透析趋势三主线的序列（按场次日期升序，漏透不参与）
 *  ★ 2026-12-06：透前/透中/透后高压不再读场次里的 `pre.sys`/`intra[].sys`/`post.sys` ——
 *    那三个字段在 12-05 改快录后**再没有任何写入入口**，导致「血压耐受」卡永远画不出图。
 *    现在改为按血压记录的 `ctx` 派生：透前取离上机最近的一条、透中取最小值、透后取下机后最早的一条。
 *    `ctx` 由 `store.allBp()` 的 `decorateBpWindows` 按真实时间窗算好（场景是派生不是存值），
 *    这里只分组，**不重写任何窗口算术**。
 *  @param bpRows 传 `store.allBp()` 的结果（已带 ctx）；不传则退回读场次老字段（老数据兼容）
 *  @param events 档案级事件（症状证据）。IDH 需要"且伴症状"，事件里记过 idh 才算。 */
export function dialysisSeries(sessions, { dryWtOf, bpRows = null, events = null } = {}) {
  const rows = (sessions || []).filter(s => s && !isMissed(s) && s.date)
    .slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  /* 血压按「日期 + ctx」分组：同一天只排一班，所以日期就能定位到这次透析。
     两个班次同日这种极端情况，按日期分组会把两场的血压混在一起 —— 已知限制，
     等排班支持一天两班再按会话 id 收紧（血压记录目前没有 sessionId 写入）。 */
  const bpByDay = new Map();
  /* ★ 2026-12-12：跨零点场次的次日凌晨血压按本地日会落到第二天，归不到这场透析。
     先按真实时间窗把血压归到窗口所属场次的日期，窗外再退回本地日。 */
  const wins = (sessions || []).filter(s => s && !isMissed(s) && s.date)
    .map(s => ({ date: String(s.date), w: windowOf(s) })).filter(x => x.w);
  (bpRows || []).forEach(r => {
    if (r == null || num(r.sys) == null) return;
    let k = String(r.date || dayKey(r.at) || '');
    const t = ts(r.at);
    if (t != null) {
      const hit = wins.find(x => t >= x.w.start && t <= x.w.end);
      if (hit) k = hit.date;
    }
    if (!k) return;
    if (!bpByDay.has(k)) bpByDay.set(k, []);
    bpByDay.get(k).push(r);
  });
  /* 症状证据：档案级事件里的 idh（用户实际记在「事件」里），或场次自带的事件 */
  const idhDates = new Set((events || [])
    .filter(e => e && e.type === 'idh' && e.date)
    .map(e => String(e.date)));

  /* ★ IDWG 需要"上一场透后体重"：按日期链式取前一场（严格早于当日）。
     不传 lastPost 会让间期增重永远算不出（趋势里恒为空）。 */
  let lastPost = null;
  return rows.map(s => {
    const dw = typeof dryWtOf === 'function' ? num(dryWtOf(s)) : num(s.rx && s.rx.dryWt);
    const lp = (lastPost && lastPost.date < String(s.date)) ? lastPost : null;
    const d = sessionDerived(s, { dryWt: dw, lastPost: lp });
    const idh = sessionIdh(s);
    const pw = num(s.post && s.post.wt);
    if (pw != null) lastPost = { wt: pw, date: String(s.date) };

    /* 透析两端的真实血压（来自血压记录，不是场次里的死字段） */
    const dayBp = bpByDay.get(String(s.date)) || [];
    const preRow = dayBp.filter(r => r.ctx === 'preHD')
      .sort((a, b) => (ts(b.at) || 0) - (ts(a.at) || 0))[0] || null;   // 离上机最近
    const postRow = dayBp.filter(r => r.ctx === 'postHD')
      .sort((a, b) => (ts(a.at) || 0) - (ts(b.at) || 0))[0] || null;   // 下机后最早
    const intraRows = dayBp.filter(r => r.ctx === 'intraHD');
    const minRow = intraRows.reduce((best, r) =>
      (best == null || num(r.sys) < num(best.sys) ? r : best), null);

    const preSys = preRow ? num(preRow.sys) : num(s.pre && s.pre.sys);
    const preDia = preRow ? num(preRow.dia) : num(s.pre && s.pre.dia);
    const postSys = postRow ? num(postRow.sys) : num(s.post && s.post.sys);
    /* ★ 12-08：透后低压补上。原来只取透后高压（血压耐受卡只画高压），
       下机血压长期趋势要画低压这条线，漏了会导致「低压均值=—」。 */
    const postDia = postRow ? num(postRow.dia) : num(s.post && s.post.dia);
    const minSys = minRow ? num(minRow.sys) : idh.minSys;
    const minDia = minRow ? num(minRow.dia) : idh.minDia;

    /* 可判定 = 透前与透中都有值；症状只认记过的内容（血压记录没有症状字段）：
       老数据的透中点自带 symptoms、新数据记在事件里。都没记就不成立 IDH —— 不猜。
       缺数据不算「无 IDH」。 */
    const hasIdhEvent = idhDates.has(String(s.date))
      || ((s.events) || []).some(e => e && e.type === 'idh');
    const symptomPoint = ((s.intra) || []).some(p =>
      num(p.sys) === minSys && Array.isArray(p.symptoms) && p.symptoms.length > 0);
    const symptoms = symptomPoint || hasIdhEvent;
    const judgeable = preSys != null && minSys != null;
    const jd = judgeable
      ? idhJudge({ preSys, preDia, minSys, minDia, symptoms })
      : { idh: false, severe: minSys != null && minSys < 90, dropSys: null, dropMap: null };

    return {
      date: String(s.date), t: ts(`${s.date}T12:00:00`), id: s.id,
      preWt: d.preWt, postWt: d.postWt, dryWt: dw,
      idwg: d.idwg, idwgPct: d.idwgPct, ufRate: d.ufRate, actualUf: d.actualUf, hours: d.hours,
      ufKg: d.actualUf != null ? d.actualUf / 1000 : null,   // 脱水量按 kg 出图（库里存 mL，同涨水量一轴）
      preSys, postSys, minSys, preDia, postDia, minDia,
      idh: jd.idh, severe: jd.severe, judgeable, dropSys: jd.dropSys, dropMap: jd.dropMap,
      bpN: dayBp.length,
      /* ★ 2026-12-06：这里不再产出 ktv / ktvSource / urr。
         充分性自「改为化验派生」起全部走 adequacySeries（labAdequacy），
         而 adequacyOf 读的 s.adequacy.* 在 12-05 改快录后没有写入入口 —— 每场白算一遍、
         结果没有任何消费方。死链已拆；urr() / spKtV() 两个公式仍由 labAdequacy 共用，未动。 */
      complete: d.complete
    };
  });
}

/** 一次阳性结果的判读辅助：把"缺哪一项"说清楚，不说"算不出"就完事 */
function _miss(parts) { return parts.filter(Boolean).join('、'); }

/** 化验批次的「透析充分性」：透前/透后尿素氮 → URR + spKt/V（Daugirdas 二代估算）
 *  ★ 2026-12-06：这是半年一次的血检才有的数据（同一次透析上机前/下机前各抽一管），
 *    以前只有 `s.adequacy.bunPre/bunPost` 这个从未有入口的字段，两条公式等于永远不跑。
 *    现在改为从化验批次读：只要同一批里同时有 urea（透前）与 urea_post（透后）就算。
 *
 *  spKt/V 需要那次透析的时长 / 超滤量 / 透后体重 —— 从**这次透析那场**取（同日优先，
 *  没有同日再往前找 2 天内最近一场，见函数内注释）；
 *  取不到就不给数（宁可空着，也不拿处方值硬套出一个看着像真的数）。
 *  医生直接给了 Kt/V 时优先用医生的（src='lab'）。
 *
 *  @returns null（这一批既没有尿素配对也没有肌酐配对）或
 *    {date, bunPre, bunPost, urr, creaPre, creaPost, creaDrop,
 *     ktv, ktvSrc, sessionDate, sessionGap, hours, uf, w,
 *     urrJudge, ktvJudge, missing}
 */
export function labAdequacy(lab, sessions = [], { dryWtOf, lookbackDays = 2 } = {}) {
  const v = (lab && lab.val) || {};
  const bunPre = num(v.urea);
  const bunPost = num(v.urea_post);
  /* 肌酐下降率只依赖透前/透后肌酐，跟尿素无关；没有尿素但有肌酐配对时也要展示它 */
  const creaPre = num(v.crea);
  const creaPost = num(v.crea_post);
  if (bunPre == null && bunPost == null && num(v.ktv) == null && creaDropRate(creaPre, creaPost) == null) return null;

  const u = urr(bunPre, bunPost);
  const cdr = creaDropRate(creaPre, creaPost);
  const machine = num(v.ktv);

  /* 这次透析是哪一场 —— 两级匹配（★ 12-07 改）：
     ① 同日那场优先。这批化验里带 urea_post 的批次是"上机前 + 下机时"配对采的，
        lab.date 就落在透析当天，同日匹配才是对的。
     ② 没有同日的，往前找最近一场，窗口 lookbackDays（默认 2 天）。
        化验要透析后一两天才出结果，lab.date 常常落在报告日 —— 纯同日匹配
        会永远配不上，Kt/V 一直是空的。
     没有结束时刻的也算（透后血本来就在下机前抽），同日多场时优先有结束时刻的，参数更实。 */
  const labDay = String((lab && lab.date) || '');
  const live = (sessions || []).filter(s => s && !isMissed(s) && s.date);
  const same = live
    .filter(s => String(s.date) === labDay)
    .sort((a, b) => (b.endAt ? 1 : 0) - (a.endAt ? 1 : 0));
  let ses = same[0] || null;
  if (!ses && labDay) {
    const near = live
      .map(s => ({ s, gap: dayDiff(String(s.date), labDay) }))
      .filter(x => x.gap > 0 && x.gap <= lookbackDays)
      .sort((a, b) => (a.gap - b.gap) || ((b.s.endAt ? 1 : 0) - (a.s.endAt ? 1 : 0)));
    ses = near.length ? near[0].s : null;
  }
  /* 0 = 同一天；1–2 = 化验比那场透析晚几天（报告日口径）。给界面核对用 */
  const sessionGap = ses ? Math.max(0, dayDiff(String(ses.date), labDay)) : null;

  let ktv = null, ktvSrc = null, hours = null, uf = null, w = null;
  if (machine != null) {
    ktv = machine; ktvSrc = 'lab';
  } else if (ses && bunPre != null && bunPost != null) {
    const hr = hoursOf(ses);
    hours = hr ? hr.h : null;
    uf = num(ses.post && ses.post.actualUf);
    w = num(ses.post && ses.post.wt);
    if (w == null && typeof dryWtOf === 'function') w = num(dryWtOf(ses));
    if (w == null) w = num(ses.rx && ses.rx.dryWt);
    ktv = spKtV(bunPre, bunPost, hours, uf, w);
    ktvSrc = ktv != null ? 'estimated' : null;
  }

  const missing = [];
  if (bunPre == null) missing.push('透前尿素氮');
  if (bunPost == null) missing.push('透后尿素氮');
  /* ★ 2026-12-11：尿素配对本身缺的时候，不再报场次那边的"缺时长 / 缺体重"。
     原来只要没算出 Kt/V 就往下报，而配对缺时 hours / w 压根没取过（上面那个分支没进），
     于是恒报"那场没有时长"—— 真实原因是缺尿素氮，这句会把人引到透析日历去白找一场。 */
  if (bunPre != null && bunPost != null && ktv == null && machine == null) {
    if (!ses) missing.push(labDay ? `前后 ${lookbackDays} 天内没有透析记录（缺时长/超滤量）` : '没有透析记录（缺时长/超滤量）');
    else if (hours == null) missing.push('那场没有时长');
    else if (w == null) missing.push('缺透后体重/干体重');
  }
  /* ★ 2026-12-11：缺超滤量时 Kt/V 按 0 估算会偏低（实测 1.20 vs 真实 1.32），
     原来一声不吭；明说"按 0 估算、可能偏低"，别让人把估算值当实测值担心 */
  if (ses && uf == null && bunPre != null && bunPost != null) missing.push('缺超滤量（Kt/V 按 0 估算，可能偏低）');

  return {
    date: (lab && lab.date) || '',
    bunPre, bunPost, urr: u,
    creaPre, creaPost, creaDrop: cdr,
    /* ★ 指标 id 是小写 creadrop，这里补一个同值别名供 metricSeries 按 id 取；
       两键同值，不能只留一个 —— 视图层用的是 creaDrop。 */
    creadrop: cdr,
    ktv, ktvSrc,
    sessionDate: ses ? String(ses.date) : '',
    sessionGap,
    hours, uf, w,
    urrJudge: judge(u, { lo: REF.urr }),
    ktvJudge: judge(ktv, { lo: REF.spKtV }),
    missing
  };
}

/** 充分性的一句话结论（给卡片用；不编因果，只陈述） */
export function adequacyText(a) {
  if (!a) return '';
  if (a.ktv == null) return a.missing.length ? _miss(a.missing) : '算不出';
  const ok = a.ktv >= REF.spKtV;
  return `${a.ktvSrc === 'lab' ? '医生给的' : '按透前透后尿素估算'} spKt/V ${fmt(a.ktv, 2)}，${ok ? '达标' : '低于'} ${REF.spKtV}`;
}

/** 一批化验 → 充分性序列（按日期升序，只留有数的批次）。给「透析趋势」画线用 */
export function adequacySeries(labs = [], sessions = [], { dryWtOf } = {}) {
  return (labs || [])
    .map(L => labAdequacy(L, sessions, { dryWtOf }))
    .filter(a => a && (a.ktv != null || a.urr != null || a.creaDrop != null))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .map(a => ({
      date: a.date,
      t: ts(`${a.date}T12:00:00`),
      ktv: a.ktv, urr: a.urr, creaDrop: a.creaDrop, ktvSrc: a.ktvSrc,
      point: a
    }));
}

/* ════════════════════════════════════════════════════════════
   P3 · 化验评估与用药调整闭环
   ════════════════════════════════════════════════════════════ */

/** 一批化验的派生值（现算，不入库）。height 来自 profile */
export function labDerived(lab, { height = null, dryWt = null } = {}) {
  const v = (lab && lab.val) || {};
  return {
    ca_corr: caCorrected(v.ca, v.alb),
    ca_p: caProduct(v.ca, v.p),
    tsat_calc: tsat(v.fe, v.tibc, v.uibc),
    bmi_calc: bmi(dryWt != null ? dryWt : v.drywt, height)
  };
}

/** 单项评估：值 + 目标 + 判定 + 与上次差
 *  @returns {id,v,target,lvl,label,dev,prev,delta,geo,hasTarget} */
export function assessMetric(id, value, { target = null, prev = null, dec = 1 } = {}) {
  const v = num(value);
  const t = Array.isArray(target) ? target : null;
  const lo = t ? t[0] : null, hi = t ? t[1] : null;
  const hasT = lo != null || hi != null;
  /* ★ 无目标时不得判 ok（judge 在 lo/hi 全 null 时恒真），
     统一给 none，避免"无统一目标"被算进达标数。 */
  const j = (v == null || !hasT) ? { lvl: 'none', label: hasT ? '—' : '无统一目标', dev: null } : judge(v, { lo, hi });
  const p = num(prev);
  return {
    id, v, target: t, hasTarget: hasT,
    lvl: j.lvl, label: j.label, dev: j.dev,
    prev: p, delta: (v != null && p != null) ? round(v - p, Math.max(dec, 2)) : null,
    geo: v == null ? null : rangeGeometry({ lo, hi, v, prev: p })
  };
}

/** 一批化验的完整评估（含派生），按偏离严重度排序
 *  @param lab 批次  @param prevLab 上一批（可为 null）
 *  @param opts {metrics, computed, overrides, height, dryWt}
 *  返回 {items:[assess...],偏离数,达标数,无目标数,byId} */
export function assessLab(lab, prevLab, { metrics = [], computed = [], overrides = {}, height = null, dryWt = null } = {}) {
  const dv = labDerived(lab, { height, dryWt });
  const pv = prevLab ? labDerived(prevLab, { height, dryWt }) : {};
  const items = [];
  const push = (m, val, prevVal) => {
    const t = (overrides && Array.isArray(overrides[m.id])) ? overrides[m.id] : (Array.isArray(m.target) ? m.target : null);
    const a = assessMetric(m.id, val, { target: t, prev: prevVal, dec: m.dec == null ? 1 : m.dec });
    a.name = m.name; a.unit = m.unit; a.dec = m.dec == null ? 1 : m.dec; a.cat = m.cat;
    a.computed = !!m.fn;
    items.push(a);
  };
  metrics.forEach(m => {
    const val = lab && lab.val ? lab.val[m.id] : null;
    if (val == null) return;                       // 该批没测的不列
    push(m, val, prevLab && prevLab.val ? prevLab.val[m.id] : null);
  });
  computed.forEach(c => {
    const val = dv[c.id];
    if (val == null) return;
    push(c, val, pv[c.id]);
  });
  // 排序：bad 优先，其次 warn，再 ok，最后无目标；同级按偏离绝对值降序
  const rank = { bad: 0, warn: 1, ok: 2, none: 3 };
  items.sort((a, b) => (rank[a.lvl] - rank[b.lvl]) || (Math.abs(b.dev || 0) - Math.abs(a.dev || 0)));
  return {
    items,
    badN: items.filter(x => x.lvl === 'bad').length,
    warnN: items.filter(x => x.lvl === 'warn').length,
    okN: items.filter(x => x.lvl === 'ok').length,
    noTargetN: items.filter(x => !x.hasTarget).length,
    byId: new Map(items.map(x => [x.id, x]))
  };
}

/** 单指标跨批次序列（趋势用；含派生）
 *  ★ 12-06：spKt/V 与 URR 在指标库里是正式指标（不是派生），但它们没有"化验单上的
 *    那一行"—— 值得由同批透前/透后尿素氮算，还要"同一天那场"的时长/超滤/体重。
 *    所以这里对这两个 id 特判走 `labAdequacy`：它内部先认化验单里医生给的 `ktv`，
 *    没有再按 Daugirdas 二代估。不要把这两个塞进 COMPUTED —— 那样下拉里会重复。 */
/** spKt/V / URR / 肌酐下降率这三个派生指标走 labAdequacy（在指标库里是正式指标，
 *  没有"化验单上那一行"，由同批透前/透后值自动算）。
 *  ★ creadrop 不要塞进 COMPUTED —— 下拉里会出现两个同名项（历史踩过这个坑）。
 *  导出给视图用：趋势页空态时能给「为什么没数值」的具体解释 */
export const ADE_METRIC_IDS = ['ktv', 'urr', 'creadrop'];

export function metricSeries(labs, id, { computed = [], overrides = {}, height = null, dryWtOf = null, sessions = [] } = {}) {
  const rows = (labs || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const c = computed.find(x => x.id === id);
  const ade = ADE_METRIC_IDS.includes(id);
  return rows.map(L => {
    const dw = typeof dryWtOf === 'function' ? dryWtOf(L) : dryWtOf;
    let v;
    if (ade) {
      /* labAdequacy 的 dryWtOf 收到的是"场次"（它有 .date），这里的收"化验批次" ——
         两边都按日期取，所以显式造一个只带 date 的对象传进去，不靠字段同名巧合。 */
      const a = labAdequacy(L, sessions, {
        dryWtOf: s => (typeof dryWtOf === 'function' ? dryWtOf({ date: s.date }) : null)
      });
      v = a ? a[id] : null;
    } else if (c) {
      v = labDerived(L, { height, dryWt: dw })[id];
    } else {
      v = L.val ? num(L.val[id]) : null;
    }
    return { date: String(L.date), t: ts(`${L.date}T12:00:00`), v, labId: L.id };
  }).filter(r => r.v != null);
}

/** 用药调整闭环：待复查 / 已到期 / 已复核 */
export function medChangeStatus(c, today = todayKey()) {
  if (!c) return { state: 'none', due: false, overdue: false };
  if (c.verdict && c.verdict !== 'pending') return { state: 'reviewed', due: false, overdue: false };
  const due = c.recheckDue || '';
  if (!due) return { state: 'pending', due: false, overdue: false };
  return { state: 'pending', due: true, overdue: due < today, daysLeft: dayDiff(today, due) };
}

/** 汇总所有调整事件的状态 */
export function medChangeSummary(changes, today = todayKey()) {
  const list = (changes || []).map(c => Object.assign({}, c, { _st: medChangeStatus(c, today) }));
  return {
    all: list,
    pending: list.filter(c => c._st.state === 'pending'),
    overdue: list.filter(c => c._st.overdue),
    reviewed: list.filter(c => c._st.state === 'reviewed')
  };
}

/* ════════════════════════════════════════════════════════════
   P4 · 跨板块聚合：今日状态 / 复诊摘要 / 统一时间轴
   ════════════════════════════════════════════════════════════ */

/** 今日状态：把四个板块的当天关键事实汇成一张卡 */
export function todayStatus({ bp = [], sessions = [], labs = [], changes = [], profile = {}, targets = {} }, today = todayKey()) {
  const todays = bpValid(bp).filter(r => dayKey(r.at) === today);
  const last = todays.length ? todays[todays.length - 1] : null;
  const ses = (sessions || []).find(s => String(s.date) === today) || null;
  const sch = scheduleOf(profile, today);
  const lastLab = (labs || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date))).slice(-1)[0] || null;
  const mc = medChangeSummary(changes, today);
  const wk = bpWindow(bp, 7, today);
  const wst = bpStats(wk, bpTarget(targets, profile));   // ★ 2026-12-12：走医嘱/年龄档，不再恒 140/90
  return {
    date: today,
    isDialysisDay: sch.isScheduled, shift: sch.shift,
    bpN: todays.length,
    lastBp: last ? { sys: num(last.sys), dia: num(last.dia), at: last.at, grade: gradeBp(last.sys, last.dia) } : null,
    weekOkRate: wst.okRate, weekN: wst.n,
    session: ses ? { missed: isMissed(ses), status: ses.status, ufRate: sessionDerived(ses, { dryWt: num(ses.rx && ses.rx.dryWt) }).ufRate } : null,
    sessionDone: !!ses && !isMissed(ses),
    lastLabDate: lastLab ? String(lastLab.date) : '',
    labDaysAgo: lastLab ? dayDiff(String(lastLab.date), today) : null,
    pendingChanges: mc.pending.length, overdueChanges: mc.overdue.length
  };
}

/** 复诊摘要：近 N 天的一页纸事实（只描述，不建议） */
export function visitSummary({ bp = [], sessions = [], labs = [], changes = [], dryWeights = [], profile = {}, events = [], targets = {} }, days = 90, today = todayKey()) {
  const from = addDays(today, -(days - 1));
  const bpw = bpWindow(bp, days, today);
  const bst = bpStats(bpw, bpTarget(targets, profile));   // ★ 2026-12-12：与血压页/化验页同口径
  const ses = (sessions || []).filter(s => s.date >= from && s.date <= today);
  const done = ses.filter(s => !isMissed(s));
  const missed = ses.filter(s => isMissed(s));
  const rates = done.map(s => sessionDerived(s, { dryWt: num(s.rx && s.rx.dryWt) }).ufRate).filter(x => x != null);
  /* ★ 2026-12-06：IDH 与「透析 · 趋势」同源 —— 都走 dialysisSeries。
     以前这里调 sessionIdh(s)，读的是 s.pre.sys / s.intra[]，那两个字段
     12-05 改快录后再没有写入入口（恒 undefined / []），于是摘要永远 0/0，
     而趋势页已改成从血压记录按 ctx 派生 → 同一天同一场两个结论。
     复诊摘要是打印给医生看的那一页，不能比趋势页少一份事实。
     ★ 干体重口径仍沿用本函数原有的 rx.dryWt（摘要只取 IDH 计数，
       不取超滤率，两者互不影响；ufRateMean 仍由上面的 rates 负责）。 */
  const idhRows = dialysisSeries(done, {
    bpRows: decorateBpWindows(bp, sessions, profile),
    events
  });
  const idhN = idhRows.filter(r => r.idh).length;
  const judgeable = idhRows.filter(r => r.judgeable).length;
  const labw = (labs || []).filter(L => L.date >= from && L.date <= today)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  /* ★ 2026-12-06：Kt/V 改由化验批次算（半年一次的透前/透后尿素）——
     场次里那条路（`s.adequacy`）没有录入入口，读它等于永远 null。 */
  const ktvs = labw.map(L => (labAdequacy(L, sessions, { dryWtOf: x => num(x.rx && x.rx.dryWt) }) || {}).ktv)
    .filter(x => x != null);
  const dwList = (dryWeights || []).filter(x => x.date >= from && x.date <= today)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const mc = medChangeSummary(changes, today);
  const mean = a => a.length ? round(a.reduce((x, y) => x + y, 0) / a.length, 1) : null;
  return {
    from, to: today, days,
    bp: { n: bst.n, days: bst.days, sys: bst.sys, dia: bst.dia, okN: bst.okN, okRate: bst.okRate, grades: bst.grades },
    dialysis: {
      total: ses.length, done: done.length, missed: missed.length,
      ufRateMean: mean(rates), ufRateOver: rates.filter(x => x > REF.ufRate).length, ufRateN: rates.length,
      idhN, judgeable, ktvMean: ktvs.length ? round(ktvs.reduce((a, b) => a + b, 0) / ktvs.length, 2) : null, ktvN: ktvs.length
    },
    labs: labw.map(L => ({ date: String(L.date), n: Object.keys(L.val || {}).length })),
    dryWeightChanges: dwList.map(x => ({ date: x.date, kg: x.kg, reason: x.reason || '' })),
    medChanges: mc.all.map(c => ({ date: c.date, medId: c.medId, from: c.from, to: c.to, verdict: c.verdict, recheckDue: c.recheckDue, st: c._st })),
    pendingChanges: mc.pending.length, overdueChanges: mc.overdue.length
  };
}

/** 统一时间轴：把四类事件按日期倒序合并 */
export function timeline({ bp = [], sessions = [], labs = [], changes = [], dryWeights = [], events = [] }, limit = 60) {
  const out = [];
  /* timed：这条记录有没有真实时刻。血压/服药/事件有（at 带时分），
     透析/化验/干体重是日期级记录，t 统一取当天 12:00 排序用 ——
     那种 12:00 是假的，渲染时不能当「几点」显示。 */
  bpValid(bp).forEach(r => out.push({
    kind: 'bp', date: dayKey(r.at), t: ts(r.at), id: r.id, timed: true,
    title: `${num(r.sys)}/${num(r.dia)}`, sub: gradeBp(r.sys, r.dia).name,
    lvl: gradeBp(r.sys, r.dia).lvl, proj: !!r._proj
  }));
  (sessions || []).forEach(s => {
    if (!s.date) return;
    const d = sessionDerived(s, { dryWt: num(s.rx && s.rx.dryWt) });
    out.push({
      kind: 'dialysis', date: String(s.date), t: ts(`${s.date}T12:00:00`), id: s.id,
      title: isMissed(s) ? '漏透' : (d.ufRate != null ? `超滤率 ${fmt(d.ufRate, 1)}` : '透析'),
      sub: isMissed(s) ? (s.missedReason || '未填原因') : (d.complete ? '完整记录' : `已填 ${d.n}/4`),
      /* ★ 2026-12-05：ufRate 为 null（记录不全）时原来也算 'ok' → 时间轴上一个绿点，
         看着像"一切正常"。缺数据就给 none，不给结论。 */
      lvl: isMissed(s) ? 'bad' : (d.ufRate != null && d.ufRate > REF.ufRate ? 'bad' : (d.ufRate != null ? 'ok' : 'none'))
    });
  });
  (labs || []).forEach(L => out.push({
    kind: 'labs', date: String(L.date), t: ts(`${L.date}T12:00:00`), id: L.id,
    title: `化验 ${Object.keys(L.val || {}).length} 项`, sub: L.month || '', lvl: 'none'
  }));
  (changes || []).forEach(c => out.push({
    kind: 'medchange', date: String(c.date), t: ts(`${c.date}T12:00:00`), id: c.id,
    title: `用药调整`, sub: `${c.from || '—'} → ${c.to || '—'}`,
    lvl: c.verdict && c.verdict !== 'pending' ? 'ok' : 'warn'
  }));
  (dryWeights || []).forEach(x => out.push({
    kind: 'drywt', date: String(x.date), t: ts(`${x.date}T12:00:00`), id: x.id,
    title: `干体重 ${fmt(x.kg, 1)} kg`, sub: x.reason || '', lvl: 'none'
  }));
  /* ★ 2026-12-05：降压药服药事件原来被整段排除在时间轴外（理由是"流水太密"）。
     但服药和血压本就是一件事——高了才吃药——筛「血压」时看不到服药等于丢信息。
     现在归到 kind:'bp'（时间轴筛选里的「血压」），同一分钟的多种药合并成一条，
     避免一次吃药刷出三行。 */
  const medByMin = new Map();
  (events || []).forEach(e => {
    if (e.type === 'medTaken') {
      if (!e.at) return;
      const t = ts(e.at);
      if (t == null) return;
      const k = Math.floor(t / 60000);
      const g = medByMin.get(k) || { t, at: e.at, items: [], id: e.id };
      g.items.push(e);
      medByMin.set(k, g);
      return;
    }
    out.push({ kind: 'event', date: String(e.date), t: ts(e.at || `${e.date}T12:00:00`), id: e.id, timed: !!e.at, title: e.title || '事件', sub: e.note || '', lvl: 'none' });
  });
  medByMin.forEach(g => {
    out.push({
      kind: 'bp', date: dayKey(g.at) || '', t: g.t, id: g.id, timed: true,
      title: '服药 ' + g.items.map(e => e.title + (e.note ? ' ' + e.note : '')).join('、'),
      sub: '降压药', lvl: 'none', med: true
    });
  });
  out.sort((a, b) => (b.t || 0) - (a.t || 0));
  return out.slice(0, limit);
}

/** 某场次是否漏透（供其他板块判断，避免各处重复写条件） */
export function isMissed(s) { return !!s && (s.missed === true || s.status === 'missed'); }

/* ════════════════════════════════════════════════════════════
   2026-12-05 · 场次时间轴 + 血压场景按真实窗口判定
   ------------------------------------------------------------
   起因：血压场景一直是"按时钟＋排班猜"（上午班 09:00–13:00 一律透中），
   下机后测的那条也被判成透中；录入界面的场景选择器已删除，无处纠正。
   而场次虽然 schema 里有 startAt/endAt，却从没有任何一处写入，
   于是"这次到底做完了没有"只能靠"四项填齐没有"，永远显示待补。

   现在：开始/结束由人点，时间戳是唯一真相，场景按窗口派生。
   ════════════════════════════════════════════════════════════ */

/** 场景容差（分钟）：开始前 2 小时内算透前，结束后 3 小时内算透后。
 *  超出容差就不属于这次透析，交给时钟口径（晨起/睡前/其他）。 */
export const CTX_GRACE = { pre: 120, post: 180 };

/** 下机区（分钟）：窗口末尾这 10 分钟判「透后」，不判「透中」。
 *  ★ 2026-12-05：下机那一瞬是先量血压、再回来填表（脱水量是下机后读机器得的），
 *    所以 endAt 必然晚于「下机血压」几分钟。若按窗口一律判透中，那条血压
 *    就又被打成透中——这正是用户一直在抱怨的那条。
 *    临床上最后 10 分钟是回血、拔针，不会做透析中监测，落在这一段的就是下机血压。 */
export const END_ZONE = 10;

/** 窗口内的场景：靠近结束 → 透后（下机血压），其余 → 透中。
 *  ★ 2026-12-10：进行中的场次（w.open）一律判透中。它的 end 是「现在」，
 *    不加这一条，最后 10 分钟内测的血压会被当成下机血压 —— 那条记录于是既不进
 *    透中最低值（可能漏判 IDH），又污染透后均值。 */
function inWinCtx(t, w) {
  if (t == null || !w) return null;
  if (t < w.start || t > w.end) return null;
  if (w.open) return 'intraHD';
  return (w.end - t) <= END_ZONE * 60000 ? 'postHD' : 'intraHD';
}

/** 跨日收口：标着「进行中」但日期已经过去的场次，不能一直挂在那里。
 *  ★ 2026-12-05：自动打点之后，只填了涨水量、再没填脱水量的场次会永远 running。
 *    过了当天就降级为「已结束·时间未知」，日历上让你回头补时间段，
 *    而不是每天打开都显示「透析中」。 */
export function isStaleRunning(s) {
  if (!s || isMissed(s) || !s.date) return false;
  const st = ts(s.startAt), en = ts(s.endAt);
  return st != null && en == null && String(s.date) < todayKey();
}

/** 场次阶段：idle 未开始 / running 进行中 / ended 已结束
 *  ★ 老场次没有时间戳 → ended，不是 running：否则历史记录会集体显示"进行中" */
export function phaseOf(s) {
  if (!s || isMissed(s)) return 'idle';
  const st = ts(s.startAt), en = ts(s.endAt);
  if (st != null && en != null) return 'ended';
  if (st != null) return isStaleRunning(s) ? 'ended' : 'running';
  if (s.date && String(s.date) < todayKey()) return 'ended';
  return s.startAt || s.endAt ? 'ended' : 'idle';
}

/** 场次时间窗（毫秒）；缺一端或结束早于开始 → null（不予采信） */
export function windowOf(s) {
  if (!s || isMissed(s)) return null;
  const st = ts(s.startAt), en = ts(s.endAt);
  if (st == null || en == null || en <= st) return null;
  return { start: st, end: en, id: s.id, date: String(s.date || dayKey(s.startAt)) };
}

/** 时长的唯一真相：两端时刻都有 → 就是它们的差；否则退回库里存的时长。
 *  ★ 2026-12-05：开始/结束由两个按钮按出来，时长只是差值。让时长独立手填，
 *    迟早和时刻对不上（改了时刻忘了改时长 → 超滤率算错）。
 *    这里返回「有效时长（小时）」，durationSrc === 'manual' 的人为值仍然优先。
 *  返回 { h, from: 'window' | 'manual' | 'plan' | null } */
export function hoursOf(s, planH = null) {
  if (!s) return { h: planH != null ? planH : null, from: planH != null ? 'plan' : null };
  const manual = s.post && s.post.durationSrc === 'manual';
  const stored = s.post && s.post.durationActual != null ? Number(s.post.durationActual) : null;
  const w = windowOf(s);
  const winH = w ? (w.end - w.start) / 3600000 : null;
  if (manual && Number.isFinite(stored) && stored > 0) return { h: stored, from: 'manual' };
  /* 不足 15 分钟的「窗口」当数据误触：两下点在同一分钟里，差值是几秒而不是一场透析。
     这时宁可不给时长（超滤率显示 —），也不写出一个 4 位数的超滤率去吓人。 */
  if (winH != null && winH >= 0.25) return { h: Math.round(winH * 10) / 10, from: 'window' };
  if (Number.isFinite(stored) && stored > 0) return { h: stored, from: 'manual' };
  if (planH != null) return { h: planH, from: 'plan' };
  return { h: null, from: null };
}

/** 时长文案：3 小时 53 分 / 47 分钟 / 不到 1 分钟 */
export function durText(ms) {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return '';
  const m = Math.round(ms / 60000);
  if (m < 1) return '不到 1 分钟';
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} 小时 ${r} 分` : `${h} 小时`;
}

/* ════════════════════════════════════════════════════════════
   2026-12-05 · 场次时间戳：只由「开始透析 / 结束透析」按钮写入
   ------------------------------------------------------------
   曾有一版按「填涨水量 = 开始、填脱水量 = 下机」自动打点，已按用户要求撤掉：
   补录数据、中途先读脱水量、改旧值这些场景下，自动判定会把时间戳写歪，
   而时间戳一歪，透析期血压的上色就跟着错。现在只有两个来源：
     ① 透析页的两个按钮（人点的，时间就是那一刻）；
     ② 「改时间 / 补录时间段」（人填的，src=manual）。
   旧数据里 src='auto' 的照旧认，不做迁移。
   ════════════════════════════════════════════════════════════ */

/** ISO → HH:MM（本地时区） */
export function clockOf(iso) {
  const t = ts(iso);
  if (t == null) return '';
  const d = new Date(t);
  return `${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/** 时钟口径的场景（不涉及真实透析窗口时的兜底）
 *  与 bp.js 原 guessCtx 完全同逻辑，只是挪到这里给 store 也能用。 */
export function clockCtx(at = new Date(), profile = {}) {
  const d = at instanceof Date ? at : new Date(at);
  if (!d || !isFinite(d.getTime())) return 'other';
  const h = d.getHours();
  const sch = scheduleOf(profile, dayKey(d));
  if (!sch.isScheduled) {
    if (h >= 5 && h < 10) return 'morning';
    if (h >= 20 || h < 2) return 'bedtime';
    return 'other';
  }
  const shift = sch.shift || '';
  if (shift === 'AM') {
    if (h >= 5 && h < 9) return 'preHD';
    if (h >= 9 && h < 13) return 'intraHD';
    if (h >= 13 && h < 18) return 'postHD';
  } else if (shift === 'PM') {
    if (h >= 9 && h < 13) return 'preHD';
    if (h >= 13 && h < 18) return 'intraHD';
    if (h >= 18 && h < 23) return 'postHD';
  } else {
    /* 老数据只有星期没有班次：沿用原先的粗粒度时段 */
    if (h >= 6 && h < 12) return 'preHD';
    if (h >= 12 && h < 18) return 'intraHD';
    if (h >= 18 && h < 22) return 'postHD';
  }
  if (h >= 5 && h < 10) return 'morning';
  if (h >= 20 || h < 2) return 'bedtime';
  return 'other';
}

/** 单条血压的场景判定：窗口内 → 透中；开始前容差内 → 透前；
 *  结束后容差内 → 透后；否则时钟兜底（此时不可能是透析类场景，除非当天无窗口）。 */
export function ctxAt(at, wins = [], profile = {}) {
  const t = ts(at);
  if (t == null) return 'other';
  const inWin = wins.find(w => t >= w.start && t <= w.end);
  if (inWin) return inWinCtx(t, inWin);
  const before = wins.filter(w => t < w.start).sort((a, b) => a.start - b.start)[0];
  const after = wins.filter(w => t > w.end).sort((a, b) => b.end - a.end)[0];
  if (before && before.start - t <= CTX_GRACE.pre * 60000) return 'preHD';
  if (after && t - after.end <= CTX_GRACE.post * 60000) return 'postHD';
  /* ★ 当天有真实窗口、但这条既不沾透前也不沾透后 → 不能再让时钟口径
     吐出一个"透前/透中/透后"（上午班的 9–13 点正是旧的误判来源）。
     透析类一律降级成「其他」，其余（晨起/睡前）照旧。 */
  if (wins.length) {
    const c = clockCtx(t, profile);
    return (c === 'preHD' || c === 'intraHD' || c === 'postHD') ? 'other' : c;
  }
  return clockCtx(t, profile);
}

/** 给一组血压记录补 _win（是否落在某次透析窗口内）并按窗口修正 ctx。
 *  ★ 返回**新对象**，不改库里的原记录：场景是派生，不是存下来的属性。
 *    好处：事后改开始/结束时间，所有历史血压的判定立刻跟着变，不需要迁移数据。
 *  ★ 投影记录（_proj）自带准确 ctx，只补 _win 用于上色。 */
export function decorateBpWindows(rows, sessions = [], profile = {}) {
  const byDay = new Map();
  const now = Date.now();
  const push = (k, w) => { if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(w); };
  (sessions || []).forEach(s => {
    if (isMissed(s)) return;
    const w = windowOf(s);
    if (w) {
      push(dayKey(w.start), w);
      /* ★ 2026-12-12：跨零点场次把窗口也注册到结束那天 —— 原来只注册开始日，
         次日凌晨的血压查不到窗口，ctx 不修正（透中降 40 不漏判 IDH 才怪）。 */
      const endDay = dayKey(w.end);
      if (endDay !== dayKey(w.start)) push(endDay, w);
      return;
    }
    /* 进行中的场次还没有结束时刻 —— 用 [开始, 现在] 当临时窗口，
       这样透析中记的血压当场就能标上色；等真的下机、结束时间落定后，
       这里会被真实窗口重算覆盖，不需要迁移任何数据。 */
    const st = ts(s.startAt);
    if (st != null && !s.endAt && now > st) {
      const openW = { start: st, end: now, id: s.id, date: s.date || dayKey(st), open: true };
      push(String(s.date || dayKey(st)), openW);
      const nowDay = dayKey(now);
      if (nowDay !== dayKey(st)) push(nowDay, openW);
    }
  });
  return (rows || []).map(r => {
    if (r._proj) {
      const on = r.ctx === 'intraHD';
      return Object.assign({}, r, { _win: on ? { id: r._sessionId, start: null, end: null } : null });
    }
    const t = ts(r.at);
    const wins = t == null ? [] : (byDay.get(dayKey(r.at)) || []);
    /* ★ 2026-12-05：当天根本没有场次（或场次没有时间戳）时，别用时钟口径去覆盖
       库里存着的场景 —— 老数据/导入数据的 ctx 是录入时的事实，比'上午 9–13 点
       一律透中'的猜测可靠。有时间窗的那天，时间戳才是唯一真相。 */
    if (!wins.length) return Object.assign({}, r, { _win: null });
    const inWin = t == null ? null : wins.find(w => t >= w.start && t <= w.end);
    if (inWin) {
      const ctx = inWinCtx(t, inWin);
      return Object.assign({}, r, {
        ctx,
        _win: ctx === 'intraHD' ? { id: inWin.id, start: inWin.start, end: inWin.end } : null
      });
    }
    const ctx = t == null ? r.ctx : ctxAt(t, wins, profile);
    return Object.assign({}, r, { ctx, _win: null });
  });
}

/** 友好刻度：返回覆盖 [lo,hi] 的整齐刻度值 */
export function niceTicks(lo, hi, count = 5) {
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return [lo];
  const raw = (hi - lo) / Math.max(2, count);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(round(v, 6));
  return out;
}

/** 区间条几何：把值映射到 0–100% 坐标（含目标带与上次刻线） */
export function rangeGeometry({ lo, hi, v, prev }) {
  const spanLo = lo != null ? lo : (hi != null ? hi * 0.4 : 0);
  const spanHi = hi != null ? hi : (lo != null ? lo * 1.6 : 1);
  const width = (spanHi - spanLo) || 1;
  const vals = [v, prev, spanLo, spanHi].filter(x => x != null);
  const min = Math.min(...vals) - width * 0.35;
  const max = Math.max(...vals) + width * 0.35;
  const X = x => ((x - min) / (max - min)) * 100;
  return {
    bandL: lo != null ? X(lo) : 0,
    bandR: hi != null ? X(hi) : 100,
    cur: X(v),
    prev: prev != null ? X(prev) : null,
    tickLo: lo != null ? X(lo) : null,
    tickHi: hi != null ? X(hi) : null
  };
}