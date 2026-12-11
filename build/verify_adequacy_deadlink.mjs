/* P2 · adequacyOf 死链清理验收
   ------------------------------------------------------------
   与 P1 不同：P1 是「数字显示错了」，有错误输出可抓；
   P2 是「每场白算一遍、结果没人用」——**没有错误输出**。
   所以这支验收抓的是另外两件事：

     ① 死链是否真的存在（结构证明）
        dialysisSeries 每行都调 adequacyOf(s)，产出 ktv / ktvSource / urr，
        但充分性卡自 12-06 起全部走 adequacySeries（化验派生）。
        这三个字段没有任何消费方 → 白算。
        而 adequacyOf 读的 s.adequacy.bunPre/bunPost/spKtV 正是
        「12-05 改快录后再没有写入入口」那组字段，真实档案里恒为空。

     ② 拆除后**活链分毫未变**（行为锁定）
        这是本支的重点。删死代码最大的风险是顺手删掉共用的东西：
        urr() / spKtV() 两个公式被 labAdequacy 共用，**只能删调用层、不能删公式**。
        所以这里把「拆除前后必须完全一致」的量全部锁死：
          · dialysisSeries 其余每一个字段（容量/IDWG/超滤率/IDH/血压/complete…）
          · adequacySeries / labAdequacy 的全部输出
          · visitSummary 的 ktvMean / ktvN / ufRateMean / idhN / judgeable
          · urr() / spKtV() 的数值与边界（含除零）

   跑法：node build/verify_adequacy_deadlink.mjs   （纯计算，不联网）

   ★ 用法：改代码**前**跑 `node build/verify_adequacy_deadlink.mjs --snap` 写一份基线快照
     （build/_adequacy_baseline.json），改完不带参数再跑 → 逐字段比对，任何一处变了就红。
     比对完成、确认无误后**把快照删掉**：它记的是"改前状态"，留着会让以后的运行
     一直和那次改动比，而不是和当前代码比。删掉后本支仍自足（A 组结构断言 + C 组不变量，23 项）。
     本轮实测：改前 26/0（含 --snap）→ 拆除后比对 27/0 → 删快照 23/0。
   ============================================================ */
import fs from 'fs';
import * as C from '../app/js/calc.js';
import { noNaN } from './_assert.mjs';

let pass = 0, fail = 0;
const ck = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + x + ']' : '')); };
const near = (a, b, eps = 0.05) => a != null && b != null && Math.abs(a - b) <= eps;

const SNAP = new URL('./_adequacy_baseline.json', import.meta.url);
const wantSnap = process.argv.includes('--snap');

const iso = (d, hm) => new Date(`${d}T${hm}:00+08:00`).toISOString();

/** 一份"真实形状"的档案：场次里 adequacy 为空（没有录入入口），
 *  充分性数据只存在于化验批次（urea / urea_post）。 */
function realShape() {
  const D1 = '2026-11-24', D2 = '2026-11-26', D3 = '2026-12-05';
  const ses = [
    {
      id: 'h1', date: D1, shift: 'PM', status: 'done', missed: false,
      startAt: iso(D1, '13:00'), endAt: iso(D1, '16:00'), startAtSrc: 'manual', endAtSrc: 'manual',
      modality: ['HD'], pre: { wt: 48.2, gain: null }, rx: { dryWt: 46.5, hours: 3, qb: 220 },
      post: { wt: 46.4, actualUf: 1800, durationActual: 3, durationSrc: '' },
      intra: [], events: [], medsGiven: [], adequacy: {}, note: ''
    },
    {
      id: 'h2', date: D2, shift: 'PM', status: 'done', missed: false,
      startAt: iso(D2, '13:00'), endAt: iso(D2, '16:00'), startAtSrc: 'manual', endAtSrc: 'manual',
      modality: ['HD'], pre: { wt: 48.6, gain: null }, rx: { dryWt: 46.5, hours: 3, qb: 220 },
      post: { wt: 46.8, actualUf: 1800, durationActual: 3, durationSrc: '' },
      intra: [], events: [], medsGiven: [], adequacy: {}, note: ''
    },
    {
      id: 'h3', date: D3, shift: 'AM', status: 'done', missed: false,
      startAt: iso(D3, '08:30'), endAt: iso(D3, '11:30'), startAtSrc: 'manual', endAtSrc: 'manual',
      modality: ['HD'], pre: { gain: 1.2 }, rx: { dryWt: 46.5, hours: 3, qb: 220 },
      post: { actualUf: 1500, durationActual: 3, durationSrc: '' },
      intra: [], events: [], medsGiven: [], adequacy: {}, note: ''
    }
  ];
  const bp = [
    { id: 'b1', at: iso(D3, '07:24'), sys: 153, dia: 112, hr: 80, ctx: 'intraHD' },
    { id: 'b2', at: iso(D3, '09:01'), sys: 124, dia: 90, hr: 76, ctx: 'intraHD' },
    { id: 'b3', at: iso(D3, '10:24'), sys: 129, dia: 86, hr: 78, ctx: 'intraHD' },
    { id: 'b4', at: iso(D3, '11:44'), sys: 142, dia: 99, hr: 82, ctx: 'intraHD' }
  ];
  const labs = [
    /* 有透后尿素、但那天没有透析记录 → URR 出数、spKt/V 算不出（真实档案里就是这样） */
    { id: 'L1', date: '2026-04-28', month: '2026-04', val: { urea: 32.9, urea_post: 10.79 } },
    { id: 'L2', date: '2026-10-07', month: '2026-10', val: { urea: 26.55, urea_post: 9.23 } },
    /* 同日有场次 → spKt/V 可估算 */
    { id: 'L3', date: D3, month: '2026-12', val: { urea: 24, urea_post: 8 } },
    /* 医生直接给 ktv → 优先 */
    { id: 'L4', date: '2026-09-08', month: '2026-09', val: { urea: 31.82, ktv: 1.45 } },
    { id: 'L5', date: '2026-12-01', month: '2026-12', val: { urea: 47.91 } }
  ];
  return {
    schema: 2, kind: 'dialysis-health-archive',
    profile: { schedule: [2, 4, 6], scheduleDetail: {}, height: 152 }, targets: {},
    dryWeights: [{ id: 'dw1', date: '2026-11-20', kg: 46.5 }],
    prescriptions: [], meds: [], medChanges: [],
    events: [{ id: 'e1', type: 'idh', date: D1, at: iso(D1, '14:00'), title: '头晕', note: '' }],
    bp, sessions: ses, labs, meta: {}
  };
}

const dwOf = a => x => {
  const l = (a.dryWeights || []).filter(d => d.date <= x.date).sort((p, q) => p.date.localeCompare(q.date));
  return l.length ? l[l.length - 1].kg : null;
};

/** 把所有"拆除前后必须一致"的量算出来，装成一个可 JSON 比对的对象 */
function collect() {
  const a = realShape();
  const dec = C.decorateBpWindows(a.bp, a.sessions, a.profile);
  const rows = C.dialysisSeries(a.sessions, { dryWtOf: dwOf(a), bpRows: dec, events: a.events });
  const ad = C.adequacySeries(a.labs, a.sessions, { dryWtOf: dwOf(a) });
  const vs = C.visitSummary({
    bp: dec, sessions: a.sessions, labs: a.labs, changes: a.medChanges,
    dryWeights: a.dryWeights, profile: a.profile, events: a.events
  }, 180, '2026-12-06');
  return {
    /* dialysisSeries：除 ktv/ktvSource/urr 之外的每一个字段都要一致 */
    rows: rows.map(r => ({
      date: r.date, id: r.id, t: r.t,
      preWt: r.preWt, postWt: r.postWt, dryWt: r.dryWt,
      idwg: r.idwg, idwgPct: r.idwgPct, ufRate: r.ufRate, actualUf: r.actualUf, hours: r.hours, ufKg: r.ufKg,
      preSys: r.preSys, postSys: r.postSys, minSys: r.minSys, preDia: r.preDia, minDia: r.minDia,
      idh: r.idh, severe: r.severe, judgeable: r.judgeable, dropSys: r.dropSys, dropMap: r.dropMap,
      bpN: r.bpN, complete: r.complete
    })),
    /* 活链：化验派生充分性，全部输出 */
    adequacy: ad.map(x => ({ date: x.date, t: x.t, ktv: x.ktv, urr: x.urr, ktvSrc: x.ktvSrc })),
    labDetail: a.labs.map(L => {
      const r = C.labAdequacy(L, a.sessions, { dryWtOf: dwOf(a) });
      return r ? { date: r.date, bunPre: r.bunPre, bunPost: r.bunPost, urr: r.urr, ktv: r.ktv, ktvSrc: r.ktvSrc, sessionDate: r.sessionDate, hours: r.hours, uf: r.uf, w: r.w, missing: r.missing } : null;
    }),
    /* 摘要：Kt/V 走化验、IDH 走 dialysisSeries（P1 修的） */
    summary: {
      ktvMean: vs.dialysis.ktvMean, ktvN: vs.dialysis.ktvN,
      ufRateMean: vs.dialysis.ufRateMean, ufRateOver: vs.dialysis.ufRateOver, ufRateN: vs.dialysis.ufRateN,
      idhN: vs.dialysis.idhN, judgeable: vs.dialysis.judgeable,
      total: vs.dialysis.total, done: vs.dialysis.done, missed: vs.dialysis.missed
    },
    /* 共用公式：只能删调用层，不能删它们 */
    formulas: {
      urr_24_8: C.urr(24, 8),
      urr_zeroPost: C.urr(24, 0),
      urr_null: C.urr(null, 8),
      spKtV_normal: C.spKtV(24, 8, 3, 1500, 46.5),
      spKtV_noHours: C.spKtV(24, 8, null, 1500, 46.5),
      spKtV_noWt: C.spKtV(24, 8, 3, 1500, null)
    }
  };
}

console.log('=== A. 死链结构证明：adequacyOf 的产出无人消费 ===');
{
  const a = realShape();
  const dec = C.decorateBpWindows(a.bp, a.sessions, a.profile);
  const rows = C.dialysisSeries(a.sessions, { dryWtOf: dwOf(a), bpRows: dec, events: a.events });

  /* 真实形状下 adequacy 为空 → adequacyOf 三个产出恒空 */
  const allEmpty = rows.every(r => r.ktv == null && r.urr == null && (r.ktvSource === 'none' || r.ktvSource == null));
  ck('真实档案里 dialysisSeries 的 ktv/urr 恒空（读的是无入口字段）', allEmpty,
    JSON.stringify(rows.map(r => ({ d: r.date, ktv: r.ktv, urr: r.urr, src: r.ktvSource }))));

  /* 拆除前：人为把 adequacy 填上（老数据），dialysisSeries 就会吐出 ktv=1.6，
     但趋势页压根不用它 —— 这正是"白算"的证据。
     拆除后：这三个字段不再产出，人为填也不影响任何输出。 */
  const forced = JSON.parse(JSON.stringify(a));
  forced.sessions[2].adequacy = { bunPre: 30, bunPost: 9, spKtV: 1.6 };
  const fRows = C.dialysisSeries(forced.sessions, { dryWtOf: dwOf(forced), bpRows: dec, events: forced.events });
  const fAd = C.adequacySeries(forced.labs, forced.sessions, { dryWtOf: dwOf(forced) });
  const adOnD3 = fAd.find(x => x.date === '2026-12-05');
  const dead = fRows[2].ktv === undefined && fRows[2].urr === undefined && fRows[2].ktvSource === undefined;
  ck('★ 死链已拆：dialysisSeries 不再产出 ktv/urr/ktvSource', dead,
    JSON.stringify({ ktv: fRows[2].ktv, urr: fRows[2].urr, src: fRows[2].ktvSource }));
  ck('★ 人为填 adequacy 也影响不到充分性（活链只认化验）',
    adOnD3 && adOnD3.ktv !== 1.6, adOnD3 && adOnD3.ktv);
  ck('★ 拆字段不影响其余输出（逐字段与未填时一致）',
    JSON.stringify(fRows.map(r => ({ d: r.date, idwg: r.idwg, uf: r.ufRate, j: r.judgeable, idh: r.idh, bpN: r.bpN }))) ===
    JSON.stringify(rows.map(r => ({ d: r.date, idwg: r.idwg, uf: r.ufRate, j: r.judgeable, idh: r.idh, bpN: r.bpN }))));

  /* 视图层：没有任何地方读 rows 的这三个字段 */
  const viewSrc = ['dialysisTrend.js', 'dialysis.js', 'labs.js', 'summary.js', 'bp.js', 'me.js', 'dialysisForm.js']
    .map(n => { try { return fs.readFileSync(new URL('../app/js/views/' + n, import.meta.url), 'utf8'); } catch (e) { return ''; } })
    .join('\n');
  const usesRowKtv = /\b(?:r|row|x|s0|it)\.(ktvSource)\b/.test(viewSrc);
  ck('★ 视图层无人读 rows.ktvSource（死字段）', !usesRowKtv);
  const trendSrc = fs.readFileSync(new URL('../app/js/views/dialysisTrend.js', import.meta.url), 'utf8');
  ck('★ 趋势页充分性走 adequacySeries（活链）', /adequacySeries\(/.test(trendSrc));
  ck('★ 趋势页不读 rows 的 ktv/urr 画充分性', !/\brows\b[^\n]*\.(ktv|urr)\b/.test(trendSrc));
}

console.log('\n=== B. 活链行为锁定：拆除前后必须分毫不变 ===');
const now = collect();
if (wantSnap) {
  fs.writeFileSync(SNAP, JSON.stringify(now, null, 1));
  console.log('  已写基线快照 → build/_adequacy_baseline.json');
  ck('基线已记录', fs.existsSync(SNAP));
} else if (fs.existsSync(SNAP)) {
  const base = JSON.parse(fs.readFileSync(SNAP, 'utf8'));
  const cmp = (label, x, y) => ck(label, JSON.stringify(x) === JSON.stringify(y),
    JSON.stringify(x) === JSON.stringify(y) ? undefined : `\n    基线 ${JSON.stringify(y)}\n    现在 ${JSON.stringify(x)}`);
  cmp('dialysisSeries 其余字段逐个一致（容量/IDWG/超滤率/IDH/血压/complete）', now.rows, base.rows);
  cmp('adequacySeries 输出一致', now.adequacy, base.adequacy);
  cmp('labAdequacy 逐批明细一致（含 missing / 参数来源）', now.labDetail, base.labDetail);
  cmp('visitSummary 一致（ktvMean/IDH/超滤率）', now.summary, base.summary);
  cmp('共用公式 urr / spKtV 数值与边界一致', now.formulas, base.formulas);
} else {
  console.log('  （无基线快照，仅打印当前值；先用 --snap 记基线）');
  console.log('  rows:', JSON.stringify(now.rows.map(r => ({ d: r.date, idwg: r.idwg, uf: r.ufRate, judge: r.judgeable }))));
  console.log('  adequacy:', JSON.stringify(now.adequacy));
  console.log('  summary:', JSON.stringify(now.summary));
  ck('活链当前有数（URR 两批 + 同日估算）', now.adequacy.length >= 3, now.adequacy.length);
}

console.log('\n=== C. 拆除后仍须成立的不变量（无论有没有基线都跑）===');
{
  ck('dialysisSeries 行数 = 非漏透场次数', now.rows.length === 3, now.rows.length);
  ck('IDWG 链式仍对（第二场 48.6−46.4=2.2）', near(now.rows[1].idwg, 2.2), now.rows[1].idwg);
  ck('第三场改用 gain 手填 1.2', near(now.rows[2].idwg, 1.2), now.rows[2].idwg);
  ck('超滤率第三场 1500/46.5/3≈10.8', near(now.rows[2].ufRate, 10.8), now.rows[2].ufRate);
  ck('第三场 IDH 可判定（P1 派生仍生效）', now.rows[2].judgeable === true);
  ck('第一场记了 idh 事件但缺透前 → 不可判定', now.rows[0].judgeable === false);
  const urrOf = d => (now.adequacy.find(x => x.date === d) || {}).urr;
  ck('URR 67.2 / 65.2 两批仍在', near(urrOf('2026-04-28'), 67.2) && near(urrOf('2026-10-07'), 65.2),
    JSON.stringify(now.adequacy.map(x => ({ d: x.date, urr: x.urr }))));
  ck('医生给的 ktv 1.45 优先', now.adequacy.some(x => x.ktv === 1.45 && x.ktvSrc === 'lab'));
  ck('同日有场次 → spKt/V 估算出数', now.adequacy.some(x => x.ktvSrc === 'estimated' && x.ktv != null));
  ck('摘要 ktvMean 有数（走化验，不是场次）', now.summary.ktvMean != null, now.summary.ktvMean);
  ck('摘要 IDH 与趋势页同源（P1 不回退）',
    now.summary.judgeable === now.rows.filter(r => r.judgeable).length &&
    now.summary.idhN === now.rows.filter(r => r.idh).length,
    JSON.stringify({ sum: [now.summary.idhN, now.summary.judgeable], trend: [now.rows.filter(r => r.idh).length, now.rows.filter(r => r.judgeable).length] }));
  ck('urr(24,0) 不除零崩溃', now.formulas.urr_zeroPost === 100, now.formulas.urr_zeroPost);
  ck('spKtV 缺时长 → null（不硬套）', now.formulas.spKtV_noHours == null);
  ck('spKtV 缺体重 → null（不硬套）', now.formulas.spKtV_noWt == null);
  ck('无 NaN / Infinity（递归查）', noNaN(now));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);