/* ============================================================
   健康档案 · 昨日回顾（单日解读，纯函数、零写入、零 token）
   ★ 这是「规则层」：所有数字由 bpStats 算，判断由阈值定，不调 AI。
     AI 解读（二期）只能拿这里算好的数字去写话，不许自己算。
   ★ 晨起/睡前口径沿用旧日报（BPAnalyze）：[5,11) 与 [17,24)，
     保证新老报告对得上，不会出现「App 说晨起均 138，旧 md 说 142」。
   ★ 分级一律走 calc.gradeBp，不在本文件重写阈值。
   ============================================================ */
import { dayKey, gradeBp, bpStats, hoursOf } from './calc.js';

/** 晨起时段（小时，左闭右开）——与旧日报一致 */
export const BR_MORNING = [5, 11];
/** 睡前后段（小时，左闭右开） */
export const BR_EVENING = [17, 24];
/** 波动偏大的参考线（只用于给字段，不单独弹提示；旧版也只陈述不判） */
export const BR_SWING_BIG = 30;
/** 达标率低于这个值且次数 ≥2 才提示「偏高偏多」 */
export const BR_OKRATE_LOW = 50;

const DOW = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function bnum(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function r1(v) { return v == null ? null : Math.round(v * 10) / 10; }
function avgOf(arr) {
  const a = arr.filter(v => v != null);
  if (!a.length) return null;
  return r1(a.reduce((s, v) => s + v, 0) / a.length);
}
/** 本地时区小时（0–23）。at 可能是 Z 或 +08:00，统一用 Date 取本地值。
 *  ★ 必须先挡空值：new Date(null) 是 1970-01-01 而不是 Invalid Date，
 *    否则 at 为空的记录会被算成「8 点晨起」。 */
function hourOf(at) {
  if (at === null || at === undefined || at === '') return null;
  const d = new Date(at);
  return Number.isFinite(d.getTime()) ? d.getHours() : null;
}
/** 本地日解析（'YYYY-MM-DD' → 当天中午的 Date，避开 new Date('YYYY-MM-DD') 的 UTC 陷阱） */
function dayDate(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], 12, 0, 0, 0);
  return Number.isFinite(d.getTime()) ? d : null;
}
/** ISO → 本地 HH:MM（空值/非法一律返回空串，不给假时刻） */
export function brHM(at) {
  if (at === null || at === undefined || at === '') return '';
  const d = new Date(at);
  if (!Number.isFinite(d.getTime())) return '';
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
/** 该日星期几的中文名（取不到返回空串） */
export function brDow(day) {
  const d = dayDate(day);
  return d ? DOW[d.getDay()] : '';
}

/** 当天是不是排在透析日（profile.schedule 里含该星期） */
function isDialysisDay(archive, day) {
  const d = dayDate(day);
  if (!d) return false;
  const w = d.getDay();
  const p = (archive && archive.profile) || {};
  if (Array.isArray(p.schedule) && p.schedule.length) {
    return p.schedule.map(Number).includes(w);
  }
  if (p.scheduleDetail && typeof p.scheduleDetail === 'object') {
    return Object.keys(p.scheduleDetail).map(Number).includes(w);
  }
  return false;
}

/** 当天那场透析（非漏透、非空记录）；多场时取有结束时刻的那场 */
function sessionOf(archive, day) {
  const list = ((archive && archive.sessions) || [])
    .filter(s => s && String(s.date) === String(day) && !s.missed && s.status !== 'missed');
  if (!list.length) return null;
  return list.slice().sort((a, b) => (b.endAt ? 1 : 0) - (a.endAt ? 1 : 0))[0];
}

/** 当天服药事件（events.type='medTaken'）。date 优先，没有 date 用本地日兜底 */
function medsOf(archive, day) {
  const evs = ((archive && archive.events) || []).filter(e => {
    if (!e || e.type !== 'medTaken') return false;
    if (e.date) return String(e.date) === String(day);
    return e.at ? dayKey(e.at) === day : false;
  });
  const seen = new Set();
  return evs
    .filter(e => { if (seen.has(e.id)) return false; seen.add(e.id); return true; })
    .sort((a, b) => {
      const ta = a.at ? new Date(a.at).getTime() : 0;
      const tb = b.at ? new Date(b.at).getTime() : 0;
      return ta - tb;
    })
    .map(e => ({ id: e.id, at: e.at || '', hm: e.at ? brHM(e.at) : '', name: e.title || '', dose: e.note || '' }));
}

/** 时段均值：晨起 / 睡前 */
function spanStat(rows, span) {
  const arr = rows.filter(r => {
    const h = hourOf(r.at);
    return h != null && h >= span[0] && h < span[1];
  });
  if (!arr.length) return null;
  return {
    n: arr.length,
    sys: avgOf(arr.map(r => bnum(r.sys))),
    dia: avgOf(arr.map(r => bnum(r.dia)))
  };
}

/**
 * 单日解读。
 * @param {object} archive 整份档案（bp / sessions / events / profile / targets）
 * @param {string} day     'YYYY-MM-DD'（本地日）
 * @param {object} opts    { target:{sys,dia} } 不传则用 BP_TARGET 口径
 * @returns 结构化对象；n===0 时除 day/dow/isDialysis/meds 外其余为 null
 */
export function bpReviewOf(archive, day, opts = {}) {
  const a = archive || {};
  const tg = opts.target || undefined;
  const all = Array.isArray(a.bp) ? a.bp : [];
  const rows = all
    .filter(r => r && dayKey(r.at) === day)
    .sort((x, y) => new Date(x.at).getTime() - new Date(y.at).getTime());

  const isDia = isDialysisDay(a, day);
  const ses = sessionOf(a, day);
  const shift = (ses && ses.shift) || '';
  const meds = medsOf(a, day);

  const base = {
    day, dow: brDow(day), isDialysis: isDia, shift,
    n: 0, firstAt: '', lastAt: '', firstHM: '', lastHM: '',
    sys: null, dia: null, hr: null, hrMin: null, hrMax: null,
    peak: null, trough: null, swing: null, swingBig: false,
    okN: 0, okRate: null, grade: null, gradeCounts: null,
    morning: null, evening: null, morningEveningDelta: null,
    meds: meds.map(m => ({ at: m.at, hm: m.hm, name: m.name, dose: m.dose })),
    session: ses ? {
      shift: ses.shift || '',
      gain: bnum(ses.pre && ses.pre.gain),
      uf: bnum(ses.post && ses.post.actualUf),
      dryWt: bnum(ses.rx && ses.rx.dryWt),
      /* ★ 2026-12-11：与超滤率、Kt/V 同一口径（hoursOf），不再直读库里存的时长。 */
      hours: bnum(hoursOf(ses, ses.rx && ses.rx.hours).h)
    } : null,
    tips: [],
    text: ''
  };

  if (!rows.length) {
    /* 0 条血压：界面整卡不显示（规划定稿），这里只把服药和场次带出去给别处用 */
    if (meds.length) {
      base.tips.push({ level: 'warn', text: '这一天没有血压记录，但有 ' + meds.length + ' 条服药记录。' });
    }
    return base;
  }

  const st = bpStats(rows, tg);
  /* ★ 2026-12-11：有行但全无效（sys/dia 空，导入/云合并可能留下）时 bpStats.n=0、peak=null。
     继续往下 reviewText 读 peak.sys 会抛 TypeError，buildTips 还会在 0===0 时
     谎报「各次读数都在目标范围内」。按 0 条同构处理，但明说"有记录但都无效"。 */
  if (st.n === 0) {
    base.tips.push({ level: 'warn', text: '这一天有 ' + rows.length + ' 条血压记录但都无效（高压/低压为空），请检查数据来源。' });
    if (meds.length) {
      base.tips.push({ level: 'warn', text: '这一天没有有效血压记录，但有 ' + meds.length + ' 条服药记录。' });
    }
    return base;
  }
  base.n = st.n;
  base.sys = st.sys;
  base.dia = st.dia;
  base.hr = st.hr;
  base.okN = st.okN;
  base.okRate = st.okRate;
  base.grade = gradeBp(st.sys, st.dia);
  base.gradeCounts = st.grades;
  base.firstAt = rows[0].at;
  base.lastAt = rows[rows.length - 1].at;
  base.firstHM = brHM(rows[0].at);
  base.lastHM = brHM(rows[rows.length - 1].at);
  base.peak = st.peak ? { at: st.peak.at, hm: brHM(st.peak.at), sys: st.peak.sys, dia: st.peak.dia } : null;
  base.trough = st.trough ? { at: st.trough.at, hm: brHM(st.trough.at), sys: st.trough.sys, dia: st.trough.dia } : null;
  /* 只有 ≥2 次才谈波动；1 次时波动恒为 0，说出来是误导 */
  base.swing = st.n >= 2 ? r1(st.sysMax - st.sysMin) : null;
  base.swingBig = base.swing != null && base.swing >= BR_SWING_BIG;

  const hrs = rows.map(r => bnum(r.hr)).filter(v => v != null);
  base.hrMin = hrs.length ? Math.min(...hrs) : null;
  base.hrMax = hrs.length ? Math.max(...hrs) : null;

  /* 早晚对比：只有 ≥1 次才给；1 次记录时不比（一个点没意义） */
  if (st.n >= 2) {
    base.morning = spanStat(rows, BR_MORNING);
    base.evening = spanStat(rows, BR_EVENING);
    if (base.morning && base.evening && base.morning.sys != null && base.evening.sys != null) {
      base.morningEveningDelta = r1(base.morning.sys - base.evening.sys);
    }
  }

  base.tips = buildTips(base, st, ses, rows);
  base.text = reviewText(base, st);
  return base;
}

/* ── 提示规则（与旧日报对齐：3 级 / 偏低 / 达标率低 / 只 1 次 / 透析日 / 全达标） ── */
function buildTips(base, st, ses, rows) {
  const out = [];
  const g = base.gradeCounts || {};
  const pts = arr => arr.map(r => brHM(r.at) + ' ' + bnum(r.sys) + '/' + bnum(r.dia)).join('、');

  if (g.g3 > 0) {
    const hit = rows.filter(r => bnum(r.sys) >= 180 || bnum(r.dia) >= 110);
    out.push({
      level: 'bad',
      text: '出现 3 级高血压（高压 ≥180 或 低压 ≥110）' + (hit.length ? '：' + pts(hit) : '') +
        '。若伴有头痛、胸闷、视物模糊、恶心呕吐等，请尽快就医或联系透析中心。'
    });
  }
  if (g.low > 0) {
    const hit = rows.filter(r => bnum(r.sys) < 90 || bnum(r.dia) < 60);
    out.push({
      level: 'bad',
      text: '出现偏低血压（高压 <90 或 低压 <60）' + (hit.length ? '：' + pts(hit) : '') +
        '。透析后偏低较常见，起身放慢、先坐再站；若头晕、乏力、出冷汗请及时联系医生。'
    });
  }
  if (st.n >= 2 && st.okRate != null && st.okRate < BR_OKRATE_LOW) {
    out.push({
      level: 'warn',
      text: '当日达标率 ' + st.okRate + '%，' + (st.n - st.okN) + '/' + st.n + ' 次偏高。'
    });
  }
  if (st.n === 1) {
    out.push({ level: 'info', text: '当日只记录了 1 次。早晚各测一次才看得出波动。' });
  }
  /* ★ 2026-12-10：原来只看 gradeBp 的固定 140/90 分级。医嘱目标低于 140/90 时，
     分级全是「正常高值」→ 这里推「都在目标范围内」，上面却同时推「达标率 0%，2/2 次偏高」。
     改成与达标率同源：全部读数都在（医嘱）目标内、且没有偏低，才说都在目标范围内。 */
  if (st.n > 0 && st.okN === st.n && !g.low) {
    out.push({ level: 'ok', text: '各次读数都在目标范围内。' });
  }
  if (base.isDialysis) {
    out.push({
      level: 'info',
      text: '当日是透析日' + (ses && ses.shift ? '（' + shiftName(ses.shift) + '）' : '') +
        '。透前透后各测一次，透析后若偏低注意起身速度。'
    });
  }
  return out;
}
function shiftName(s) { return s === 'AM' ? '上午' : s === 'PM' ? '下午' : (s || ''); }

/* ── 规则版正文（纯文本，供 md 存档与 AI 段兜底） ── */
function reviewText(base, st) {
  const L = [];
  const tail = base.isDialysis ? '是透析日' : '不是透析日';
  L.push(base.day + '（' + base.dow + '）' + tail + '，当天 ' + base.firstHM + ' 至 ' +
    base.lastHM + ' 共记录血压 ' + base.n + ' 次' +
    (base.meds.length ? '、服药 ' + base.meds.length + ' 次' : '') + '。');

  let s2 = '全天平均 ' + base.sys + '/' + base.dia + ' mmHg，属「' + (base.grade ? base.grade.name : '—') +
    '」，最高 ' + base.peak.sys + '/' + base.peak.dia + '（' + base.peak.hm + '），最低 ' +
    base.trough.sys + '/' + base.trough.dia + '（' + base.trough.hm + '）';
  if (base.swing != null) s2 += '，高压波动幅度 ' + base.swing + ' mmHg';
  s2 += '。达标 ' + base.okN + '/' + base.n + ' 次（' + base.okRate + '%）。';
  L.push(s2);

  if (base.hr != null) {
    L.push('心率平均 ' + base.hr + ' bpm' +
      (base.hrMin != null ? '，区间 ' + base.hrMin + '–' + base.hrMax + ' bpm' : '') + '。');
  }
  if (base.meds.length) {
    L.push('当天服药 ' + base.meds.length + ' 次：' +
      base.meds.map(m => (m.hm ? m.hm + ' ' : '') + m.name + (m.dose ? ' ' + m.dose : '')).join('；') + '。');
  }
  if (base.morning || base.evening) {
    const seg = [];
    if (base.morning) seg.push('晨起平均 ' + base.morning.sys + '/' + base.morning.dia + '（' + base.morning.n + ' 次）');
    if (base.evening) seg.push('睡前平均 ' + base.evening.sys + '/' + base.evening.dia + '（' + base.evening.n + ' 次）');
    let s5 = seg.join('；');
    if (base.morningEveningDelta != null) {
      const d = base.morningEveningDelta;
      s5 += '；晨起收缩压比睡前' + (d > 0 ? '高 ' + d : d < 0 ? '低 ' + Math.abs(d) : '持平') + ' mmHg';
    }
    L.push(s5 + '。');
  }
  if (base.session) {
    const p = [];
    if (base.session.gain != null) p.push('涨水 ' + base.session.gain + ' kg');
    if (base.session.uf != null) p.push('脱水 ' + base.session.uf + ' mL');
    if (base.session.dryWt != null) p.push('干体重 ' + base.session.dryWt + ' kg');
    if (p.length) L.push('当天透析：' + p.join('、') + '。');
  }
  if (base.tips.length) {
    L.push('');
    base.tips.forEach(t => L.push('· ' + t.text));
  }
  return L.join('\n');
}

/** 给 AI 用的结构化 facts（数字全在这里，模型只许照抄不许重算） */
export function bpReviewFacts(rev) {
  if (!rev || !rev.n) return null;
  return {
    day: rev.day,
    dow: rev.dow,
    isDialysis: rev.isDialysis,
    records: rev.n,
    firstAt: rev.firstHM,
    lastAt: rev.lastHM,
    mean: { sys: rev.sys, dia: rev.dia },
    peak: rev.peak ? { hm: rev.peak.hm, sys: rev.peak.sys, dia: rev.peak.dia } : null,
    trough: rev.trough ? { hm: rev.trough.hm, sys: rev.trough.sys, dia: rev.trough.dia } : null,
    swing: rev.swing,
    hr: rev.hr, hrMin: rev.hrMin, hrMax: rev.hrMax,
    okN: rev.okN, okRate: rev.okRate,
    gradeName: rev.grade ? rev.grade.name : '',
    gradeCounts: rev.gradeCounts,
    morning: rev.morning,
    evening: rev.evening,
    morningEveningDelta: rev.morningEveningDelta,
    meds: rev.meds.map(m => ({ hm: m.hm, name: m.name, dose: m.dose })),
    session: rev.session,
    rules: rev.text
  };
}
