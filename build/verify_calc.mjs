/* P0 派生计算自检：calc.js 与独立手算逐项比对（不依赖浏览器） */
import * as C from '../app/js/calc.js';
import { noNaN } from './_assert.mjs';

let pass = 0, fail = 0;
const near = (a, b, tol = 0.051) => a != null && b != null && Math.abs(a - b) <= tol;
const ck = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + x + ']' : '')); };

/* 血压分级：顺序判定，边界值逐个验 */
const cases = [
  [180, 100, 'g3'], [170, 110, 'g3'], [160, 95, 'g2'], [150, 100, 'g2'],
  [140, 85, 'g1'], [130, 90, 'g1'], [89, 70, 'low'], [100, 59, 'low'],
  [130, 85, 'hn'], [120, 70, 'hn'], [110, 70, 'ok'], [139, 89, 'hn']
];
for (const [s, d, want] of cases) {
  const g = C.gradeBp(s, d);
  ck(`分级 ${s}/${d} → ${want}`, g.id === want, g.id);
}
/* 关键：130–139/85–89 不得同时判为"正常"（DeepSeek 版区间重叠问题） */
ck('130/85 不落入正常', C.gradeBp(130, 85).id !== 'ok', C.gradeBp(130, 85).id);

/* 容量派生：手算对照 */
ck('IDWG 62.0−59.2=2.8', near(C.idwg(62.0, 59.2), 2.8), C.idwg(62.0, 59.2));
ck('IDWG% 2.8/58=4.8%', near(C.idwgPct(62.0, 59.2, 58), 4.8), C.idwgPct(62.0, 59.2, 58));
ck('拟脱水 (62−58)×1000=4000', C.targetUf(62, 58) === 4000, C.targetUf(62, 58));
// 超滤率：4000mL / 58kg / 4h = 17.24 → 17.2
ck('超滤率 4000/58/4=17.2', near(C.ufRate(4000, 58, 4), 17.2), C.ufRate(4000, 58, 4));
ck('超滤率 >13 判超标', C.judge(C.ufRate(4000, 58, 4), { hi: 13 }).lvl === 'bad', C.judge(17.2, { hi: 13 }).lvl);
ck('超滤率 12.5 达标', C.judge(12.5, { hi: 13 }).lvl === 'ok');
ck('脱水偏差 4200−4000=200', C.ufDeviation(4200, 4000) === 200);
ck('透后偏差 58.4−58=0.4', near(C.postWtDeviation(58.4, 58), 0.4), C.postWtDeviation(58.4, 58));
ck('体重下降 62−58.4=3.6', near(C.weightLoss(62, 58.4), 3.6));

/* IDH：共识口径 ≥20mmHg + 伴症状 */
const idh1 = C.idhJudge({ preSys: 150, preDia: 90, minSys: 128, minDia: 78, symptoms: true });
ck('IDH 降22+有症状 → 判定成立', idh1.idh === true && idh1.dropSys === 22, JSON.stringify(idh1));
const idh2 = C.idhJudge({ preSys: 150, preDia: 90, minSys: 128, minDia: 78, symptoms: false });
ck('IDH 降22+无症状 → 不判定', idh2.idh === false);
const idh3 = C.idhJudge({ preSys: 150, preDia: 90, minSys: 135, minDia: 85, symptoms: true });
ck('IDH 降15 → 不判定(未达20)', idh3.idh === false, idh3.dropSys);
const idh4 = C.idhJudge({ preSys: 110, preDia: 70, minSys: 88, minDia: 55, symptoms: false });
ck('SBP<90 单列 severe', idh4.severe === true);

/* 充分性 */
ck('URR (30−10)/30=66.7%', near(C.urr(30, 10), 66.7), C.urr(30, 10));
// Daugirdas II: R=10/30=0.3333, t=4, UF=3L, W=58
// -ln(0.3333-0.032) + (4-3.5*0.3333)*(3/58) = -ln(0.30133)+2.8333*0.051724
const R = 10 / 30, manual = -Math.log(R - 0.008 * 4) + (4 - 3.5 * R) * (3 / 58);
ck('spKt/V 与手算一致', near(C.spKtV(30, 10, 4, 3000, 58), Math.round(manual * 100) / 100, 0.011), `${C.spKtV(30, 10, 4, 3000, 58)} vs ${manual.toFixed(4)}`);

/* 化验派生：已验证系数不得回退 */
ck('钙磷乘积 2.17×4.008×2.21×3.097≈60', C.caProduct(2.17, 2.21) === 60, C.caProduct(2.17, 2.21));
ck('钙磷乘积不是 ×4×4（旧bug）', C.caProduct(2.17, 2.21) !== Math.round(2.17 * 4 * 2.21 * 4));
ck('校正钙 2.17+0.02×(40−42.8)=2.11', near(C.caCorrected(2.17, 42.8), 2.11), C.caCorrected(2.17, 42.8));
ck('TSAT 有TIBC 9.7/56.8', near(C.tsat(9.7, 56.8, null), 17.1), C.tsat(9.7, 56.8, null));
ck('TSAT 无TIBC回退 9.7/(9.7+47.1)', near(C.tsat(9.7, null, 47.1), 17.1), C.tsat(9.7, null, 47.1));
ck('BMI 46.5/1.52²=20.1', near(C.bmi(46.5, 152), 20.1), C.bmi(46.5, 152));

/* 区间条几何 */
const geo = C.rangeGeometry({ lo: 0.87, hi: 1.45, v: 1.71, prev: 2.21 });
ck('区间条 cur 在带右侧', geo.cur > geo.bandR, JSON.stringify({ cur: geo.cur.toFixed(1), bandR: geo.bandR.toFixed(1) }));
ck('区间条 prev 在 cur 右侧', geo.prev > geo.cur);
ck('区间条坐标 0–100 内', [geo.bandL, geo.bandR, geo.cur, geo.prev].every(x => x >= 0 && x <= 100));

/* 空值防御 */
ck('空值不产生 NaN', [C.idwg(null, 58), C.ufRate(null, 58, 4), C.urr(null, 10), C.caProduct(null, 2), C.bmi(null, 152)].every(x => x === null));
ck('judge 空值 → none', C.judge(null, { hi: 13 }).lvl === 'none');

/* ══════════════════════════════════════════════════════════
   P1 · 日期口径与血压统计（独立手算比对）
   ══════════════════════════════════════════════════════════ */

/* 本地日期：东八区凌晨记录不得被算到前一天（P0 的 UTC slice 隐患） */
const earlyLocal = new Date(2026, 11, 4, 1, 30);   // 本地 12/04 01:30
ck('本地日期 12/04 01:30 → 2026-12-04', C.dayKey(earlyLocal) === '2026-12-04', C.dayKey(earlyLocal));
ck('UTC slice 会错判（对照）', earlyLocal.toISOString().slice(0, 10) !== '2026-12-04' || new Date().getTimezoneOffset() === 0,
  `ISO=${earlyLocal.toISOString().slice(0, 10)} offset=${new Date().getTimezoneOffset()}`);
ck('addDays 跨月 12-01 −1 → 11-30', C.addDays('2026-12-01', -1) === '2026-11-30', C.addDays('2026-12-01', -1));
ck('addDays 跨年 01-01 −1 → 上年12-31', C.addDays('2026-01-01', -1) === '2025-12-31', C.addDays('2026-01-01', -1));
ck('dayDiff 11-30→12-04 = 4', C.dayDiff('2026-11-30', '2026-12-04') === 4, C.dayDiff('2026-11-30', '2026-12-04'));
ck('weekStart 2026-12-04(周五) → 11-30(周一)', C.weekStart('2026-12-04') === '2026-11-30', C.weekStart('2026-12-04'));
ck('weekStart 周一自身不变', C.weekStart('2026-11-30') === '2026-11-30');
ck('weekStart 周日归上一个周一', C.weekStart('2026-12-06') === '2026-11-30', C.weekStart('2026-12-06'));

/* 目标口径 */
ck('默认目标 140/90', C.bpTarget({}).sys === 140 && C.bpTarget({}).dia === 90);
ck('医嘱覆盖生效', C.bpTarget({ bp: [130, 80] }).sys === 130 && C.bpTarget({ bp: [130, 80] }).dia === 80);
ck('非法覆盖回退默认', C.bpTarget({ bp: [0, null] }).sys === 140 && C.bpTarget({ bp: [0, null] }).dia === 90);
ck('达标含边界：139/89 达标', C.bpOk(139, 89) === true);
ck('达标含边界：140/89 达标（2026-12-11 统一 ≤）', C.bpOk(140, 89) === true);
ck('达标含边界：139/90 达标', C.bpOk(139, 90) === true);
ck('达标含边界：140/90 达标', C.bpOk(140, 90) === true);
ck('超上限不达标：141/90', C.bpOk(141, 90) === false);
ck('偏低也算达标（分级另看）', C.bpOk(88, 58) === true);

/* 造一组固定样本：12/01–12/04，含空档日 12/03 */
const mk = (day, hh, sys, dia, ctx, med) => ({
  id: `${day}-${hh}-${ctx}`, at: new Date(2026, 11, +day, hh, 0).toISOString(),
  sys, dia, hr: 70, ctx: ctx || 'other', medTaken: med
});
const sample = [
  mk('01', 8, 150, 95, 'morning', true),
  mk('01', 20, 130, 82, 'bedtime', true),
  mk('02', 8, 138, 88, 'preHD', false),
  mk('02', 16, 118, 74, 'postHD', false),
  mk('04', 8, 126, 80, 'morning', null),
  mk('04', 21, 112, 70, 'bedtime', null)
];
const stS = C.bpStats(sample);
// 手算：(150+130+138+118+126+112)/6 = 774/6 = 129；低压 (95+82+88+74+80+70)/6 = 489/6 = 81.5
ck('样本均值高压 129', stS.sys === 129, stS.sys);
ck('样本均值低压 81.5', stS.dia === 81.5, stS.dia);
ck('样本条数 6 / 天数 3', stS.n === 6 && stS.days === 3, `${stS.n}/${stS.days}`);
// 达标：<140 且 <90 → 130/82, 138/88, 118/74, 126/80, 112/70 = 5 条；150/95 不达标
ck('达标 5/6 = 83.3%', stS.okN === 5 && stS.okRate === 83.3, `${stS.okN}/${stS.n}=${stS.okRate}`);
ck('分级分布合计等于 n', Object.values(stS.grades).reduce((a, b) => a + b, 0) === stS.n);
ck('极值高压 150 / 112', stS.sysMax === 150 && stS.sysMin === 112);
// MAP 手算均值：(95+55/3 + 82+48/3 + 88+50/3 + 74+44/3 + 80+46/3 + 70+42/3)/6
const mapManual = [ [150,95],[130,82],[138,88],[118,74],[126,80],[112,70] ]
  .reduce((a, [s, d]) => a + d + (s - d) / 3, 0) / 6;
ck('平均动脉压与手算一致', Math.abs(stS.mapMean - mapManual) <= 0.051, `${stS.mapMean} vs ${mapManual.toFixed(4)}`);

/* 空样本防御：不得出 NaN */
const st0 = C.bpStats([]);
ck('空样本 n=0 且均值 null', st0.n === 0 && st0.sys === null && st0.okRate === null);
ck('空样本不产生 NaN / Infinity（递归查）', noNaN(st0));

/* 窗口：近 N 个自然日含今天 */
const todayS = '2026-12-04';
ck('近3天窗口含 12/02 起', C.bpWindow(sample, 3, todayS).length === 4, C.bpWindow(sample, 3, todayS).length);
ck('近1天窗口仅 12/04', C.bpWindow(sample, 1, todayS).length === 2);
ck('全部窗口 6 条', C.bpWindow(sample, 0, todayS).length === 6);
ck('窗口不含未来日期', C.bpWindow(sample.concat([mk('09', 8, 130, 80)]), 7, todayS).length === 6);

/* 按日聚合：空档日不补点 */
const dailyS = C.bpDaily(sample);
ck('按日聚合 3 个点（12/03 空档不补）', dailyS.length === 3, dailyS.map(d => d.date).join(','));
ck('按日聚合日期升序', dailyS.map(d => d.date).join(',') === '2026-12-01,2026-12-02,2026-12-04');
// 12/01 均值 (150+130)/2=140, (95+82)/2=88.5
ck('12/01 日均 140/88.5', dailyS[0].sys === 140 && dailyS[0].dia === 88.5, `${dailyS[0].sys}/${dailyS[0].dia}`);
ck('日均达标率分母为当日条数', dailyS[0].okRate === 50, dailyS[0].okRate);
ck('按场景聚合只取该场景', C.bpDaily(sample, C.BP_TARGET, 'morning').length === 2);

/* 按周聚合 */
const weeklyS = C.bpWeekly(sample);
ck('样本同一周 → 1 组', weeklyS.length === 1, weeklyS.length);
/* ★ 12-08：周标签起点改成带年份（26/11/30–12/6），同年结束日不带年份 */
ck('周标签 26/11/30–12/6', weeklyS[0].label === '26/11/30–12/6', weeklyS[0].label);
ck('周达标率 83.3%', weeklyS[0].okRate === 83.3, weeklyS[0].okRate);

/* 场景分组 */
const ctxS = C.bpByCtx(sample, C.BP_TARGET, [
  { id: 'morning', name: '晨起' }, { id: 'preHD', name: '透前' },
  { id: 'postHD', name: '透后' }, { id: 'bedtime', name: '睡前' }, { id: 'intraHD', name: '透中' }
]);
ck('场景分组只返回有记录的', ctxS.length === 4 && !ctxS.some(c => c.id === 'intraHD'), ctxS.map(c => c.id).join(','));
ck('透前均值 138/88', ctxS.find(c => c.id === 'preHD').sys === 138);

/* 透前透后配对 */
const pairsS = C.bpPrePostPairs(sample);
ck('样本 1 组配对（12/02）', pairsS.length === 1 && pairsS[0].date === '2026-12-02', JSON.stringify(pairsS.map(p => p.date)));
ck('配对降幅 138−118=20', pairsS[0].dropSys === 20 && pairsS[0].dropDia === 14, `${pairsS[0].dropSys}/${pairsS[0].dropDia}`);
const ppS = C.prePostSummary(pairsS);
ck('配对汇总 n=1 且降幅 20', ppS.n === 1 && ppS.dropSys === 20 && ppS.downN === 1);
ck('空配对汇总不产生 NaN', C.prePostSummary([]).dropSys === null);
/* 时序不成立不得配对：透后早于透前 */
const badOrder = [mk('05', 18, 150, 95, 'preHD'), mk('05', 8, 118, 74, 'postHD')];
ck('透后早于透前 → 不配对', C.bpPrePostPairs(badOrder).length === 0);
/* 同日多次取均值 */
const multi = [mk('06', 7, 150, 95, 'preHD'), mk('06', 8, 130, 85, 'preHD'),
               mk('06', 16, 120, 76, 'postHD'), mk('06', 17, 110, 70, 'postHD')];
const mp = C.bpPrePostPairs(multi)[0];
ck('同日多次配对取均值 (140→115)', mp.preSys === 140 && mp.postSys === 115 && mp.dropSys === 25, JSON.stringify(mp));

/* 服药三态：未标注不得混入未服药 */
const medS = C.bpMedSplit(sample);
ck('已服药 2 条', medS.taken.n === 2, medS.taken.n);
ck('未服药 2 条', medS.notTaken.n === 2, medS.notTaken.n);
ck('未标注 2 条单列', medS.unknownN === 2, medS.unknownN);
// 已服药均值 (150+130)/2=140；未服药 (138+118)/2=128 → 差 +12
ck('服药组差值 +12', medS.diffSys === 12, medS.diffSys);
ck('单组无数据时差值为 null', C.bpMedSplit([mk('01', 8, 140, 88, 'other', true)]).diffSys === null);

/* 透析日标记：有场次用实际，否则按排班 */
const mkActual = C.dialysisMarks({ from: '2026-12-01', to: '2026-12-04', schedule: [2, 4, 6], sessions: [{ date: '2026-12-02' }] });
ck('有场次 → 实际日期', mkActual.actual === true && mkActual.dates.join() === '2026-12-02', JSON.stringify(mkActual));
const mkSch = C.dialysisMarks({ from: '2026-12-01', to: '2026-12-07', schedule: [2, 4, 6], sessions: [] });
// 12/01 周二, 12/03 周四, 12/05 周六
ck('无场次 → 按排班推算', mkSch.actual === false && mkSch.dates.join() === '2026-12-01,2026-12-03,2026-12-05', mkSch.dates.join());
ck('排班为空不产生标记', C.dialysisMarks({ from: '2026-12-01', to: '2026-12-07', schedule: [], sessions: [] }).dates.length === 0);

/* ★ 2026-12-11：漏透不算"实际透析日"（原来只按日期取，漏透那场也会被标成透析日） */
const mkMissed = C.dialysisMarks({ from: '2026-12-01', to: '2026-12-04', schedule: [2, 4, 6], sessions: [{ date: '2026-12-02', status: 'missed', missed: true }] });
ck('只有漏透 → 不算实际，退回排班', mkMissed.actual === false && mkMissed.dates.join() === '2026-12-01,2026-12-03', JSON.stringify(mkMissed));
const mkMixed = C.dialysisMarks({ from: '2026-12-01', to: '2026-12-04', schedule: [2, 4, 6], sessions: [{ date: '2026-12-02', status: 'missed', missed: true }, { date: '2026-12-03' }] });
ck('实际与漏透并存 → 只算实际', mkMixed.actual === true && mkMixed.dates.join() === '2026-12-03', JSON.stringify(mkMixed));

/* ★ 2026-12-11：化验页的血压目标与血压页对齐（calc.labOverrides） */
{
  const d0 = C.labOverrides({});
  ck('默认 140/90 → 化验页上限一致、不设下限', d0.sbp[0] === null && d0.sbp[1] === 140 && d0.dbp[0] === null && d0.dbp[1] === 90, JSON.stringify(d0));
  const d1 = C.labOverrides({ bp: [130, 80] });
  ck('医嘱 130/80 生效', d1.sbp[1] === 130 && d1.dbp[1] === 80, JSON.stringify(d1));
  const d2 = C.labOverrides({}, { birthYear: new Date().getFullYear() - 65 });
  ck('≥60 岁用 160/90', d2.sbp[1] === 160 && d2.dbp[1] === 90, JSON.stringify(d2));
  const src = { sbp: [100, 135], p: [1.1, 1.7] };
  const d3 = C.labOverrides(src);
  ck('个人覆盖与其它指标原样', d3.sbp[0] === 100 && d3.sbp[1] === 135 && d3.p[0] === 1.1 && d3.p[1] === 1.7, JSON.stringify(d3));
  ck('不改动传入对象', !('dbp' in src), JSON.stringify(src));
}

/* 友好刻度 */
const tk = C.niceTicks(60, 180, 5);
ck('刻度覆盖区间且升序', tk[0] >= 60 && tk[tk.length - 1] <= 180 && tk.every((v, i) => i === 0 || v > tk[i - 1]), tk.join(','));
ck('刻度为整齐值', tk.every(v => v % 20 === 0 || v % 25 === 0 || v % 10 === 0), tk.join(','));
ck('退化区间不崩', Array.isArray(C.niceTicks(100, 100, 5)));

/* ── 2026-12-11 第四批：投影进位 / 缺超滤量明说 ── */
{
  const intra = Array.from({ length: 14 }, (_, i) => ({ sys: 120 - i, dia: 80, hr: 70 }));
  const ses = { id: 's1', date: '2026-12-01', shift: 'PM', status: 'done', startAt: '2026-12-01T13:00:00+08:00', endAt: '2026-12-01T17:00:00+08:00', intra, pre: {}, post: {}, rx: {} };
  const rows = C.projectBp([ses]).filter(r => r._proj && r.ctx === 'intraHD');
  ck('14 个无时刻透中点全部投影（i*5 不再产非法分钟）', rows.length === 14, rows.length);
  const lab = { id: 'l1', date: '2026-12-01', val: { urea: 24, urea_post: 8 } };
  const sesNoUf = Object.assign({}, ses, { post: { wt: 46.5, durationActual: 4 } });
  const a = C.labAdequacy(lab, [sesNoUf], { dryWtOf: () => 46.5 });
  ck('缺超滤量明说按 0 估算可能偏低', a.missing.some(m => m.includes('缺超滤量')), a.missing);
}

/* ── 2026-12-11 第五批：IDH 症状事件与消费端口径一致 ── */
{
  const ses = { id: 's1', date: '2026-12-01', shift: 'PM', status: 'done',
    pre: { sys: 150, dia: 90 }, post: {}, rx: {},
    intra: [{ time: '14:00', sys: 120, dia: 75 }],
    events: [{ id: 'e1', type: 'idh', time: '14:05', note: '头晕、出冷汗', at: '2026-12-01T14:05:00+08:00' }] };
  const j = C.sessionIdh(ses);
  ck('IDH：降幅≥20 + 症状事件 → 判 IDH', j.judgeable && j.idh === true, j);
  const noEv = Object.assign({}, ses, { events: [] });
  const j2 = C.sessionIdh(noEv);
  ck('IDH：同降幅没记症状 → 不判（不猜）', j2.judgeable && j2.idh === false, j2);
}

/* ── 2026-12-12 第六批：跨零点窗口 / 摘要目标口径 ── */
{
  const ses = { id: 's1', date: '2026-12-01', shift: 'PM', status: 'done',
    startAt: '2026-12-01T23:00:00+08:00', endAt: '2026-12-02T01:00:00+08:00', pre: { sys: 150, dia: 90 }, post: {}, rx: {} };
  const rows = [
    { id: 'b1', at: '2026-12-02T00:30:00+08:00', sys: 110, dia: 70, ctx: 'other' },
    { id: 'b2', at: '2026-12-02T00:55:00+08:00', sys: 125, dia: 80, ctx: 'other' }
  ];
  const dec = C.decorateBpWindows(rows, [ses]);
  ck('跨零点：次日 00:30 判透中', dec[0].ctx === 'intraHD', dec[0].ctx);
  ck('跨零点：次日 00:55（末 10 分钟）判透后', dec[1].ctx === 'postHD', dec[1].ctx);
  const ser = C.dialysisSeries([ses], { dryWtOf: () => 46.5, bpRows: dec });
  ck('跨零点：次日凌晨透后血压归到本场', ser[0].postSys === 125, ser[0].postSys);
  const at = new Date().toISOString();
  const st = C.todayStatus({ bp: [{ id: 'x', at, sys: 135, dia: 85 }], targets: { bp: [130, 80] }, profile: {} });
  ck('todayStatus 走医嘱 130/80：135/85 不达标', st.weekOkRate === 0, st.weekOkRate);
  const st2 = C.todayStatus({ bp: [{ id: 'x', at, sys: 135, dia: 85 }], profile: {} });
  ck('todayStatus 默认 140/90：135/85 达标', st2.weekOkRate === 100, st2.weekOkRate);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);