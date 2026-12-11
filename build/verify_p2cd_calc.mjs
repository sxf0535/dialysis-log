/* P2-c/d 计算验收：IDH判定、充分性、血压投影、趋势序列、干体重时点 */
import * as C from '../app/js/calc.js';
import { emptySession, normalize } from '../app/js/schema.js';

let pass = 0, fail = 0;
const ck = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + x + ']' : '')); };
const near = (a, b, t = 0.051) => a != null && b != null && Math.abs(a - b) <= t;

const mk = (date, o = {}) => {
  const s = emptySession(date, o.shift || 'PM');
  s.id = o.id || 'x' + date;
  if (o.preSys != null) { s.pre.sys = o.preSys; s.pre.dia = o.preDia; }
  if (o.postSys != null) { s.post.sys = o.postSys; s.post.dia = o.postDia; }
  if (o.pre != null) s.pre.wt = o.pre;
  if (o.post != null) s.post.wt = o.post;
  if (o.uf != null) s.post.actualUf = o.uf;
  if (o.h != null) s.post.durationActual = o.h;
  if (o.dw != null) s.rx.dryWt = o.dw;
  if (o.intra) s.intra = o.intra;
  if (o.events) s.events = o.events;
  if (o.missed) { s.status = 'missed'; s.missed = true; }
  return s;
};
const ip = (sys, dia, sym = [], time = '14:00', label = '中途') => ({ id: 'p', label, time, sys, dia, hr: 70, ufDone: 1200, symptoms: sym });

console.log('=== A. 透中最低值 ===');
const s1 = mk('2026-12-01', { preSys: 150, preDia: 90, intra: [ip(140, 85), ip(118, 72), ip(132, 80)] });
const mn = C.intraMin(s1);
ck('取三点最低 118', mn.minSys === 118 && mn.minDia === 72, JSON.stringify(mn));
ck('无透中血压返回 null', C.intraMin(mk('2026-12-02')) === null);
ck('空场次数组不崩', C.intraMin({ intra: [] }) === null);
const onlyDia = mk('2026-12-02', { intra: [{ id: 'p', sys: null, dia: 70 }] });
ck('只有低压不算最低（需高压）', C.intraMin(onlyDia) === null);

console.log('\n=== B. IDH 四种情形（共识 ≥20mmHg + 症状）===');
// 降32 + 有症状 → 成立
const a = C.sessionIdh(mk('2026-12-01', { preSys: 150, preDia: 90, intra: [ip(118, 72, ['dizzy'])] }));
ck('降32+症状 → IDH成立', a.idh === true && a.dropSys === 32, JSON.stringify({ idh: a.idh, drop: a.dropSys }));
// 降32 无症状 → 不成立
const b = C.sessionIdh(mk('2026-12-01', { preSys: 150, preDia: 90, intra: [ip(118, 72)] }));
ck('降32无症状 → 不成立', b.idh === false && b.judgeable === true);
// 降15 有症状 → 未达降幅
const c = C.sessionIdh(mk('2026-12-01', { preSys: 150, preDia: 90, intra: [ip(135, 84, ['dizzy'])] }));
ck('降15+症状 → 不成立', c.idh === false && c.dropSys === 15);
// MAP 路径：SBP降18但MAP降≥10
const d = C.sessionIdh(mk('2026-12-01', { preSys: 150, preDia: 100, intra: [ip(132, 70, ['cramp'])] }));
ck('MAP降≥10+症状 → 成立', d.idh === true, JSON.stringify({ dropSys: d.dropSys, dropMap: d.dropMap }));
// 缺透前 → 不可判定，不能当作无IDH
const e = C.sessionIdh(mk('2026-12-01', { intra: [ip(85, 50, ['dizzy'])] }));
ck('缺透前 → judgeable=false', e.judgeable === false && e.reason === '缺透前血压');
ck('缺透前但最低<90 仍标 severe', e.severe === true);
ck('缺透前 idh 不谎报成立', e.idh === false);
// 无透中 → 不可判定
const f = C.sessionIdh(mk('2026-12-01', { preSys: 150, preDia: 90 }));
ck('无透中 → judgeable=false', f.judgeable === false && f.reason === '无透中血压');
// 场次 events 有 idh 也算症状来源
const g = C.sessionIdh(mk('2026-12-01', { preSys: 150, preDia: 90, intra: [ip(118, 72)], events: [{ type: 'idh' }] }));
ck('events有idh → 视为伴症状', g.symptom === true && g.idh === true);
// severe 独立标记
const h = C.sessionIdh(mk('2026-12-01', { preSys: 100, preDia: 60, intra: [ip(88, 52)] }));
ck('最低88 → severe 但 idh 不成立', h.severe === true && h.idh === false, JSON.stringify({ sev: h.severe, idh: h.idh }));
ck('MAP 手算一致', near(d.dropMap, (100 + 50 / 3) - (70 + 62 / 3)), d.dropMap);

console.log('\n=== C. 充分性：医生值优先 / 估算回退 ===');
/* ★ 2026-12-06：这一组原来打在 adequacyOf(s) 上（读 s.adequacy.bunPre/bunPost/spKtV）。
   那组字段 12-05 改快录后没有写入入口，adequacyOf 的产出也再无消费方 —— 死链已拆。
   充分性现在只有一条活路：labAdequacy(lab, sessions) —— 从化验批次的
   urea / urea_post 算 URR，spKt/V 取同日那场的时长/超滤/透后体重做 Daugirdas 估算，
   化验里的 ktv（医生给的）优先。下面把原有的每一条断言等价迁到活链上，
   口径（医生值优先 / 估算回退 / 达标判定 / 除零防御）一条不少。 */
const AD_D = '2026-12-01';
const adSes = [mk(AD_D, { pre: 49, post: 46.5, uf: 2500, h: 3 })];
const adOf = (bunPre, bunPost, ktv) => {
  const val = {};
  if (bunPre != null) val.urea = bunPre;
  if (bunPost != null) val.urea_post = bunPost;
  if (ktv != null) val.ktv = ktv;
  return C.labAdequacy({ id: 'L' + AD_D, date: AD_D, month: '2026-12', val }, adSes, { dryWtOf: () => 46.5 });
};
const am = adOf(24, 8, 1.45);
ck('医生值优先 1.45', am.ktv === 1.45 && am.ktvSrc === 'lab', JSON.stringify({ ktv: am.ktv, src: am.ktvSrc }));
ck('URR (24−8)/24=66.7%', near(am.urr, 66.7), am.urr);
ck('医生值达标判定 ok', am.ktvJudge.lvl === 'ok');
ck('URR 达标判定 ok', am.urrJudge.lvl === 'ok');
const an = adOf(24, 8, null);
const R = 8 / 24, manual = -Math.log(R - 0.008 * 3) + (4 - 3.5 * R) * (2.5 / 46.5);
ck('无医生值 → Daugirdas 估算', an.ktvSrc === 'estimated' && near(an.ktv, Math.round(manual * 100) / 100, 0.011), `${an.ktv} vs ${manual.toFixed(4)}`);
ck('无数据 → 整条 null', adOf(null, null, null) === null);
const badUrr = adOf(24, 16, null);
ck('URR 33.3% 判未达标', near(badUrr.urr, 33.3) && badUrr.urrJudge.lvl !== 'ok');
ck('透后BUN=0 不除零崩溃', adOf(24, 0, null).urr === 100);

console.log('\n=== D. 血压投影（读取时合并，不重复存）===');
const ses = mk('2026-12-01', { id: 's1', shift: 'PM', preSys: 150, preDia: 90, postSys: 120, postDia: 75, intra: [ip(118, 72, [], '14:30')] });
const proj = C.projectBp([ses], []);
ck('投影 3 条（透前/透中/透后）', proj.length === 3, proj.length);
ck('ctx 正确', proj.map(p => p.ctx).join() === 'preHD,intraHD,postHD', proj.map(p => p.ctx).join());
ck('全部带 _proj 与 _sessionId', proj.every(p => p._proj === true && p._sessionId === 's1'));
ck('下午班透前 12:00', proj[0].at.includes('T12:00') || new Date(proj[0].at).getHours() === 12, proj[0].at);
ck('透中用填的 14:30', new Date(proj[1].at).getHours() === 14 && new Date(proj[1].at).getMinutes() === 30, proj[1].at);
ck('下午班透后 17:00', new Date(proj[2].at).getHours() === 17);
const amSes = mk('2026-12-05', { id: 's2', shift: 'AM', preSys: 145, preDia: 88 });
const amProj = C.projectBp([amSes], []);
ck('上午班透前 08:00', new Date(amProj[0].at).getHours() === 8);
// 漏透不投影
const missed = mk('2026-12-03', { preSys: 150, preDia: 90, missed: true });
ck('漏透不投影', C.projectBp([missed], []).length === 0);
// 缺低压不投影
const half = mk('2026-12-01', { id: 'h' }); half.pre.sys = 150; half.pre.dia = null;
ck('缺低压不投影', C.projectBp([half], []).length === 0);
// 同时刻同值去重
const own = [{ id: 'b1', at: proj[0].at, sys: 150, dia: 90, ctx: 'other' }];
const dedup = C.projectBp([ses], own);
ck('同时刻同值不重复投影', dedup.length === 2, dedup.length);
// 同场次内重复点去重
const dupSes = mk('2026-12-01', { id: 'dd', shift: 'PM', preSys: 150, preDia: 90 });
dupSes.intra = [ip(150, 90, [], '12:00'), ip(150, 90, [], '12:00')];
ck('同场次同时刻同值只投一条', C.projectBp([dupSes], []).length === 1, C.projectBp([dupSes], []).length);
ck('投影按时间升序', proj.every((p, i) => i === 0 || p.at >= proj[i - 1].at));
ck('空场次不崩', C.projectBp([], []).length === 0);

console.log('\n=== E. 趋势序列 ===');
const list = [
  mk('2026-12-01', { id: 'a', pre: 49, post: 46.5, uf: 2500, h: 3, dw: 46.5, preSys: 150, preDia: 90, intra: [ip(118, 72, ['dizzy'])] }),
  mk('2026-12-03', { id: 'b', missed: true }),
  mk('2026-11-28', { id: 'c', pre: 48, post: 46.5, uf: 1500, h: 3, dw: 46.5 })
];
const ser = C.dialysisSeries(list, { dryWtOf: () => 46.5 });
ck('漏透不进序列', ser.length === 2, ser.length);
ck('按日期升序', ser.map(r => r.date).join() === '2026-11-28,2026-12-01', ser.map(r => r.date).join());
ck('超滤率入序列 17.9', near(ser[1].ufRate, 17.9), ser[1].ufRate);
ck('IDH 入序列', ser[1].idh === true && ser[1].judgeable === true);
ck('前一场无透中 → 不可判定', ser[0].judgeable === false);
ck('dryWtOf 回调生效', ser.every(r => r.dryWt === 46.5));
ck('无回调时用场次自带干体重', C.dialysisSeries(list)[1].dryWt === 46.5);
/* IDWG 链式：第二场应取第一场透后体重 46.5 作上次值 */
ck('首场无上次 → idwg null', ser[0].idwg === null);
ck('第二场 IDWG = 49−46.5 = 2.5', near(ser[1].idwg, 2.5), ser[1].idwg);
ck('第二场 IDWG% = 5.4', near(ser[1].idwgPct, 5.4), ser[1].idwgPct);
/* 三场链：中间场透后 46.8 → 第三场 IDWG = 49.2−46.8 */
const chain = C.dialysisSeries([
  mk('2026-11-24', { id: 'c1', pre: 48.2, post: 46.4, uf: 1800, h: 3, dw: 46.5 }),
  mk('2026-11-26', { id: 'c2', pre: 48.6, post: 46.8, uf: 1800, h: 3, dw: 46.5 }),
  mk('2026-11-28', { id: 'c3', pre: 49.2, post: 46.5, uf: 2700, h: 3, dw: 46.5 })
], {});
ck('链式第二场 48.6−46.4=2.2', near(chain[1].idwg, 2.2), chain[1].idwg);
ck('链式第三场 49.2−46.8=2.4', near(chain[2].idwg, 2.4), chain[2].idwg);
/* 漏透夹在中间：不更新 lastPost，下一场仍取漏透前的透后体重 */
const withMiss = C.dialysisSeries([
  mk('2026-11-24', { id: 'm1', pre: 48.2, post: 46.4, uf: 1800, h: 3, dw: 46.5 }),
  mk('2026-11-26', { id: 'm2', missed: true }),
  mk('2026-11-28', { id: 'm3', pre: 49.2, post: 46.5, uf: 2700, h: 3, dw: 46.5 })
], {});
ck('漏透不中断链：49.2−46.4=2.8', near(withMiss[1].idwg, 2.8), withMiss[1].idwg);

console.log('\n=== F. 边界与防御 ===');
ck('空序列不崩', C.dialysisSeries([]).length === 0);
ck('IDH 空场次不崩', C.sessionIdh(null).judgeable === false);
ck('充分性空批次不崩', C.labAdequacy(null, []) === null);
ck('投影 null 不崩', C.projectBp(null, null).length === 0);
const nz = normalize({ sessions: [{ date: '2026-12-01', intra: [{ sys: 120, dia: 70, symptoms: ['dizzy'] }], adequacy: { bunPre: 24, bunPost: 8 } }] });
ck('normalize 后仍可判 IDH', C.sessionIdh(nz.sessions[0]).judgeable === false);
ck('normalize 后化验充分性仍可算（活链）', C.labAdequacy({ date: '2026-12-01', val: { urea: 24, urea_post: 8 } }, nz.sessions, { dryWtOf: () => 46.5 }).urr != null);
ck('派生值不入 normalize 产物', !('ufRate' in nz.sessions[0]) && !('idh' in nz.sessions[0]));

console.log('\n=== G. 缺尿素配对时不说"那场没有时长"（2026-12-11）===');
{
  const ses = mk('2026-12-01', { uf: 1500, post: 46.5, dw: 46.5, h: 4 });
  const onlyPre = C.labAdequacy({ date: '2026-12-01', val: { urea: 24 } }, [ses], { dryWtOf: () => 46.5 });
  ck('只有透前尿素 → 只报缺透后尿素氮', onlyPre.missing.join() === '透后尿素氮', onlyPre.missing.join());
  const onlyPost = C.labAdequacy({ date: '2026-12-01', val: { urea_post: 8 } }, [ses], { dryWtOf: () => 46.5 });
  ck('只有透后尿素 → 只报缺透前尿素氮', onlyPost.missing.join() === '透前尿素氮', onlyPost.missing.join());
  const noPairNoSes = C.labAdequacy({ date: '2026-12-01', val: { urea: 24 } }, [], { dryWtOf: () => 46.5 });
  ck('缺配对又没场次 → 不提透析记录', !/透析记录|时长/.test(noPairNoSes.missing.join()), noPairNoSes.missing.join());
  const pairNoSes = C.labAdequacy({ date: '2026-12-01', val: { urea: 24, urea_post: 8 } }, [], { dryWtOf: () => 46.5 });
  ck('配对齐全但没场次 → 报缺透析记录', /没有透析记录/.test(pairNoSes.missing.join()), pairNoSes.missing.join());
  const pairNoHours = C.labAdequacy({ date: '2026-12-01', val: { urea: 24, urea_post: 8 } }, [mk('2026-12-01', { uf: 1500, post: 46.5, dw: 46.5 })], { dryWtOf: () => 46.5 });
  ck('配对齐全但那场没时长 → 报"那场没有时长"', pairNoHours.missing.join() === '那场没有时长', pairNoHours.missing.join());
  const full = C.labAdequacy({ date: '2026-12-01', val: { urea: 24, urea_post: 8 } }, [ses], { dryWtOf: () => 46.5 });
  ck('配对与场次齐全 → 无缺失且有 Kt/V', full.missing.length === 0 && full.ktv != null, JSON.stringify(full.missing));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);