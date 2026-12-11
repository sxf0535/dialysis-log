/**
 * /api/data —— 血压记录【私密版】云同步接口（EdgeOne Makers Cloud Function）
 * ---------------------------------------------------------------
 * 与演示版 bp-demo 的区别：本函数带访问口令校验，只放真实数据。
 *
 *   口令不进代码：环境变量 BP_TOKEN_SHA256 存的是口令的 SHA-256。
 *   请求时在 X-BP-Token 头（或 ?token=）里带明文口令，服务端算哈希比对。
 *   未配置该环境变量时一律拒绝（fail-closed），避免「忘了配就全通」。
 *
 *   GET  /api/data
 *        → { ok, data:{ bp:[], med:[] } }
 *   GET  /api/data?report=YYYY-MM-DD
 *        → { ok, day, archived:true, savedAt, markdown }   归档报告原件
 *        → { ok, day, archived:false }                     该日还没归档
 *   GET  /api/data?reports=1
 *        → { ok, days:[...] }                              已归档的日期清单
 *   POST /api/data
 *        { action:'add',  kind:'bp'|'med', rec:{} }
 *        { action:'del',  kind:'bp'|'med', rec:{} }
 *        { action:'report', day:'YYYY-MM-DD' }    → 按天生成报告（不落盘）
 *        { action:'backup', day:'YYYY-MM-DD' }    → 存当日快照 + 报告，供云端定时任务调用
 *
 * 存储：Blob（strong 一致性），两个 JSON 文档分别存血压与服药。
 *
 * CORS：所有 JSON 响应统一带 ACAO:*，供手机版发布页（WorkBuddy 应用
 *       域名）跨域读取。EdgeOne 云函数不受理 OPTIONS（实测 404），
 *       所以跨域调用不能走"自定义请求头 + 预检"——手机版用 ?token=
 *       查询参数 + text/plain POST 绕开预检（authorized 本就支持 ?token）。
 *       安全边界仍是口令：无口令请求一律 401，CORS 不是鉴权层。
 * ---------------------------------------------------------------
 */
import { getStore } from "@edgeone/pages-blob";

/* ------------------------------------------------------------------
 * bp-analyze.js 内联副本（本仓库自包含：没有"根目录正本"，改这里即改唯一一份）
 * 内联原因：EdgeOne 云函数构建会把本文件打包成单文件，
 * 外部 require 同目录模块在打包后不可靠 —— 内联彻底消除该风险。
 * 载入方式：UMD 会把 API 挂到 globalThis.BPAnalyze，直接取用即可。
 * ------------------------------------------------------------------ */
/* ================================================================
   bp-analyze.js —— 血压 · 每日分析（页面 与 Node 脚本 共用一份规则）
   ----------------------------------------------------------------
   纯函数 · 零依赖 · 不联网。

   它是「自动汇总 + 固定提示」，不是医疗诊断：narrative() 把当天的
   血压 / 心率 / 用药 / 与前 7 天对比写成成段的文字（报告正文），
   renderHtml()/renderText() 再补上分级分布、达标率、逐次读数等数据。
   提示只针对「危象、偏低、漏记」等固定情形，用药与治疗方案一律遵医嘱。

   用法：
     浏览器：<script src="bp-analyze.js"></script>  → window.BPAnalyze
     Node  ：const BPAnalyze = require('./bp-analyze.js');
   ================================================================ */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.BPAnalyze = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  var GRADES = ['3级高血压', '2级高血压', '1级高血压', '正常高值', '正常', '偏低'];
  var GRADELVL = {
    '3级高血压': 'bad', '2级高血压': 'bad', '1级高血压': 'bad',
    '正常高值': 'warn', '正常': 'ok', '偏低': 'low',
  };
  /* 目标值：诊室/家庭自测常用的 140/90 以下 */
  var TARGET_SYS = 140, TARGET_DIA = 90;

  /* ====== 统一常量（正本）——两端页面都引用这里，别再各写一份 ======
   * 电脑版/手机版/云函数都从这里取值，任何一处要调就改这里。 */
  /* 录入校验范围 [最小, 最大]：越界视为录入笔误，拒收并提示核对 */
  var LIMITS = { sys: [50, 300], dia: [30, 180], hr: [20, 260] };
  /* 3 级高血压（危象）阈值 与「危象横幅」的回看窗口（小时） */
  var CRISIS = { sys: 180, dia: 110 };
  var CRISIS_WINDOW_H = 48;
  /* 「晨起 / 睡前」时段（小时，左闭右开）——用于早晚对比 */
  var MORNING_SPAN = [5, 11], EVENING_SPAN = [17, 24];

  function p2(n) { return (n < 10 ? '0' : '') + n; }

  /* "YYYY-MM-DD HH:MM" → 本地时区时间戳 */
  function parseT(s) {
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})/.exec(String(s == null ? '' : s));
    if (!m) return NaN;
    return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0, 0).getTime();
  }
  function dayOf(t) { return String(t == null ? '' : t).slice(0, 10); }
  function hhmmOf(t) { var s = String(t == null ? '' : t); return /:/.test(s) ? s.slice(11, 16) : ''; }
  function ymd(ts) { var d = new Date(ts); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
  function dowOfDay(day) { var ts = parseT(day + ' 12:00'); return isNaN(ts) ? -1 : new Date(ts).getDay(); }
  function weekName(day) { var d = dowOfDay(day); return d < 0 ? '' : WEEK[d]; }
  function hourOf(t) { var s = hhmmOf(t); return s ? Number(s.slice(0, 2)) : -1; }
  function inSpan(h, span) { return h >= span[0] && h < span[1]; }

  /* 分级（《中国高血压防治指南》）：取高压/低压中较重的一档 */
  function grade(sys, dia) {
    if (sys >= 180 || dia >= 110) return { name: '3级高血压', lvl: 'bad' };
    if (sys >= 160 || dia >= 100) return { name: '2级高血压', lvl: 'bad' };
    if (sys >= 140 || dia >= 90 ) return { name: '1级高血压', lvl: 'bad' };
    if (sys <  90  || dia <  60 ) return { name: '偏低',       lvl: 'low' };
    if (sys >= 120 || dia >= 80 ) return { name: '正常高值',   lvl: 'warn' };
    return { name: '正常', lvl: 'ok' };
  }

  var num = function (v) { return (v === null || v === undefined || v === '') ? null : Number(v); };
  function avgOf(a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null; }
  function r1(n) { return (n === null || n === undefined || isNaN(n)) ? null : Math.round(n * 10) / 10; }
  var byT = function (a, b) { return String(a.t) < String(b.t) ? -1 : String(a.t) > String(b.t) ? 1 : 0; };
  var gt = function (a, b) { return a > b; };
  var lt = function (a, b) { return a < b; };

  /* ---------------- 核心：单日分析 ---------------- */
  /**
   * @param {Array} bp   全部血压记录 [{t,sys,dia,hr,tag}]
   * @param {Array} med  全部用药记录 [{t,name,dose,tag}]
   * @param {string} day 目标日期 "YYYY-MM-DD"
   * @param {Object} opts { dialysisDays:[2,4,6], session:{2:'下午'}, baselineDays: 7 }
   * @returns {Object} 报告对象（给 renderHtml / renderText 用）
   */
  function analyzeDay(bp, med, day, opts) {
    opts = opts || {};
    var diaDays = opts.dialysisDays || [];
    var sess = opts.session || {};
    var baseDays = (opts.baselineDays === undefined || opts.baselineDays === null) ? 7 : Number(opts.baselineDays);

    var list = (bp || []).filter(function (r) { return dayOf(r.t) === day; }).slice().sort(byT);
    var meds = (med || []).filter(function (m) { return dayOf(m.t) === day; }).slice().sort(byT);

    /* —— 这一天是不是透析日：先按星期判断，记录里 tag 显式标注优先 —— */
    var dow = dowOfDay(day);
    var isDia = diaDays.indexOf(dow) >= 0;
    list.forEach(function (r) {
      var tg = r.tag || '';
      if (tg) isDia = /透析/.test(tg) && !/非透析/.test(tg);
    });
    var session = isDia ? (sess[dow] || '') : '';

    /* —— 极值 / 均值 —— */
    function pairsOf(key) {
      return list.map(function (r) {
        var v = num(r[key]);
        return (v === null || isNaN(v)) ? null : { v: v, t: r.t };
      }).filter(Boolean);
    }
    function ext(ps, cmp) {
      return ps.reduce(function (a, b) { return (!a || cmp(b.v, a.v)) ? b : a; }, null);
    }
    var pSys = pairsOf('sys'), pDia = pairsOf('dia'), pHr = pairsOf('hr');
    var hi = { sys: ext(pSys, gt), dia: ext(pDia, gt), hr: ext(pHr, gt) };
    var lo = { sys: ext(pSys, lt), dia: ext(pDia, lt), hr: ext(pHr, lt) };

    var sysArr = pSys.map(function (x) { return x.v; });
    var diaArr = pDia.map(function (x) { return x.v; });
    var hrArr = pHr.map(function (x) { return x.v; });

    /* —— 分级分布 & 达标率 —— */
    var counts = {};
    GRADES.forEach(function (g) { counts[g] = 0; });
    var okN = 0;
    var graded = list.map(function (r) {
      var s = Number(r.sys), d = Number(r.dia);
      var g = grade(s, d);
      counts[g.name]++;
      if (s < TARGET_SYS && d < TARGET_DIA) okN++;
      return { t: r.t, sys: s, dia: d, hr: num(r.hr), g: g.name, lvl: g.lvl };
    });
    var controlled = list.length
      ? { ok: okN, total: list.length, rate: Math.round(okN / list.length * 100) }
      : null;

    /* —— 与前 N 天对比（不含当日） —— */
    var base = null, delta = null;
    var t0 = parseT(day + ' 00:00');
    if (baseDays > 0 && !isNaN(t0)) {
      var from = t0 - baseDays * 86400000;
      var bl = (bp || []).filter(function (r) {
        var ts = parseT(r.t);
        return !isNaN(ts) && ts >= from && ts < t0;
      });
      if (bl.length >= 3) {
        var bSys = r1(avgOf(bl.map(function (r) { return Number(r.sys); })));
        var bDia = r1(avgOf(bl.map(function (r) { return Number(r.dia); })));
        base = { n: bl.length, avgSys: bSys, avgDia: bDia, days: baseDays };
        if (list.length) {
          delta = { sys: r1(avgOf(sysArr) - bSys), dia: r1(avgOf(diaArr) - bDia) };
        }
      }
    }

    var avg = { sys: r1(avgOf(sysArr)), dia: r1(avgOf(diaArr)), hr: r1(avgOf(hrArr)) };

    /* —— 早晚对比：晨起均值 vs 睡前均值 —— */
    function spanAvg(span) {
      var arr = list.filter(function (r) { return inSpan(hourOf(r.t), span); });
      if (!arr.length) return null;
      return {
        n: arr.length,
        avgSys: r1(avgOf(arr.map(function (r) { return Number(r.sys); }))),
        avgDia: r1(avgOf(arr.map(function (r) { return Number(r.dia); }))),
      };
    }
    var morning = spanAvg(MORNING_SPAN);
    var evening = spanAvg(EVENING_SPAN);

    /* —— 达标率趋势：近 7 天 vs 前 7 天（均截至当日；各需 ≥3 次才算） —— */
    var weekRate = null;
    if (!isNaN(t0)) {
      var rateOf = function (a, b) {
        var arr = (bp || []).filter(function (r) {
          var ts = parseT(r.t);
          return !isNaN(ts) && ts >= a && ts < b;
        });
        if (arr.length < 3) return null;
        var ok = arr.filter(function (r) { return Number(r.sys) < TARGET_SYS && Number(r.dia) < TARGET_DIA; }).length;
        return { n: arr.length, rate: Math.round(ok / arr.length * 100) };
      };
      var wCur = rateOf(t0 - 6 * 86400000, t0 + 86400000);
      var wPrev = rateOf(t0 - 13 * 86400000, t0 - 6 * 86400000);
      if (wCur || wPrev) weekRate = { cur: wCur, prev: wPrev };
    }

    /* ---------------- 提示（固定规则，不涉及调整用药） ---------------- */
    var flags = [];
    function add(lvl, text) { flags.push({ lvl: lvl, text: text }); }

    if (!list.length) {
      add('warn', '这一天没有血压记录' + (meds.length ? '（但有服药记录）' : '') + '。');
    } else {
      var crisis = list.filter(function (r) { return Number(r.sys) >= 180 || Number(r.dia) >= 110; });
      if (crisis.length) {
        add('bad', '出现 3 级高血压（≥180/≥110）：'
          + crisis.map(function (r) { return hhmmOf(r.t) + ' ' + r.sys + '/' + r.dia; }).join('、')
          + '。若伴有头痛、胸闷、视物模糊、恶心呕吐等，请尽快就医或联系透析中心。');
      }
      var lows = list.filter(function (r) { return Number(r.sys) < 90 || Number(r.dia) < 60; });
      if (lows.length) {
        add('bad', '出现偏低血压（<90/60）：'
          + lows.map(function (r) { return hhmmOf(r.t) + ' ' + r.sys + '/' + r.dia; }).join('、')
          + '。透析后低血压较常见，起身放慢、先坐再站；如头晕、乏力、出冷汗请及时联系医生。');
      }
      if (controlled && controlled.total >= 2 && controlled.rate < 50) {
        add('warn', '当日达标率 ' + controlled.rate + '%（目标 <' + TARGET_SYS + '/' + TARGET_DIA
          + '），' + (controlled.total - controlled.ok) + '/' + controlled.total + ' 次偏高。');
      }
      if (list.length === 1) {
        add('info', '当日只记录了 1 次。建议早晚各测一次，才能看出波动。');
      }
      if (!flags.some(function (f) { return f.lvl === 'bad'; })
          && counts['1级高血压'] + counts['2级高血压'] + counts['3级高血压'] === 0) {
        if (counts['偏低'] === 0) add('ok', '当日各次读数都在目标范围内，保持。');
      }
    }

    if (!meds.length) {
      add('warn', '当日没有服药记录。若在长期服药，请确认是漏记还是漏服。');
    }
    if (isDia) {
      add('info', '当日是透析日' + (session ? '（' + session + '）' : '')
        + '。透析前后血压波动属于常见情况，建议透析前、透析后各测一次；透析后若偏低，注意起身速度。');
    }
    if (delta && delta.sys !== null && Math.abs(delta.sys) >= 10) {
      add('info', '当日收缩压均值 ' + avg.sys + '，比前 ' + base.days + ' 天（' + base.avgSys + '）'
        + (delta.sys > 0 ? '高 ' : '低 ') + Math.abs(delta.sys) + ' mmHg。');
    }

    return {
      day: day, dow: dow, week: weekName(day),
      isDialysis: isDia, session: session,
      n: list.length, medN: meds.length,
      list: graded, meds: meds.map(function (m) {
        return { t: m.t, name: m.name || '', dose: m.dose || '' };
      }),
      avg: avg, hi: hi, lo: lo,
      counts: counts, controlled: controlled,
      base: base, delta: delta,
      morning: morning, evening: evening, weekRate: weekRate,
      flags: flags,
      target: { sys: TARGET_SYS, dia: TARGET_DIA },
    };
  }

  /* ---------------- 渲染：HTML（页面用，内联样式，不依赖外部 CSS） ---------------- */
  var LV = { ok: '#0a7d5a', warn: '#a35c04', bad: '#b3261e', low: '#1d4ed8', info: '#4b5563' };
  var LVBG = { ok: '#e7f8f1', warn: '#fef4e2', bad: '#fdeaea', low: '#e8f1fe', info: '#f3f4f6' };
  var LVICON = { ok: '✓', warn: '!', bad: '!!', low: '↓', info: 'i' };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function nz(v, unit) { return (v === null || v === undefined) ? '—' : String(v) + (unit || ''); }

  /* ---------------- 叙述层：把当天的数字写成成段的文字 ----------------
   * 页面上的「每日分析」卡与报告文件（renderText）都用这一段，
   * 保证"网页一个说法、报告另一个说法"不会发生。
   * ⚠️ 只描述事实（测了几次、多少、何时、比前几天高还是低），
   *    不做诊断、不给用药建议 —— 那是医生的活。
   */
  function narrative(rep) {
    var P = [];
    var dated = rep.day + '（' + rep.week + '）';
    var typeTxt = rep.isDialysis
      ? ('是透析日' + (rep.session ? '（' + rep.session + '）' : ''))
      : '不是透析日';

    /* 没有血压记录的情形 */
    if (!rep.n) {
      P.push({ k: '今日概况', v: dated + typeTxt + '。当天没有血压记录'
        + (rep.medN ? '，但有 ' + rep.medN + ' 次服药记录。' : '。') });
      P.push({ k: '记录完整度', v: '这一天没有测到血压。长期缺记录会让趋势判断失真，建议早晚各测一次。' });
      return P;
    }

    var first = hhmmOf(rep.list[0].t);
    var last = hhmmOf(rep.list[rep.list.length - 1].t);
    var gAvg = grade(rep.avg.sys, rep.avg.dia).name;

    /* ① 今日概况 */
    P.push({ k: '今日概况', v: dated + typeTxt + '，当天在 ' + first + ' 至 ' + last
      + ' 之间共记录血压 ' + rep.n + ' 次'
      + (rep.medN ? '，服药 ' + rep.medN + ' 次。' : '，没有服药记录。') });

    /* ② 血压 */
    var b = ['全天平均 ' + rep.avg.sys + '/' + rep.avg.dia + ' mmHg，按《中国高血压防治指南》分级属「'
      + gAvg + '」'];
    if (rep.hi.sys) {
      b.push('最高 ' + rep.hi.sys.v + '/' + (rep.hi.dia ? rep.hi.dia.v : '—')
        + '（' + hhmmOf(rep.hi.sys.t) + '）');
    }
    if (rep.lo.sys && rep.lo.sys.v !== (rep.hi.sys && rep.hi.sys.v)) {
      b.push('最低 ' + rep.lo.sys.v + '/' + (rep.lo.dia ? rep.lo.dia.v : '—')
        + '（' + hhmmOf(rep.lo.sys.t) + '）');
    }
    if (rep.hi.sys && rep.lo.sys) {
      b.push('高压波动幅度 ' + (rep.hi.sys.v - rep.lo.sys.v) + ' mmHg');
    }
    var s2 = b.join('，') + '。';
    if (rep.controlled) {
      s2 += '其中 ' + rep.controlled.ok + '/' + rep.controlled.total + ' 次在目标（<'
        + rep.target.sys + '/' + rep.target.dia + '）以内，达标率 ' + rep.controlled.rate + '%。';
    }
    P.push({ k: '血压', v: s2 });

    /* ③ 心率 */
    if (rep.avg.hr === null) {
      P.push({ k: '心率', v: '当天没有记录心率。' });
    } else {
      var t3 = '心率平均 ' + rep.avg.hr + ' bpm';
      if (rep.lo.hr && rep.hi.hr && rep.lo.hr.v !== rep.hi.hr.v) {
        t3 += '，区间 ' + rep.lo.hr.v + '–' + rep.hi.hr.v + ' bpm';
      }
      P.push({ k: '心率', v: t3 + '。' });
    }

    /* ④ 用药 */
    if (rep.meds.length) {
      P.push({ k: '用药', v: '当天服药 ' + rep.meds.length + ' 次：'
        + rep.meds.map(function (m) {
            return hhmmOf(m.t) + ' ' + (m.name || '未记药名') + (m.dose ? ' ' + m.dose : '');
          }).join('；') + '。' });
    } else {
      P.push({ k: '用药', v: '当天没有服药记录。若在长期服药，需要确认是漏记还是漏服。' });
    }

    /* ⑤ 与近 N 天对比 */
    if (rep.base && rep.delta && rep.delta.sys !== null) {
      var dir = function (v, unit) {
        if (v === null || v === undefined) return '';
        if (v > 0) return '高 ' + v + ' ' + unit;
        if (v < 0) return '低 ' + Math.abs(v) + ' ' + unit;
        return '持平';
      };
      var cmp = '近 ' + rep.base.days + ' 天（' + rep.base.n + ' 次记录）的平均是 '
        + rep.base.avgSys + '/' + rep.base.avgDia + ' mmHg；今天高压比它 '
        + dir(rep.delta.sys, 'mmHg');
      var ddia = dir(rep.delta.dia, 'mmHg');
      if (ddia) cmp += '，低压比它 ' + ddia;
      P.push({ k: '与近 ' + rep.base.days + ' 天对比', v: cmp + '。' });
    }

    /* ⑥ 早晚对比（晨起 vs 睡前） */
    if (rep.morning || rep.evening) {
      var seg = [];
      if (rep.morning) seg.push('晨起平均 ' + rep.morning.avgSys + '/' + rep.morning.avgDia + '（' + rep.morning.n + ' 次）');
      if (rep.evening) seg.push('睡前平均 ' + rep.evening.avgSys + '/' + rep.evening.avgDia + '（' + rep.evening.n + ' 次）');
      var tail = '';
      if (rep.morning && rep.evening) {
        var dse = r1(rep.morning.avgSys - rep.evening.avgSys);
        tail = '；晨起收缩压比睡前' + (dse > 0 ? '高 ' + dse : dse < 0 ? '低 ' + Math.abs(dse) : '持平') + ' mmHg';
      }
      P.push({ k: '早晚对比', v: seg.join('，') + tail + '。' });
    }

    /* ⑦ 达标率趋势（近 7 天 vs 前 7 天） */
    if (rep.weekRate && (rep.weekRate.cur || rep.weekRate.prev)) {
      var wr = rep.weekRate, s7 = [];
      if (wr.cur) s7.push('近 7 天达标率 ' + wr.cur.rate + '%（' + wr.cur.n + ' 次）');
      if (wr.prev) s7.push('前 7 天 ' + wr.prev.rate + '%（' + wr.prev.n + ' 次）');
      var trend = '';
      if (wr.cur && wr.prev) {
        var diff = wr.cur.rate - wr.prev.rate;
        trend = '，' + (diff > 0 ? '提高 ' + diff : diff < 0 ? '下降 ' + Math.abs(diff) : '持平') + ' 个百分点';
      }
      P.push({ k: '达标率趋势', v: s7.join('，') + trend + '。' });
    }

    /* ⑧ 透析日说明 */
    if (rep.isDialysis) {
      P.push({ k: '透析日说明', v: '当天是透析日' + (rep.session ? '（' + rep.session + '）' : '')
        + '。透析前后血压波动属常见情况，建议透析前、透析后各测一次并分别记录，复诊时便于和医生一起看。' });
    }

    return P;
  }

  function tile(k, v, sub) {
    return '<div style="flex:1 1 116px;min-width:104px;background:#fafbfc;border:1px solid #eef0f4;'
      + 'border-radius:11px;padding:9px 11px">'
      + '<div style="font-size:11.5px;color:#6b7280">' + esc(k) + '</div>'
      + '<div style="font-size:19px;font-weight:600;letter-spacing:-.4px;margin-top:2px;'
      + 'font-variant-numeric:tabular-nums">' + esc(v) + '</div>'
      + (sub ? '<div style="font-size:11px;color:#9aa1ac;margin-top:1px">' + esc(sub) + '</div>' : '')
      + '</div>';
  }

  function renderHtml(rep) {
    var h = [];

    /* 标题行 */
    h.push('<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px">');
    h.push('<span style="font-size:13.5px;font-weight:600">' + esc(rep.day) + ' ' + esc(rep.week) + '</span>');
    if (rep.isDialysis) {
      h.push('<span style="background:#eef2ff;color:#4338ca;border-radius:999px;padding:2px 9px;font-size:12px">透析日'
        + (rep.session ? '·' + esc(rep.session) : '') + '</span>');
    } else {
      h.push('<span style="background:#f3f4f6;color:#6b7280;border-radius:999px;padding:2px 9px;font-size:12px">非透析日</span>');
    }
    h.push('<span style="font-size:12px;color:#9aa1ac;margin-left:auto">血压 ' + rep.n + ' 次 · 服药 ' + rep.medN + ' 次</span>');
    h.push('</div>');

    /* 文字报告（叙述段）—— 与报告文件同一份 narrative() */
    var narr = narrative(rep);
    if (narr.length) {
      h.push('<div style="display:flex;flex-direction:column;gap:7px;background:#fafbfc;'
        + 'border:1px solid #eef0f4;border-radius:11px;padding:11px 13px;margin-bottom:13px">');
      narr.forEach(function (sec) {
        h.push('<div style="font-size:12.8px;line-height:1.72;color:#4b5563">'
          + '<span style="font-weight:600;color:#111827">' + esc(sec.k) + '　</span>'
          + esc(sec.v) + '</div>');
      });
      h.push('</div>');
    }

    if (!rep.n) {
      h.push('<div style="font-size:13px;color:#6b7280;padding:6px 0 2px">这一天没有血压记录。</div>');
    } else {
      /* 指标块 */
      h.push('<div style="display:flex;gap:9px;flex-wrap:wrap">');
      h.push(tile('平均（高压/低压）', nz(rep.avg.sys) + '/' + nz(rep.avg.dia), 'mmHg'));
      h.push(tile('最高', nz(rep.hi.sys && rep.hi.sys.v) + '/' + nz(rep.hi.dia && rep.hi.dia.v),
        rep.hi.sys ? hhmmOf(rep.hi.sys.t) : ''));
      h.push(tile('最低', nz(rep.lo.sys && rep.lo.sys.v) + '/' + nz(rep.lo.dia && rep.lo.dia.v),
        rep.lo.sys ? hhmmOf(rep.lo.sys.t) : ''));
      h.push(tile('心率', rep.avg.hr === null ? '—' : String(rep.avg.hr),
        rep.hi.hr && rep.lo.hr ? (rep.lo.hr.v + '–' + rep.hi.hr.v + ' bpm') : 'bpm'));
      h.push(tile('达标率', rep.controlled ? rep.controlled.rate + '%' : '—',
        rep.controlled ? (rep.controlled.ok + '/' + rep.controlled.total + ' 次 <' + rep.target.sys + '/' + rep.target.dia) : ''));
      if (rep.morning) h.push(tile('晨起均', nz(rep.morning.avgSys) + '/' + nz(rep.morning.avgDia), rep.morning.n + ' 次'));
      if (rep.evening) h.push(tile('睡前均', nz(rep.evening.avgSys) + '/' + nz(rep.evening.avgDia), rep.evening.n + ' 次'));
      h.push('</div>');

      /* 分级分布 */
      var chips = GRADES.filter(function (g) { return rep.counts[g] > 0; }).map(function (g) {
        var lv = GRADELVL[g];
        return '<span style="background:' + LVBG[lv] + ';color:' + LV[lv] + ';border-radius:999px;'
          + 'padding:2px 9px;font-size:12px">' + esc(g) + ' × ' + rep.counts[g] + '</span>';
      });
      if (chips.length) {
        h.push('<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:11px">' + chips.join('') + '</div>');
      }

      /* 与前 N 天对比 */
      if (rep.base && rep.delta) {
        var ds = rep.delta.sys, dd = rep.delta.dia;
        var dir = function (v) { return v === null ? '' : (v > 0 ? '↑ +' + v : v < 0 ? '↓ ' + v : '±0'); };
        h.push('<div style="font-size:12.5px;color:#6b7280;margin-top:11px">'
          + '较前 ' + rep.base.days + ' 天（' + rep.base.n + ' 次记录，均值 ' + rep.base.avgSys + '/' + rep.base.avgDia + '）：'
          + '高压 ' + dir(ds) + '、低压 ' + dir(dd) + ' mmHg</div>');
      }

      /* 达标率趋势（近 7 天 vs 前 7 天） */
      if (rep.weekRate && (rep.weekRate.cur || rep.weekRate.prev)) {
        var wr = rep.weekRate, wp = [];
        if (wr.cur) wp.push('近 7 天 ' + wr.cur.rate + '%');
        if (wr.prev) wp.push('前 7 天 ' + wr.prev.rate + '%');
        var wd = (wr.cur && wr.prev) ? (wr.cur.rate - wr.prev.rate) : null;
        h.push('<div style="font-size:12.5px;color:#6b7280;margin-top:6px">达标率：' + wp.join(' · ')
          + (wd === null ? '' : '（' + (wd > 0 ? '↑ +' + wd : wd < 0 ? '↓ ' + wd : '±0') + ' 个百分点）') + '</div>');
      }
    }

    /* 服药 */
    if (rep.meds.length) {
      h.push('<div style="margin-top:12px;font-size:12.5px;color:#6b7280">服药：'
        + rep.meds.map(function (m) {
          return '<span style="display:inline-block;background:#eef2ff;color:#4338ca;border-radius:7px;'
            + 'padding:1px 8px;margin:2px 4px 2px 0;font-size:12px">' + esc(hhmmOf(m.t)) + ' '
            + esc(m.name) + (m.dose ? ' ' + esc(m.dose) : '') + '</span>';
        }).join('')
        + '</div>');
    }

    /* 提示 */
    if (rep.flags.length) {
      h.push('<div style="margin-top:13px;display:flex;flex-direction:column;gap:7px">');
      rep.flags.forEach(function (f) {
        h.push('<div style="display:flex;gap:8px;align-items:flex-start;background:' + LVBG[f.lvl] + ';'
          + 'border-left:3px solid ' + LV[f.lvl] + ';border-radius:8px;padding:8px 11px">'
          + '<span style="color:' + LV[f.lvl] + ';font-weight:700;font-size:11px;line-height:1.7;min-width:12px">'
          + LVICON[f.lvl] + '</span>'
          + '<span style="font-size:12.5px;color:' + LV[f.lvl] + ';line-height:1.6">' + esc(f.text) + '</span>'
          + '</div>');
      });
      h.push('</div>');
    }

    h.push('<div style="font-size:11.5px;color:#9aa1ac;margin-top:12px;line-height:1.6">'
      + '按固定规则自动汇总，<b>不是医疗诊断</b>；用药与治疗方案请遵医嘱。</div>');

    return h.join('');
  }

  /* ---------------- 渲染：Markdown（报告文件用） ---------------- */
  function renderText(rep) {
    var L = [];
    L.push('# 血压每日报告 · ' + rep.day + '（' + rep.week + '）');
    L.push('');
    L.push('- 日期类型：' + (rep.isDialysis ? '透析日' + (rep.session ? '（' + rep.session + '）' : '') : '非透析日'));
    L.push('- 记录：血压 ' + rep.n + ' 次，服药 ' + rep.medN + ' 次');
    L.push('');

    /* —— 报告正文：把当天的数字写成成段的文字（与页面上的卡同一份 narrative） —— */
    var narr = narrative(rep);
    if (narr.length) {
      L.push('## 当日报告');
      L.push('');
      narr.forEach(function (sec) {
        L.push('**' + sec.k + '**');
        L.push('');
        L.push(sec.v);
        L.push('');
      });
    }

    /* —— 提示（固定规则，不涉及用药调整） —— */
    L.push('## 提示');
    L.push('');
    if (rep.flags.length) {
      rep.flags.forEach(function (f) { L.push('- ' + f.text); });
    } else {
      L.push('- 无特别提示。');
    }
    L.push('');

    /* —— 原始数据附在后面，便于回查 —— */
    L.push('## 附：当日数据');
    L.push('');

    if (rep.n) {
      L.push('| 项目 | 数值 |');
      L.push('| --- | --- |');
      L.push('| 平均（高压/低压） | ' + nz(rep.avg.sys) + '/' + nz(rep.avg.dia) + ' mmHg |');
      L.push('| 最高 | ' + nz(rep.hi.sys && rep.hi.sys.v) + '/' + nz(rep.hi.dia && rep.hi.dia.v)
        + (rep.hi.sys ? '（' + hhmmOf(rep.hi.sys.t) + '）' : '') + ' |');
      L.push('| 最低 | ' + nz(rep.lo.sys && rep.lo.sys.v) + '/' + nz(rep.lo.dia && rep.lo.dia.v)
        + (rep.lo.sys ? '（' + hhmmOf(rep.lo.sys.t) + '）' : '') + ' |');
      L.push('| 心率 | 平均 ' + nz(rep.avg.hr)
        + (rep.hi.hr && rep.lo.hr ? '，范围 ' + rep.lo.hr.v + '–' + rep.hi.hr.v : '') + ' bpm |');
      L.push('| 达标率（<' + rep.target.sys + '/' + rep.target.dia + '） | '
        + (rep.controlled ? rep.controlled.rate + '%（' + rep.controlled.ok + '/' + rep.controlled.total + '）' : '—') + ' |');
      if (rep.base && rep.delta) {
        L.push('| 较前 ' + rep.base.days + ' 天均值（' + rep.base.n + ' 次） | 高压 '
          + (rep.delta.sys > 0 ? '+' : '') + rep.delta.sys + '、低压 '
          + (rep.delta.dia > 0 ? '+' : '') + rep.delta.dia + ' mmHg |');
      }
      if (rep.morning) L.push('| 晨起均（' + rep.morning.n + ' 次） | ' + nz(rep.morning.avgSys) + '/' + nz(rep.morning.avgDia) + ' mmHg |');
      if (rep.evening) L.push('| 睡前均（' + rep.evening.n + ' 次） | ' + nz(rep.evening.avgSys) + '/' + nz(rep.evening.avgDia) + ' mmHg |');
      if (rep.weekRate && (rep.weekRate.cur || rep.weekRate.prev)) {
        var wp2 = [];
        if (rep.weekRate.cur) wp2.push('近 7 天 ' + rep.weekRate.cur.rate + '%');
        if (rep.weekRate.prev) wp2.push('前 7 天 ' + rep.weekRate.prev.rate + '%');
        L.push('| 达标率趋势 | ' + wp2.join(' vs ') + ' |');
      }
      L.push('');

      var dist = GRADES.filter(function (g) { return rep.counts[g] > 0; })
        .map(function (g) { return g + ' ' + rep.counts[g] + ' 次'; });
      L.push('### 分级分布');
      L.push('');
      L.push(dist.length ? '- ' + dist.join('\n- ') : '- （无）');
      L.push('');

      L.push('### 逐次读数');
      L.push('');
      L.push('| 时间 | 高压 | 低压 | 心率 | 判定 |');
      L.push('| --- | --- | --- | --- | --- |');
      rep.list.forEach(function (r) {
        L.push('| ' + hhmmOf(r.t) + ' | ' + r.sys + ' | ' + r.dia + ' | '
          + (r.hr === null ? '' : r.hr) + ' | ' + r.g + ' |');
      });
      L.push('');
    } else {
      L.push('- 这一天没有血压记录。');
      L.push('');
    }

    if (rep.meds.length) {
      L.push('### 服药记录');
      L.push('');
      rep.meds.forEach(function (m) {
        L.push('- ' + hhmmOf(m.t) + ' ' + m.name + (m.dose ? ' ' + m.dose : ''));
      });
      L.push('');
    }

    L.push('---');
    L.push('');
    L.push('> 本报告由固定规则自动汇总，**不是医疗诊断**；用药与治疗方案请遵医嘱。');
    L.push('> 生成时间：' + new Date().toLocaleString('zh-CN'));
    L.push('');
    return L.join('\n');
  }

  /* ---------------- 区间分析：周报 / 月报 ----------------
   * 一段连续日期（含首尾）的汇总：均值、达标率、分级分布、覆盖天数、
   * 用药依从（有记录的天数 / 总天数），并与「等长的上一段」对比趋势。 */
  function analyzeRange(bp, med, fromDay, toDay) {
    var fromT = parseT(fromDay + ' 00:00'), toT = parseT(toDay + ' 00:00');
    if (isNaN(fromT) || isNaN(toT) || fromT > toT) return null;
    var endT = toT + 86400000;                 /* 含 toDay 当天 */
    var span = endT - fromT;
    var days = Math.round(span / 86400000);

    var list = (bp || []).filter(function (r) { var ts = parseT(r.t); return !isNaN(ts) && ts >= fromT && ts < endT; }).slice().sort(byT);
    var meds = (med || []).filter(function (m) { var ts = parseT(m.t); return !isNaN(ts) && ts >= fromT && ts < endT; }).slice().sort(byT);

    var hrVals = list.map(function (r) { return num(r.hr); }).filter(function (v) { return v !== null && !isNaN(v); });
    var avg = {
      sys: r1(avgOf(list.map(function (r) { return Number(r.sys); }))),
      dia: r1(avgOf(list.map(function (r) { return Number(r.dia); }))),
      hr: r1(avgOf(hrVals)),
    };

    var counts = {};
    GRADES.forEach(function (g) { counts[g] = 0; });
    var okN = 0, daySet = {};
    list.forEach(function (r) {
      var s = Number(r.sys), d = Number(r.dia);
      counts[grade(s, d).name]++;
      if (s < TARGET_SYS && d < TARGET_DIA) okN++;
      daySet[dayOf(r.t)] = 1;
    });
    var controlled = list.length
      ? { ok: okN, total: list.length, rate: Math.round(okN / list.length * 100) } : null;

    var medDaySet = {};
    meds.forEach(function (m) { medDaySet[dayOf(m.t)] = 1; });
    var drugCounts = {};
    meds.forEach(function (m) { var k = m.name || '未记药名'; drugCounts[k] = (drugCounts[k] || 0) + 1; });

    /* 与等长的上一段对比（趋势方向） */
    var prevFrom = fromT - span, prevTo = fromT;
    var prevList = (bp || []).filter(function (r) { var ts = parseT(r.t); return !isNaN(ts) && ts >= prevFrom && ts < prevTo; });
    var prevControlled = prevList.length
      ? Math.round(prevList.filter(function (r) { return Number(r.sys) < TARGET_SYS && Number(r.dia) < TARGET_DIA; }).length / prevList.length * 100)
      : null;
    var prevAvgSys = prevList.length ? r1(avgOf(prevList.map(function (r) { return Number(r.sys); }))) : null;

    return {
      from: fromDay, to: toDay, days: days,
      n: list.length, medN: meds.length,
      avg: avg, counts: counts, controlled: controlled,
      daysCovered: Object.keys(daySet).length,
      medDaysCovered: Object.keys(medDaySet).length,
      drugCounts: drugCounts,
      prev: { n: prevList.length, rate: prevControlled, avgSys: prevAvgSys },
      target: { sys: TARGET_SYS, dia: TARGET_DIA },
    };
  }

  function renderRangeText(rep, label) {
    if (!rep) return '# 血压报告\n\n（区间无效）\n';
    label = label || '区间报告';
    var L = [];
    L.push('# 血压' + label + ' · ' + rep.from + ' ~ ' + rep.to);
    L.push('');
    L.push('- 区间：' + rep.days + ' 天（有血压记录 ' + rep.daysCovered + ' 天）');
    L.push('- 记录：血压 ' + rep.n + ' 次，服药 ' + rep.medN + ' 次');
    L.push('');
    L.push('## 汇总');
    L.push('');
    if (rep.n) {
      L.push('这一区间共记录血压 ' + rep.n + ' 次，平均 ' + nz(rep.avg.sys) + '/' + nz(rep.avg.dia) + ' mmHg'
        + (rep.avg.hr === null ? '' : '，平均心率 ' + rep.avg.hr + ' bpm') + '。');
      if (rep.controlled) {
        L.push('达标率 ' + rep.controlled.rate + '%（' + rep.controlled.ok + '/' + rep.controlled.total + ' 次在 <'
          + rep.target.sys + '/' + rep.target.dia + ' 以内）。');
      }
      if (rep.prev.rate !== null && rep.controlled) {
        var d = rep.controlled.rate - rep.prev.rate;
        L.push('上一等长区间（' + rep.prev.n + ' 次）达标率 ' + rep.prev.rate + '%，本区间'
          + (d > 0 ? '提高 ' + d : d < 0 ? '下降 ' + Math.abs(d) : '持平') + ' 个百分点。');
      }
      if (rep.prev.avgSys !== null && rep.avg.sys !== null) {
        var da = r1(rep.avg.sys - rep.prev.avgSys);
        L.push('平均收缩压 ' + rep.avg.sys + '，比上一区间' + (da > 0 ? '高 ' + da : da < 0 ? '低 ' + Math.abs(da) : '持平') + ' mmHg。');
      }
    } else {
      L.push('这一区间没有血压记录。');
    }
    L.push('');
    L.push('## 数据');
    L.push('');
    L.push('| 项目 | 数值 |');
    L.push('| --- | --- |');
    L.push('| 区间天数 | ' + rep.days + ' 天 |');
    L.push('| 有记录天数 | 血压 ' + rep.daysCovered + ' 天 · 用药 ' + rep.medDaysCovered + ' 天 |');
    L.push('| 血压次数 | ' + rep.n + ' 次 |');
    L.push('| 平均（高压/低压） | ' + nz(rep.avg.sys) + '/' + nz(rep.avg.dia) + ' mmHg |');
    L.push('| 平均心率 | ' + nz(rep.avg.hr) + ' bpm |');
    L.push('| 达标率（<' + rep.target.sys + '/' + rep.target.dia + '） | '
      + (rep.controlled ? rep.controlled.rate + '%（' + rep.controlled.ok + '/' + rep.controlled.total + '）' : '—') + ' |');
    L.push('');
    var dist = GRADES.filter(function (g) { return rep.counts[g] > 0; })
      .map(function (g) { return g + ' ' + rep.counts[g] + ' 次'; });
    L.push('### 分级分布');
    L.push('');
    L.push(dist.length ? '- ' + dist.join('\n- ') : '- （无）');
    L.push('');
    if (rep.medN) {
      L.push('### 用药依从');
      L.push('');
      L.push('- 区间内 ' + rep.medDaysCovered + '/' + rep.days + ' 天有用药记录，共 ' + rep.medN + ' 次。');
      Object.keys(rep.drugCounts).forEach(function (k) {
        L.push('- ' + k + '：' + rep.drugCounts[k] + ' 次');
      });
      L.push('');
    }
    L.push('---');
    L.push('');
    L.push('> 本报告由固定规则自动汇总，**不是医疗诊断**；用药与治疗方案请遵医嘱。');
    L.push('> 生成时间：' + new Date().toLocaleString('zh-CN'));
    L.push('');
    return L.join('\n');
  }

  /* 区间报告的 HTML：直接复用 mdToHtml，保证与日报同一套视觉 */
  function renderRangeHtml(rep, label) {
    return mdToHtml(renderRangeText(rep, label));
  }

  /* ---------------- 渲染：极简 Markdown → HTML（报告标签页用） ----------------
   * 页面要显示两种内容：① 云端归档的那份 Markdown（逐字留痕，不重算）
   * ② 当前数据现算出来的 Markdown。两者格式同源，走同一个渲染器，
   * 视觉上完全一致 —— 用户不会看出"归档版"和"实时版"长得不一样。
   * 只覆盖 renderText() 实际会产出的语法：#/##/### 标题、- 列表、
   *   | 表格 |、> 引用、--- 分隔线、**粗体**、空行分段。
   * 不做完整 Markdown 兼容：多兼容一层就多一个以后漂移的地方。
   */
  function mdInline(s) {
    return esc(s).replace(/\*\*([^*]+)\*\*/g, '<b style="font-weight:600;color:#111827">$1</b>');
  }
  var MD = {
    h: ['',
      'font-size:19px;font-weight:600;letter-spacing:-.2px;margin:0 0 14px',
      'font-size:15px;font-weight:600;margin:24px 0 10px;padding-top:15px;border-top:1px solid #eef0f4',
      'font-size:13.5px;font-weight:600;margin:16px 0 7px;color:#374151'],
    label: 'font-size:12.5px;font-weight:600;color:#111827;letter-spacing:.2px;margin:14px 0 5px',
    p: 'font-size:13.5px;line-height:1.88;color:#374151;margin:0 0 10px',
    li: 'font-size:13.5px;line-height:1.8;color:#374151',
    bq: 'font-size:12.5px;line-height:1.8;color:#6b7280;border-left:3px solid #e5e7eb;padding:2px 0 2px 12px;margin:0 0 9px',
    hr: 'height:1px;background:#eef0f4;margin:20px 0',
    th: 'text-align:left;font-weight:500;font-size:12.5px;color:#6b7280;padding:7px 10px;border-bottom:1px solid #e9ebef;white-space:nowrap',
    td: 'font-size:13px;color:#374151;padding:7px 10px;border-bottom:1px solid #f1f3f6;font-variant-numeric:tabular-nums;white-space:nowrap',
  };

  function mdToHtml(md) {
    var L = String(md == null ? '' : md).replace(/\r\n?/g, '\n').split('\n');
    var h = [];
    var i = 0, n = L.length;

    function cellsOf(line) {
      var t = String(line).trim();
      if (t.charAt(0) === '|') t = t.slice(1);
      if (t.charAt(t.length - 1) === '|') t = t.slice(0, -1);
      return t.split('|').map(function (c) { return c.trim(); });
    }
    function isSepLine(line) {
      var c = cellsOf(line);
      return c.length > 0 && c.every(function (x) { return /^:?-{2,}:?$/.test(x); });
    }
    function tableOf(buf) {
      var rows = buf.map(cellsOf);
      if (rows.length >= 2 && isSepLine(buf[1])) rows.splice(1, 1);
      if (!rows.length) return '';
      var head = rows[0], body = rows.slice(1);
      var t = ['<div style="overflow-x:auto;-webkit-overflow-scrolling:touch;margin:0 0 12px">',
        '<table style="border-collapse:collapse;width:100%"><thead><tr>'];
      head.forEach(function (c) { t.push('<th style="' + MD.th + '">' + mdInline(c) + '</th>'); });
      t.push('</tr></thead><tbody>');
      body.forEach(function (r) {
        t.push('<tr>');
        for (var k = 0; k < head.length; k++) {
          t.push('<td style="' + MD.td + '">' + mdInline(r[k] === undefined ? '' : r[k]) + '</td>');
        }
        t.push('</tr>');
      });
      t.push('</tbody></table></div>');
      return t.join('');
    }

    while (i < n) {
      var t = L[i].trim();

      if (t === '') { i++; continue; }

      /* 表格：连续的 | 行 */
      if (t.charAt(0) === '|') {
        var buf = [];
        while (i < n && L[i].trim().charAt(0) === '|') { buf.push(L[i]); i++; }
        h.push(tableOf(buf));
        continue;
      }
      /* 分隔线 */
      if (/^-{3,}$/.test(t)) { h.push('<div style="' + MD.hr + '"></div>'); i++; continue; }

      /* 标题 */
      var mh = /^(#{1,6})\s+(.*)$/.exec(t);
      if (mh) {
        h.push('<div style="' + MD.h[Math.min(mh[1].length, 3)] + '">' + mdInline(mh[2]) + '</div>');
        i++; continue;
      }
      /* 引用（可连续多行） */
      if (t.charAt(0) === '>') {
        var q = [];
        while (i < n && L[i].trim().charAt(0) === '>') {
          q.push(L[i].trim().replace(/^>\s?/, '')); i++;
        }
        h.push('<div style="' + MD.bq + '">' + q.map(function (x) { return mdInline(x); }).join('<br>') + '</div>');
        continue;
      }
      /* 无序列表 */
      if (/^[-*+]\s+/.test(t)) {
        var its = [];
        while (i < n && /^\s*[-*+]\s+/.test(L[i])) {
          its.push(L[i].trim().replace(/^[-*+]\s+/, '')); i++;
        }
        h.push('<ul style="margin:0 0 12px;padding-left:19px">'
          + its.map(function (x) { return '<li style="' + MD.li + ';margin:0 0 5px">' + mdInline(x) + '</li>'; }).join('')
          + '</ul>');
        continue;
      }
      /* 整行加粗 = 分节名（narrative 输出的「今日概况」这类） */
      if (/^\*\*[^*]+\*\*$/.test(t)) {
        h.push('<div style="' + MD.label + '">' + mdInline(t) + '</div>');
        i++; continue;
      }
      /* 普通段落：连续的非空、非上述各类的行合成一段 */
      var para = [];
      while (i < n) {
        var s = L[i].trim();
        if (s === '' || s.charAt(0) === '|' || s.charAt(0) === '>' || /^-{3,}$/.test(s)
            || /^#{1,6}\s+/.test(s) || /^[-*+]\s+/.test(s) || /^\*\*[^*]+\*\*$/.test(s)) break;
        para.push(s); i++;
      }
      if (para.length) {
        h.push('<div style="' + MD.p + '">' + para.map(function (x) { return mdInline(x); }).join('<br>') + '</div>');
      } else {
        i++;   /* 兜底，避免任何情况下死循环 */
      }
    }
    return h.join('');
  }

  return {
    WEEK: WEEK, GRADES: GRADES, GRADELVL: GRADELVL,
    LIMITS: LIMITS, CRISIS: CRISIS, CRISIS_WINDOW_H: CRISIS_WINDOW_H,
    MORNING_SPAN: MORNING_SPAN, EVENING_SPAN: EVENING_SPAN,
    TARGET: { sys: TARGET_SYS, dia: TARGET_DIA },
    parseT: parseT, dayOf: dayOf, hhmmOf: hhmmOf, ymd: ymd,
    dowOfDay: dowOfDay, weekName: weekName, grade: grade,
    analyzeDay: analyzeDay, renderHtml: renderHtml, renderText: renderText,
    analyzeRange: analyzeRange, renderRangeText: renderRangeText, renderRangeHtml: renderRangeHtml,
    mdToHtml: mdToHtml, narrative: narrative,
  };
});

const BPAnalyze = globalThis.BPAnalyze;
if (!BPAnalyze || typeof BPAnalyze.analyzeDay !== "function") {
  throw new Error("bp-analyze.js 内联副本加载失败");
}

const STORE_NAME = "bp-records";
const KEY_BP = "data/bp.json";
const KEY_MED = "data/med.json";
const KEY_LABS = "data/labs.json";
/* 新站「健康档案」(schema v2) 独立文档。
 * 🔴 与旧站三个 key 完全隔离：新站读写只碰这一个 key，
 *    旧站 bp/med/labs 不受任何影响，可长期并存。 */
const KEY_HEALTH = "data/health-v2.json";
const HEALTH_BACKUP_PREFIX = "data/health-v2-backup-";
/* AI 解读：一天一份，与病历分开存。
 * 🔴 为什么不用病历里的字段：AI 段是生成物，可能乱码、可能被模型写歪。
 *    放进 archive 就等于让它参与乐观锁与合并，写坏一次会污染整份病历。
 *    独立 key 的最坏后果只是「那天没有解读」，病历不动。 */
const AI_REPORT_PREFIX = "data/ai-report-";
const AI_REPORT_MAX = 800;          // 正文上限（防病态写入）
const AI_FACTS_MAX = 6000;          // 存档的 facts 上限（便于回溯 AI 当时看到什么）
const MAX_RECORDS = 5000;

/* 透析安排：周二/周四/周六（0=周日 … 6=周六）。与页面 DIALYSIS_DAYS 保持一致。 */
const DIALYSIS_DAYS = [2, 4, 6];
const DIALYSIS_SESSION = { 2: "下午", 4: "下午", 6: "上午" };

const store = () => getStore({ name: STORE_NAME, consistency: "strong" });
const hrOf = (v) => (v === null || v === undefined || v === "" ? null : Number(v));

async function sha256(str) {
  try {
    const { createHash } = await import("node:crypto");
    return createHash("sha256").update(String(str)).digest("hex");
  } catch (e) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(str)));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
}

function json(obj, status, extra) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      /* ★ 2026-12-10：不再默认带 Access-Control-Allow-Origin: *。
         那个头让任何网站都能跨域读走整份病历（只要口令从 URL 或别处泄露）。
         同域部署不需要它；确需跨域的用环境变量 ALLOWED_ORIGINS 显式放行，见 withCors。 */
    }, extra || {}),
  });
}

/** 常量时间比较：逐字符比完整个串，长度不同也走完循环。
 *  普通的 === 会在第一个不同的字符处提前返回，理论上能被计时侧信道逐字节猜。 */
function safeEq(a, b) {
  const x = String(a), y = String(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x.charCodeAt(i) | 0) ^ (y.charCodeAt(i) | 0);
  return diff === 0;
}

/* ---------- CORS ----------
 * 默认**不发**任何 CORS 头（同域部署零影响）。需要跨域部署时，把允许的完整 origin 写进
 * 环境变量 ALLOWED_ORIGINS（逗号分隔，如 https://my-site.example.com），只对命中的 origin
 * 回显，不命中就不发 —— 不再用 "*"。 */
function withCors(context, res) {
  try {
    const env = context.env || (typeof process !== "undefined" ? process.env : {}) || {};
    const allow = String(env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
    const origin = context.request.headers.get("origin");
    if (!origin || !allow.includes(origin)) return res;
    const h = new Headers(res.headers);
    h.set("Access-Control-Allow-Origin", origin);
    h.set("Vary", "Origin");
    h.set("Access-Control-Allow-Headers", "X-BP-Token, Content-Type");
    h.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  } catch (e) { return res; }
}

/* ---------- health_put 的串行化 ----------
 * ★ 2026-12-10：乐观锁原本是"读 → 比 → 写"，而 Blob 没有事务锁：两个请求拿同一个
 *   baseSavedAt 并发进来都会通过比对，后写的静默覆盖先写的。两层补救（都不是真正的
 *   条件写，存储层不提供）：
 *   1) 同一实例内串行 —— 并发请求排队，后一个读到的就是前一个刚写的；
 *   2) 写完回读核对（见 health_put 末尾）—— 被别的实例抢写就按 409 返回。
 *   残余风险：两个实例几乎同时"写 + 回读"且都先读到自己的值时，仍可能都报成功；
 *   根治要存储层条件写，或把合并规则搬到服务端。 */
let putChain = Promise.resolve();
function serializePut(fn) {
  const run = putChain.then(fn, fn);
  putChain = run.then(() => {}, () => {});
  return run;
}

/* ---------- 鉴权 ----------
 * 只认环境变量 BP_TOKEN_SHA256，读不到就拒绝一切请求（fail-closed）。
 * 注意：EdgeOne Makers 云函数里环境变量走 context.env，不是 process.env。
 *
 * 🔴 为什么不留兜底常量（2026-12-10 开源版移除）：
 *    写死在仓库里的哈希，一旦公开就等于公开了口令指纹。短口令（纯数字）
 *    可以直接离线爆破，几秒出结果，限流都拦不住（限流只挡在线猜）。
 *    所以开源版没有这个常量 —— 必须自己配环境变量。
 *
 * 算新口令的哈希：
 *   node -e "console.log(require('crypto').createHash('sha256').update('你的口令').digest('hex'))"
 * 把结果填到 EdgeOne 环境变量 BP_TOKEN_SHA256。
 *
 * ⚠️ 部署顺序：先在 EdgeOne 设好 BP_TOKEN_SHA256，再部署本文件。
 *    反过来做，站点会 401 拒绝所有口令（不会丢数据，云端档案原样保留）。 */
function expectHash(env) {
  const e = (env && env.BP_TOKEN_SHA256) || "";
  return e && String(e).length >= 32 ? String(e).toLowerCase() : "";
}

/** 查询参数里的口令要不要认：默认不认。
 *  ★ 2026-12-10：原来无条件接受 ?token=，口令会进浏览器历史、CDN 与访问日志。
 *    同域部署一律走请求头，不需要它。只有前端单独托管（跨域）时才需要 ——
 *    EdgeOne 云函数不受理 OPTIONS 预检，自定义头发不过去，只能退回查询参数。
 *    所以默认关闭，跨域部署的人用环境变量 ALLOW_QUERY_TOKEN=1 显式打开。 */
function queryTokenAllowed(env) {
  const e = env || (typeof process !== "undefined" ? process.env : {}) || {};
  const v = String(e.ALLOW_QUERY_TOKEN || "").toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

/** 取请求里带来的口令：头优先；查询参数只在 ALLOW_QUERY_TOKEN 打开时才认。都没带返回空串。 */
function tokenOf(request, env) {
  try {
    const h = request.headers && request.headers.get("x-bp-token");
    if (h) return String(h);
  } catch (e) { /* 头不可读就试查询参数 */ }
  if (!queryTokenAllowed(env)) return "";
  try {
    const q = new URL(request.url).searchParams.get("token");
    if (q) return String(q);
  } catch (e) { /* URL 解析不了按没带口令处理 */ }
  return "";
}

async function authorized(request, env) {
  const expect = expectHash(env);
  if (!expect || expect.length < 32) return false;
  const given = tokenOf(request, env);
  if (!given) return false;
  return safeEq(await sha256(given), expect);
}

const unauthorized = () => json({ ok: false, error: "unauthorized" }, 401);

/* ---------- 口令失败限流（2026-12-05 新增） ----------
 * 为什么要有：不限流时，脚本可以全速逐个试口令，病历就挂在这个速度上。
 *
 * 规则：同一 IP 在 60 分钟滚动窗口内输错 AUTH_MAX_FAIL 次 → 锁到窗口结束（最多 1 小时）。
 *       · 窗口自**第一次输错**起算，不是整点，避免攻击者卡在整点前后拿双份额度。
 *       · 一旦输对，计数立刻清零 —— 本人打错几次再输对，不会继续累积。
 *       · 阈值现在是 100（开源版）。早期是 5，配 6 位纯数字口令时够用；
 *         现在要求 20 位以上随机口令，放宽到 100 是为了不把正常用户误锁，
 *         真正挡住爆破的是口令长度，不是这个计数器。
 *         ★ 别用它当"口令可以弱一点"的理由 —— 限流只挡在线猜，挡不住离线爆破。
 *
 * 🔴 顺序不能反：必须先判锁、再验口令。
 *    若只在「验出错」之后拦，攻击者仍能全速逐个试（试错本来就没有回报，
 *    只有试对才有），锁就等于没锁。只有「锁住就不评估」才真正限住速度。
 *    代价必须说清：本人连错到阈值，会被锁最多 1 小时才能再进站。
 *
 * IP 来源：EdgeOne 云函数 context.clientIp（平台注入，客户端改不了）。
 *          只有拿不到时才退回 x-forwarded-for 的最后一跳，绝不取第一跳（可伪造）。
 *
 * 存储：data/authfail-<sha256(ip) 前 24 位>.json，内容 { f: 首次失败毫秒, n: 次数 }。
 *       按 IP 分文档，互不争用；过期数据不主动清理，只在该 IP 下次访问时被重置。
 * 已知取舍：同一 NAT 出口（公司/运营商共享 IP）共用额度；并发请求的读改写
 *          理论上可少计一两次，对「顺序爆破」这种主要威胁没有影响。
 */
const AUTH_MAX_FAIL = 100;
const AUTH_WINDOW_MS = 60 * 60 * 1000;
const AUTH_KEY_PREFIX = "data/authfail-";

function clientIpOf(context) {
  const ip = (context && context.clientIp) || "";
  if (ip) return String(ip).trim();
  try {
    const xf = String(context.request.headers.get("x-forwarded-for") || "");
    const last = xf.split(",").pop().trim();
    if (last) return last;
  } catch (e) { /* 头不可读就用占位 */ }
  return "unknown";
}

async function authKeyOf(context) {
  const ip = clientIpOf(context);
  return AUTH_KEY_PREFIX + (await sha256(ip)).slice(0, 24) + ".json";
}

/** 询锁：{ok:true,key,n,f} 可继续验证；{ok:false,retryAfter,key,n,f} 直接 429 */
async function authGate(context) {
  const key = await authKeyOf(context);
  let doc = null;
  try {
    doc = await store().get(key, { type: "json", consistency: "strong" });
  } catch (e) { /* 读不到按「没失败过」处理，不因存储抖动把本人锁死 */ }
  const now = Date.now();
  let f = (doc && Number(doc.f)) || 0;
  let n = (doc && Number(doc.n)) || 0;
  if (!f || !Number.isFinite(f) || now - f >= AUTH_WINDOW_MS) { f = 0; n = 0; }
  if (n >= AUTH_MAX_FAIL) {
    return {
      ok: false, key, n, f,
      retryAfter: Math.max(1, Math.ceil((f + AUTH_WINDOW_MS - now) / 1000)),
    };
  }
  return { ok: true, key, n, f };
}

function lockedResponse(retryAfter) {
  const mins = Math.max(1, Math.ceil(retryAfter / 60));
  return json({
    ok: false, locked: true, limit: AUTH_MAX_FAIL, retryAfter,
    error: "口令输错次数过多，已锁定 " + mins + " 分钟",
  }, 429, { "Retry-After": String(retryAfter) });
}

/** 清掉已过期的失败计数（5% 概率触发，避免每次失败都去 list）。
 *  ★ 2026-12-10：原来"过期数据不主动清理"，分布式爆破会让 data/authfail-*.json 无限增长。 */
async function sweepAuthFail() {
  const s = store();
  const { blobs } = await s.list({ prefix: AUTH_KEY_PREFIX });
  const now = Date.now();
  for (const b of (blobs || [])) {
    const key = String((b && b.key) || "");
    if (!key) continue;
    const doc = await s.get(key, { type: "json", consistency: "strong" }).catch(() => null);
    const f = doc && Number(doc.f);
    if (Number.isFinite(f) && now - f > AUTH_WINDOW_MS) await s.delete(key);
  }
}

/** 口令错误：记一次失败；到第 5 次直接回 429，否则回 401 并带上剩余次数 */
async function rejectAuth(state) {
  const n = state.n + 1;
  const f = state.f || Date.now();
  try { await store().setJSON(state.key, { f, n }); } catch (e) { /* 记不上也不放行 */ }
  if (Math.random() < 0.05) { try { await sweepAuthFail(); } catch (e) { /* 清理失败不影响本次判定 */ } }
  if (n >= AUTH_MAX_FAIL) {
    const retryAfter = Math.max(1, Math.ceil((f + AUTH_WINDOW_MS - Date.now()) / 1000));
    return lockedResponse(retryAfter);
  }
  return json({
    ok: false, error: "unauthorized", limit: AUTH_MAX_FAIL,
    attemptsLeft: AUTH_MAX_FAIL - n,
  }, 401);
}

/** 口令正确：清零失败计数（本人打错几次再输对，不该继续背账） */
async function clearAuthFail(state) {
  if (!state.n) return;
  try { await store().delete(state.key); } catch (e) { /* 清不掉只会多留一次额度，不影响安全 */ }
}

/* ---------- 数据读写 ---------- */
async function loadData(s) {
  const [bp, med] = await Promise.all([
    s.get(KEY_BP, { type: "json" }),
    s.get(KEY_MED, { type: "json" }),
  ]);
  return { bp: Array.isArray(bp) ? bp : [], med: Array.isArray(med) ? med : [] };
}

const byTime = (a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0);
const sameBp = (a, b) =>
  a.t === b.t &&
  Number(a.sys) === Number(b.sys) &&
  Number(a.dia) === Number(b.dia) &&
  hrOf(a.hr) === hrOf(b.hr);
const sameMed = (a, b) =>
  a.t === b.t &&
  String(a.name || "") === String(b.name || "") &&
  String(a.dose || "") === String(b.dose || "");

async function handleGet(context) {
  const { request, env } = context;
  /* 🔴 先判锁再验口令（理由见 authGate 上方注释），顺序反了等于没限流 */
  const gate = await authGate(context);
  if (!gate.ok) return lockedResponse(gate.retryAfter);
  /* 🔴 没带口令 ≠ 猜口令：空串不可能撞对，不该消耗失败额度。
     否则任何扫描器 / 误点 / 预取凑够 5 次，就把这个出口 IP 锁 1 小时，
     而锁定期内连正确口令也不放行、本人无法自解。 */
  if (!tokenOf(request, env)) return unauthorized();
  if (!(await authorized(request, env))) return rejectAuth(gate);
  await clearAuthFail(gate);
  const s = store();
  try {
    const url = new URL(request.url);

    /* ---- 归档报告：读当日生成的原件（逐字留痕，绝不重算） ----
     * 页面「报告」标签页优先调这个：有归档就显示原件，
     * 没有（比如今天还没到 23:50）才由前端现算。 */
    const wantReport = url.searchParams.get("report");
    if (wantReport) {
      const day = String(wantReport).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        return json({ ok: false, error: "report 参数需要 YYYY-MM-DD" }, 400);
      }
      const doc = await s.get("data/report-" + day + ".md", { type: "json", consistency: "strong" });
      if (doc && doc.markdown) {
        return json({
          ok: true, day, archived: true,
          savedAt: doc.savedAt || "", markdown: String(doc.markdown),
        });
      }
      return json({ ok: true, day, archived: false, savedAt: "", markdown: "" });
    }

    /* ---- 已归档日期清单：报告页用它标出"哪天有原件" ---- */
    if (url.searchParams.get("reports")) {
      const { blobs } = await s.list({ prefix: "data/report-" });
      const days = (blobs || [])
        .map((b) => String((b && b.key) || "").replace(/^data\/report-/, "").replace(/\.md$/, ""))
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
      days.sort();
      return json({ ok: true, days });
    }

    /* ---- AI 解读：读某一天的（与病历完全分开存） ----
     * GET /api/data?ai_report=2026-12-08
     *   → { ok, day, text, model, savedAt, chars }
     * 没有就返回空 text，不是 404 —— 前端「还没生成」是常态，不是错误。
     * 🔴 与 KEY_HEALTH 完全隔离：AI 段写崩、格式烂，都只是这一份没了，病历毫发无损。 */
    const wantAi = url.searchParams.get("ai_report");
    if (wantAi) {
      const day = String(wantAi).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        return json({ ok: false, error: "ai_report 参数需要 YYYY-MM-DD" }, 400);
      }
      const doc = await s.get(AI_REPORT_PREFIX + day + ".json", { type: "json", consistency: "strong" });
      if (doc && doc.text) {
        return json({
          ok: true, day, text: String(doc.text), model: String(doc.model || ""),
          savedAt: doc.savedAt || "", chars: String(doc.text).length,
        });
      }
      return json({ ok: true, day, text: "", model: "", savedAt: "", chars: 0 });
    }

    /* ---- 新站健康档案：整份读取（/health.html 用） ----
     * GET /api/data?health=1 → { ok, savedAt, archive:{...}|null }
     * 与 labs 一样是「一份文档」，带 savedAt 供前端做乐观锁基线。 */
    if (url.searchParams.get("health")) {
      const doc = await s.get(KEY_HEALTH, { type: "json", consistency: "strong" });
      if (doc && doc.archive) {
        return json({ ok: true, savedAt: doc.savedAt || "", archive: doc.archive });
      }
      return json({ ok: true, savedAt: "", archive: null });
    }

    /* ---- 化验档案：整份读取（页面 /labs.html 用） ---- */
    if (url.searchParams.get("labs")) {
      const doc = await s.get(KEY_LABS, { type: "json", consistency: "strong" });
      if (doc && doc.labs) {
        return json({ ok: true, savedAt: doc.savedAt || "", labs: doc.labs });
      }
      return json({ ok: true, savedAt: "", labs: null });
    }

    const data = await loadData(s);
    return json({ ok: true, data });
  } catch (e) {
    return json({ ok: false, error: "读取云端数据失败：" + (e && e.message) }, 500);
  }
}

async function handlePost(context) {
  const { request, env } = context;
  /* 🔴 同上：POST 也必须先判锁，否则拿 POST 爆破就绕过了 GET 的限制 */
  const gate = await authGate(context);
  if (!gate.ok) return lockedResponse(gate.retryAfter);
  /* 🔴 同上：没带口令不消耗失败额度（理由见 onRequestGet） */
  if (!tokenOf(request, env)) return unauthorized();
  if (!(await authorized(request, env))) return rejectAuth(gate);
  await clearAuthFail(gate);
  /* ★ 2026-12-10：体积上限挪到解析之前。原来先 await request.json() 再查 4MB，
     超大请求体已经被整个读进内存了。先看 Content-Length，再按文本读并限长。 */
  const MAX_BODY = 8 * 1024 * 1024;            // 字节；档案本身上限 4M 字符（见 health_put）
  const cl = Number(request.headers.get("content-length") || 0);
  if (cl > MAX_BODY) return json({ ok: false, error: "请求体过大（上限 8MB）" }, 413);
  let body;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ ok: false, error: "请求体过大（上限 8MB）" }, 413);
    body = JSON.parse(raw);
  } catch (e) {
    return json({ ok: false, error: "请求体不是合法 JSON" }, 400);
  }
  const action = body && body.action;
  const s = store();

  try {
    /* ---- 新增（支持单条或批量：rec 为对象=单条，为数组=批量一次写）----
     * 批量模式是手机版「一次记多种药」的根因修复：
     * 前端原先用 Promise.all 并发多个 add，云函数每次都是
     * load→push→写回，Blob 无事务锁，并发写会互相覆盖只留一条。
     * 改成一次请求带多条 rec，单次 read-modify-write，竞态消除。 */
    if (action === "add") {
      const kind = body.kind;
      if (kind !== "bp" && kind !== "med") {
        return json({ ok: false, error: "add 参数不完整" }, 400);
      }
      const recs = Array.isArray(body.rec) ? body.rec : (body.rec ? [body.rec] : []);
      if (!recs.length || recs.some((r) => !r || !r.t)) {
        return json({ ok: false, error: "add 参数不完整" }, 400);
      }
      const data = await loadData(s);
      const isBp = kind === "bp";
      const arr = isBp ? data.bp : data.med;
      const added = [];
      let dup = false;
      for (const rec of recs) {
        const item = isBp
          ? { t: String(rec.t), sys: Number(rec.sys), dia: Number(rec.dia), hr: hrOf(rec.hr), tag: rec.tag || "" }
          : { t: String(rec.t), name: String(rec.name || "").trim(), dose: String(rec.dose || "").trim(), tag: rec.tag || "" };
        if (isBp) {
          if (!(item.sys > 0) || !(item.dia > 0)) return json({ ok: false, error: "血压数值不合法" }, 400);
        } else {
          if (!item.name) continue; /* 跳过空药名，不阻断其它条 */
        }
        if (arr.some((x) => (isBp ? sameBp(x, item) : sameMed(x, item)))) { dup = true; continue; }
        if (arr.length + added.length >= MAX_RECORDS) return json({ ok: false, error: "记录数已达上限" }, 400);
        added.push(item);
      }
      if (added.length) {
        for (const it of added) arr.push(it);
        arr.sort(byTime);
        if (isBp) await s.setJSON(KEY_BP, data.bp);
        else await s.setJSON(KEY_MED, data.med);
      }
      return json({ ok: true, data, dup: dup && added.length === 0, added: added.length });
    }

    /* ---- 删除 ---- */
    if (action === "del") {
      const kind = body.kind;
      const rec = body.rec;
      if ((kind !== "bp" && kind !== "med") || !rec || !rec.t) {
        return json({ ok: false, error: "del 参数不完整" }, 400);
      }
      const data = await loadData(s);
      if (kind === "bp") {
        const before = data.bp.length;
        data.bp = data.bp.filter((x) => !sameBp(x, rec));
        await s.setJSON(KEY_BP, data.bp);
        return json({ ok: true, data, removed: before - data.bp.length });
      }
      const before = data.med.length;
      data.med = data.med.filter((x) => !sameMed(x, rec));
      await s.setJSON(KEY_MED, data.med);
      return json({ ok: true, data, removed: before - data.med.length });
    }

    /* ---- 整体替换（导入本地真实数据 / 清空演示种子用）---- */
    if (action === "replace") {
      const normBp = (Array.isArray(body.bp) ? body.bp : [])
        .map((r) => ({
          t: String(r.t),
          sys: Number(r.sys),
          dia: Number(r.dia),
          hr: hrOf(r.hr),
          tag: r.tag || "",
        }))
        .filter((r) => r.t && r.sys > 0 && r.dia > 0);
      const normMed = (Array.isArray(body.med) ? body.med : [])
        .map((m) => ({
          t: String(m.t),
          name: String(m.name || "").trim(),
          dose: String(m.dose || "").trim(),
          tag: m.tag || "",
        }))
        .filter((m) => m.t && m.name);

      const uniqBy = (arr, same) => arr.filter((x, i) => arr.findIndex((y) => same(x, y)) === i);
      const bp = uniqBy(normBp, sameBp).sort(byTime).slice(0, MAX_RECORDS);
      const med = uniqBy(normMed, sameMed).sort(byTime).slice(0, MAX_RECORDS);

      await Promise.all([s.setJSON(KEY_BP, bp), s.setJSON(KEY_MED, med)]);
      return json({ ok: true, data: { bp, med }, replaced: true });
    }

    /* ---- 生成报告（不落盘，只返回 Markdown）---- */
    if (action === "report") {
      const day = String(body.day || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        return json({ ok: false, error: "report 需要 day 参数（YYYY-MM-DD）" }, 400);
      }
      const data = await loadData(s);
      const rep = BPAnalyze.analyzeDay(data.bp, data.med, day, {
        dialysisDays: DIALYSIS_DAYS,
        session: DIALYSIS_SESSION,
        baselineDays: 7,
      });
      return json({
        ok: true,
        day,
        isDialysis: rep.isDialysis,
        markdown: BPAnalyze.renderText(rep),
        /* 只回条数与提示条数，不回数值 —— 避免敏感内容保护拦截整条响应 */
        summary: { bpN: rep.n, medN: rep.medN, flags: rep.flags.length },
      });
    }

    /* ---- 备份：存当日快照 + 报告到 Blob ----
     * 供云端定时任务调用。快照与原数据分开放（data/ 下），不会互相覆盖。
     * 🔴 返回体只含状态与条数，绝不回数据内容。 */
    if (action === "backup") {
      const day = String(body.day || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        return json({ ok: false, error: "backup 需要 day 参数（YYYY-MM-DD）" }, 400);
      }
      const data = await loadData(s);

      /* 1) 原始数据快照 —— 可直接用于 replace 回滚 */
      const snapKey = "data/backup-" + day + ".json";
      const snapshot = {
        v: 1,
        day,
        savedAt: new Date().toISOString(),
        bp: data.bp,
        med: data.med,
      };
      await s.setJSON(snapKey, snapshot);

      /* 2) 当日报告（Markdown） */
      const rep = BPAnalyze.analyzeDay(data.bp, data.med, day, {
        dialysisDays: DIALYSIS_DAYS,
        session: DIALYSIS_SESSION,
        baselineDays: 7,
      });
      const mdKey = "data/report-" + day + ".md";
      const savedAt = new Date().toISOString();
      await s.setJSON(mdKey, { day, savedAt, markdown: BPAnalyze.renderText(rep) });

      return json({
        ok: true,
        day,
        snapshotKey: snapKey,
        reportKey: mdKey,
        counts: { bp: data.bp.length, med: data.med.length },
        summary: { bpN: rep.n, medN: rep.medN, flags: rep.flags.length },
      });
    }

    /* ---- 化验档案（labs）：整份 JSON 存取 ----
     * 与血压不同，化验档案是「一份文档」而非逐条记录：
     *   GET  /api/data?labs=1        → { ok, labs:{...}|null, savedAt }
     *   POST { action:'labs_put', labs:{...}, baseSavedAt }
     * 写入带乐观锁：baseSavedAt 与云端当前 savedAt 不一致 → 409，
     * 前端提示先拉最新再改，避免两台设备互相覆盖。
     * 每次写入前把旧版存 data/labs-backup-<时间戳>.json（保留最近 12 份）。
     * 🔴 返回体只含状态与条数，不回数据内容。 */
    if (action === "labs_put") {
      const labs = body.labs;
      if (!labs || !Array.isArray(labs.records)) {
        return json({ ok: false, error: "labs_put 需要 labs.records 数组" }, 400);
      }
      if (labs.records.length > 500) return json({ ok: false, error: "化验记录数超出上限" }, 400);
      const size = JSON.stringify(labs).length;
      if (size > 2 * 1024 * 1024) return json({ ok: false, error: "档案体积超出上限（2MB）" }, 400);
      const cur = await s.get(KEY_LABS, { type: "json", consistency: "strong" });
      const curSavedAt = (cur && cur.savedAt) || "";
      const base = String(body.baseSavedAt || "");
      if (curSavedAt && base !== curSavedAt) {
        return json({ ok: false, error: "云端档案已被其他设备更新，请先载入最新再保存", conflict: true, savedAt: curSavedAt }, 409);
      }
      /* 留旧版快照（最多 12 份，滚动清理） */
      if (cur && cur.labs) {
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 23);   // ★ 2026-12-12：带毫秒，同秒两写不再覆盖同一份备份
        await s.setJSON("data/labs-backup-" + stamp + ".json", cur);
        try {
          const { blobs } = await s.list({ prefix: "data/labs-backup-" });
          const keys = (blobs || []).map((b) => String(b && b.key || "")).filter(Boolean).sort();
          while (keys.length > 12) { await s.delete(keys.shift()); }
        } catch (e) { /* 清理失败不影响写入 */ }
      }
      const savedAt = new Date().toISOString();
      await s.setJSON(KEY_LABS, { v: 1, savedAt, labs });
      return json({ ok: true, savedAt, counts: { records: labs.records.length, meds: (labs.meds || []).length } });
    }

    /* ---- 新站健康档案：整份写入（health_put） ----
     * POST { action:'health_put', archive:{schema:2,...}, baseSavedAt }
     * 乐观锁：baseSavedAt 与云端当前 savedAt 不一致 → 409，前端先拉再存。
     *   首次写入（云端还没有文档）允许 baseSavedAt 为空。
     * 每次写入前把旧版存 data/health-v2-backup-<时间戳>.json（保留最近 12 份）。
     * 🔴 只写 KEY_HEALTH，绝不触碰 bp/med/labs 三个旧 key。
     * 🔴 返回体只含状态与条数，不回数据内容。 */
    if (action === "health_put") {
      const archive = body.archive;
      if (!archive || typeof archive !== "object") {
        return json({ ok: false, error: "health_put 需要 archive 对象" }, 400);
      }
      if (Number(archive.schema) !== 2) {
        return json({ ok: false, error: "只接受 schema v2 档案，当前：" + archive.schema }, 400);
      }
      if (!Array.isArray(archive.bp)) {
        return json({ ok: false, error: "archive.bp 必须是数组" }, 400);
      }
      /* 体积与条数上限：防病态写入把存储撑爆 */
      const size = JSON.stringify(archive).length;
      if (size > 4 * 1024 * 1024) return json({ ok: false, error: "档案体积超出上限（4MB）" }, 400);
      const nBp = archive.bp.length;
      const nSess = Array.isArray(archive.sessions) ? archive.sessions.length : 0;
      const nLabs = Array.isArray(archive.labs) ? archive.labs.length : 0;
      if (nBp > 20000 || nSess > 3000 || nLabs > 600) {
        return json({ ok: false, error: "记录数超出上限" }, 400);
      }
      return await serializePut(async () => {
        const cur = await s.get(KEY_HEALTH, { type: "json", consistency: "strong" });
        const curSavedAt = (cur && cur.savedAt) || "";
        const base = String(body.baseSavedAt || "");
        if (curSavedAt && base !== curSavedAt) {
          return json({
            ok: false, conflict: true, savedAt: curSavedAt,
            error: "云端档案已被其他设备更新，请先载入最新再保存",
          }, 409);
        }
        /* 留旧版快照（最多 12 份，滚动清理） */
        if (cur && cur.archive) {
          /* ★ 2026-12-12：stamp 带毫秒（slice 23）——原来精确到秒，同秒两写会覆盖同一份备份 */
          const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 23);
          await s.setJSON(HEALTH_BACKUP_PREFIX + stamp + ".json", cur);
          try {
            const { blobs } = await s.list({ prefix: HEALTH_BACKUP_PREFIX });
            const keys = (blobs || []).map((b) => String(b && b.key || "")).filter(Boolean).sort();
            while (keys.length > 12) { await s.delete(keys.shift()); }
          } catch (e) { /* 清理失败不影响写入 */ }
        }
        const savedAt = new Date().toISOString();
        await s.setJSON(KEY_HEALTH, { v: 2, savedAt, archive });
        /* ★ 2026-12-10：写完回读核对。savedAt 变成了比我写的更新的值，说明被别的实例抢写了 ——
           按 409 返回，客户端会"拉云端 → 合并 → 再推"，数据最终收敛。
           只认"更新"的值：存储若最终一致，回读可能还停在旧值，那不是冲突。 */
        const back = await s.get(KEY_HEALTH, { type: "json", consistency: "strong" });
        const backAt = (back && back.savedAt) || "";
        if (backAt && backAt !== savedAt && backAt > savedAt) {
          return json({
            ok: false, conflict: true, savedAt: backAt,
            error: "云端档案刚被其他设备更新，请先载入最新再保存",
          }, 409);
        }
        return json({ ok: true, savedAt, counts: { bp: nBp, sessions: nSess, labs: nLabs } });
      });
    }

    /* ---- AI 解读：写某一天的（可覆盖，同一天重生成） ----
     * POST { action:'ai_report_put', day:'2026-12-08', text:'…', model:'…', facts:{…} }
     * 🔴 不加乐观锁：只有本机定时任务在写，不存在两个设备同时改同一天的情况。
     *    加了反而会让「重新生成」被 409 拦住。
     * 🔴 数字校验在调用方（生成脚本）做，服务端只管格式与体积 ——
     *    服务端不该假装自己懂血压，它只负责存。 */
    if (action === "ai_report_put") {
      const day = String(body.day || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        return json({ ok: false, error: "day 需要 YYYY-MM-DD" }, 400);
      }
      const text = String(body.text == null ? "" : body.text).trim();
      if (!text) return json({ ok: false, error: "text 不能为空（空报告不存，免得盖掉好的那份）" }, 400);
      if (text.length > AI_REPORT_MAX) {
        return json({ ok: false, error: "text 超出上限（" + AI_REPORT_MAX + " 字），实际 " + text.length }, 400);
      }
      const model = String(body.model == null ? "" : body.model).slice(0, 60);
      let facts = null;
      if (body.facts && typeof body.facts === "object") {
        try {
          const s2 = JSON.stringify(body.facts);
          if (s2.length <= AI_FACTS_MAX) facts = body.facts;
        } catch (e) { facts = null; }
      }
      const savedAt = new Date().toISOString();
      await s.setJSON(AI_REPORT_PREFIX + day + ".json", { v: 1, day, text, model, facts, savedAt });
      return json({ ok: true, day, savedAt, chars: text.length, model });
    }

    return json({ ok: false, error: "未知 action：" + action }, 400);
  } catch (e) {
    return json({ ok: false, error: "写入云端失败：" + (e && e.message) }, 500);
  }
}

/* ---------- 入口 ----------
 * 包一层 CORS：默认不发任何 CORS 头；只有 ALLOWED_ORIGINS 里登记的 origin 才回显（见 withCors）。 */
export async function onRequestGet(context) {
  return withCors(context, await handleGet(context));
}
export async function onRequestPost(context) {
  return withCors(context, await handlePost(context));
}
