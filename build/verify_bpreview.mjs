/* ============================================================
   bpReview.js 纯函数自检（不启浏览器）
   跑法：node build/verify_bpreview.mjs
   ★ 重点验三件事：只取当天、口径与旧日报一致、边界不越界
   ============================================================ */
import {
  bpReviewOf, bpReviewFacts, brHM, brDow,
  BR_MORNING, BR_EVENING, BR_SWING_BIG
} from '../app/js/bpReview.js';

let pass = 0, fail = 0;
function ck(name, cond, got) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + '  →  ' + (got === undefined ? '' : JSON.stringify(got))); }
}

/* 2026-12-07 是周一；默认排班周二四六 → 这天不是透析日 */
const D = '2026-12-07';
const D_TUE = '2026-12-08';

let seq = 0;
/** 本地时刻 → 档案里的 at（UTC ISO），与真实录入同构 */
function bp(y, mo, d, h, mi, sys, dia, hr, ctx = '') {
  const dt = new Date(y, mo - 1, d, h, mi, 0, 0);
  return { id: 'bp' + (++seq), at: dt.toISOString(), sys, dia, hr, ctx };
}
const ARCH = bp => ({
  profile: { schedule: [2, 4, 6], scheduleDetail: {} },
  bp, sessions: [], events: []
});

/* ── A 基础 ── */
{
  const r = bpReviewOf(ARCH([]), D);
  ck('A1 0 条记录 → n=0', r.n === 0, r.n);
  ck('A2 0 条时 text 为空', r.text === '', r.text);
  ck('A3 0 条时星期仍算出来', r.dow === '周一', r.dow);
  ck('A4 0 条时不是透析日', r.isDialysis === false, r.isDialysis);
}
{
  /* 只有服药，没有血压 */
  const a = ARCH([]);
  a.events = [{ id: 'e1', date: D, type: 'medTaken', title: '甲药', note: '100mg 1粒', at: new Date(2026, 11, 7, 8, 0).toISOString() }];
  const r = bpReviewOf(a, D);
  ck('A5 0 条血压但有服药 → 带 1 条 warn', r.n === 0 && r.tips.length === 1 && r.tips[0].level === 'warn', r.tips);
  ck('A6 该服药仍被带出来', r.meds.length === 1 && r.meds[0].name === '甲药', r.meds);
}
{
  /* 缺低压 → bpValid 会排除，不算进 n */
  const a = ARCH([bp(2026, 12, 7, 8, 0, 140, null, 70), bp(2026, 12, 7, 9, 0, 150, 95, 72)]);
  const r = bpReviewOf(a, D);
  ck('A7 缺低压的记录被排除', r.n === 1, r.n);
}
{
  /* 跨日混入：只取当天 */
  const a = ARCH([
    bp(2026, 12, 6, 22, 0, 200, 110, 80),
    bp(2026, 12, 7, 8, 0, 140, 85, 70),
    bp(2026, 12, 8, 7, 0, 190, 105, 78)
  ]);
  const r = bpReviewOf(a, D);
  ck('A8 只取当天（n=1，前后两天都不算）', r.n === 1, r.n);
  ck('A9 当天最高不是 200（前一天的没混进来）', r.peak.sys === 140, r.peak);
}
{
  const a = ARCH([bp(2026, 12, 7, 8, 0, 142, 88, 70)]);
  const r = bpReviewOf(a, D);
  ck('A10 只有 1 次 → swing 为 null（不谈波动）', r.swing === null, r.swing);
  ck('A11 只有 1 次 → 不做早晚对比', r.morning === null && r.evening === null, [r.morning, r.evening]);
}

/* ── B 统计 ── */
const DAY5 = [
  bp(2026, 12, 7, 7, 12, 138, 86, 70),
  bp(2026, 12, 7, 10, 30, 152, 94, 76),
  bp(2026, 12, 7, 14, 0, 165, 96, 80),
  bp(2026, 12, 7, 18, 20, 145, 90, 74),
  bp(2026, 12, 7, 21, 40, 134, 82, 68)
];
{
  const r = bpReviewOf(ARCH(DAY5), D);
  ck('B1 n=5', r.n === 5, r.n);
  const mean = Math.round((138 + 152 + 165 + 145 + 134) / 5 * 10) / 10;
  ck('B2 高压均值 = ' + mean, r.sys === mean, r.sys);
  ck('B3 最高 = 165（14:00）', r.peak.sys === 165 && r.peak.hm === '14:00', r.peak);
  ck('B4 最低 = 134（21:40）', r.trough.sys === 134 && r.trough.hm === '21:40', r.trough);
  ck('B5 波动幅度 = 165−134 = 31', r.swing === 31, r.swing);
  ck('B6 波动 31 ≥ ' + BR_SWING_BIG + ' → swingBig', r.swingBig === true, r.swingBig);
  ck('B7 首末时刻', r.firstHM === '07:12' && r.lastHM === '21:40', [r.firstHM, r.lastHM]);
  ck('B8 心率均值 73.6', r.hr === 73.6, r.hr);
  ck('B9 心率区间 68–80', r.hrMin === 68 && r.hrMax === 80, [r.hrMin, r.hrMax]);
  /* 达标线 140/90：只有 138/86 与 134/82 达标 */
  ck('B10 达标 2/5，40%', r.okN === 2 && r.okRate === 40, [r.okN, r.okRate]);
  ck('B11 均值 146.8 → 1 级高血压', r.grade.id === 'g1', r.grade);
  ck('B12 分级分布：正常高值 2 次 / 1级 2 次 / 2级 1 次',
    r.gradeCounts.hn === 2 && r.gradeCounts.g1 === 2 && r.gradeCounts.g2 === 1, r.gradeCounts);
}
{
  /* 波动刚好 29（不触发 swingBig）与 30（触发）的边界 */
  const r29 = bpReviewOf(ARCH([bp(2026, 12, 7, 8, 0, 130, 80, 70), bp(2026, 12, 7, 20, 0, 159, 88, 70)]), D);
  ck('B13 波动 29 < 30 → swingBig false', r29.swing === 29 && !r29.swingBig, [r29.swing, r29.swingBig]);
  const r30 = bpReviewOf(ARCH([bp(2026, 12, 7, 8, 0, 130, 80, 70), bp(2026, 12, 7, 20, 0, 160, 88, 70)]), D);
  ck('B14 波动 30 = 阈值 → swingBig true', r30.swing === 30 && r30.swingBig === true, [r30.swing, r30.swingBig]);
}
{
  /* 全部一个值 → 波动 0，不该判「偏大」 */
  const r = bpReviewOf(ARCH([bp(2026, 12, 7, 8, 0, 140, 90, 70), bp(2026, 12, 7, 20, 0, 140, 90, 70)]), D);
  ck('B15 波动 0 不判偏大', r.swing === 0 && r.swingBig === false, [r.swing, r.swingBig]);
}

/* ── C 提示规则 ── */
{
  const r = bpReviewOf(ARCH([
    bp(2026, 12, 7, 8, 0, 150, 92, 70),
    bp(2026, 12, 7, 18, 20, 185, 112, 88)
  ]), D);
  const t3 = r.tips.find(t => /3 级高血压/.test(t.text));
  ck('C1 3 级触发 bad 提示', !!t3 && t3.level === 'bad', r.tips);
  ck('C2 3 级提示带时刻与数值', !!t3 && /18:20 185\/112/.test(t3.text), t3 && t3.text);
}
{
  const r = bpReviewOf(ARCH([
    bp(2026, 12, 7, 8, 0, 85, 55, 90),
    bp(2026, 12, 7, 18, 0, 130, 80, 70)
  ]), D);
  const tl = r.tips.find(t => /偏低血压/.test(t.text));
  ck('C3 偏低触发 bad 提示', !!tl && tl.level === 'bad', r.tips);
  ck('C4 偏低提示带数值', !!tl && /08:00 85\/55/.test(tl.text), tl && tl.text);
}
{
  /* 达标率 33%（3 次里 1 次达标）→ 提示；n=1 时不提示 */
  const low = bpReviewOf(ARCH([
    bp(2026, 12, 7, 8, 0, 135, 82, 70),
    bp(2026, 12, 7, 12, 0, 155, 95, 70),
    bp(2026, 12, 7, 20, 0, 160, 98, 70)
  ]), D);
  ck('C5 达标率 33% < 50 → warn 提示', low.okRate === 33.3 && !!low.tips.find(t => t.level === 'warn'), low.okRate);
  const one = bpReviewOf(ARCH([bp(2026, 12, 7, 8, 0, 150, 95, 70)]), D);
  ck('C6 只 1 次 → 不给达标率 warn（分母太小）', !one.tips.find(t => t.level === 'warn'), one.tips);
  ck('C7 只 1 次 → 给 info 提示', !!one.tips.find(t => t.level === 'info' && /只记录了 1 次/.test(t.text)), one.tips);
}
{
  const ok = bpReviewOf(ARCH([
    bp(2026, 12, 7, 8, 0, 128, 78, 70),
    bp(2026, 12, 7, 20, 0, 132, 80, 72)
  ]), D);
  ck('C8 各次都达标 → ok 提示', !!ok.tips.find(t => t.level === 'ok'), ok.tips);
  ck('C9 达标的这天没有 bad 提示', !ok.tips.find(t => t.level === 'bad'), ok.tips);

  const mixed = bpReviewOf(ARCH([
    bp(2026, 12, 7, 8, 0, 148, 92, 70),
    bp(2026, 12, 7, 20, 0, 152, 95, 72)
  ]), D);
  ck('C10 有 1 级时不出现「都在目标范围内」', !mixed.tips.find(t => t.level === 'ok'), mixed.tips);
}

/* ── D 早晚对比（口径必须与旧日报一致） ── */
{
  ck('D1 晨起时段是 [5,11)', BR_MORNING[0] === 5 && BR_MORNING[1] === 11, BR_MORNING);
  ck('D2 睡前后段是 [17,24)', BR_EVENING[0] === 17 && BR_EVENING[1] === 24, BR_EVENING);

  const a = ARCH([
    bp(2026, 12, 7, 4, 0, 135, 85, 68),   /* 凌晨：早于晨起左边界 */
    bp(2026, 12, 7, 5, 0, 150, 95, 70),   /* 左边界，算晨起 */
    bp(2026, 12, 7, 10, 59, 140, 88, 70), /* 仍在晨起 */
    bp(2026, 12, 7, 11, 0, 160, 96, 70),  /* 右开，不算晨起 */
    bp(2026, 12, 7, 17, 0, 130, 82, 70),  /* 睡前左边界 */
    bp(2026, 12, 7, 23, 30, 128, 80, 70)  /* 睡前内 */
  ]);
  const r = bpReviewOf(a, D);
  ck('D3 晨起 2 次（5:00 与 10:59 计入，11:00 不计）', r.morning && r.morning.n === 2, r.morning);
  ck('D4 晨起均值 145/91.5', r.morning.sys === 145 && r.morning.dia === 91.5, r.morning);
  ck('D5 睡前 2 次', r.evening && r.evening.n === 2, r.evening);
  ck('D6 晨起比睡前高 16', r.morningEveningDelta === 16, r.morningEveningDelta);
  /* ★ 2026-12-10：原来这条写的是 ck(..., true)，恒真；而且数据里并没有 4 点那条。
     现在真放一条 4:00 的读数：它计入当天（n=6），但不进晨起（仍 2 次、均值不变）。 */
  ck('D7 4 点那次计入当天但不算晨起', r.n === 6 && r.morning.n === 2 && r.morning.sys === 145,
    { n: r.n, morning: r.morning });
}
{
  /* 只有晚间记录 → 晨起为 null，差值不给 */
  const r = bpReviewOf(ARCH([
    bp(2026, 12, 7, 19, 0, 150, 95, 70),
    bp(2026, 12, 7, 22, 0, 145, 92, 70)
  ]), D);
  ck('D8 无晨起记录 → morning=null', r.morning === null, r.morning);
  ck('D9 缺一边时不给差值', r.morningEveningDelta === null, r.morningEveningDelta);
  ck('D10 睡前仍给', r.evening && r.evening.n === 2, r.evening);
}
{
  /* 凌晨 3 点量的一次：既不在晨起也不在睡前 */
  const r = bpReviewOf(ARCH([
    bp(2026, 12, 7, 3, 0, 160, 100, 70),
    bp(2026, 12, 7, 20, 0, 140, 88, 70)
  ]), D);
  ck('D11 凌晨 3 点不算晨起也不算睡前', r.morning === null && r.evening.n === 1, [r.morning, r.evening]);
}

/* ── E 透析日与场次 ── */
{
  const mon = bpReviewOf(ARCH([bp(2026, 12, 7, 8, 0, 140, 88, 70)]), D);
  ck('E1 周一周二四六排班 → 周一不是透析日', mon.isDialysis === false, mon.isDialysis);
  const tue = bpReviewOf(ARCH([bp(2026, 12, 8, 8, 0, 140, 88, 70)]), D_TUE);
  ck('E2 周二 → 是透析日', tue.isDialysis === true, tue.isDialysis);
  ck('E3 透析日给 info 提示', !!tue.tips.find(t => /透析日/.test(t.text)), tue.tips);
}
{
  const a = ARCH([bp(2026, 12, 8, 8, 0, 140, 88, 70)]);
  a.sessions = [{
    id: 's1', date: D_TUE, shift: 'PM', status: 'done', missed: false,
    pre: { wt: 65.6, gain: 3.1 }, rx: { dryWt: 62.5, hours: 4 },
    post: { wt: 62.5, actualUf: 3100, durationActual: 3.9 }
  }];
  const r = bpReviewOf(a, D_TUE);
  ck('E4 场次涨水 3.1', r.session && r.session.gain === 3.1, r.session);
  ck('E5 脱水 3100 mL', r.session && r.session.uf === 3100, r.session);
  ck('E6 干体重 62.5', r.session && r.session.dryWt === 62.5, r.session);
  ck('E7 时长优先用实际 3.9', r.session && r.session.hours === 3.9, r.session);
  ck('E8 班次 PM → 正文写「下午」', /下午/.test(r.text), r.text);
}
{
  /* 漏透场次不算 */
  const a = ARCH([bp(2026, 12, 8, 8, 0, 140, 88, 70)]);
  a.sessions = [{ id: 's2', date: D_TUE, shift: 'AM', status: 'missed', missed: true, pre: {}, rx: {}, post: {} }];
  const r = bpReviewOf(a, D_TUE);
  ck('E9 漏透场次不算当天有透析记录', r.session === null, r.session);
}
{
  /* 没有 schedule 但只有 scheduleDetail */
  const a = { profile: { schedule: [], scheduleDetail: { 2: { shift: 'AM', hours: 4 } } }, bp: [bp(2026, 12, 8, 8, 0, 140, 88, 70)], sessions: [], events: [] };
  const r = bpReviewOf(a, D_TUE);
  ck('E10 只配 scheduleDetail 也认透析日', r.isDialysis === true, r.isDialysis);
}

/* ── F 服药 ── */
{
  const a = ARCH([bp(2026, 12, 7, 8, 0, 140, 88, 70)]);
  a.events = [
    { id: 'e2', date: D, type: 'medTaken', title: '乙药', note: '10mg 1粒', at: new Date(2026, 11, 7, 20, 0).toISOString() },
    { id: 'e1', date: D, type: 'medTaken', title: '甲药', note: '100mg 1粒', at: new Date(2026, 11, 7, 8, 0).toISOString() },
    { id: 'e3', date: D, type: 'symptom', title: '头晕', note: '', at: new Date(2026, 11, 7, 12, 0).toISOString() },
    { id: 'e4', date: '2026-12-06', type: 'medTaken', title: '硝苯地平', note: '1粒', at: new Date(2026, 11, 6, 8, 0).toISOString() }
  ];
  const r = bpReviewOf(a, D);
  ck('F1 只取当天 medTaken 2 条', r.meds.length === 2, r.meds);
  ck('F2 按时刻升序', r.meds[0].name === '甲药' && r.meds[1].name === '乙药', r.meds.map(m => m.name));
  ck('F3 带 HH:MM', r.meds[0].hm === '08:00' && r.meds[1].hm === '20:00', r.meds.map(m => m.hm));
  ck('F4 剂量取 note', r.meds[0].dose === '100mg 1粒', r.meds[0].dose);
  ck('F5 症状事件不算服药', !r.meds.some(m => m.name === '头晕'), r.meds);
  ck('F6 正文里带服药明细', /08:00 甲药 100mg 1粒/.test(r.text), r.text);
}

/* ── G 文本与 facts ── */
{
  const r = bpReviewOf(ARCH(DAY5), D);
  ck('G1 正文首句带日期与星期', r.text.startsWith('2026-12-07（周一）'), r.text.slice(0, 30));
  ck('G2 正文带平均与分级', /全天平均 146\.8\/89\.6/.test(r.text) && /1级高血压/.test(r.text), r.text);
  ck('G3 正文带波动', /波动幅度 31 mmHg/.test(r.text), r.text);
  ck('G4 正文带达标', /达标 2\/5 次/.test(r.text), r.text);

  const f = bpReviewFacts(r);
  ck('G5 facts 数字与 rev 一致', f.records === r.n && f.mean.sys === r.sys && f.swing === r.swing, f);
  ck('G6 facts 的 peak 是三点数字而非对象引用', f.peak.sys === 165 && f.peak.hm === '14:00', f.peak);
  ck('G7 facts 带规则原文（AI 只能引用不能重算）', typeof f.rules === 'string' && f.rules.length > 20, typeof f.rules);
  ck('G8 facts 可 JSON 序列化（无循环引用）', (() => { try { JSON.stringify(f); return true; } catch (e) { return false; } })(), '');
}
{
  ck('G9 0 条时 facts 返回 null', bpReviewFacts(bpReviewOf(ARCH([]), D)) === null, '');
}

/* ── H 工具函数 ── */
{
  ck('H1 brHM 本地时刻', brHM(new Date(2026, 11, 7, 6, 5).toISOString()) === '06:05', brHM(new Date(2026, 11, 7, 6, 5).toISOString()));
  ck('H2 brHM 非法输入返回空串', brHM('abc') === '' && brHM(null) === '', brHM('abc'));
  ck('H3 brDow 周一', brDow('2026-12-07') === '周一', brDow('2026-12-07'));
  ck('H4 brDow 周日', brDow('2026-12-06') === '周日', brDow('2026-12-06'));
  ck('H5 brDow 非法返回空', brDow('x') === '', brDow('x'));
}

/* ── 全无效记录：不崩、不谎报（2026-12-11 回传/共有修复） ── */
{
  const rows = [bp(2026, 12, 7, 8, 0, null, null, 70), bp(2026, 12, 7, 20, 0, null, null, 72)];
  let r = null, threw = '';
  try { r = bpReviewOf(ARCH(rows), D); } catch (e) { threw = String(e && e.message || e); }
  ck('X1 全无效记录不抛异常', !threw, threw);
  ck('X2 n=0（无有效读数）', r && r.n === 0, r && r.n);
  ck('X3 明说"有记录但都无效"', r && r.tips.some(t => /都无效/.test(t.text)), r && r.tips);
  ck('X4 不谎报"都在目标范围内"', r && !r.tips.some(t => /都在目标范围内/.test(t.text)), r && r.tips);
  ck('X5 text 仍是字符串（不读 peak 崩溃）', r && typeof r.text === 'string', r && r.text);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
