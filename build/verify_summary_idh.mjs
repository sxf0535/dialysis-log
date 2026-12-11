/* 复诊摘要 IDH 与趋势页同源验收（P1 修复）
   ------------------------------------------------------------
   2026-12-06 通读发现：IDH 判定有两份独立实现，读不同数据源。
     · dialysisSeries（趋势页）：透前/透中血压从**血压记录**按 ctx 派生
       —— ctx 由 decorateBpWindows 按真实时间窗算，是现在唯一有数据来源的路。
     · sessionIdh（复诊摘要走这条）：读 s.pre.sys / s.intra[]
       —— 这两个字段 12-05 改快录后**再没有写入入口**，恒 undefined / []。
   结果：同一天同一场，趋势页说「可判定、降 29」，复诊摘要说「可判定 0 次」。
   复诊摘要那一页是打印给医生看的，0/0 是错的。

   本脚本用**同一份档案**分别喂两条路，断言结论必须一致；
   并覆盖症状来源（档案级 idh 事件）、缺测不猜、窗口外血压不计入等边界。

   跑法：node build/verify_summary_idh.mjs   （纯计算，不联网、不开浏览器）
   ============================================================ */
import * as C from '../app/js/calc.js';
import { noNaN } from './_assert.mjs';

let pass = 0, fail = 0;
const ck = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + x + ']' : '')); };

const D = '2026-12-05';
const iso = (date, hhmm) => new Date(`${date}T${hhmm}:00+08:00`).toISOString();
const TODAY = '2026-12-06';

/** 造一份档案：一场透析 08:30–11:30，血压按需要给。
 *  ★ 存量 ctx 一律写 intraHD（复现云端真实状态：旧标签把透后也标成透中），
 *    实现必须走 decorateBpWindows 重算，不能读存量字段。 */
function arch({ bp = [], events = [], sessions = null } = {}) {
  const ses = sessions || [{
    id: 'hd1', date: D, shift: 'AM', status: 'done', missed: false,
    startAt: iso(D, '08:30'), endAt: iso(D, '11:30'),
    startAtSrc: 'manual', endAtSrc: 'manual',
    modality: ['HD'],
    pre: { gain: 1.2 },                       // 注意：没有 pre.sys
    rx: { dryWt: 46.5, hours: 3, qb: 220 },
    post: { actualUf: 1500, durationActual: 3, durationSrc: '' },
    intra: [], events: [], medsGiven: [], adequacy: {}, note: ''
  }];
  return {
    schema: 2, kind: 'dialysis-health-archive',
    profile: { schedule: [2, 4, 6], scheduleDetail: {} }, targets: {},
    dryWeights: [{ id: 'dw1', date: '2026-11-20', kg: 46.5 }],
    prescriptions: [], labs: [], meds: [], medChanges: [],
    events,
    bp: bp.map((r, i) => ({
      id: 'b' + i, at: r.at, sys: r.sys, dia: r.dia, hr: r.hr == null ? null : r.hr,
      ctx: 'intraHD', arm: '', posture: '', note: ''
    })),
    sessions: ses, meta: {}
  };
}

const dwOf = a => x => {
  const l = (a.dryWeights || []).filter(d => d.date <= x.date).sort((p, q) => p.date.localeCompare(q.date));
  return l.length ? l[l.length - 1].kg : null;
};

/** 两条路各算一次，返回可对比的结论 */
function both(a) {
  const dec = C.decorateBpWindows(a.bp, a.sessions, a.profile);
  const rows = C.dialysisSeries(a.sessions, { dryWtOf: dwOf(a), bpRows: dec, events: a.events });
  const vs = C.visitSummary({
    bp: dec, sessions: a.sessions, labs: a.labs, changes: a.medChanges,
    dryWeights: a.dryWeights, profile: a.profile, events: a.events
  }, 90, TODAY);
  const r = rows.find(x => x.date === D) || null;
  return {
    trend: r ? { judgeable: r.judgeable, idh: r.idh, preSys: r.preSys, minSys: r.minSys, postSys: r.postSys, dropSys: r.dropSys } : null,
    sum: vs.dialysis
  };
}

console.log('=== A. 云端那场的真实形状：透前 153 / 透中最低 124 / 透后 142 ===');
{
  const a = arch({
    bp: [
      { at: iso(D, '07:24'), sys: 153, dia: 112 },   // 窗口前 66 分钟 → preHD
      { at: iso(D, '09:01'), sys: 124, dia: 90 },
      { at: iso(D, '09:33'), sys: 131, dia: 91 },
      { at: iso(D, '10:24'), sys: 129, dia: 86 },
      { at: iso(D, '10:59'), sys: 127, dia: 95 },
      { at: iso(D, '11:44'), sys: 142, dia: 99 }     // 窗口后 14 分钟 → postHD
    ]
  });
  const { trend, sum } = both(a);
  ck('趋势页取到透前 153', trend.preSys === 153, trend.preSys);
  ck('趋势页透中最低 124', trend.minSys === 124, trend.minSys);
  ck('趋势页透后 142（存量 ctx 写错也能纠正）', trend.postSys === 142, trend.postSys);
  ck('趋势页可判定', trend.judgeable === true);
  ck('趋势页降幅 29', trend.dropSys === 29, trend.dropSys);
  ck('★ 摘要可判定次数与趋势页一致', sum.judgeable === 1, `摘要 ${sum.judgeable} / 趋势 ${trend.judgeable ? 1 : 0}`);
  ck('★ 摘要 IDH 次数与趋势页一致（无症状→0）', sum.idhN === (trend.idh ? 1 : 0), `摘要 ${sum.idhN} / 趋势 ${trend.idh}`);
}

console.log('\n=== B. 记了 idh 事件 → 两处都判成立 ===');
{
  const a = arch({
    bp: [
      { at: iso(D, '07:24'), sys: 153, dia: 112 },
      { at: iso(D, '09:01'), sys: 124, dia: 90 }
    ],
    events: [{ id: 'e1', type: 'idh', date: D, at: iso(D, '09:05'), title: '透析中头晕', note: '' }]
  });
  const { trend, sum } = both(a);
  ck('趋势页 IDH 成立', trend.idh === true);
  ck('★ 摘要 IDH 成立 1 次', sum.idhN === 1, sum.idhN);
  ck('★ 两处结论一致', sum.idhN === (trend.idh ? 1 : 0) && sum.judgeable === (trend.judgeable ? 1 : 0));
}

console.log('\n=== C. 只有透中、缺透前 → 两处都「不可判定」，不当作无 IDH ===');
{
  const a = arch({
    bp: [
      { at: iso(D, '09:01'), sys: 124, dia: 90 },
      { at: iso(D, '10:24'), sys: 129, dia: 86 }
    ]
  });
  const { trend, sum } = both(a);
  ck('趋势页缺透前', trend.preSys == null, trend.preSys);
  ck('趋势页不可判定', trend.judgeable === false);
  ck('★ 摘要可判定 0 次', sum.judgeable === 0, sum.judgeable);
  ck('★ 摘要 IDH 0 次（缺数据不算无 IDH）', sum.idhN === 0, sum.idhN);
}

console.log('\n=== D. 一条血压都没有 → 两处都 0，且不崩 ===');
{
  const a = arch({ bp: [] });
  const { trend, sum } = both(a);
  ck('趋势页三个值都空', trend.preSys == null && trend.minSys == null && trend.postSys == null);
  ck('★ 摘要 0/0', sum.judgeable === 0 && sum.idhN === 0, JSON.stringify({ j: sum.judgeable, i: sum.idhN }));
  ck('摘要场次数仍为 1（有场次只是缺血压）', sum.total === 1 && sum.done === 1, JSON.stringify({ t: sum.total, d: sum.done }));
}

console.log('\n=== E. 窗口外的血压不该被算进来 ===');
{
  const a = arch({
    bp: [
      { at: iso(D, '05:00'), sys: 180, dia: 120 },   // 窗口前 210 分钟 > 120 → 不是透前
      { at: iso(D, '09:01'), sys: 124, dia: 90 },
      { at: iso(D, '16:00'), sys: 160, dia: 100 }    // 窗口后 270 分钟 > 180 → 不是透后
    ]
  });
  const { trend, sum } = both(a);
  ck('透前不取 05:00 那条', trend.preSys == null, trend.preSys);
  ck('透后不取 16:00 那条', trend.postSys == null, trend.postSys);
  ck('★ 摘要与趋势页一致（都不可判定）', sum.judgeable === (trend.judgeable ? 1 : 0), sum.judgeable);
}

console.log('\n=== F. 多场：逐场判定后汇总，不能只看最后一场 ===');
{
  const D2 = '2026-12-03';
  const a = arch({
    sessions: [
      {
        id: 'hd0', date: D2, shift: 'PM', status: 'done', missed: false,
        startAt: iso(D2, '13:00'), endAt: iso(D2, '16:00'), startAtSrc: 'manual', endAtSrc: 'manual',
        modality: ['HD'], pre: { gain: 2.0 }, rx: { dryWt: 46.5, hours: 3, qb: 220 },
        post: { actualUf: 2000, durationActual: 3, durationSrc: '' },
        intra: [], events: [], medsGiven: [], adequacy: {}, note: ''
      },
      {
        id: 'hd1', date: D, shift: 'AM', status: 'done', missed: false,
        startAt: iso(D, '08:30'), endAt: iso(D, '11:30'), startAtSrc: 'manual', endAtSrc: 'manual',
        modality: ['HD'], pre: { gain: 1.2 }, rx: { dryWt: 46.5, hours: 3, qb: 220 },
        post: { actualUf: 1500, durationActual: 3, durationSrc: '' },
        intra: [], events: [], medsGiven: [], adequacy: {}, note: ''
      }
    ],
    bp: [
      { at: iso(D2, '12:30'), sys: 160, dia: 100 },   // 第一场透前
      { at: iso(D2, '14:00'), sys: 118, dia: 70 },    // 第一场透中最低（降 42）
      { at: iso(D, '07:24'), sys: 153, dia: 112 },    // 第二场透前
      { at: iso(D, '09:01'), sys: 124, dia: 90 }      // 第二场透中最低（降 29）
    ],
    events: [{ id: 'e1', type: 'idh', date: D2, at: iso(D2, '14:05'), title: '头晕', note: '' }]
  });
  const dec = C.decorateBpWindows(a.bp, a.sessions, a.profile);
  const rows = C.dialysisSeries(a.sessions, { dryWtOf: dwOf(a), bpRows: dec, events: a.events });
  const vs = C.visitSummary({
    bp: dec, sessions: a.sessions, labs: a.labs, changes: a.medChanges,
    dryWeights: a.dryWeights, profile: a.profile, events: a.events
  }, 90, TODAY);
  const tJ = rows.filter(r => r.judgeable).length;
  const tI = rows.filter(r => r.idh).length;
  ck('趋势页两场都可判定', tJ === 2, tJ);
  ck('趋势页只有第一场成立 IDH', tI === 1, tI);
  ck('★ 摘要可判定 2 次', vs.dialysis.judgeable === tJ, `${vs.dialysis.judgeable} vs ${tJ}`);
  ck('★ 摘要 IDH 1 次', vs.dialysis.idhN === tI, `${vs.dialysis.idhN} vs ${tI}`);
}

console.log('\n=== G. 摘要其它口径不受影响（回归保护）===');
{
  const a = arch({ bp: [{ at: iso(D, '09:01'), sys: 124, dia: 90 }] });
  const vs = C.visitSummary({
    bp: a.bp, sessions: a.sessions, labs: a.labs, changes: a.medChanges,
    dryWeights: a.dryWeights, profile: a.profile, events: a.events
  }, 90, TODAY);
  ck('场次数 1/1', vs.dialysis.total === 1 && vs.dialysis.done === 1);
  ck('漏透 0', vs.dialysis.missed === 0);
  ck('超滤率均值算得出（1500/46.5/3≈10.8）', vs.dialysis.ufRateMean === 10.8, vs.dialysis.ufRateMean);
  ck('超参考线 0 次', vs.dialysis.ufRateOver === 0);
  ck('无 NaN / Infinity（递归查）', noNaN(vs));
  ck('空摘要不崩', C.visitSummary({}, 90, TODAY).bp.n === 0);
  ck('漏透场次不计入 IDH', (() => {
    const m = arch({ bp: [{ at: iso(D, '07:24'), sys: 153, dia: 112 }, { at: iso(D, '09:01'), sys: 124, dia: 90 }] });
    m.sessions[0].missed = true; m.sessions[0].status = 'missed';
    const v = C.visitSummary({ bp: m.bp, sessions: m.sessions, profile: m.profile, dryWeights: m.dryWeights }, 90, TODAY);
    return v.dialysis.judgeable === 0 && v.dialysis.missed === 1;
  })());
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);