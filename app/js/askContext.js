/* ============================================================
   健康档案 · 给 AI 的上下文摘要（纯函数）
   ★ 为什么需要它：快捷问句「昨天血压怎么样」不带数据就是废话。
     但也不能把整份档案塞给第三方模型 —— 这里只压「最近一眼」：
     近 7 天血压、最近几次透析、最近一批化验，总长压在一屏内。
   ★ 纯函数：传入 state 与血压行，不碰 store / localStorage。
     任何情况下都不得读 healthArchive.ai —— Key 永不进入这里。
   ★ 单文件构建时本文件进「共享作用域」，所以内部辅助名统一加 ac 前缀，
     避免与 store/calc 的 md、num、kg 这类短名相撞（构建脚本会检测同名）。
   ============================================================ */
import { BP_CTX } from './schema.js';
import { hoursOf } from './calc.js';

const AC_CTX = Object.fromEntries(BP_CTX.map(c => [c.id, c.name]));
const AC_WD = ['日', '一', '二', '三', '四', '五', '六'];
/* 化验白名单：只带透析随访真正会看的几项，避免把 60 个指标全塞给模型 */
const AC_LABS = [
  ['k', '钾'], ['p', '磷'], ['ca', '钙'],
  ['alb', '白蛋白'], ['hb', '血红蛋白'],
  ['crea', '肌酐'], ['urea', '尿素'], ['pth', 'PTH']
];

const acMd = at => {
  const d = new Date(at);
  if (!at || isNaN(d.getTime())) return String(at || '').slice(0, 10);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};
const acNum = (v, d = 1) => {
  const n = Number(v);
  return (v == null || v === '' || !isFinite(n)) ? '' : String(+n.toFixed(d));
};
/* 按码点截断（slice 会把 emoji 切成半个代理对） */
const acCut = (s, n) => Array.from(String(s == null ? '' : s)).slice(0, n).join('');
const acKg = ml => (ml == null || ml === '' ? '' : acNum(Number(ml) / 1000, 1));

/** 星期数组 [2,4,6] → 「周二四六」 */
function acSchedule(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return '周' + list.map(n => AC_WD[n % 7] || '').join('');
}

/** 只有窗口期内的血压才进摘要（默认 7 天） */
function acRecentBp(rows, days, limit) {
  const from = Date.now() - days * 86400000;
  return (rows || [])
    .filter(r => r && r.at && new Date(r.at).getTime() >= from)
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, limit);
}

/**
 * 生成要随提问一起发送的上下文。
 * @param {object} state   store.get()
 * @param {Array}  bpRows  store.allBp()（已含场次投影）
 * @param {object} opts    { days=7, maxBp=12, maxSessions=4, maxLabs=1 }
 * @returns {{text:string, stats:{bp:number,sessions:number,labs:number}, empty:boolean}}
 */
export function buildAskContext(state, bpRows, opts = {}) {
  const { days = 7, maxBp = 12, maxSessions = 4, maxLabs = 1 } = opts;
  const s = state || {};
  const p = s.profile || {};

  const bps = acRecentBp(bpRows, days, maxBp);
  const sessions = (s.sessions || [])
    .filter(x => x && x.date && x.status !== 'missed')
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, maxSessions);
  const labs = (s.labs || [])
    .filter(x => x && (x.date || x.month))
    .sort((a, b) => String(b.date || b.month).localeCompare(String(a.date || a.month)))
    .slice(0, maxLabs);
  /* 服药事件（events 里 type=medTaken）：按药名聚合成「X 3 次（最近 12/7 2粒）」。
     ★ 用 events 而不是 meds 数组：meds 是长期用药清单，目前没有维护界面，
       基本是空的；events 才是用户真点出来/说出来的「吃了什么」。 */
  const from = Date.now() - days * 86400000;
  const taken = (s.events || [])
    .filter(e => e && e.type === 'medTaken' && e.title)
    .filter(e => {
      const t = new Date(e.at || e.date).getTime();
      return isFinite(t) && t >= from;
    })
    .sort((a, b) => new Date(b.at || b.date) - new Date(a.at || a.date));
  const medAgg = new Map();
  taken.forEach(e => {
    const k = acCut(String(e.title).trim(), 24);
    if (!k) return;
    const cur = medAgg.get(k) || { n: 0, last: '', dose: '' };
    cur.n++;
    if (!cur.last) { cur.last = acMd(e.at || e.date); cur.dose = acCut(e.note || '', 12); }
    medAgg.set(k, cur);
  });

  const out = [];
  const head = [];
  if (p.sex === 'M') head.push('男');
  if (p.sex === 'F') head.push('女');
  if (p.birthYear) head.push(`${new Date().getFullYear() - p.birthYear}岁`);
  if (p.height) head.push(`身高${acNum(p.height, 0)}cm`);
  const dws = (s.dryWeights || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
  if (dws[0] && dws[0].kg) head.push(`干体重${acNum(dws[0].kg, 1)}kg`);
  if (p.dialysisStart) head.push(`${String(p.dialysisStart).slice(0, 7)}起透析`);
  const sch = acSchedule(p.schedule);
  if (sch) head.push(sch);

  out.push(`【档案摘要 · ${acMd(new Date().toISOString())}】`);
  if (head.length) out.push('患者：' + head.join(' '));

  if (bps.length) {
    out.push(`近 ${days} 天血压（${bps.length} 条，倒序）：`);
    bps.forEach(r => {
      const parts = [acMd(r.at), AC_CTX[r.ctx] || ''];
      if (r.sys && r.dia) parts.push(`${acNum(r.sys, 0)}/${acNum(r.dia, 0)}`);
      if (r.hr) parts.push(`脉${acNum(r.hr, 0)}`);
      out.push('  ' + parts.filter(Boolean).join(' '));
    });
  }

  if (sessions.length) {
    out.push(`最近透析（${sessions.length} 次，倒序）：`);
    sessions.forEach(x => {
      const rx = x.rx || {}, pre = x.pre || {}, post = x.post || {};
      const parts = [String(x.date).slice(5).replace('-', '/'), x.shift === 'AM' ? '上午' : x.shift === 'PM' ? '下午' : ''];
      if (rx.dryWt) parts.push(`干${acNum(rx.dryWt, 1)}`);
      if (pre.gain != null && pre.gain !== '') parts.push(`涨${acNum(pre.gain, 1)}`);
      if (post.actualUf) parts.push(`脱${acKg(post.actualUf)}`);
      /* ★ 2026-12-11：时长走 hoursOf（时间窗 → 手填 → 计划），不再直读库里存的时长。 */
      const hh = hoursOf(x, rx.hours).h;
      if (hh) parts.push(`${acNum(hh, 1)}h`);
      if (pre.sys && pre.dia) parts.push(`透前${acNum(pre.sys, 0)}/${acNum(pre.dia, 0)}`);
      if (post.sys && post.dia) parts.push(`透后${acNum(post.sys, 0)}/${acNum(post.dia, 0)}`);
      out.push('  ' + parts.filter(Boolean).join(' '));
    });
  }

  if (labs.length) {
    out.push('最近化验：');
    labs.forEach(x => {
      const v = x.val || {};
      const parts = [String(x.date || x.month).slice(0, 10).replace(/-/g, '/')];
      AC_LABS.forEach(([id, name]) => {
        if (v[id] != null && v[id] !== '') parts.push(`${name}${acNum(v[id], 2)}`);
      });
      if (parts.length > 1) out.push('  ' + parts.join(' '));
    });
  }

  if (medAgg.size) {
    out.push(`近期服药（近 ${days} 天 ${taken.length} 次）：`);
    out.push('  ' + [...medAgg.entries()].slice(0, 8).map(([k, v]) =>
      `${k} ${v.n} 次${v.dose ? `（最近 ${v.last} ${v.dose}）` : ''}`).join('；'));
  }

  const stats = { bp: bps.length, sessions: sessions.length, labs: labs.length, med: taken.length };
  const empty = !bps.length && !sessions.length && !labs.length && !taken.length;
  return { text: empty ? '' : out.join('\n'), stats, empty };
}

/** 上下文条上的一句话（列表用，不含数据正文） */
export function contextLabel(stats, days = 7) {
  const parts = [];
  if (stats.bp) parts.push(`近${days}天血压 ${stats.bp} 条`);
  if (stats.sessions) parts.push(`透析 ${stats.sessions} 次`);
  if (stats.labs) parts.push(`化验 ${stats.labs} 批`);
  if (stats.med) parts.push(`服药 ${stats.med} 条`);
  return parts.join(' · ');
}
