/* ============================================================
   验收：示例数据的"像不像真的"

   这个脚本的重点不是"能生成"，而是**每一类数字都落在真实的量级里**。
   示例数据假得太假（涨水 0.3 kg、血压全是 120/80），真正的透析患者
   一眼就会关掉页面；而它是这个项目唯一的受众。

   跑：node build/verify_demo.mjs
   ============================================================ */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { buildSnapshot } from './_demo_snapshot.mjs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(ROOT, 'build', '.tmp_verify_demo');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
}
const range = (v, a, b) => typeof v === 'number' && v >= a && v <= b;
const allIn = (arr, f, a, b) => arr.every(x => range(f(x), a, b));

/* 两份 JSON 的第一处差异（对象不看键顺序，数组按顺序）；没有差异返回 '' */
function firstDiff(a, b, p = '') {
  if (a === b) return '';
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return p || '(根)';
  if (Array.isArray(a)) {
    if (a.length !== b.length) return `${p}.length（快照 ${a.length} ≠ 生成器 ${b.length}）`;
    for (let i = 0; i < a.length; i++) { const d = firstDiff(a[i], b[i], `${p}[${i}]`); if (d) return d; }
    return '';
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (!(k in a)) return `${p}.${k}（快照里没有）`;
    if (!(k in b)) return `${p}.${k}（生成器不再产出）`;
    const d = firstDiff(a[k], b[k], `${p}.${k}`); if (d) return d;
  }
  return '';
}

rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
cpSync(path.join(ROOT, 'app', 'js'), path.join(TMP, 'app', 'js'), { recursive: true });
writeFileSync(path.join(TMP, 'package.json'), '{"type":"module"}');

/* 最小 DOM 桩（demoData → store 会碰 localStorage） */
const mem = new Map();
globalThis.localStorage = {
  getItem: k => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { mem.set(k, String(v)); },
  removeItem: k => { mem.delete(k); },
};
globalThis.document = { cookie: '' };
globalThis.location = { protocol: 'file:', href: 'file:///x/', origin: 'null', hash: '' };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, writable: true, configurable: true });
globalThis.window = globalThis;

const imp = p => import(pathToFileURL(path.join(TMP, 'app', 'js', p)).href);
const { buildDemoArchive } = await imp('demoData.js');
const { normalize } = await imp('schema.js');
const { bpTarget, urr, labAdequacy } = await imp('calc.js');
const { bpReviewOf } = await imp('bpReview.js');

const TODAY = new Date(2026, 11, 10);          // 固定基准日，结果可复现
const A = normalize(buildDemoArchive({ today: TODAY }));

/* ══════════ 1. 规模与时间跨度 ══════════ */
console.log('\n[1] 规模');
ok('血压条数在 200–320 之间', A.bp.length >= 200 && A.bp.length <= 320, String(A.bp.length));
ok('透析约 39 场（三个月·每周三次）', A.sessions.length >= 35 && A.sessions.length <= 42, String(A.sessions.length));
ok('化验 3 张', A.labs.length === 3, String(A.labs.length));
ok('干体重 3 条调整记录', A.dryWeights.length === 3);
ok('处方 3 个版本', A.prescriptions.length === 3);
ok('用药 7 种（5 种日常/透析 + 2 种 other 日常药）', A.meds.length === 7, String(A.meds.length));
/* scope 是枚举不是自由文本：写错会让「日常 / 透析中 / 用药页」分组判错（第一版就写成了"降压"） */
ok('★ 用药 scope 只取 daily/dialysis/other', A.meds.every(m => ['daily', 'dialysis', 'other'].includes(m.scope)),
  JSON.stringify(A.meds.map(m => m.scope)));
ok('透析中给药至少 1 种（促红素）', A.meds.some(m => m.scope === 'dialysis'));
ok('other 日常药 2 种（进「今日 → 用药」页）', A.meds.filter(m => m.scope === 'other').length === 2);

/* ── 日常用药流水（近 7 天，kind='daily'）：用药页胶囊与流水账要有内容 ── */
const dailyEv = A.events.filter(e => e.kind === 'daily');
ok('日常服药事件存在且都带 kind=daily 标记', dailyEv.length >= 13, String(dailyEv.length));
ok('日常服药只属于 other 清单的药', dailyEv.every(e => A.meds.some(m => m.scope === 'other' && m.name === e.title)),
  JSON.stringify([...new Set(dailyEv.map(e => e.title))]));
ok('近 7 天每天都有日常服药（流水账不空）', (() => {
  const ds = new Set(dailyEv.map(e => e.date));
  for (let i = 0; i < 7; i++) {
    const d = new Date(TODAY); d.setDate(d.getDate() - i);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (!ds.has(k)) return false;
  }
  return true;
})(), JSON.stringify([...new Set(dailyEv.map(e => e.date))].slice(-8)));
ok('降压药服药事件不带 daily 标记（仍与血压关联）', A.events.filter(e => e.title === '氨氯地平').every(e => e.kind !== 'daily'));

/* ── 费用：原价可空，覆盖率不全才是真实形态 ── */
ok('费用 9 笔', A.expenses.length === 9, String(A.expenses.length));
ok('透析费带原价且原价 > 自费', A.expenses.filter(e => e.reason === 'hd').every(e => e.origAmount > e.amount));
ok('药费/化验费不带原价（部分覆盖）', A.expenses.filter(e => e.reason !== 'hd').every(e => e.origAmount == null));
ok('示例性别走 M/F 口径（AI 上下文认得）', A.profile.sex === 'M', A.profile.sex);

const days = new Set(A.bp.map(b => b.at.slice(0, 10)));
ok('覆盖 ≥ 60 个自然日', days.size >= 60, String(days.size));
/* ★ 这里必须用本地日：at.slice(0,10) 是 UTC 日，北京时间早上的读数会落到前一天。
   第一版就是因为切了 UTC 才让断言写成"今天或昨天"，等于把 bug 写进了验收里。 */
const localDay = iso => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const lastDay = localDay(A.bp[A.bp.length - 1].at);
ok('最新一条就是今天（本地日）', lastDay === '2026-12-10', lastDay + ' ≠ 2026-12-10');
ok('最早一条在前 90 天内', localDay(A.bp[0].at) >= '2026-09-11', localDay(A.bp[0].at));

/* ══════════ 2. 透析数值量级 ══════════ */
console.log('\n[2] 透析');
const S = A.sessions.filter(s => s.status === 'done');
ok('干体重 44–50 kg', allIn(S, s => s.rx.dryWt, 44, 50), JSON.stringify(S.slice(0, 3).map(s => s.rx.dryWt)));
ok('涨水 1.3–3.0 kg', allIn(S, s => s.pre.gain, 1.3, 3.0), JSON.stringify(S.slice(0, 5).map(s => s.pre.gain)));
ok('脱水 1200–3200 mL', allIn(S, s => s.post.actualUf, 1200, 3200), JSON.stringify(S.slice(0, 5).map(s => s.post.actualUf)));
ok('涨水占干体重 3–8%', S.every(s => {
  const pct = s.pre.gain / s.rx.dryWt * 100;
  return pct >= 3 && pct <= 8;
}), '样例 ' + (S[0].pre.gain / S[0].rx.dryWt * 100).toFixed(1) + '%');
ok('透前体重 = 干体重 + 涨水', S.every(s => Math.abs(s.pre.wt - (s.rx.dryWt + s.pre.gain)) < 0.05));
ok('透前高压 145–172', allIn(S, s => s.pre.sys, 145, 172));
ok('透后高压明显低于透前', S.every(s => s.post.sys < s.pre.sys - 15));
ok('周二那场涨水比周四大（隔了 3 天）', (() => {
  const tue = S.filter(s => new Date(s.date + 'T00:00:00').getDay() === 2);
  const thu = S.filter(s => new Date(s.date + 'T00:00:00').getDay() === 4);
  const avg = a => a.reduce((x, s) => x + s.pre.gain, 0) / a.length;
  return avg(tue) > avg(thu) + 0.3;
})(), '周二 ' + (S.filter(s => new Date(s.date + 'T00:00:00').getDay() === 2)
  .reduce((x, s) => x + s.pre.gain, 0) / S.filter(s => new Date(s.date + 'T00:00:00').getDay() === 2).length).toFixed(2));
ok('每周四做一次血滤，其余常规', (() => {
  const hdf = S.filter(s => (s.modality || []).includes('HDF'));
  const thu = S.filter(s => new Date(s.date + 'T00:00:00').getDay() === 4);
  return hdf.length === thu.length;
})());

/* ══════════ 3. 血压形态 ══════════ */
console.log('\n[3] 血压');
ok('高压 100–180', allIn(A.bp, b => b.sys, 100, 180));
ok('低压 60–110', allIn(A.bp, b => b.dia, 60, 110));
ok('心率 55–95', allIn(A.bp, b => b.hr, 55, 95));
ok('每条都有 ctx', A.bp.every(b => !!b.ctx));
const byCtx = c => A.bp.filter(b => b.ctx === c);
ok('晨起 142–168', allIn(byCtx('morning'), b => b.sys, 140, 170));
ok('透后 105–130（比透前低）', allIn(byCtx('postHD'), b => b.sys, 105, 130));
ok('★ 透前均值 > 晨起均值 > 透后均值', (() => {
  const avg = c => { const a = byCtx(c); return a.reduce((x, b) => x + b.sys, 0) / a.length; };
  return avg('preHD') > avg('morning') && avg('morning') > avg('postHD');
})(), '透前 ' + (byCtx('preHD').reduce((x, b) => x + b.sys, 0) / byCtx('preHD').length).toFixed(0) +
  ' / 晨起 ' + (byCtx('morning').reduce((x, b) => x + b.sys, 0) / byCtx('morning').length).toFixed(0) +
  ' / 透后 ' + (byCtx('postHD').reduce((x, b) => x + b.sys, 0) / byCtx('postHD').length).toFixed(0));
ok('绝大多数不达标（这才是要记录的理由）', (() => {
  const tg = bpTarget(A.targets, A.profile);
  const bad = A.bp.filter(b => b.sys >= tg.sys || b.dia >= tg.dia).length;
  return bad / A.bp.length > 0.6;
})(), '不达标 ' + (A.bp.filter(b => b.sys >= 140 || b.dia >= 90).length / A.bp.length * 100).toFixed(0) + '%');

/* ══════════ 4. 化验与充分性 ══════════ */
console.log('\n[4] 化验');
const L = A.labs;
ok('Hb 100–120 g/L（轻度贫血）', allIn(L, l => l.val.hb, 100, 120));
ok('血磷 1.4–2.2 mmol/L（偏高）', allIn(L, l => l.val.p, 1.4, 2.2));
ok('血钾 3.5–6.0', allIn(L, l => l.val.k, 3.5, 6.0));
ok('白蛋白 35–45', allIn(L, l => l.val.alb, 35, 45));
ok('PTH 200–600', allIn(L, l => l.val.pth, 200, 600));
ok('不写派生指标 urr/creadrop', L.every(l => l.val.urr == null && l.val.creadrop == null));

const urrs = L.map(l => urr(l.val.urea, l.val.urea_post)).filter(x => x != null);
ok('3 张化验都算得出 URR', urrs.length === 3, JSON.stringify(urrs));
ok('URR 落在 60–80%（可信区间）', urrs.every(u => u >= 60 && u <= 80), JSON.stringify(urrs.map(u => Math.round(u))));
ok('URR 有高有低（不是一条直线）', new Set(urrs.map(u => Math.round(u))).size >= 2);

const dryWtOf = () => 46.1;
const ade = L.map(l => labAdequacy(l, A.sessions, { dryWtOf })).filter(Boolean);
ok('3 张化验都配上了场次（同日或前 2 天）', ade.length === 3, String(ade.length));
ok('Kt/V 1.2–1.5', ade.every(a => a.ktv == null || (a.ktv >= 1.2 && a.ktv <= 1.5)),
  JSON.stringify(ade.map(a => a.ktv && Number(a.ktv.toFixed(2)))));
ok('Kt/V 全部达标（≥1.2）', ade.every(a => a.ktv == null || a.ktv >= 1.2));

/* ══════════ 5. 报表层能出东西 ══════════ */
console.log('\n[5] 报表');
const rev = bpReviewOf(A, '2026-12-08');
ok('能生成某天的复盘', !!rev && rev.n > 0, JSON.stringify(rev && rev.n));
ok('复盘里有达标率', rev && typeof rev.okRate === 'number');
ok('复盘里认得透析日', rev && rev.isDialysis === true && !!rev.session, JSON.stringify({ dia: rev && rev.isDialysis, hasSession: !!(rev && rev.session) }));
ok('复盘带出了涨水/脱水（说明和场次配上了）', !!(rev && rev.session && rev.session.gain > 0 && rev.session.uf > 0),
  JSON.stringify(rev && rev.session));
/* 同一天既有透前又有透后，才算"这天真的做过透析" —— 顺带验证场景归位没错 */
ok('透析日那天有透前/透后两种场景', (() => {
  const c = A.bp.filter(b => b.at.slice(0, 10) === '2026-12-08').map(b => b.ctx);
  return c.includes('preHD') && c.includes('postHD');
})(), JSON.stringify(A.bp.filter(b => b.at.slice(0, 10) === '2026-12-08').map(b => b.ctx)));

/* 日期必须在本地日语义下自洽：dayKey(at) 要和记录的本地日对得上。
   ★ 这条原来是 every(... || true)，永远为真 —— 等于没测，改掉。 */
const { dayKey } = await imp('calc.js');
const badDay = A.bp.filter(b => {
  const d = new Date(b.at);
  return dayKey(b.at) !== `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
});
ok('★ 血压的 at 与本地日自洽（无跨时区错位）', badDay.length === 0, badDay.slice(0, 3).map(b => b.at).join(' '));
const sessionDayOk = A.sessions.every(s => {
  const d = new Date(s.startAt);
  return s.date === `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
});
ok('★ 场次 date 与上机时刻的本地日一致', sessionDayOk);

/* 确定性：同一天跑两次结果完全一样 */
const B = buildDemoArchive({ today: TODAY });
ok('★ 同参数两次生成完全一致（可复现）', JSON.stringify(A.bp) === JSON.stringify(normalize(B).bp));

/* ══════════ 6. 快照没有和生成器漂移 ══════════ */
console.log('\n[6] 快照与生成器一致');
{
  const snapFile = path.join(ROOT, 'demo', 'demo-data.json');
  let snap = null, snapErr = '';
  try { snap = JSON.parse(readFileSync(snapFile, 'utf8')); } catch (e) { snapErr = String((e && e.message) || e); }
  ok('demo/demo-data.json 能解析', !!snap, snapErr);
  if (snap) {
    const hasToday = /^\d{4}-\d{2}-\d{2}$/.test(String(snap._today || ''));
    ok('快照带基准日 _today', hasToday, String(snap._today) + ' —— 跑 node build/make_demo.mjs --today YYYY-MM-DD 重新生成');
    if (hasToday) {
      const fresh = await buildSnapshot(snap._today);
      const diff = firstDiff(snap, fresh);
      ok('★ 快照 === 生成器输出（同一基准日）', !diff,
        diff ? `${diff} —— 跑 node build/make_demo.mjs --today ${snap._today} 更新快照` +
          '（直接跑本脚本请带 TZ=Asia/Shanghai；run_tests.mjs 已自动设置）' : '');
    }
  }
}

rmSync(TMP, { recursive: true, force: true });
console.log('\n' + (fail === 0 ? '全部通过' : '失败 ' + fail + ' 项') + '：' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail === 0 ? 0 : 1);
