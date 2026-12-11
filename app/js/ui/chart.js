/* ============================================================
   健康档案 · 图表运行时：自绘 SVG（零依赖）
   原则：
   - 横轴按真实日期等比，空档真的留白，斜率不被压平
   - 语义色只用于目标带、参考线与数据点；轴线/网格一律中性
   - 点必须可键盘操作（tab + Enter/Space），另有等价文字读数
   - 尺寸由调用方实测容器宽度传入，不靠 viewBox 硬拉伸（字号不缩放）
   ============================================================ */
import { esc } from './components.js';
import { niceTicks, dayKey, mdLabel, clockOf } from '../calc.js';

const hhmmOf = t => clockOf(t);

/* ★ 2026-12-05：宽屏封顶。容器再宽也不让图表拉成 5:1 的扁条
   （实测宽屏下 1150×230，血磷 0.87–1.45 的波动被压成一条平线）。
   CSS 侧 .chart 同步 max-width，保证「渲染宽度 === viewBox 宽度」，
   这样字号不被缩放（chart.js 开头定的原则）。 */
const CHART_MAX_W = 780;
const capW = w => Math.max(260, Math.min(CHART_MAX_W, Math.round(w || 340)));

/** 容器实测宽度（含宽屏封顶）。视图按这个宽度画，字号才不被 viewBox 缩放。
 *  ★ 2026-12-06：这套 min/max 原来在 bp / dialysisTrend / labs 各抄了一份，现在只留这里。 */
export function chartWidth(el, fallback = 340) {
  const w = el ? el.clientWidth : 0;
  return capW(w || fallback);
}

/** 时间轴映射：把日期时间映射到像素，单点居中 */
export function timeScale(points, { left, width, padMs = 0 }) {
  const tsList = points.map(p => p.t).filter(t => t != null);
  if (!tsList.length) return { x: () => left + width / 2, t0: 0, t1: 1, span: 1 };
  let t0 = Math.min(...tsList) - padMs, t1 = Math.max(...tsList) + padMs;
  if (t1 - t0 < 1) { t0 -= 43200000; t1 += 43200000; }
  const span = t1 - t0;
  return { t0, t1, span, x: t => left + width * ((t - t0) / span) };
}

/** 数值轴映射 */
export function valueScale(lo, hi, { top, height }) {
  const span = (hi - lo) || 1;
  return { lo, hi, y: v => top + height * (1 - (v - lo) / span) };
}

/**
 * 血压双线图
 * @param {object} o
 *  points: [{t, sys, dia, n, label, okRate}]  已按时间升序
 *  marks:  {dates:[], actual:boolean}         透析日
 *  target: {sys, dia}                        目标上限（虚线 + 目标带）
 *  width, height                             实测像素
 *  compare: [{t, sys, dia}]                  第二组（透后），可选
 */
export function bpLineChart(o) {
  const { points = [], marks, target, width = 340, height = 210, compare = null, idPrefix = 'bpc', scatter = false, showHr = false } = o;
  const W = capW(width);
  const L = 34, R = 10, T = 14, B = 30;
  const pw = Math.max(60, W - L - R), ph = Math.max(60, height - T - B);
  if (!points.length) return `<svg class="chart" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}"></svg>`;

  const all = points.concat(compare || []);
  const vals = [];
  all.forEach(p => { if (p.sys != null) vals.push(p.sys); if (p.dia != null) vals.push(p.dia); });
  /* ★ 2026-12-05：心率线纳入 Y 轴范围。心率（次/分）与血压（mmHg）量级相近，
     共用一根轴即可；不纳入的话心率可能跑到绘图区外被裁掉。 */
  if (showHr) all.forEach(p => { if (p.hr != null) vals.push(p.hr); });
  if (target) { vals.push(target.sys, target.dia); }
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max(6, (hi - lo) * 0.16);
  lo = Math.floor((lo - pad) / 10) * 10; hi = Math.ceil((hi + pad) / 10) * 10;
  if (lo < 0) lo = 0;
  const V = valueScale(lo, hi, { top: T, height: ph });
  const X = timeScale(points, { left: L, width: pw, padMs: 21600000 });
  const s = [];

  /* ★ 2026-12-05：去掉「目标带」。
     原实现把绿带画在高压上限与低压上限「之间」（90–140），但达标口径是
     高压<140 且 低压<90 —— 135/95 会整个落在绿带里，看着像达标，实际不是。
     时间序列上两条线各管各的，没有单一「目标区」可画，所以只留两条参考虚线。 */
  if (target) {
    [['sys', target.sys], ['dia', target.dia]].forEach(([k, v]) => {
      const y = V.y(v).toFixed(1);
      s.push(`<line x1="${L}" x2="${L + pw}" y1="${y}" y2="${y}" class="ref-line"/>`);
      s.push(`<text class="axis-text ref-txt" x="${L + pw}" y="${(+y - 4).toFixed(1)}" text-anchor="end">${k === 'sys' ? '高压上限' : '低压上限'} ${v}</text>`);
    });
  }

  /* 网格 + Y 刻度 */
  niceTicks(lo, hi, 5).forEach(v => {
    const y = V.y(v);
    s.push(`<line class="grid-line" x1="${L}" x2="${L + pw}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>`);
    s.push(`<text class="axis-text" x="${L - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${v}</text>`);
  });
  s.push(`<line class="axis-line" x1="${L}" x2="${L + pw}" y1="${T + ph}" y2="${T + ph}"/>`);

  /* 透析日竖线 */
  if (marks && marks.dates && marks.dates.length) {
    marks.dates.forEach(d => {
      const [y, m, dd] = d.split('-').map(Number);
      const t = new Date(y, m - 1, dd, 12).getTime();
      if (t < X.t0 || t > X.t1) return;
      const x = X.x(t).toFixed(1);
      s.push(`<line class="hd-line" x1="${x}" x2="${x}" y1="${T}" y2="${T + ph}"/>`);
    });
  }

  /* X 轴日期标签：按像素间距筛选，避免挤在一起 */
  const stepPx = 46;
  const keep = [];
  points.forEach((p, i) => {
    const x = X.x(p.t);
    if (i === points.length - 1) {
      if (keep.length && X.x(points[keep[keep.length - 1]].t) > x - stepPx) keep.pop();
      keep.push(i); return;
    }
    if (!keep.length || x - X.x(points[keep[keep.length - 1]].t) >= stepPx) keep.push(i);
  });
  /* ★ 2026-12-05：所有点都在同一天时（趋势「今天」档），日期标签会重复成一片，
     改用时刻 HH:MM —— 这一天要看的本来就是"几点高、几点低"。 */
  const sameDay = points.length > 1 &&
    points.every(p => (p.date || dayKey(p.t)) === (points[0].date || dayKey(points[0].t)));
  keep.forEach(i => {
    const p = points[i];
    /* ★ 2026-12-05：轴标签只放日期。
       p.label 在「每一次」模式下是 "12/5 08:30"，交给 mdLabel 会按 YYYY-MM-DD
       的固定下标切到时间部分 → 渲染成 "20/5" / "0/NaN" / "5/11"（实测）。
       p.date 是纯日期键，mdLabel 才切得对。 */
    const tick = sameDay
      ? (p.time || hhmmOf(p.t))
      : (p.date ? mdLabel(p.date) : mdLabel(p.label || dayKey(p.t)));
    s.push(`<text class="axis-text" x="${X.x(p.t).toFixed(1)}" y="${T + ph + 17}" text-anchor="middle">${esc(tick)}</text>`);
  });

  /* 折线：点数多时不画点，只画线；断点（空档）自然由 x 拉开 */
  const line = (key, cls, breakNull = false) => {
    const pts = points.filter(p => p[key] != null);
    if (pts.length < 2) return '';
    /* ★ 2026-12-05：breakNull 用于心率。血压 sys/dia 必填所以连续；
       心率常常没录，若像血压那样 filter 后直连，中间缺测的日子会被画成
       一条假线段，看着像"那几天都测了心率"。缺测处断开才对。 */
    if (breakNull) {
      let d = '', pen = false;
      points.forEach(p => {
        if (p[key] == null) { pen = false; return; }
        d += `${pen ? 'L' : 'M'}${X.x(p.t).toFixed(1)} ${V.y(p[key]).toFixed(1)} `;
        pen = true;
      });
      return `<path class="series ${cls}${scatter ? ' thin' : ''}" d="${d.trim()}"/>`;
    }
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X.x(p.t).toFixed(1)} ${V.y(p[key]).toFixed(1)}`).join(' ');
    /* 散点模式也连线（用户要求点之间有线），线细一点突出点 */
    return `<path class="series ${cls}${scatter ? ' thin' : ''}" d="${d}"/>`;
  };
  /* 心率线先画（垫在最下层），避免琥珀虚线压在血压墨线之上抢视觉 */
  if (showHr) s.push(line('hr', 's-hr', true));
  s.push(line('dia', 's-dia'));
  s.push(line('sys', 's-sys'));

  /* 对比系列（透后）：虚线区分，不靠颜色单独承载语义 */
  if (compare && compare.length) {
    ['sys', 'dia'].forEach(k => {
      const pts = compare.filter(p => p[k] != null);
      if (pts.length < 2) return;
      const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X.x(p.t).toFixed(1)} ${V.y(p[k]).toFixed(1)}`).join(' ');
      s.push(`<path class="series cmp c-${k}" d="${d}"/>`);
    });
  }

  /* 数据点：可聚焦，携带读数。
     ★ 热区宽度按相邻点最小间距自适应 —— 真实数据里日期可能只差 1 天，
       在长时间跨度下像素间距仅 3px，固定 22px 热区会互相覆盖导致点不中。
       密集时另由图表级"就近取点"兜底（见 bindChartScrub）。 */
  /* ★ 2026-12-05：阈值 60 → 120。
     原先 >60 点就不画点，于是「近90天 + 按日」（90 点）没有 .pt，
     图表级「就近取点」找不到任何 dot，nearest() 恒返回 0 —— 点图表任何位置
     都只读出第 1 个点。 */
  const showDots = scatter || points.length <= 120;
  if (showDots) {
    const xsAll = points.map(p => X.x(p.t));
    let minGap = Infinity;
    for (let i = 1; i < xsAll.length; i++) minGap = Math.min(minGap, xsAll[i] - xsAll[i - 1]);
    if (!Number.isFinite(minGap)) minGap = 22;
    const hitW = Math.max(3, Math.min(22, minGap));
    points.forEach((p, i) => {
      if (p.sys == null || p.dia == null) return;
      const x = X.x(p.t);
      const y1 = V.y(p.sys), y2 = V.y(p.dia);
      const top = Math.min(y1, y2) - 10, bot = Math.max(y1, y2) + 10;
      const lab = `${p.label || dayKey(p.t)} 高压 ${p.sys} 低压 ${p.dia}${p.hr != null ? ` 心率 ${p.hr}` : ''}`;
      const r = scatter ? 3.6 : 3;
      const hrDot = (showHr && p.hr != null)
        ? `<circle class="dot d-hr${scatter ? ' solid' : ''}" cx="${x.toFixed(1)}" cy="${V.y(p.hr).toFixed(1)}" r="${(r - 0.6).toFixed(1)}"/>`
        : '';
      s.push(`<g class="pt" data-i="${i}" tabindex="0" role="button" aria-label="${esc(lab)}">
        <rect class="hit" x="${(x - hitW / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${hitW.toFixed(1)}" height="${(bot - top).toFixed(1)}" rx="${Math.min(11, hitW / 2).toFixed(1)}"/>
        ${hrDot}
        <circle class="dot d-sys${scatter ? ' solid' : ''}" cx="${x.toFixed(1)}" cy="${y1.toFixed(1)}" r="${r}"/>
        <circle class="dot d-dia${scatter ? ' solid' : ''}" cx="${x.toFixed(1)}" cy="${y2.toFixed(1)}" r="${r}"/>
      </g>`);
    });
  }

  /* 选中指示线（初始隐藏，交互时移动） */
  s.push(`<line class="cursor" id="${idPrefix}-cursor" x1="0" x2="0" y1="${T}" y2="${T + ph}" visibility="hidden"/>`);

  return `<svg class="chart bpchart" id="${idPrefix}" data-xs="${points.map(p => X.x(p.t).toFixed(1)).join(',')}" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}"
    role="group" aria-label="血压趋势：${points.length} 个日期点，用 Tab 与方向键逐点读数">${s.join('')}</svg>`;
}

/** 通用多系列折线（透析趋势三主线用）
 *  @param o.points [{t, label, vals:{key:value}}]  按时间升序
 *  @param o.series [{key, name, cls, dash}]        系列定义
 *  @param o.refs   [{v, label, cls}]               水平参考线
 *  ★ 横轴按真实日期等比；空值断线不连；点可键盘聚焦
 */
export function multiLineChart(o) {
  const { points = [], series = [], refs = [], width = 340, height = 210, idPrefix = 'mlc', unit = '' } = o;
  const W = capW(width);
  const L = 38, R = 12, T = 14, B = 30;
  const pw = Math.max(60, W - L - R), ph = Math.max(60, height - T - B);
  const vals = [];
  points.forEach(p => series.forEach(s => { const v = p.vals[s.key]; if (v != null) vals.push(v); }));
  refs.forEach(r => { if (r.v != null) vals.push(r.v); });
  if (!vals.length || !points.length) {
    return `<svg class="chart" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}"></svg>`;
  }
  /* ★ 2026-12-05：去掉强制归零。
     原 pad 下限 0.5 加上「lo < pad*2 就归零」，让血磷（0.87–1.45）这类小幅指标
     的 Y 轴从 0 起 —— 60% 画面是空的，波动被压成一条平线。改纯相对留白，
     只在数据本身跨越 0 时才会出现 0 基线。 */
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max((hi - lo) * 0.16, Math.abs(hi) * 0.04, 0.02);
  lo = lo - pad; hi = hi + pad;
  const V = valueScale(lo, hi, { top: T, height: ph });
  const X = timeScale(points, { left: L, width: pw, padMs: 21600000 });
  const s = [];

  refs.forEach(r => {
    if (r.v == null) return;
    const y = V.y(r.v).toFixed(1);
    s.push(`<line class="ref-line ${r.cls || ''}" x1="${L}" x2="${L + pw}" y1="${y}" y2="${y}"/>`);
    s.push(`<text class="axis-text ref-txt ${r.cls || ''}" x="${L + pw}" y="${(+y - 4).toFixed(1)}" text-anchor="end">${esc(r.label)}</text>`);
  });
  /* ★ 12-06：刻度标签原来固定"≥100 取整、否则 1 位小数"，Kt/V（1.2–1.3）这类窄区间
     会印出「1.3 1.3 1.2 1.2」——相邻刻度标签重复，看图的人会以为是画错了。
     改成按刻度间距自适应位数：取"让所有刻度标签互不相同"的最小位数。 */
  const ticks = niceTicks(lo, hi, 4);
  let tdec = 0;
  while (tdec < 3 && new Set(ticks.map(v => v.toFixed(tdec))).size < ticks.length) tdec++;
  ticks.forEach(v => {
    const y = V.y(v);
    s.push(`<line class="grid-line" x1="${L}" x2="${L + pw}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>`);
    s.push(`<text class="axis-text" x="${L - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${v.toFixed(tdec)}</text>`);
  });
  s.push(`<line class="axis-line" x1="${L}" x2="${L + pw}" y1="${T + ph}" y2="${T + ph}"/>`);

  /* X 标签按像素间距筛选
     ★ 12-07：点可带 yearMark —— 跨年时轴标要写年份（「2024」），不能被 44px 间距筛掉；
     年份压到紧邻的 M/D 时，挤掉那个 M/D，年份优先。 */
  /* ★ 12-08：最小间距按标签实际长度自适应。轴标从「12/5」变成「24/12/5」后
     固定 44px 会互相压字 —— 每多一个字符约多 6px，下限仍取 44。 */
  const labelW = String((points[0] && points[0].label) || '').length;
  const stepPx = Math.max(44, labelW * 6.6 + 12);
  const keep = [];
  points.forEach((p, i) => {
    const x = X.x(p.t);
    if (i === points.length - 1) {
      const last = keep[keep.length - 1];
      if (last != null && X.x(points[last].t) > x - stepPx) {
        /* 手机「全部」视图里，2026 首个点和最后一个点只差约 41px。
           这时不能把年份标记 pop 掉，否则轴上只剩一堆 M/D、分不清年份 ——
           保留年份，最后一点自己不再标（读数区有完整日期）。 */
        if (points[last].yearMark) return;
        keep.pop();
      }
      keep.push(i); return;
    }
    if (p.yearMark) {
      if (keep.length && x - X.x(points[keep[keep.length - 1]].t) < 30) keep.pop();
      keep.push(i); return;
    }
    if (!keep.length || x - X.x(points[keep[keep.length - 1]].t) >= stepPx) keep.push(i);
  });
  keep.forEach(i => s.push(`<text class="axis-text" x="${X.x(points[i].t).toFixed(1)}" y="${T + ph + 17}" text-anchor="middle">${esc(points[i].label)}</text>`));

  /* 折线：空值断段 */
  series.forEach(se => {
    let seg = [];
    const flush = () => {
      if (seg.length >= 2) {
        s.push(`<path class="series ml-${se.cls || se.key}${se.dash ? ' ml-dash' : ''}" d="${seg.map((q, i) => `${i ? 'L' : 'M'}${q[0].toFixed(1)} ${q[1].toFixed(1)}`).join(' ')}"/>`);
      }
      seg = [];
    };
    points.forEach(p => {
      const v = p.vals[se.key];
      if (v == null) { flush(); return; }
      seg.push([X.x(p.t), V.y(v)]);
    });
    flush();
  });

  /* 数据点（每系列一个，可聚焦） */
  if (points.length <= 120) {
    points.forEach((p, i) => {
      const x = X.x(p.t);
      const parts = series.map(se => p.vals[se.key]).filter(v => v != null);
      if (!parts.length) return;
      const ys = parts.map(v => V.y(v));
      const top = Math.min(...ys) - 9, bot = Math.max(...ys) + 9;
      const lab = `${p.label} ` + series.map(se => `${se.name} ${p.vals[se.key] == null ? '—' : p.vals[se.key]}`).join(' ');
      s.push(`<g class="pt" data-i="${i}" tabindex="0" role="button" aria-label="${esc(lab)}">
        <rect class="hit" x="${(x - 8).toFixed(1)}" y="${top.toFixed(1)}" width="16" height="${(bot - top).toFixed(1)}" rx="8"/>
        ${series.map(se => p.vals[se.key] == null ? '' : `<circle class="dot ml-d-${se.cls || se.key}" cx="${x.toFixed(1)}" cy="${V.y(p.vals[se.key]).toFixed(1)}" r="2.8"/>`).join('')}
      </g>`);
    });
  }
  s.push(`<line class="cursor" id="${idPrefix}-cursor" x1="0" x2="0" y1="${T}" y2="${T + ph}" visibility="hidden"/>`);
  return `<svg class="chart mlchart" id="${idPrefix}" data-xs="${points.map(p => X.x(p.t).toFixed(1)).join(',')}" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}"
    role="group" aria-label="${esc(series.map(x => x.name).join('、'))}趋势，${points.length} 个日期点${unit ? '，单位 ' + esc(unit) : ''}">${s.join('')}</svg>`;
}

/** 周达标率条形（横向，条宽=达标率；同时显示分子分母） */
export function okRateBars(rows, { width = 340 } = {}) {
  if (!rows.length) return '';
  const W = capW(width);
  const rowH = 30, L = 74, R = 52, T = 6;
  const pw = Math.max(50, W - L - R);
  const h = T + rows.length * rowH + 6;
  const s = [];
  rows.forEach((r, i) => {
    const y = T + i * rowH;
    const w = pw * ((r.okRate == null ? 0 : r.okRate) / 100);
    s.push(`<text class="axis-text bar-lab" x="${L - 8}" y="${y + 15}" text-anchor="end">${esc(r.label)}</text>`);
    s.push(`<rect class="bar-track" x="${L}" y="${y + 5}" width="${pw}" height="12" rx="6"/>`);
    s.push(`<rect class="bar-fill" x="${L}" y="${y + 5}" width="${Math.max(0, w).toFixed(1)}" height="12" rx="6"/>`);
    s.push(`<text class="axis-text bar-val" x="${L + pw + 8}" y="${y + 15}">${r.okRate == null ? '—' : r.okRate + '%'}</text>`);
  });
  return `<svg class="chart bars" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}"
    role="img" aria-label="每周达标率">${s.join('')}</svg>`;
}

/** 分组均值对比（透前 vs 透后）：成对短柱，标数值 */
export function pairBars(pairs, { width = 340 } = {}) {
  const rows = (pairs || []).slice(-8);
  if (!rows.length) return '';
  const W = capW(width);
  const L = 10, R = 10, T = 18, B = 26;
  const h = 150, ph = h - T - B;
  const pw = Math.max(60, W - L - R);
  const vals = [];
  rows.forEach(p => vals.push(p.preSys, p.postSys));
  const lo = 0, hi = Math.ceil((Math.max(...vals) + 15) / 20) * 20;
  const V = valueScale(lo, hi, { top: T, height: ph });
  const gw = pw / rows.length, bw = Math.min(16, gw * 0.3);
  const s = [];
  niceTicks(lo, hi, 3).forEach(v => {
    const y = V.y(v);
    s.push(`<line class="grid-line" x1="${L}" x2="${L + pw}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>`);
    s.push(`<text class="axis-text" x="${L}" y="${(y - 3).toFixed(1)}">${v}</text>`);
  });
  rows.forEach((p, i) => {
    const cx = L + gw * (i + 0.5);
    [['pre', p.preSys, -1], ['post', p.postSys, 1]].forEach(([k, v, side]) => {
      const x = cx + side * (bw / 2 + 1) - bw / 2;
      const y = V.y(v);
      s.push(`<rect class="pb pb-${k}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${(T + ph - y).toFixed(1)}" rx="3"/>`);
    });
    s.push(`<text class="axis-text" x="${cx.toFixed(1)}" y="${T + ph + 16}" text-anchor="middle">${esc(mdLabel(p.date))}</text>`);
    s.push(`<text class="axis-text delta-txt" x="${cx.toFixed(1)}" y="${T - 5}" text-anchor="middle">${p.dropSys > 0 ? '−' : '+'}${Math.abs(p.dropSys)}</text>`);
  });
  return `<svg class="chart pairs" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}"
    role="img" aria-label="透前透后高压对比">${s.join('')}</svg>`;
}