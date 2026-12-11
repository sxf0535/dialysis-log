/* ============================================================
   健康档案 · 透析趋势三主线 + 处方与干体重（P2-d）
   ★ 所有序列走 calc.dialysisSeries，派生值不在视图里另算
   ★ 横轴按真实日期等比；漏透场次不参与趋势
   ============================================================ */
import { store } from '../store.js';
import { num } from '../schema.js';
import { REF, fmt, mdLabel, mdLabelY, todayKey, addDays, dialysisSeries, adequacySeries, bpTarget, ts } from '../calc.js';
import {
  $, $$, esc, toast, card, tile, empty, badge, listRow, segmented,
  openSheet as openSheetLocal, closeSheet as closeSheetLocal
} from '../ui/components.js';
import { multiLineChart, chartWidth } from '../ui/chart.js';

let DT_UI = { range: 0 };
const DT_RANGES = [{ id: '90', name: '近90天' }, { id: '180', name: '近半年' }, { id: '0', name: '全部' }];


/** 按时间范围过滤序列 */
function dtInRange(rows, days) {
  if (!days) return rows;
  const t = todayKey();
  /* 起点走 calc.addDays（本地日口径，跨月跨年由它负责）——
     原来这里自己 new Date + 手拼 YYYY-MM-DD，与 dayKey 同体，已收敛。 */
  const key = addDays(t, -(days - 1));
  return rows.filter(r => r.date >= key && r.date <= t);
}
/** 把序列转成图表点 */
function dtToPoints(rows, keys) {
  return rows.map(r => {
    const vals = {};
    keys.forEach(k => { vals[k] = r[k]; });
    /* 轴标带年份：只有「月/日」时 10/1 会被读成数值 10.1 */
    return { t: r.t, label: mdLabelY(r.date), date: r.date, vals, row: r };
  });
}
/** 图表交互：点按/键盘取读数 */
function dtBindChart(host, readEl, points, series, unit) {
  if (!host || !readEl || !points.length) return;
  const say = i => {
    const p = points[i]; if (!p) return;
    const parts = series.map(se => {
      const v = p.vals[se.key];
      return `<span class="rd-k">${esc(se.name)}</span> <b>${v == null ? '—' : fmt(v, se.dec == null ? 1 : se.dec)}</b>`;
    }).join('\u3000');
    readEl.innerHTML = `<span class="rd-date">${esc(p.label)}</span> ${parts}${unit ? ` <span class="sub">${esc(unit)}</span>` : ''}`;
    $$('.pt', host).forEach(el => el.classList.toggle('on', el.dataset.i === String(i)));
    const cur = $('.cursor', host);
    const dot = $(`.pt[data-i="${i}"] .dot`, host);
    if (cur && dot) {
      cur.setAttribute('x1', dot.getAttribute('cx'));
      cur.setAttribute('x2', dot.getAttribute('cx'));
      cur.setAttribute('visibility', 'visible');
    }
  };
  $$('.pt', host).forEach(el => {
    const i = +el.dataset.i;
    el.addEventListener('click', () => say(i));
    el.addEventListener('mouseenter', () => say(i));
    el.addEventListener('focus', () => say(i));
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); say(i); }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const list = $$('.pt', host);
        const k = list.indexOf(el) + (e.key === 'ArrowRight' ? 1 : -1);
        if (list[k]) list[k].focus();
      }
    });
  });
  const svg = $('svg', host);
  if (svg) {
    const nearest = cx => {
      const box = svg.getBoundingClientRect();
      const vb = svg.viewBox && svg.viewBox.baseVal;
      const sc = vb && vb.width ? box.width / vb.width : 1;
      const x = (cx - box.left) / (sc || 1);
      let best = 0, bd = Infinity;
      /* ★ 2026-12-11：读 svg 上挂的 x 坐标表，不依赖 .pt（>120 点不画 dot，旧实现恒返回 0） */
      (svg.getAttribute('data-xs') || '').split(',').forEach((xx, i) => {
        const dd = Math.abs(+xx - x);
        if (dd < bd) { bd = dd; best = i; }
      });
      return best;
    };
    svg.addEventListener('click', e => say(nearest(e.clientX)));
    svg.addEventListener('mousemove', e => say(nearest(e.clientX)));
    svg.addEventListener('touchstart', e => {
      if (e.touches && e.touches[0]) say(nearest(e.touches[0].clientX));
    }, { passive: true });
  }
  say(points.length - 1);
}/* ── 趋势三主线 ── */
export function renderDialysisTrend(root) {
  const s = store.get();
  const all = dialysisSeries(s.sessions, {
    dryWtOf: x => store.dryWtAt(x.date),
    /* ★ 2026-12-06：透前/透中/透后血压从血压记录按 ctx 派生（场次里那三个字段早已没有写入入口）。
       allBp() 已经过 decorateBpWindows，场景是事件时时间窗算出来的，这里只分组。 */
    bpRows: store.allBp(),
    events: s.events
  });
  /* ★ 12-06：早退条件收紧为「无场次 且 无充分性化验数据」。
     充分性来自化验批次（URR 只要透前/透后尿素就能算），不该被场次绑架 ——
     场次为 0 但血查过时，页面照常渲染：上面各卡显示各自空态，充分性卡有数。 */
  const adLab0 = adequacySeries(s.labs, s.sessions, { dryWtOf: x => store.dryWtAt(x.date) });
  if (!all.length && !adLab0.length) {
    root.innerHTML = card({
      title: '透析趋势',
      body: empty({ icon: '≈', title: '还没有透析记录', desc: '在「本次」页记录干体重、涨水量与脱水量后，这里会出现容量、血压耐受、充分性三条主线。', actionLabel: '去记录', actionAttr: 'id="goSes"' })
    });
    const g = $('#goSes', root);
    if (g) g.onclick = () => { location.hash = '#/dialysis/session'; };
    return;
  }
  const days = Number(DT_UI.range) || 0;
  const rows = dtInRange(all, days);
  const withUf = rows.filter(r => r.ufRate != null);
  const over = withUf.filter(r => r.ufRate > REF.ufRate);
  const idhN = rows.filter(r => r.idh).length;
  const sevN = rows.filter(r => r.severe).length;
  const judgeable = rows.filter(r => r.judgeable).length;
  /* ★ 2026-12-06：图的显示条件从「有场次」改成「有画得出的透析期血压」。
     以前只要有场次就画，可这三个字段早已没人写 → 整卡恒为空白图（唯一"看得见的坏"）。
     注意不是「有可判定场次」：透前缺测、只有透中和透后时，图仍然该画两条线，
     IDH 那一格显示「不可判定」。 */
  const bpAny = rows.some(r => r.preSys != null || r.minSys != null || r.postSys != null);
  /* ★ 12-08：图例只列「真有数据的线」。
     实测发现两场透析都没量上机前血压 → 图上只有透后/透中两条线，图例却还列着
     「透前高压」，看着像那条线坏了。跟「肌酐下降率看不到」是同一类误读：
     列了却没有，比不列更让人怀疑功能。 */
  const bpHas = {
    pre: rows.some(r => r.preSys != null),
    post: rows.some(r => r.postSys != null),
    min: rows.some(r => r.minSys != null)
  };
  /* ★ 12-08：下机血压长期趋势。
     与「血压耐受」同一份数据（dialysisSeries 的 postSys/postDia），但视角不同：
     那张图看「每场内部掉了多少」（透前/透中/透后三条线），这张只看透后那一次，
     每个场次一个点，横轴按日期 —— 回答「下机血压长期往哪走」。
     ★ 派生值不另算：这里只挑点、不重算判定（ctx 由 store.allBp 算好）。 */
  const postPts = rows
    .filter(r => r.postSys != null || r.postDia != null)
    .map(r => ({ t: r.t, label: mdLabelY(r.date), date: r.date,
      vals: { postSys: r.postSys, postDia: r.postDia } }));
  const postLast = postPts.length ? postPts[postPts.length - 1].vals : {};
  const postWithSys = postPts.filter(p => p.vals.postSys != null).map(p => p.vals.postSys);
  const postWithDia = postPts.filter(p => p.vals.postDia != null).map(p => p.vals.postDia);
  const postSysMean = postWithSys.length ? postWithSys.reduce((a, b) => a + b, 0) / postWithSys.length : null;
  const postDiaMean = postWithDia.length ? postWithDia.reduce((a, b) => a + b, 0) / postWithDia.length : null;
  /* 参考线沿用透前目标（年龄分档 / 自设），标注清楚「沿用、非透后专属医嘱」 */
  const bpTg = bpTarget(s.targets, s.profile);
  const adLab = adLab0;   // 早退判定时已算过，直接复用
  const adPts = adLab.map(a => ({ t: a.t, label: mdLabelY(a.date), date: a.date, vals: { ktv: a.ktv, urr: a.urr, creaDrop: a.creaDrop }, row: a }));
  const withKtv = adLab.filter(a => a.ktv != null);
  const ktvOk = withKtv.filter(a => a.ktv >= REF.spKtV).length;
  const adLast = adLab.length ? adLab[adLab.length - 1] : null;
  /* Kt/V 一个点都没有、但 URR 有 → 空图要解释原因（缺那天的透析记录），别只写"没有数值" */
  const adKtvEmpty = withKtv.length ? '' : (adLab.some(a => a.urr != null)
    ? 'spKt/V 暂时算不出：那几次血查的当天没有透析记录（缺时长/超滤量）。到「透析 → 日历」点那一天补录时间段和脱水量就会出来。URR 不需要这些参数，下图已画出。'
    : '');

  /* ★ 12-06：容量卡拆三张小图。原来涨水量(1–4kg)和干体重(几十公斤)同轴，
     涨水量只占画面约 4% 高度、贴底看不见 —— 和 Kt/V vs URR 同一个病。
     涨水量与脱水量同为 kg 同量级（喝进 vs 脱出），配一对；
     干体重慢变量单独窄轴，直接画 dryWeights 时间线（处方里改干体重那天
     哪怕没透析，点上也有，比"每场取当时的干体重"更真）；超滤率独立图不动。 */
  const capKeys = ['idwg', 'ufKg'];
  const capSeries = [
    { key: 'idwg', name: '涨水量', cls: 'pre', dec: 1 },
    { key: 'ufKg', name: '脱水量', cls: 'post', dec: 1 }
  ];
  const dwSeries = [{ key: 'dw', name: '干体重', cls: 'dry', dec: 1 }];
  /* ★ 2026-12-06：干体重也过 dtInRange。同一张「容量」卡里三张图，
     涨水量/脱水量吃 rows（已按范围过滤），干体重原来直接读全部 dryWeights ——
     同一张卡两种时间口径（选「近90天」时年初那条还留在图上）。 */
  const dwPts = (s.dryWeights || []).slice()
    .filter(d => !days || String(d.date) >= addDays(todayKey(), -(days - 1)))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)))
    .map(d => ({ t: ts(`${d.date}T12:00:00`), label: mdLabelY(d.date), date: String(d.date), vals: { dw: num(d.kg) } }))
    .filter(p => p.vals.dw != null);
  const ufSeries = [{ key: 'ufRate', name: '超滤率', cls: 'uf', dec: 1 }];
  const bpSeries = [
    { key: 'preSys', name: '透前高压', cls: 'pre', dec: 0 },
    { key: 'postSys', name: '透后高压', cls: 'post', dec: 0 },
    { key: 'minSys', name: '透中最低', cls: 'min', dec: 0 }
  ];
  /* 下机血压专用两条线：复用现有配色（post=accent 蓝、dry=灰），与血压耐受卡的透后高压同色 */
  const postBpSeries = [
    { key: 'postSys', name: '透后高压', cls: 'post', dec: 0 },
    { key: 'postDia', name: '透后低压', cls: 'dry', dec: 0 }
  ];
  const adSeries = [
    /* ★ spKt/V 与 URR 是两套量纲（1.2 vs 65），画同一根 Y 轴会把 Kt/V 压成贴底直线。
       改成上下两张小图，各画各的轴与参考线（12-06 加回 URR 图）。 */
    { key: 'ktv', name: 'spKt/V', cls: 'ktv', dec: 2 }
  ];
  /* ★ 12-08：URR 与肌酐下降率都是百分比（同量纲），画同一张图、共用 Y 轴。
     实线=URR（有参考线 ≥65）；虚线=肌酐下降率（无公认参考线，不判达标）。
     Kt/V 量纲不同（1.2），仍在上面单独一张图。 */
  const adUrrSeries = [
    { key: 'urr', name: 'URR', cls: 'urr', dec: 1 },
    { key: 'creaDrop', name: '肌酐下降率', cls: 'creadrop', dash: true, dec: 1 }
  ];

  root.innerHTML = `
    ${card({
      title: '透析趋势',
      more: `<span class="sub">${rows.length} 次</span>`,
      body: `<div class="chart-tools">${segmented(DT_RANGES, String(DT_UI.range), 'data-trange')}</div>
        ${rows.length ? '' : '<div class="chart-empty">该范围内没有透析记录，换个时间范围。</div>'}`
    })}

    <div class="mt3"></div>

    ${card({
      title: '容量',
      more: `<span class="sub">kg</span>`,
      body: rows.length || dwPts.length ? `
        <div id="capBlock">
          <div id="capChart"></div>
          <div class="mt2 legend">
            <span class="ml-l-pre"><i></i>涨水量</span>
            <span class="ml-l-post"><i></i>脱水量</span>
          </div>
          <div class="mt3 readout" id="capRead" aria-live="polite"></div>
        </div>
        <div id="dwBlock">
          <div class="mt3" id="dwChart"></div>
          <div class="mt2 legend"><span class="ml-l-dry"><i></i>干体重（在「处方」里改，时间线随改动出点）</span></div>
          <div class="mt3 readout" id="dwRead" aria-live="polite"></div>
        </div>
        <div id="ufBlock">
          <div class="mt3" id="ufChart"></div>
          <div class="mt2 legend"><span class="ml-l-uf"><i></i>超滤率 mL/kg/h</span><span class="sub">参考线 ≤${REF.ufRate}</span></div>
          <div class="mt3 readout" id="ufRead" aria-live="polite"></div>
        </div>
        <div class="mt3 tiles c3">
          ${tile({ k: '超滤率均值', v: withUf.length ? fmt(withUf.reduce((a, r) => a + r.ufRate, 0) / withUf.length, 1) : '—', sm: true })}
          ${tile({ k: '超参考线', v: `${over.length}/${withUf.length}`, sm: true, lvl: over.length ? 'bad' : '' })}
          ${tile({ k: '间期增重均值', v: rows.filter(r => r.idwgPct != null).length ? fmt(rows.filter(r => r.idwgPct != null).reduce((a, r) => a + r.idwgPct, 0) / rows.filter(r => r.idwgPct != null).length, 1) : '—', unit: '%', sm: true })}
        </div>
        <div class="mt2 sub">超参考线 ${over.length}/${withUf.length} 次（分母＝算得出超滤率的场次）。参考线来自公开共识，非个人医嘱。</div>`
        : empty({ icon: '≈', title: '该范围无数据', desc: '换个时间范围。' })
    })}

    <div class="mt3"></div>

    ${card({
      title: '血压耐受',
      more: `<span class="sub">mmHg</span>`,
      body: bpAny ? `
        <div id="bpChart"></div>
        <div class="mt2 legend">
          ${bpHas.pre ? '<span class="ml-l-pre"><i></i>透前高压</span>' : ''}
          ${bpHas.post ? '<span class="ml-l-post"><i></i>透后高压</span>' : ''}
          ${bpHas.min ? '<span class="ml-l-min"><i></i>透中最低</span>' : ''}
        </div>
        <div class="mt3 readout" id="bpRead" aria-live="polite"></div>
        <div class="mt3 tiles c3">
          ${tile({ k: '可判定', v: `${judgeable}/${rows.length}`, sm: true })}
          ${tile({ k: 'IDH 成立', v: String(idhN), unit: '次', lvl: idhN ? 'bad' : '' })}
          ${tile({ k: '最低<90', v: String(sevN), unit: '次', lvl: sevN ? 'bad' : '' })}
        </div>
        <div class="mt2 sub">IDH 口径：收缩压较透前降 ≥20mmHg 或 MAP 降 ≥10mmHg，<b>且伴症状</b>。
        可判定 ${judgeable}/${rows.length} 次（需同时有透前与透中血压）；缺数据的场次不计入，也不当作"无 IDH"。</div>
        <div class="mt2 sub">三组读数取自血压记录，按透析时间窗归位：透前取上机前 2 小时内离上机最近的一条、透后取下机后最早的一条、透中取最低值。
        症状只在「事件」里记过才算，没记不猜。${bpHas.pre ? '' : '<br><b>本区间的血压都不在上机前 2 小时内，所以透前线没画出来。</b>'}</div>`
        : empty({ icon: '↓', title: '还没有可画的透析期血压', desc: '透前、透中、透后的读数按透析时间窗自动归位。在「血压」页记一笔，或透析中当场记，这里就出来了。' })
    })}

    <div class="mt3"></div>

    ${card({
      title: '下机血压趋势',
      more: `<span class="sub">mmHg · 每场一个点</span>`,
      body: postPts.length ? `
        <div id="postBpChart"></div>
        <div class="mt2 legend">
          <span class="ml-l-post"><i></i>透后高压</span>
          <span class="ml-l-dry"><i></i>透后低压</span>
          <span class="ml-l-postbp-ref"><i></i>透前参考 ${bpTg.sys}/${bpTg.dia}</span>
        </div>
        <div class="mt3 readout" id="postBpRead" aria-live="polite"></div>
        <div class="mt3 tiles c4">
          ${tile({ k: '最近透后', v: postLast.postSys == null || postLast.postDia == null ? '—' : `${fmt(postLast.postSys, 0)}/${fmt(postLast.postDia, 0)}`, sm: true })}
          ${tile({ k: '高压均值', v: postSysMean == null ? '—' : fmt(postSysMean, 0), unit: postSysMean == null ? '' : 'mmHg', sm: true })}
          ${tile({ k: '低压均值', v: postDiaMean == null ? '—' : fmt(postDiaMean, 0), unit: postDiaMean == null ? '' : 'mmHg', sm: true })}
          ${tile({ k: '透后场次', v: `${postPts.length}/${rows.length}`, sm: true, lvl: postPts.length ? '' : 'warn' })}
        </div>
        <div class="mt2 sub">只看每场下机后量的那一次，横轴按场次日期 —— 回答「下机血压长期往哪走」。
        与上面「血压耐受」不同：那张看单场内部掉了多少，这张看跨场次的变化。
        判定口径：下机前 10 分钟内、结束后 3 小时内记的血压归为透后（按场次真实时间窗算，不是手填）。</div>
        <div class="mt2 sub">虚线沿用<b>透前参考值</b> ${bpTg.sys}/${bpTg.dia}（${bpTg.from === 'user' ? '自设' : bpTg.from === 'age' ? '按年龄分档' : '默认值'}），
        透后血压暂无公认独立目标，<b>非个人医嘱</b>。没有透后记录的那场不画点、不补零。</div>`
        : empty({
            icon: '↗', title: '还没有带透后血压的透析场次',
            desc: `下机前 10 分钟内、或结束后 3 小时内量的血压会自动归为透后。要先把每次透析的开始/结束时间记下来（「透析 → 日历」），系统才知道哪条血压算下机血压 —— 不是血压没记，是场次时间没记。`
          })
    })}

    <div class="mt3"></div>

    ${card({
      title: '充分性',
      /* ★ 12-08：不再写「半年一次」—— 那只是常见复查间隔，不是数据前提。
         只要有透前/透后配对就画点，间隔多久都照画。 */
      more: `<span class="sub">${adLab.length} 次血查</span>`,
      body: adLab.length ? `
        <div id="adKtvBlock">
          <div id="adKtvChart"></div>
          <div class="mt2 legend">
            <span class="ml-l-ktv"><i></i>spKt/V（≥${REF.spKtV}）</span>
          </div>
          <div class="mt3 readout" id="adKtvRead" aria-live="polite"></div>
        </div>
        <div id="adUrrBlock">
          <div id="adUrrChart"></div>
          <div class="mt2 legend">
            <span class="ml-l-urr"><i></i>URR（实线，参考 ≥${REF.urr}%）</span>
            <span class="ml-l-creadrop"><i></i>肌酐下降率（虚线，无参考线）</span>
          </div>
          <div class="mt3 readout" id="adUrrRead" aria-live="polite"></div>
        </div>
        <div class="mt3 tiles c4">
          ${tile({ k: '最近 spKt/V', v: adLast && adLast.ktv != null ? fmt(adLast.ktv, 2) : '—', lvl: adLast && adLast.ktv != null ? (adLast.ktv >= REF.spKtV ? 'ok' : 'warn') : '' })}
          ${tile({ k: '最近 URR', v: adLast && adLast.urr != null ? fmt(adLast.urr, 1) : '—', unit: adLast && adLast.urr != null ? '%' : '', lvl: adLast && adLast.urr != null ? (adLast.urr >= REF.urr ? 'ok' : 'warn') : '' })}
          ${tile({ k: '最近肌酐降幅', v: adLast && adLast.creaDrop != null ? fmt(adLast.creaDrop, 1) : '—', unit: adLast && adLast.creaDrop != null ? '%' : '' })}
          ${tile({ k: '达标', v: `${ktvOk}/${withKtv.length}`, sm: true })}
        </div>
        <div class="mt2 sub">数据来自化验批次的「尿素氮（透前）/（透后）」与「肌酐（透前）/（透后）」——<b>只要有配对就画</b>，
        不要求固定间隔（常见复查是半年一次，但不是前提）。
        Kt/V 按 Daugirdas 二代估算（取那场透析的时长、超滤量与透后体重）；医生给了数值就以医生的为准。
        URR = 尿素下降率，参考线 ≥${REF.urr}%；虚线是肌酐下降率，口径相同（透前后差值÷透前），
        但<b>没有公认参考线、不判达标</b>，也不是肌酐清除率。</div>`
        : empty({ icon: '％', title: '还没有充分性数据', desc: '在化验批次里填「尿素氮（透前）」与「尿素氮（透后）」，这里就会出现 Kt/V 与 URR；填肌酐那一对会出现肌酐下降率。间隔不限，有几次画几次。去「验血 → 本月报告 → 录入化验批次」。' })
    })}
  `;

  $$('[data-trange]', root).forEach(b => b.onclick = () => { DT_UI.range = Number(b.dataset.trange); renderDialysisTrend(root); });

  const draw = (hostId, readId, keys, series, refs, unit, h, ptsGiven, emptyMsg) => {
    const host = $('#' + hostId, root);
    if (!host) return;
    const pts = ptsGiven || dtToPoints(rows, keys);
    const has = pts.some(p => keys.some(k => p.vals[k] != null));
    if (!has) {
      /* ★ 2026-12-12：块 id 是 capBlock/dwBlock/…（hostId 带 Chart 后缀），
         原来拼 hostId+'Block' 永远找不到，「整块隐藏」分支从不命中 */
      const blk = $('#' + hostId.replace(/Chart$/, '') + 'Block', root);
      if (emptyMsg) host.innerHTML = `<div class="chart-empty">${emptyMsg}</div>`;      // 留着块，说明原因
      else if (blk) blk.style.display = 'none';                                          // 无话可说才整块藏掉
      else host.innerHTML = '<div class="chart-empty">该项目前还没有数值。</div>';
      return;
    }
    host.style.display = '';
    const dw = chartWidth(host, 330);
    /* ★ 2026-12-05：h 传的是「窄屏基准高度」，宽屏按宽度等比放大，
       不再固定 190 —— 宽屏下 780×190 仍是 4:1 的扁条。 */
    const dh = Math.round(Math.max(h || 190, Math.min((h || 190) * 1.5, dw / 2.8)));
    host.innerHTML = multiLineChart({ points: pts, series, refs, width: dw, height: dh, idPrefix: hostId, unit });
    dtBindChart(host, $('#' + readId, root), pts, series, unit);
  };
  draw('capChart', 'capRead', capKeys, capSeries, [], 'kg', 150);
  draw('dwChart', 'dwRead', ['dw'], dwSeries, [], 'kg', 110, dwPts);
  draw('ufChart', 'ufRead', ['ufRate'], ufSeries, [{ v: REF.ufRate, label: String(REF.ufRate), cls: 'warn' }], 'mL/kg/h', 150);
  draw('bpChart', 'bpRead', ['preSys', 'postSys', 'minSys'], bpSeries, [{ v: 90, label: '90', cls: 'warn' }], 'mmHg', 190);
  /* 下机血压趋势：参考线沿用透前目标。图上不印文字（会压住右端点），图例已说明。 */
  draw('postBpChart', 'postBpRead', ['postSys', 'postDia'], postBpSeries, [
    { v: bpTg.sys, label: '', cls: 'warn' },
    { v: bpTg.dia, label: '', cls: 'warn' }
  ], 'mmHg', 150, postPts);
  draw('adKtvChart', 'adKtvRead', ['ktv'], adSeries, [{ v: REF.spKtV, label: String(REF.spKtV), cls: 'ok' }], '', 130, adPts, adKtvEmpty);
  /* ★ 12-08：参考线只画线不印字 —— 两条曲线共用一张图，标签会压住右端数据点。
     「≥65% 是 URR 的参考线」改在图例里说明。 */
  draw('adUrrChart', 'adUrrRead', ['urr', 'creaDrop'], adUrrSeries, [{ v: REF.urr, label: '', cls: 'ok' }], '%', 130, adPts);
}/* ── 处方与干体重时间线 ── */
export function renderDialysisRx(root) {
  const s = store.get();
  const dw = store.currentDryWt();
  const rx = s.prescriptions.slice().reverse();
  const dwList = s.dryWeights.slice().reverse();
  const cur = rx[0] || null;

  root.innerHTML = `
    ${card({
      title: '当前处方',
      more: `<button type="button" class="btn sm" id="rxNew">新增版本</button>`,
      body: cur ? `
        <div class="tiles c3">
          ${tile({ k: '干体重', v: dw != null ? fmt(dw, 1) : '—', unit: 'kg' })}
          ${tile({ k: '每次时长', v: cur.hours != null ? fmt(cur.hours, 1) : '—', unit: 'h' })}
          ${tile({ k: '血流量', v: cur.qb != null ? String(cur.qb) : '—', unit: 'mL/min' })}
        </div>
        <div class="mt3 list">
          ${listRow({ l1: '生效日期', val: cur.date || '—' })}
          ${listRow({ l1: '治疗模式', val: cur.modality || '—' })}
          ${listRow({ l1: '每周次数', val: cur.freqPerWeek != null ? String(cur.freqPerWeek) : '—' })}
          ${listRow({ l1: '透析器', val: cur.dialyzer || '未记录' })}
          ${listRow({ l1: '透析液流量', val: cur.qd != null ? String(cur.qd) : '未记录' })}
        </div>
        ${cur.note ? `<div class="mt3 sub" style="line-height:1.8">${esc(cur.note)}</div>` : ''}
        <div class="mt3 row wrap">
          <button type="button" class="btn sm ghost" data-rxdel="${esc(cur.id)}">删除这版</button>
        </div>`
        : empty({ icon: '⚕', title: '还没有录入处方', desc: '处方录入一次后，每次透析自动沿用，只需改动与上次不同的项。' })
    })}

    <div class="mt3"></div>

    ${card({
      title: '干体重时间线',
      more: `<button type="button" class="btn sm" id="dwNew">记一次调整</button>`,
      body: dwList.length ? `<div class="list">${dwList.map((x, i) => {
        const prev = dwList[i + 1];
        const delta = prev ? Math.round((x.kg - prev.kg) * 100) / 100 : null;
        return listRow({
          t: mdLabel(x.date),
          l1: `${fmt(x.kg, 1)} kg`,
          l2: x.reason || '未填原因',
          val: delta == null ? '' : (delta > 0 ? '+' : '') + fmt(delta, 2),
          badgeHtml: delta == null ? badge('首次', '') : badge(delta > 0 ? '上调' : delta < 0 ? '下调' : '持平', delta === 0 ? '' : 'warn'),
          acts: `<button type="button" class="btn sm ghost" data-dwdel="${esc(x.id)}" aria-label="删除">✕</button>`
        });
      }).join('')}</div>
      <div class="mt2 sub">干体重是容量管理的锚。每次调整记下「什么时候、为什么、从多少调到多少」，才能判断调得对不对。超滤率与间期增重占比都以它作分母。</div>`
        : empty({ icon: '⚖', title: '还没有干体重记录', desc: '干体重是超滤率与间期增重占比的分母。先记一条，透析表单才能算出这两个数。' })
    })}

    <div class="mt3"></div>

    ${card({
      title: '处方版本历史',
      body: rx.length > 1 ? `<div class="list">${rx.map(x => listRow({
        t: mdLabel(x.date),
        l1: `${x.hours != null ? fmt(x.hours, 1) + ' h' : '—'} · ${x.qb != null ? x.qb + ' mL/min' : '—'}`,
        l2: x.modality || '',
        acts: `<button type="button" class="btn sm ghost" data-rxdel="${esc(x.id)}" aria-label="删除">✕</button>`
      })).join('')}</div>` : '<div class="sub">只有一个版本。改动处方时新增一版，历史会保留在这里。</div>'
    })}
  `;

  $('#dwNew', root).onclick = () => openDwSheet(root);
  $('#rxNew', root).onclick = () => openRxSheet(root);
  $$('[data-dwdel]', root).forEach(b => b.onclick = () => {
    if (!confirm('删除这条干体重记录？会影响以它为分母的派生计算。')) return;
    store.removeDryWeight(b.dataset.dwdel);
    toast('已删除'); renderDialysisRx(root);
  });
  $$('[data-rxdel]', root).forEach(b => b.onclick = () => {
    if (!confirm('删除这版处方？')) return;
    store.removePrescription(b.dataset.rxdel);
    toast('已删除'); renderDialysisRx(root);
  });
}

function dtSheet(id, label) {
  let el = document.getElementById(id);
  if (el) return el;
  el = document.createElement('div');
  el.className = 'sheet'; el.id = id;
  el.setAttribute('hidden', '');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', label);
  document.body.appendChild(el);
  return el;
}

function openDwSheet(root) {
  const el = dtSheet('dwSheet', '记录干体重调整');
  const prev = store.currentDryWt();
  el.innerHTML = `
    <div class="grip" aria-hidden="true"></div>
    <div class="sheet-hd"><h2>干体重调整</h2><button type="button" class="btn sm ghost" id="dwClose">关闭</button></div>
    <div class="stack">
      <div class="field"><label for="dw-date">生效日期</label>
        <div class="ctrl"><input id="dw-date" type="date" value="${todayKey()}"></div></div>
      <div class="field"><label for="dw-kg">干体重</label>
        <div class="ctrl"><input id="dw-kg" type="text" inputmode="decimal" placeholder="${prev != null ? '上次 ' + fmt(prev, 1) : '如 46.5'}"><span class="suffix">kg</span></div>
        <div class="hint">${prev != null ? '上次 ' + fmt(prev, 1) + ' kg。' : ''}这是超滤率与间期增重占比的分母。</div></div>
      <div class="field"><label for="dw-reason">调整原因</label>
        <div class="ctrl"><input id="dw-reason" type="text" placeholder="如 透后抽筋/水肿未消/医生调整"></div></div>
      <div class="field"><label for="dw-by">决定人</label>
        <div class="ctrl"><input id="dw-by" type="text" placeholder="如 主治医生/自行调整"></div></div>
      <div class="err-msg" id="dw-err" hidden style="color:var(--bad)"></div>
      <button type="button" class="btn primary big" id="dwSave">保存</button>
    </div>`;
  const err = $('#dw-err', el);
  $('#dwClose', el).onclick = () => closeSheetLocal('dwSheet');
  $('#dwSave', el).onclick = () => {
    const kg = num($('#dw-kg', el).value);
    const date = $('#dw-date', el).value;
    const fail = m => { err.textContent = m; err.removeAttribute('hidden'); };
    if (kg == null) return fail('请填干体重');
    if (kg < 20 || kg > 200) return fail('干体重需在 20–200 kg 之间');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail('日期无效');
    err.setAttribute('hidden', '');
    store.addDryWeight({ date, kg, reason: $('#dw-reason', el).value.trim(), by: $('#dw-by', el).value.trim() });
    closeSheetLocal('dwSheet'); toast('已记录干体重 ' + fmt(kg, 1) + ' kg'); renderDialysisRx(root);
  };
  openSheetLocal('dwSheet');
}

function openRxSheet(root) {
  const el = dtSheet('rxSheet', '新增处方版本');
  const cur = store.get().prescriptions.slice(-1)[0] || {};
  el.innerHTML = `
    <div class="grip" aria-hidden="true"></div>
    <div class="sheet-hd"><h2>新增处方版本</h2><button type="button" class="btn sm ghost" id="rxClose">关闭</button></div>
    <div class="stack">
      <div class="field"><label for="rx-date">生效日期</label>
        <div class="ctrl"><input id="rx-date" type="date" value="${todayKey()}"></div></div>
      <div class="field"><label for="rx-hours">每次时长</label>
        <div class="ctrl"><input id="rx-hours" type="text" inputmode="decimal" value="${esc(cur.hours != null ? cur.hours : '')}" placeholder="如 3"><span class="suffix">h</span></div></div>
      <div class="field"><label for="rx-qb">血流量</label>
        <div class="ctrl"><input id="rx-qb" type="text" inputmode="numeric" value="${esc(cur.qb != null ? cur.qb : '')}" placeholder="如 220"><span class="suffix">mL/min</span></div></div>
      <div class="field"><label for="rx-qd">透析液流量</label>
        <div class="ctrl"><input id="rx-qd" type="text" inputmode="numeric" value="${esc(cur.qd != null ? cur.qd : '')}" placeholder="未记录可留空"><span class="suffix">mL/min</span></div></div>
      <div class="field"><label for="rx-mod">治疗模式</label>
        <div class="ctrl"><input id="rx-mod" type="text" value="${esc(cur.modality || '血液透析')}"></div></div>
      <div class="field"><label for="rx-note">备注</label>
        <div class="ctrl"><input id="rx-note" type="text" placeholder="改了什么、为什么"></div></div>
      <div class="err-msg" id="rx-err" hidden style="color:var(--bad)"></div>
      <button type="button" class="btn primary big" id="rxSave">保存版本</button>
    </div>`;
  const err = $('#rx-err', el);
  $('#rxClose', el).onclick = () => closeSheetLocal('rxSheet');
  $('#rxSave', el).onclick = () => {
    const h = num($('#rx-hours', el).value), qb = num($('#rx-qb', el).value);
    const date = $('#rx-date', el).value;
    const fail = m => { err.textContent = m; err.removeAttribute('hidden'); };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail('日期无效');
    if (h != null && (h < 0.5 || h > 12)) return fail('时长需在 0.5–12 小时之间');
    if (qb != null && (qb < 50 || qb > 600)) return fail('血流量需在 50–600 mL/min 之间');
    err.setAttribute('hidden', '');
    store.upsertPrescription({
      date, hours: h, qb, qd: num($('#rx-qd', el).value),
      modality: $('#rx-mod', el).value.trim(), note: $('#rx-note', el).value.trim(),
      dialyzer: cur.dialyzer || '', freqPerWeek: cur.freqPerWeek != null ? cur.freqPerWeek : 3
    });
    closeSheetLocal('rxSheet'); toast('已新增处方版本'); renderDialysisRx(root);
  };
  openSheetLocal('rxSheet');
}

