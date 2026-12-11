/* P2-a 计算验收：排班、日历四态、月度小结、漏透（与独立手算比对） */
import * as C from '../app/js/calc.js';
import { normalize, emptySession, SHIFT } from '../app/js/schema.js';

let pass = 0, fail = 0;
const ck = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + x + ']' : '')); };

/* 用户真实排班：周二下午、周四下午、周六上午，每次3小时 */
const prof = {
  schedule: [2, 4, 6],
  scheduleDetail: { 2: { shift: 'PM', hours: 3 }, 4: { shift: 'PM', hours: 3 }, 6: { shift: 'AM', hours: 3 } }
};

console.log('=== A. 班次枚举（用户决定去掉夜档）===');
ck('SHIFT 只有 AM/PM', SHIFT.length === 2 && SHIFT.map(s => s.id).join() === 'AM,PM', SHIFT.map(s => s.id).join());
ck('无夜档', !SHIFT.some(s => /夜/.test(s.name)));

console.log('\n=== B. scheduleOf：按星期取班次 ===');
// 2026-12-01 周二, 12-03 周四, 12-05 周六, 12-02 周三
const t1 = C.scheduleOf(prof, '2026-12-01');
ck('12/01 周二 → PM 3h', t1.isScheduled && t1.shift === 'PM' && t1.hours === 3, JSON.stringify(t1));
const t5 = C.scheduleOf(prof, '2026-12-05');
ck('12/05 周六 → AM 3h', t5.isScheduled && t5.shift === 'AM', JSON.stringify(t5));
const t2 = C.scheduleOf(prof, '2026-12-02');
ck('12/02 周三 → 非排班', !t2.isScheduled && t2.shift === '');
ck('非法日期不崩', C.scheduleOf(prof, 'bad').isScheduled === false);

console.log('\n=== C. 老数据兼容：只有 schedule 无 detail ===');
const legacy = { schedule: [2, 4, 6] };
const lg = C.scheduleOf(legacy, '2026-12-01');
ck('老数据仍识别为排班日', lg.isScheduled === true);
ck('老数据班次留空（不猜）', lg.shift === '' && lg.hours === null, JSON.stringify(lg));
const noSch = C.scheduleOf({ schedule: [] }, '2026-12-01');
ck('空排班不误判', noSch.isScheduled === false);

console.log('\n=== D. normalize：detail 与 schedule 一致性 ===');
const n1 = normalize({ profile: { scheduleDetail: { 6: { shift: 'AM', hours: 3 }, 2: { shift: 'PM', hours: 3 } } } });
ck('detail 存在时 schedule 自动同步', n1.profile.schedule.join() === '2,6', n1.profile.schedule.join());
const n2 = normalize({ profile: { schedule: [1, 3] } });
ck('只有 schedule 时保留原值', n2.profile.schedule.join() === '1,3', n2.profile.schedule.join());
ck('只有 schedule 时 detail 为空', Object.keys(n2.profile.scheduleDetail).length === 0);
const n3 = normalize({ profile: { scheduleDetail: { 2: { shift: 'NIGHT', hours: 'x' } } } });
ck('非法班次归一为空', n3.profile.scheduleDetail[2].shift === '', JSON.stringify(n3.profile.scheduleDetail));
ck('非法时长归一为 null', n3.profile.scheduleDetail[2].hours === null);

console.log('\n=== E. 日历四态（今天=2026-12-04 周五）===');
const T = '2026-12-04';
const mkDone = (date) => { const s = emptySession(date, 'PM'); s.id = 'x' + date; s.status = 'done'; s.rx.dryWt = 46.5; s.post.actualUf = 2000; s.post.durationActual = 3; return s; };
const mkMissed = (date) => { const s = emptySession(date, 'PM'); s.id = 'm' + date; s.status = 'missed'; s.missed = true; return s; };
const sessions = [mkDone('2026-12-01'), mkMissed('2026-12-03')];
const grid = C.monthGrid(2026, 12, { profile: prof, sessions, today: T });
const cells = grid.filter(c => !c.blank);
ck('12月共31天', cells.length === 31, cells.length);
ck('网格总格数为7的倍数', grid.length % 7 === 0, grid.length);
// 2026-12-01 是周二 → 周一起算前置1格
ck('12/01 周二 → 前置1空格', grid[0].blank === true && grid[1].date === '2026-12-01');
const get = d => cells.find(c => c.date === d);
ck('12/01 已记录 → done', get('2026-12-01').state === 'done');
ck('12/03 漏透 → missed', get('2026-12-03').state === 'missed');
ck('12/05 周六(未来排班) → upcoming 不是 pending', get('2026-12-05').state === 'upcoming', get('2026-12-05').state);
ck('12/08 周二(未来) → upcoming', get('2026-12-08').state === 'upcoming');
ck('12/02 周三非排班 → none', get('2026-12-02').state === 'none');
ck('今天标记正确', get('2026-12-04').isToday === true);
ck('12/04 周五非排班日', get('2026-12-04').isScheduled === false);

console.log('\n=== F. 过去排班日无记录 → pending（漏记）===');
const grid2 = C.monthGrid(2026, 11, { profile: prof, sessions: [], today: T });
const nov = grid2.filter(c => !c.blank);
const novPending = nov.filter(c => c.state === 'pending');
// 2026-11 排班日：周二 3,10,17,24 / 周四 5,12,19,26 / 周六 7,14,21,28 = 12天
ck('11月排班日 12 天', nov.filter(c => c.isScheduled).length === 12, nov.filter(c => c.isScheduled).length);
ck('11月全部为待补录（今天12/04已过完整月）', novPending.length === 12, novPending.length);
ck('11月无 upcoming（整月已过）', nov.filter(c => c.state === 'upcoming').length === 0);

console.log('\n=== G. 月度小结：分母与口径 ===');
const sum = C.monthSummary(2026, 12, { profile: prof, sessions, today: T });
// 12/01–12/04 排班日：12/01周二、12/03周四 = 2天
ck('截至今天应透 2 次', sum.scheduledN === 2, sum.scheduledN);
ck('已记 1 次', sum.doneN === 1, sum.doneN);
ck('漏透 1 次', sum.missedN === 1, sum.missedN);
ck('待补录 0 次', sum.pendingN === 0, sum.pendingN);
ck('完成率 1/2 = 50%', sum.doneRate === 50, sum.doneRate);
ck('口径标注截至今天', sum.scope === '截至今天', sum.scope);
const sumAll = C.monthSummary(2026, 12, { profile: prof, sessions, today: T, countFuture: true });
// 12月排班日：周二 1,8,15,22,29 / 周四 3,10,17,24,31 / 周六 5,12,19,26 = 14天
ck('全月应透 14 次', sumAll.scheduledN === 14, sumAll.scheduledN);
ck('全月口径标注', sumAll.scope === '全月');
ck('未来不计入漏记（pending 仍为0）', sumAll.pendingN === 0, sumAll.pendingN);

console.log('\n=== H. 异常角标：超滤率超线 / 低血压 ===');
const hi = mkDone('2026-12-01');
hi.post.actualUf = 2500; hi.post.durationActual = 3; hi.rx.dryWt = 46.5;   // 17.9 > 13
const gHi = C.monthGrid(2026, 12, { profile: prof, sessions: [hi], today: T });
ck('超滤率17.9 → 有角标', gHi.find(c => c.date === '2026-12-01').flag === true);
const lo = mkDone('2026-12-01');   // 2000/46.5/3 = 14.3 仍超线，改用更小值
lo.post.actualUf = 1500;           // 1500/46.5/3 = 10.8 ≤ 13
const gLo = C.monthGrid(2026, 12, { profile: prof, sessions: [lo], today: T });
ck('超滤率10.8 → 无角标', gLo.find(c => c.date === '2026-12-01').flag === false,
  C.ufRate(1500, 46.5, 3));
const idh = mkDone('2026-12-01'); idh.post.actualUf = 1500; idh.events = [{ type: 'idh' }];
const gIdh = C.monthGrid(2026, 12, { profile: prof, sessions: [idh], today: T });
ck('有低血压事件 → 有角标', gIdh.find(c => c.date === '2026-12-01').flag === true);
const miss = mkMissed('2026-12-03');
const gMiss = C.monthGrid(2026, 12, { profile: prof, sessions: [miss], today: T });
ck('漏透不判异常角标', gMiss.find(c => c.date === '2026-12-03').flag === false);

console.log('\n=== I. 提前下机 partial ===');
const pt = mkDone('2026-12-01'); pt.status = 'partial'; pt.post.stopEarly = true;
const gPt = C.monthGrid(2026, 12, { profile: prof, sessions: [pt], today: T });
ck('partial 状态正确', gPt.find(c => c.date === '2026-12-01').state === 'partial');
const sumPt = C.monthSummary(2026, 12, { profile: prof, sessions: [pt], today: T });
ck('partial 计入已记', sumPt.doneN === 1 && sumPt.partialN === 1, JSON.stringify({ done: sumPt.doneN, partial: sumPt.partialN }));

console.log('\n=== J. 非排班日加透 ===');
const extra = mkDone('2026-12-02');   // 周三，非排班
const sumEx = C.monthSummary(2026, 12, { profile: prof, sessions: [extra], today: T });
ck('加透单独计数', sumEx.extraN === 1, sumEx.extraN);
ck('加透不计入应透分母', sumEx.scheduledN === 2, sumEx.scheduledN);

console.log('\n=== K. 漏透与状态归一 ===');
const s1 = normalize({ sessions: [{ date: '2026-12-03', missed: true }] });
ck('missed=true → status=missed', s1.sessions[0].status === 'missed');
const s2 = normalize({ sessions: [{ date: '2026-12-03', status: 'missed' }] });
ck('status=missed → missed=true', s2.sessions[0].missed === true);
const s3 = normalize({ sessions: [{ date: '2026-12-03', status: 'bogus' }] });
ck('非法状态归一为 done', s3.sessions[0].status === 'done');
ck('isMissed 判定一致', C.isMissed(s1.sessions[0]) && C.isMissed(s2.sessions[0]) && !C.isMissed(s3.sessions[0]));
ck('isMissed 空值防御', C.isMissed(null) === false);
const s4 = normalize({ sessions: [{ date: '2026-12-03', shift: 'NIGHT' }] });
ck('非法班次归一为空（夜档已去掉）', s4.sessions[0].shift === '', s4.sessions[0].shift);

console.log('\n=== L. 边界防御 ===');
ck('空 sessions 日历不崩', C.monthGrid(2026, 12, { profile: prof, sessions: [], today: T }).length > 0);
ck('空 profile 日历不崩', C.monthGrid(2026, 12, { profile: {}, sessions: [], today: T }).length > 0);
ck('无排班时小结分母为0且完成率null', C.monthSummary(2026, 12, { profile: { schedule: [] }, sessions: [], today: T }).doneRate === null);
ck('闰年2月29天', C.monthGrid(2028, 2, { profile: prof, sessions: [], today: '2028-02-29' }).filter(c => !c.blank).length === 29);
ck('平年2月28天', C.monthGrid(2026, 2, { profile: prof, sessions: [], today: '2026-02-28' }).filter(c => !c.blank).length === 28);
ck('跨年1月网格正确', C.monthGrid(2027, 1, { profile: prof, sessions: [], today: '2027-01-01' }).filter(c => !c.blank).length === 31);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);