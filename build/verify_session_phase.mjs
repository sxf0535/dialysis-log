/* 场次三态 + 透析窗口血压判定：纯函数单测（不依赖浏览器）
   2026-12-05 · 时间戳改由「开始/结束透析」按钮写入（自动打点已撤），
   这里只验派生逻辑：三态、跨日收口、窗口判定、日历与月度统计

   ★ 2026-12-06：原来把「今天」写死成 2026-12-05，过了这天 phaseOf 就把 12-05 当历史，
     「今天还没开始 → idle」等 5 条永久变红（昨晚全绿只是因为本地日期恰好也是 12-05）。
     现在一律按真实今天现算：at(0,…)=今天、at(-1,…)=昨天。 */
import * as C from '../app/js/calc.js';

let pass = 0, fail = 0;
const ck = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + x + ']' : '')); };

const NOW = new Date();
const pad = n => String(n).padStart(2, '0');
const keyOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayAt = off => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + off);
const TODAY = keyOf(dayAt(0));
const YDAY = keyOf(dayAt(-1));
const OLD = keyOf(dayAt(-30));
const Y = NOW.getFullYear(), M = NOW.getMonth() + 1;
/** 相对今天第 off 天的 h:m → 本地 ISO */
const at = (off, h, m) => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + off, h, m).toISOString();

/* ── 1. 三态（只看时间戳，不看五项填没填） ── */
ck('有开始无结束 → running',
  C.phaseOf({ date: TODAY, startAt: at(0, 8, 15) }) === 'running');
ck('有开始有结束 → ended',
  C.phaseOf({ date: TODAY, startAt: at(0, 8, 15), endAt: at(0, 12, 0) }) === 'ended');
ck('今天还没开始 → idle', C.phaseOf({ date: TODAY }) === 'idle', C.phaseOf({ date: TODAY }));
ck('历史无时间戳 → ended（不能显示进行中）', C.phaseOf({ date: OLD }) === 'ended');
ck('漏透 → idle', C.phaseOf({ date: TODAY, missed: true }) === 'idle');
/* 五项填齐与否不参与三态：填了涨水量但没有开始时间，仍然是 idle */
ck('填了涨水量、无时间戳 → 仍是 idle',
  C.phaseOf({ date: TODAY, pre: { gain: 2.5 }, post: { actualUf: 2400 } }) === 'idle');

/* 1.1 跨日收口：昨天的 running 不再永远挂着 */
const stale = { date: YDAY, startAt: at(-1, 8, 15) };
ck('跨日 running 判为已结束', C.phaseOf(stale) === 'ended', C.phaseOf(stale));
ck('isStaleRunning 识别昨天', C.isStaleRunning(stale) === true);
ck('今天的 running 不算 stale', C.isStaleRunning({ date: C.todayKey(), startAt: new Date().toISOString() }) === false);

/* ── 2. 窗口：只有两端都有、且结束晚于开始，才成立 ── */
ck('缺开始 → 无窗口', C.windowOf({ date: TODAY, endAt: at(0, 12, 0) }) === null);
ck('缺结束 → 无窗口', C.windowOf({ date: TODAY, startAt: at(0, 8, 0) }) === null);
ck('结束早于开始 → 无窗口',
  C.windowOf({ date: TODAY, startAt: at(0, 12, 0), endAt: at(0, 8, 0) }) === null);
ck('两端齐 → 窗口成立',
  !!C.windowOf({ date: TODAY, startAt: at(0, 8, 0), endAt: at(0, 12, 0) }));

/* ── 3. 血压窗口判定（含下机区） ── */
const ses = { id: 'hd1', date: TODAY, startAt: at(0, 8, 15), endAt: at(0, 12, 0) };
const rows = [
  ['07:20', '透前'], ['08:15', '透中'], ['09:30', '透中'],
  ['11:40', '透中'], ['11:55', '下机血压（窗口末 5 分钟）'],
  ['12:30', '透后 30 分钟'], ['16:10', '太远']
].map(([hm, note]) => {
  const [h, m] = hm.split(':').map(Number);
  return { id: 'bp' + hm, at: at(0, h, m), note };
});
const dec = C.decorateBpWindows(rows, [ses], {});
const ctxOf = hm => (dec.find(r => r.id === 'bp' + hm) || {}).ctx;

ck('07:20 → 透前', ctxOf('07:20') === 'preHD', ctxOf('07:20'));
ck('08:15 → 透中', ctxOf('08:15') === 'intraHD', ctxOf('08:15'));
ck('09:30 → 透中', ctxOf('09:30') === 'intraHD', ctxOf('09:30'));
ck('11:40 → 透中', ctxOf('11:40') === 'intraHD', ctxOf('11:40'));
ck('11:55（窗口末 5 分钟）→ 透后，不算透中', ctxOf('11:55') === 'postHD', ctxOf('11:55'));
ck('12:30 → 透后', ctxOf('12:30') === 'postHD', ctxOf('12:30'));
ck('16:10 超出容差 → 不归属这次透析', ctxOf('16:10') === 'other', ctxOf('16:10'));
ck('只有透中的行被标色（_win）',
  dec.filter(r => r._win).map(r => r.id).join(',') === 'bp08:15,bp09:30,bp11:40',
  dec.filter(r => r._win).map(r => r.id).join(','));
ck('下机血压那一行不上色', !dec.find(r => r.id === 'bp11:55')._win);

/* 3.1 改场次时间，判定跟着变（派生而非存储） */
const ses2 = Object.assign({}, ses, { endAt: at(0, 11, 0) });
ck('结束时间改早 → 11:40 变透后',
  C.decorateBpWindows(rows, [ses2], {}).find(r => r.id === 'bp11:40').ctx === 'postHD');

/* 3.2 没有时间段的场次：窗口不成立，按时间远近判，不上色 */
const noWin = { id: 'hd2', date: TODAY, startAt: '', endAt: '' };
const decN = C.decorateBpWindows(rows, [noWin], {});
ck('没有时间段的场次不产生 _win', decN.every(r => !r._win));

/* ── 4. 日历与月度统计认「进行中」 ──
   排班取「昨天那个星期几」：它必定落在今天之前，于是空档案里必然有一格待补录；
   今天不排班，所以今天那格不会因为「没记录」而干扰统计。 */
const profile = { schedule: [dayAt(-1).getDay()], scheduleDetail: {} };
const running = { id: 'hd3', date: TODAY, startAt: at(0, 8, 15), endAt: '' };
const emptyGrid = C.monthGrid(Y, M, { profile, sessions: [], today: TODAY });
const basePending = emptyGrid.filter(c => c.state === 'pending').length;
ck('基线：待补录只落在今天之前的排班日',
  emptyGrid.filter(c => c.state === 'pending').every(c => c.date < TODAY), basePending);

const grid = C.monthGrid(Y, M, { profile, sessions: [running], today: TODAY });
const cell = grid.find(c => c.date === TODAY);
ck('日历今天进行中 → running', cell && cell.state === 'running', cell && cell.state);
const sum = C.monthSummary(Y, M, { profile, sessions: [running], today: TODAY });
ck('月度：进行中也算已记', sum.doneN === 1, sum.doneN);
ck('月度：runningN 单独可见', sum.runningN === 1, sum.runningN);
ck('月度：进行中不再额外算待补（与空档案同数）', sum.pendingN === basePending, `${sum.pendingN}/${basePending}`);

/* 4.1 已结束的场次 → 日历 done */
const ended = Object.assign({}, running, { endAt: at(0, 12, 0) });
const cellE = C.monthGrid(Y, M, { profile, sessions: [ended], today: TODAY }).find(c => c.date === TODAY);
ck('日历今天已结束 → done', cellE && cellE.state === 'done', cellE && cellE.state);

/* ── 5. 时长：只认「下机 − 上机」，人改过才另存 ──
   ★ 2026-12-05：快录的两个按钮按下去就是两个真实时刻，时长是它们的差。
     让时长独立手填，迟早和时刻对不上（改了时刻忘了改时长 → 超滤率错）。 */
const w = (h, m) => at(0, h, m);
const S = (patch = {}) => Object.assign({
  date: TODAY, startAt: w(8, 15), endAt: w(12, 5),
  post: { actualUf: 2400, durationActual: null, durationSrc: '' }
}, patch);

ck('3 小时 50 分 → 3.8 h', C.hoursOf(S()).h === 3.8 && C.hoursOf(S()).from === 'window', JSON.stringify(C.hoursOf(S())));
ck('时长 = 时刻差（不是库里存的 9.9）',
  C.hoursOf(S({ endAt: w(11, 45), post: { actualUf: 2400, durationActual: 9.9 } })).h === 3.5,
  C.hoursOf(S({ endAt: w(11, 45), post: { actualUf: 2400, durationActual: 9.9 } })).h);
ck('人改过的时长优先（src=manual）',
  C.hoursOf(S({ post: { actualUf: 2400, durationActual: 4.5, durationSrc: 'manual' } })).h === 4.5
  && C.hoursOf(S({ post: { actualUf: 2400, durationActual: 4.5, durationSrc: 'manual' } })).from === 'manual');
ck('两端同一分钟（误触）→ 不给时长，宁缺勿错',
  C.hoursOf(S({ startAt: w(8, 15), endAt: w(8, 15) })).h === null,
  C.hoursOf(S({ startAt: w(8, 15), endAt: w(8, 15) })).h);
ck('结束早于开始 → 不给时长', C.hoursOf(S({ startAt: w(12, 0), endAt: w(8, 0) })).h === null);
ck('没有时间段 → 退回处方时长（并标明来源 plan）',
  C.hoursOf({ date: TODAY, startAt: '', endAt: '', post: {} }, 3.5).h === 3.5
  && C.hoursOf({ date: TODAY, startAt: '', endAt: '', post: {} }, 3.5).from === 'plan');
ck('既无时间段也无处方 → null', C.hoursOf({ date: TODAY, post: {} }, null).h === null);

/* ── 6. 状态归一：时长来源只认 manual，其余清空 ── */
import { normalize } from '../app/js/schema.js';
const nz = normalize({
  schema: 2, kind: 'dialysis-health-archive', profile: {}, sessions: [
    Object.assign(S(), { id: 'a', post: { actualUf: 2400, durationActual: 4.5, durationSrc: 'manual' } }),
    Object.assign(S(), { id: 'b', post: { actualUf: 2400, durationActual: 4.5, durationSrc: '乱写' } })
  ], bp: []
});
ck('normalize 保留 manual', nz.sessions[0].post.durationSrc === 'manual');
ck('normalize 把非法来源清成自动', nz.sessions[1].post.durationSrc === '', nz.sessions[1].post.durationSrc);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
