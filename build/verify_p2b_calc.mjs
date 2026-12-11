/* P2-b 计算验收：sessionDerived 与独立手算比对（含真实数据、漏透、缺分母） */
import * as C from '../app/js/calc.js';
import { noNaN } from './_assert.mjs';
import { emptySession, normalize, LIMITS } from '../app/js/schema.js';

let pass = 0, fail = 0;
const ck = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + x + ']' : '')); };
const near = (a, b, t = 0.051) => a != null && b != null && Math.abs(a - b) <= t;
const r1 = v => Math.round(v * 10) / 10;

const mk = (date, o = {}) => {
  const s = emptySession(date, o.shift || 'PM');
  s.id = 'x' + date;
  if (o.pre != null) s.pre.wt = o.pre;
  if (o.post != null) s.post.wt = o.post;
  if (o.uf != null) s.post.actualUf = o.uf;
  if (o.h != null) s.post.durationActual = o.h;
  if (o.dw != null) s.rx.dryWt = o.dw;
  if (o.tgt != null) s.rx.targetUf = o.tgt;
  if (o.missed) { s.status = 'missed'; s.missed = true; }
  return s;
};

console.log('=== A. 真实数据（你 12/01 那次）===');
const real = mk('2026-12-01', { pre: 49.0, post: 46.5, uf: 2500, h: 3, dw: 46.5 });
const last = { wt: 46.5, date: '2026-11-28' };
const d = C.sessionDerived(real, { dryWt: 46.5, lastPost: last });
// 独立手算
ck('间期增重 49.0−46.5=2.5', near(d.idwg, 49.0 - 46.5), d.idwg);
ck('间期增重占比 2.5/46.5=5.4%', near(d.idwgPct, r1(2.5 / 46.5 * 100)), d.idwgPct);
ck('拟脱水 (49.0−46.5)×1000=2500', d.targetUf === 2500, d.targetUf);
ck('超滤率 2500/46.5/3=17.9', near(d.ufRate, r1(2500 / 46.5 / 3)), d.ufRate);
ck('超滤率判为高于上限', d.ufRateJudge.lvl === 'bad', JSON.stringify(d.ufRateJudge));
ck('超出量 17.9−13=4.9', near(d.ufRateJudge.dev, 4.9), d.ufRateJudge.dev);
ck('脱水偏差 2500−2500=0', d.ufDev === 0, d.ufDev);
ck('透后偏差 46.5−46.5=0', d.postDev === 0, d.postDev);
ck('体重下降 49.0−46.5=2.5', near(d.loss, 2.5), d.loss);
ck('四项齐全 complete=true', d.complete === true && d.n === 4, `${d.n}/4`);
ck('间期增重≥5% 判 warn/bad', ['warn', 'bad'].includes(d.idwgJudge.lvl), d.idwgJudge.lvl);
ck('上次透后日期带出', d.lastPostDate === '2026-11-28' && d.lastPostWt === 46.5);

console.log('\n=== B. 达标场景（超滤率在参考线内）===');
const okS = mk('2026-12-05', { pre: 48.0, post: 46.5, uf: 1500, h: 3, dw: 46.5 });
const od = C.sessionDerived(okS, { dryWt: 46.5, lastPost: { wt: 46.5, date: '2026-12-03' } });
ck('超滤率 1500/46.5/3=10.8', near(od.ufRate, r1(1500 / 46.5 / 3)), od.ufRate);
ck('判为在参考线内', od.ufRateJudge.lvl === 'ok', od.ufRateJudge.lvl);
ck('间期增重 1.5/46.5=3.2%', near(od.idwgPct, r1(1.5 / 46.5 * 100)), od.idwgPct);
ck('间期增重判 ok', od.idwgJudge.lvl === 'ok');
ck('脱水偏差 1500−1500=0', od.ufDev === 0);

console.log('\n=== C. 漏透：派生一律为空 ===');
const ms = mk('2026-12-03', { pre: 49, post: 46.5, uf: 2500, h: 3, dw: 46.5, missed: true });
const md = C.sessionDerived(ms, { dryWt: 46.5, lastPost: last });
ck('missed 标记', md.missed === true);
ck('漏透超滤率为 null', md.ufRate === null);
ck('漏透间期增重为 null', md.idwg === null && md.idwgPct === null);
ck('漏透 complete=false 且 n=0', md.complete === false && md.n === 0);
ck('漏透判定为 none', md.ufRateJudge.lvl === 'none');
ck('null 场次不崩', C.sessionDerived(null, {}).missed === true);

console.log('\n=== D. 缺分母：不用 0 顶替 ===');
const p1 = C.sessionDerived(mk('2026-12-05', { pre: 49 }), { dryWt: 46.5, lastPost: null });
ck('只填透前 n=1', p1.n === 1 && !p1.complete);
ck('无上次透后 → idwg=null（不是0）', p1.idwg === null && p1.idwgPct === null);
ck('有透前+干体重 → 拟脱水可算', p1.targetUf === 2500, p1.targetUf);
ck('缺脱水与时长 → 超滤率 null', p1.ufRate === null);
const p2 = C.sessionDerived(mk('2026-12-05', { pre: 49, uf: 2500 }), { dryWt: 46.5 });
ck('缺时长 → 超滤率仍 null', p2.ufRate === null && p2.n === 2);
const p3 = C.sessionDerived(mk('2026-12-05', { pre: 49, uf: 2500, h: 3 }), { dryWt: null });
ck('无干体重 → 超滤率 null', p3.ufRate === null);
ck('无干体重 → 拟脱水 null', p3.targetUf === null);
const p4 = C.sessionDerived(mk('2026-12-05', { uf: 2500, h: 3, dw: 46.5 }), {});
ck('场次自带干体重可作分母', near(p4.ufRate, 17.9), p4.ufRate);
ck('缺透前 → 体重下降 null', p4.loss === null);

console.log('\n=== E. 手填拟脱水优先于自动 ===');
const man = mk('2026-12-01', { pre: 49.0, post: 46.5, uf: 2300, h: 3, dw: 46.5, tgt: 2400 });
const mnd = C.sessionDerived(man, { dryWt: 46.5 });
ck('手填拟脱水 2400 生效', mnd.targetUf === 2400, mnd.targetUf);
ck('脱水偏差 2300−2400=−100', mnd.ufDev === -100, mnd.ufDev);
const auto = C.sessionDerived(mk('2026-12-01', { pre: 49.0, uf: 2300, h: 3, dw: 46.5 }), { dryWt: 46.5 });
ck('未手填则自动 2500', auto.targetUf === 2500);
ck('自动时偏差 2300−2500=−200', auto.ufDev === -200, auto.ufDev);

console.log('\n=== F. 透后高于干体重 / 未达干体重 ===');
const over = mk('2026-12-01', { pre: 50, post: 47.2, uf: 2800, h: 3, dw: 46.5 });
const ovd = C.sessionDerived(over, { dryWt: 46.5 });
ck('透后偏差 47.2−46.5=+0.7', near(ovd.postDev, 0.7), ovd.postDev);
ck('体重下降 50−47.2=2.8', near(ovd.loss, 2.8), ovd.loss);
const under = mk('2026-12-01', { pre: 49, post: 46.0, uf: 3000, h: 3, dw: 46.5 });
const und = C.sessionDerived(under, { dryWt: 46.5 });
ck('透后低于干体重 −0.5', near(und.postDev, -0.5), und.postDev);

console.log('\n=== G. 干体重口径：只用一个值（用户决定）===');
const by45 = C.sessionDerived(mk('2026-12-01', { pre: 49, post: 46.5, uf: 2500, h: 3, dw: 45 }), { dryWt: 45 });
ck('按45kg算 18.5', near(by45.ufRate, r1(2500 / 45 / 3)), by45.ufRate);
ck('派生只返回一个超滤率字段', Object.keys(d).filter(k => /ufRate/i.test(k)).join() === 'ufRate,ufRateJudge',
  Object.keys(d).filter(k => /ufRate/i.test(k)).join());

console.log('\n=== H. 录入范围（笔误防线）===');
ck('体重范围 20–200', LIMITS.wt[0] === 20 && LIMITS.wt[1] === 200);
ck('脱水范围 0–8000', LIMITS.uf[0] === 0 && LIMITS.uf[1] === 8000);
/* ★ 2026-12-11：下限 0.5 → 0.25，与 hoursOf 的时刻差接受口径一致（15 分钟场次能改能存） */
ck('时长范围 0.25–12', LIMITS.hours[0] === 0.25 && LIMITS.hours[1] === 12);

console.log('\n=== I. 派生值不入库 ===');
const n = normalize({ sessions: [{ date: '2026-12-01', pre: { wt: 49 }, post: { wt: 46.5, actualUf: 2500, durationActual: 3 }, rx: { dryWt: 46.5 } }] });
const stored = n.sessions[0];
const DERIVED_KEYS = ['ufRate', 'idwg', 'idwgPct', 'targetUf', 'ufDev', 'postDev', 'loss', 'complete'];
const found = DERIVED_KEYS.filter(k => k in stored || k in stored.pre || k in stored.post);
ck('场次内无派生字段', found.length === 0, found.join(',') || '无');
ck('normalize 后仍可算派生', near(C.sessionDerived(stored, { dryWt: 46.5 }).ufRate, 17.9));

console.log('\n=== J. 边界与防御 ===');
ck('零脱水可算（单纯超滤为0）', C.sessionDerived(mk('2026-12-01', { pre: 46.5, post: 46.5, uf: 0, h: 3, dw: 46.5 }), { dryWt: 46.5 }).ufRate === 0);
ck('零时长 → 超滤率 null（不除零）', C.sessionDerived(mk('2026-12-01', { pre: 49, uf: 2500, h: 0, dw: 46.5 }), { dryWt: 46.5 }).ufRate === null);
ck('零干体重 → null（不除零）', C.sessionDerived(mk('2026-12-01', { pre: 49, uf: 2500, h: 3, dw: 0 }), { dryWt: 0 }).ufRate === null);
const allNull = C.sessionDerived(emptySession('2026-12-01'), {});
ck('全空场次 n=0 且不崩', allNull.n === 0 && allNull.ufRate === null);
ck('全空派生无 NaN / Infinity（递归查）', noNaN(allNull));
ck('真实数据派生无 NaN / Infinity（递归查）', noNaN(d));

console.log('\n=== K. 时长口径与 hoursOf 一致（2026-12-11）===');
{
  const win = mk('2026-12-01', { pre: 49, uf: 2500, h: 3, dw: 46.5 });
  win.startAt = '2026-12-01T08:00:00+08:00';
  win.endAt = '2026-12-01T12:00:00+08:00';     // 时间窗 4 小时，库里存的是 3
  const wd = C.sessionDerived(win, { dryWt: 46.5 });
  ck('时间窗 4h 优先于库里存的 3h', wd.hours === 4, wd.hours);
  ck('超滤率按 4h 算 2500/46.5/4=13.4', near(wd.ufRate, r1(2500 / 46.5 / 4)), wd.ufRate);
  const man = mk('2026-12-01', { pre: 49, uf: 2500, h: 3, dw: 46.5 });
  man.startAt = '2026-12-01T08:00:00+08:00';
  man.endAt = '2026-12-01T12:00:00+08:00';
  man.post.durationSrc = 'manual';
  const md2 = C.sessionDerived(man, { dryWt: 46.5 });
  ck('手填时长（durationSrc=manual）仍然优先', md2.hours === 3 && near(md2.ufRate, 17.9), `${md2.hours} / ${md2.ufRate}`);
  const noWin = mk('2026-12-01', { pre: 49, uf: 2500, h: 3, dw: 46.5 });
  ck('没有时间窗 → 仍用库里存的 3h', C.sessionDerived(noWin, { dryWt: 46.5 }).hours === 3);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);