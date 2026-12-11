/* ============================================================
   健康档案 · 验血板块（P3 全量）
   本月报告 / 单指标趋势 / 月度档案 / 用药调整闭环
   ★ 81 项指标库来自 metricsData.js（旧站迁移）
   ★ 判定与派生全部走 calc，视图内不另写公式
   ★ 目标：个人 overrides 优先，其次指标库 target；参考线非医嘱
   ============================================================ */
import { store } from '../store.js';
import { num } from '../schema.js';
import {
  fmt, mdLabel, mdLabelY, todayKey, judge, shiftMonth, thisMonth,
  assessLab, metricSeries, medChangeSummary, medChangeStatus, labDerived,
  labAdequacy, adequacyText, labOverrides, REF, ADE_METRIC_IDS
} from '../calc.js';
import { METRICS, COMPUTED, CATS, metricOf, targetOf, targetText, fmtMetric } from '../metrics.js';
import {
  $, $$, esc, toast, card, tile, empty, badge, listRow, rangeRow, segmented,
  openSheet, closeSheet
} from '../ui/components.js';
import { multiLineChart, chartWidth } from '../ui/chart.js';
import { currentRoute } from '../router.js';

/** 化验页的有效目标：血压两项与血压页对齐（calc.labOverrides），其余指标原样。
 *  ★ 2026-12-11：指标库里透前血压的目标是写死的 [110,140] / [70,90]，血压页走医嘱 / 年龄档 —— 统一。 */
const effTargets = s => labOverrides(s.targets, s.profile);

/** 真实存在的 YYYY-MM-DD（2026-02-31 不算）。
 *  ★ 2026-12-10：原来只校验形状，2 月 31 日这种日子能存进档案。 */
function isYmd(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/* range：0=全部，'6'/'12'/'24'=近 N 个自然月，'custom'=手工起止（from/to）。
   ★ 12-07：这个字段以前是死字段（全文件无引用），趋势页的时间筛选复活它。 */
let LUI = { labId: '', metric: 'p', range: 0, from: '', to: '', cat: '', archiveId: '' };

/* ── 常用指标（默认：血磷/血钙/甲状旁腺；可自定义增删，存档案 prefs 随云同步） ── */
const FAV_DEFAULT = ['p', 'ca', 'pth'];
function favList() {
  const a = store.getPrefs().favMetrics;
  if (Array.isArray(a)) return a.filter(id => metricOf(id));
  return FAV_DEFAULT.slice();
}
function favSave(a) {
  store.setPrefs({ favMetrics: a.filter(id => metricOf(id)) });
}
function openFavSheet(root) {
  const el = lbSheet('favSheet', '管理常用指标');
  const paint = () => {
    const favs = favList();
    el.innerHTML = `
      <div class="grip" aria-hidden="true"></div>
      <div class="sheet-hd"><h2>常用指标</h2>
        <button type="button" class="btn sm ghost" id="favClose">关闭</button></div>
      <div class="sub mb2">点 ✕ 移除；下面选指标添加。常用项会显示在趋势页顶部。</div>
      <div class="chips" id="favCur">
        ${favs.length ? favs.map(id => {
          const m = metricOf(id);
          return `<span class="chip" aria-pressed="true">${esc(m.name)}<button type="button" class="fav-x" data-favdel="${esc(id)}" aria-label="移除 ${esc(m.name)}">✕</button></span>`;
        }).join('') : '<span class="sub">还没有常用项</span>'}
      </div>
      <div class="mt3 field">
        <label for="favAddSel">添加指标</label>
        <div class="row">
          <select id="favAddSel" class="grow">
            ${CATS.map(c => `<optgroup label="${esc(c)}">
              ${METRICS.filter(x => x.cat === c && !favs.includes(x.id)).map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}
            </optgroup>`).join('')}
            <optgroup label="派生指标">
              ${COMPUTED.filter(x => !favs.includes(x.id)).map(x => `<option value="${esc(x.id)}">${esc(x.name)}（派生）</option>`).join('')}
            </optgroup>
          </select>
          <button type="button" class="btn" id="favAddBtn">添加</button>
        </div>
      </div>
      <div class="mt3 row wrap">
        <button type="button" class="btn sm ghost" id="favReset">恢复默认（血磷/血钙/甲状旁腺）</button>
      </div>`;
    $('#favClose', el).onclick = () => { closeSheet('favSheet'); renderLabTrend(root); };
    $$('[data-favdel]', el).forEach(b => b.onclick = () => {
      favSave(favList().filter(x => x !== b.dataset.favdel));
      paint();
    });
    $('#favAddBtn', el).onclick = () => {
      const id = $('#favAddSel', el).value;
      if (!id || !metricOf(id)) return;
      const a = favList();
      if (!a.includes(id)) { a.push(id); favSave(a); }
      paint();
    };
    $('#favReset', el).onclick = () => { favSave(FAV_DEFAULT.slice()); paint(); };
  };
  paint();
  openSheet('favSheet');
}

function sortedLabs() {
  return store.get().labs.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
}
function currentLab() {
  const list = sortedLabs();
  if (!list.length) return null;
  return list.find(x => x.id === LUI.labId) || list[list.length - 1];
}
function prevOf(lab) {
  const list = sortedLabs();
  const i = list.findIndex(x => x.id === lab.id);
  return i > 0 ? list[i - 1] : null;
}

export function render(root, seg) {
  if (seg === 'trend') return renderLabTrend(root);
  if (seg === 'archive') return renderLabArchive(root);
  if (seg === 'meds') return renderLabMeds(root);
  return renderLabReport(root);
}

/* ── 本月报告：偏离排序 + 区间条 ── */
function renderLabReport(root) {
  const s = store.get();
  const ov = effTargets(s);
  const list = sortedLabs();
  if (!list.length) {
    root.innerHTML = card({
      title: '本月报告',
      body: empty({ icon: '▤', title: '还没有化验数据', desc: '录入一批化验后，这里会按偏离严重度排序，给出区间条与上次对比。', actionLabel: '录入化验批次', actionAttr: 'id="lbAdd0"' })
    });
    const b = $('#lbAdd0', root);
    if (b) b.onclick = () => openLabSheet(root);
    return;
  }
  const lab = currentLab();
  const prev = prevOf(lab);
  const dw = store.dryWtAt(lab.date);
  const a = assessLab(lab, prev, {
    metrics: METRICS, computed: COMPUTED, overrides: ov,
    height: num(s.profile.height), dryWt: dw
  });
  const mc = medChangeSummary(s.medChanges);
  const top = a.items.filter(x => x.lvl === 'bad' || x.lvl === 'warn').slice(0, 6);
  /* ★ 2026-12-06：「透析充分性」从这批化验的透前/透后尿素氮直接算，
     不再依赖场次里那个从没有录入入口的 adequacy 字段。 */
  const ade = labAdequacy(lab, s.sessions, { dryWtOf: x => store.dryWtAt(x.date) });

  root.innerHTML = `
    ${card({
      title: '化验报告',
      more: `<button type="button" class="btn sm" id="lbAdd">录入化验批次</button>`,
      body: `
        <div class="chart-tools">
          <select id="lbPick" aria-label="选择化验批次">
            ${list.slice().reverse().map(L => `<option value="${esc(L.id)}"${L.id === lab.id ? ' selected' : ''}>${esc(L.date)}（${Object.keys(L.val || {}).length} 项）</option>`).join('')}
          </select>
        </div>
        <div class="mt3 tiles c4">
          ${tile({ k: '本批指标', v: String(a.items.length) })}
          ${tile({ k: '偏离', v: String(a.badN), lvl: a.badN ? 'bad' : '' })}
          ${tile({ k: '临界', v: String(a.warnN), lvl: a.warnN ? 'warn' : '' })}
          ${tile({ k: '在目标内', v: String(a.okN), lvl: a.okN ? 'ok' : '' })}
        </div>
        <div class="mt2 sub">${esc(lab.date)}${prev ? ` · 对比上次 ${esc(prev.date)}` : ' · 无上次可比'}。
        目标为维持性血透常用控制目标，<b>非个人医嘱</b>；可在下方逐项覆盖。</div>
        ${mc.overdue.length ? `<div class="mt3 fmsg">有 ${mc.overdue.length} 条用药调整已过计划复查日，见「用药」页。</div>` : ''}
      `
    })}

    <div class="mt3"></div>

    ${card({
      title: '透析充分性',
      more: `<span class="sub">${esc(lab.date)}</span>`,
      body: ade && (ade.ktv != null || ade.urr != null || ade.creaDrop != null) ? `
        <div class="tiles c4">
          ${tile({
            k: 'spKt/V', v: ade.ktv == null ? '—' : fmt(ade.ktv, 2),
            lvl: ade.ktvJudge ? (ade.ktvJudge.lvl === 'ok' ? 'ok' : 'warn') : '',
            foot: ade.ktvSrc === 'lab' ? '医生给的' : (ade.ktvSrc === 'estimated' ? '估算' : '')
          })}
          ${tile({
            k: 'URR', v: ade.urr == null ? '—' : fmt(ade.urr, 1), unit: ade.urr == null ? '' : '%',
            lvl: ade.urrJudge ? (ade.urrJudge.lvl === 'ok' ? 'ok' : 'warn') : ''
          })}
          ${tile({
            k: '肌酐下降率', v: ade.creaDrop == null ? '—' : fmt(ade.creaDrop, 1), unit: ade.creaDrop == null ? '' : '%', sm: true,
            foot: ade.creaPre != null && ade.creaPost != null
              ? `${fmt(ade.creaPre, 0)}→${fmt(ade.creaPost, 0)}` : '无配对'
          })}
          ${tile({ k: '透后尿素', v: ade.bunPost == null ? '—' : fmt(ade.bunPost, 2), unit: ade.bunPost == null ? '' : 'mmol/L', sm: true })}
        </div>
        <div class="mt2 sub">${ade.ktv != null ? adequacyText(ade) + '。' : 'Kt/V 暂时算不出：' + esc(ade.missing.join('、')) + '。' +
        (ade.sessionDate || ade.bunPre == null || ade.bunPost == null ? '' : '在「透析 → 日历」补录那场透析的时间段与脱水量，这里就会自动算出来。')}
        ${ade.sessionDate ? `参数取自 ${esc(mdLabel(ade.sessionDate))} 那场${ade.sessionGap > 0 ? `（化验比那场晚 ${ade.sessionGap} 天）` : ''}：时长 ${ade.hours == null ? '—' : fmt(ade.hours, 1) + ' h'}、
        超滤 ${ade.uf == null ? '—' : fmt(ade.uf, 0) + ' mL'}、体重 ${ade.w == null ? '—' : fmt(ade.w, 1) + ' kg'}。` : ''}</div>
        <div class="mt2 sub">Kt/V 用 Daugirdas 二代公式由「透前/透后尿素氮」估算，参数取同一场透析（同日优先，没有同日的取前 2 天内最近一场）；
        医生给了 Kt/V 就以医生的为准。参考：spKt/V ≥${REF.spKtV}、URR ≥${REF.urr}%，<b>非个人医嘱</b>。</div>
        <div class="mt2 sub">肌酐下降率 = (透前肌酐 − 透后肌酐) ÷ 透前肌酐，口径与 URR 相同，只表示这一批透前后的下降幅度；
        <b>不是肌酐清除率</b>（那需要 24h 尿量/尿肌酐），也没有公认参考线，不判达标。</div>`
        : empty({
            icon: '％', title: '这批没有透前后配对数据',
            desc: '半年一次的血查才有透前/透后配对（同一次透析上机前、下机前各抽一管）。在「录入化验批次」里填「尿素氮（透前）」与「尿素氮（透后）」可算 spKt/V 与 URR；填「肌酐（透前）」与「肌酐（透后）」可算肌酐下降率。'
          })
    })}

    <div class="mt3"></div>

    ${card({
      title: '偏离前 6 项',
      more: `<span class="sub">点指标看趋势</span>`,
      body: top.length ? `<div class="stack-2">${top.map(x => `
        <button type="button" class="lab-top" data-gometric="${esc(x.id)}">
          <span class="lt-name">${esc(x.name)}${x.computed ? '<i class="lt-c">派生</i>' : ''}</span>
          <span class="lt-v ${x.lvl}">${fmtMetric(x.id, x.v)}<span class="unit"> ${esc(x.unit || '')}</span></span>
          <span class="lt-t">${esc(targetText(x.id, ov))}</span>
          ${badge(x.label, x.lvl)}
        </button>`).join('')}</div>`
        : empty({ icon: '✓', title: '本批没有偏离项', desc: '所有有目标的指标都在目标范围内。' })
    })}

    <div class="mt3"></div>

    ${card({
      title: '全部指标',
      more: `<span class="sub">${CATS.length} 类</span>`,
      body: `
        <div class="chips scroll" id="lbCats">
          <button type="button" class="chip" data-lcat="" aria-pressed="${!LUI.cat}">全部</button>
          ${CATS.filter(c => a.items.some(x => x.cat === c)).map(c => `<button type="button" class="chip" data-lcat="${esc(c)}" aria-pressed="${LUI.cat === c}">${esc(c)}</button>`).join('')}
        </div>
        <div class="mt3" id="lbRanges"></div>
      `
    })}
  `;

  const paintRanges = () => {
    const host = $('#lbRanges', root);
    const items = a.items.filter(x => !LUI.cat || x.cat === LUI.cat);
    if (!items.length) { host.innerHTML = '<div class="chart-empty">该分类本批没有数值。</div>'; return; }
    host.innerHTML = items.map(x => {
      const t = x.target || [null, null];
      return `<div class="lab-item" data-litem="${esc(x.id)}">
        ${x.hasTarget && x.geo ? rangeRow({
          name: x.name + (x.computed ? '（派生）' : ''), unit: x.unit, v: x.v, dec: x.dec,
          lo: t[0], hi: t[1], prev: x.prev, geo: x.geo, judge: { lvl: x.lvl, label: x.label, dev: x.dev }
        }) : `<div class="lab-notarget">
          <span class="ln-name">${esc(x.name)}</span>
          <span class="ln-v">${fmtMetric(x.id, x.v)}<span class="unit"> ${esc(x.unit || '')}</span></span>
          <span class="ln-t">${x.delta != null ? (x.delta > 0 ? '↑' : x.delta < 0 ? '↓' : '±') + Math.abs(x.delta) : '无统一目标'}</span>
        </div>`}
        <div class="lab-acts">
          <button type="button" class="btn sm ghost" data-gometric="${esc(x.id)}">趋势</button>
          <button type="button" class="btn sm ghost" data-settarget="${esc(x.id)}">改目标</button>
        </div>
      </div>`;
    }).join('');
    $$('[data-gometric]', host).forEach(b => b.onclick = () => { LUI.metric = b.dataset.gometric; location.hash = '#/labs/trend'; });
    $$('[data-settarget]', host).forEach(b => b.onclick = () => openTargetSheet(root, b.dataset.settarget));
  };
  paintRanges();

  $('#lbPick', root).onchange = e => { LUI.labId = e.target.value; renderLabReport(root); };
  $('#lbAdd', root).onclick = () => openLabSheet(root);
  $('#lbCats', root).onclick = e => {
    const b = e.target.closest('[data-lcat]'); if (!b) return;
    LUI.cat = b.dataset.lcat;
    $$('#lbCats .chip', root).forEach(c => c.setAttribute('aria-pressed', String(c.dataset.lcat === LUI.cat)));
    paintRanges();
  };
  $$('[data-gometric]', root).forEach(b => {
    if (b.closest('#lbRanges')) return;
    b.onclick = () => { LUI.metric = b.dataset.gometric; location.hash = '#/labs/trend'; };
  });
}/* ── 单指标趋势 + 用药标注 ── */
function renderLabTrend(root) {
  const s = store.get();
  const ov = effTargets(s);
  const list = sortedLabs();
  if (!list.length) {
    root.innerHTML = card({ title: '指标趋势', body: empty({ icon: '╱', title: '还没有化验数据', desc: '录入化验后，这里能看单指标跨月走势与用药调整标注。' }) });
    return;
  }
  const mid = metricOf(LUI.metric) ? LUI.metric : 'p';
  const m = metricOf(mid);
  const favs = favList();

  /* 时间范围：近 N 个自然月（不是「今天往前推 N×30 天」）。化验是月度采样，
     按天倒推会把上一年 12 月底那批切掉，看着像漏了数据。 */
  const RANGES = [
    { id: '6', name: '6个月' }, { id: '12', name: '12个月' },
    { id: '24', name: '24个月' }, { id: '0', name: '全部' }
  ];
  const isCustom = LUI.range === 'custom';
  let lo = '', hi = '';
  if (isCustom) {
    lo = LUI.from || ''; hi = LUI.to || '';
    if (lo && hi && lo > hi) { const sw = lo; lo = hi; hi = sw; }
  } else if (Number(LUI.range) > 0) {
    lo = shiftMonth(thisMonth(), -(Number(LUI.range) - 1)) + '-01';
  }
  const inRange = d => (!lo || String(d) >= lo) && (!hi || String(d) <= hi);
  const shown = (lo || hi) ? list.filter(L => inRange(L.date)) : list;
  const rangeText = (lo || hi)
    ? `${lo || list[0].date} ~ ${hi || list[list.length - 1].date}`
    : `${list[0].date} ~ ${list[list.length - 1].date}`;

  const opts = {
    computed: COMPUTED, overrides: ov,
    height: num(s.profile.height), dryWtOf: L => store.dryWtAt(L.date),
    sessions: s.sessions   // spKt/V / URR 要「那场透析」的时长与超滤量
  };
  const allSeries = metricSeries(list, mid, opts);
  const series = (lo || hi) ? metricSeries(shown, mid, opts) : allSeries;
  /* 范围内空 ≠ 全库空：前者要指路「点全部」，后者才是真的没录 */
  const outOfRange = !series.length && allSeries.length > 0;
  const t = targetOf(mid, ov);
  /* 派生指标空态要解释「为什么」，别让人以为是没录血：
     ★ 12-08：按指标分别说 —— 肌酐下降率只要透前/透后肌酐，跟透析记录无关；
       spKt/V 才要那场透析的时长/超滤量/体重。旧文案统一说 URR/日历，会指错路。 */
  const adeHint = ADE_METRIC_IDS.includes(mid) && !allSeries.length ? (() => {
    const pair = mid === 'creadrop' ? ['crea', 'crea_post'] : ['urea', 'urea_post'];
    const label = mid === 'creadrop' ? '肌酐（透前）+ 肌酐（透后）' : '尿素氮（透前）+ 尿素氮（透后）';
    const has = list.filter(L => L.val && num(L.val[pair[0]]) != null && num(L.val[pair[1]]) != null);
    if (!has.length) return `档案里还没有同批「${label}」的化验。`;
    if (mid === 'creadrop') return `有 ${has.length} 批透前/透后肌酐，但还差透后那一管；这是报告上的配对值，不用填趋势参数。`;
    const miss = has.map(L => ((labAdequacy(L, s.sessions, { dryWtOf: d => store.dryWtAt(d.date) }) || {}).missing || [])).flat();
    const days = has.map(L => String(L.date).slice(5)).join('、');
    return `化验里有 ${has.length} 批透前/透后尿素（${esc(days)}），但${esc(miss[0] || '缺透析参数')}。URR 不需要透析参数所以有数值；到「透析 → 日历」补录对应那场透析的时间段和脱水量，spKt/V 会自动算出来。`;
  })() : '';
  // 与该指标关联的用药调整（metricId 匹配）；跟着时间范围走，避免「图上零标注、下面列一堆」
  const rel = (s.medChanges || [])
    .filter(c => c.basisMetric === mid || c.medId && (s.meds.find(x => x.id === c.medId) || {}).metricId === mid)
    .filter(c => !(lo || hi) || !c.date || inRange(c.date));

  root.innerHTML = `
    ${card({
      title: '指标趋势',
      more: `<span class="sub">${series.length} 个点${series.length !== allSeries.length ? ` / 全部 ${allSeries.length}` : ''}</span>`,
      body: `
        <div class="row-between mb2">
          <span class="sub">常用指标</span>
          <button type="button" class="btn sm ghost" id="favManage">管理</button>
        </div>
        <div class="chips scroll" id="favChips">
          ${favs.map(id => {
            const fm = metricOf(id);
            return fm ? `<button type="button" class="chip" data-fav="${esc(id)}" aria-pressed="${id === mid}">${esc(fm.name)}</button>` : '';
          }).join('')}
        </div>
        <div class="mt3 field">
          <label for="lbMetric">全部指标</label>
          <select id="lbMetric">
            ${CATS.map(c => `<optgroup label="${esc(c)}">
              ${METRICS.filter(x => x.cat === c).map(x => `<option value="${esc(x.id)}"${x.id === mid ? ' selected' : ''}>${esc(x.name)}${x.unit ? '（' + esc(x.unit) + '）' : ''}</option>`).join('')}
            </optgroup>`).join('')}
            <optgroup label="派生指标">
              ${COMPUTED.map(x => `<option value="${esc(x.id)}"${x.id === mid ? ' selected' : ''}>${esc(x.name)}${x.unit ? '（' + esc(x.unit) + '）' : ''}</option>`).join('')}
            </optgroup>
          </select>
        </div>
        <div class="mt3 row-between">
          <span class="sub">时间范围</span>
          <button type="button" class="btn sm ghost" id="lbRangeCustom" aria-pressed="${isCustom}">${isCustom ? '取消自定义' : '自定义'}</button>
        </div>
        <div id="lbRange">${segmented(RANGES, isCustom ? '' : String(LUI.range), 'data-lrange')}</div>
        ${isCustom ? `<div class="mt2" id="lbCustomRange">
          <div class="row-between">
            <label class="sub" for="lbFrom">起</label>
            <input id="lbFrom" type="date" value="${esc(LUI.from || '')}" max="${esc(todayKey())}">
          </div>
          <div class="row-between mt1">
            <label class="sub" for="lbTo">止</label>
            <input id="lbTo" type="date" value="${esc(LUI.to || '')}" max="${esc(todayKey())}">
          </div>
        </div>` : ''}
        <div class="mt1 sub" id="lbRangeText">${esc(rangeText)}</div>
        <div class="mt3" id="lbTrendChart"></div>
        <div class="mt3 readout" id="lbTrendRead" aria-live="polite"></div>
        <div class="mt2 sub">目标 ${esc(targetText(mid, ov))}${m.unit ? ' ' + esc(m.unit) : ''}。${m.desc ? esc(m.desc) : '参考线来自公开指南与共识，非个人医嘱。'}</div>
        ${rel.length ? `<div class="mt3 sub">关联用药调整 ${rel.length} 条，见下方标注。</div>` : ''}
      `
    })}
    <div class="mt3"></div>
    ${card({
      title: '逐次数值',
      body: series.length ? `<div class="table-wrap"><table>
        <thead><tr><th>日期</th><th class="n">数值</th><th class="n">较上次</th><th>判定</th></tr></thead>
        <tbody>${series.slice().reverse().map((r, i, arr) => {
          const prev = arr[i + 1];
          const d = prev ? Math.round((r.v - prev.v) * 100) / 100 : null;
          const j = judge(r.v, { lo: t ? t[0] : null, hi: t ? t[1] : null });
          return `<tr><td>${esc(r.date)}</td><td class="n">${fmtMetric(mid, r.v)}</td>
            <td class="n">${d == null ? '—' : (d > 0 ? '+' : '') + d}</td>
            <td>${t ? badge(j.label, j.lvl) : '<span class="sub">无目标</span>'}</td></tr>`;
        }).join('')}</tbody></table></div>`
        : (outOfRange
            ? empty({
                icon: '∅', title: '所选时间段内没有数值',
                desc: `全部时间有 ${allSeries.length} 个点，展开「全部」可看。`,
                actionLabel: '看全部', actionAttr: 'id="lbSeeAll"'
              })
            : empty({ icon: '∅', title: '该指标还没有数值', desc: adeHint || '换一个指标，或录入含该指标的化验批次。' }))
    })}
    ${rel.length ? `<div class="mt3"></div>${card({
      title: '关联用药调整',
      body: `<div class="list">${rel.slice().reverse().map(c => {
        const st = medChangeStatus(c);
        return listRow({
          /* ★ 2026-12-10：listRow 内部已经 esc，这里再 esc 一次会把 & < > " 显示成实体 */
          t: mdLabel(c.date), l1: `${c.from || '—'} → ${c.to || '—'}`,
          l2: c.recheckDue ? `计划复查 ${c.recheckDue}` : '未设复查日',
          badgeHtml: badge(st.state === 'reviewed' ? '已复核' : st.overdue ? '已过期' : '待复查', st.state === 'reviewed' ? 'ok' : st.overdue ? 'bad' : 'warn')
        });
      }).join('')}</div>`
    })}` : ''}
  `;

  $('#lbMetric', root).onchange = e => { LUI.metric = e.target.value; renderLabTrend(root); };
  $('#favChips', root).onclick = e => {
    const b = e.target.closest('[data-fav]'); if (!b) return;
    LUI.metric = b.dataset.fav; renderLabTrend(root);
  };
  $('#favManage', root).onclick = () => openFavSheet(root);
  $('#lbRange', root).onclick = e => {
    const b = e.target.closest('[data-lrange]'); if (!b) return;
    LUI.range = b.dataset.lrange;
    renderLabTrend(root);
  };
  $('#lbRangeCustom', root).onclick = () => {
    LUI.range = isCustom ? '0' : 'custom';
    if (!isCustom) { LUI.from = ''; LUI.to = ''; }
    renderLabTrend(root);
  };
  if (isCustom) {
    const f = $('#lbFrom', root), g = $('#lbTo', root);
    const apply = () => { LUI.from = f.value; LUI.to = g.value; renderLabTrend(root); };
    f.onchange = apply; g.onchange = apply;
  }
  const seeAll = $('#lbSeeAll', root);
  if (seeAll) seeAll.onclick = () => { LUI.range = '0'; renderLabTrend(root); };
  const host = $('#lbTrendChart', root);
  if (series.length) {
    /* 跨年时把年份写进轴标：全部视图跨 6 年，全是「12/04」分不清是哪一年。
       ★ 12-08：改成每个轴标都带年份（mdLabelY → 24/11/20）。
       原来「每年首个点只标 2024、其余标 11/20」会让 10/1 这种被读成数值 10.1，
       也分不清同一张图里两条 M/D 属于哪年。全部带年后 yearMark 机制不再需要。 */
    const pts = series.map(r => ({ t: r.t, label: mdLabelY(r.date), date: r.date, vals: { v: r.v } }));
    const refs = [];
    if (t) {
      if (t[0] != null) refs.push({ v: t[0], label: String(t[0]), cls: 'ok' });
      if (t[1] != null) refs.push({ v: t[1], label: String(t[1]), cls: 'ok' });
    }
    const lw = chartWidth(host, 330);
    host.innerHTML = multiLineChart({
      points: pts, series: [{ key: 'v', name: m.name, cls: 'ktv', dec: m.dec }],
      refs, width: lw, height: Math.round(Math.max(200, Math.min(300, lw / 2.8))), idPrefix: 'lbt', unit: m.unit
    });
    const read = $('#lbTrendRead', root);
    const say = i => {
      const p = pts[i]; if (!p || !read) return;
      const prev = pts[i - 1];
      const d = prev ? Math.round((p.vals.v - prev.vals.v) * 100) / 100 : null;
      read.innerHTML = `<span class="rd-date">${esc(p.date)}</span> <b>${fmtMetric(mid, p.vals.v)}</b>
        <span class="sub">${esc(m.unit || '')}${d != null ? ` · 较上次 ${d > 0 ? '+' : ''}${d}` : ''}</span>`;
      $$('.pt', host).forEach(el => el.classList.toggle('on', el.dataset.i === String(i)));
    };
    $$('.pt', host).forEach(el => {
      const i = +el.dataset.i;
      el.addEventListener('click', () => say(i));
      el.addEventListener('focus', () => say(i));
      el.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); say(i); }
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          const l = $$('.pt', host); const k = l.indexOf(el) + (e.key === 'ArrowRight' ? 1 : -1);
          if (l[k]) l[k].focus();
        }
      });
    });
    say(pts.length - 1);
  } else {
    /* 空态撑到与图表同高：切档时卡片高度不跳（components.js:86 的同一条原则） */
    const ph = Math.round(Math.max(200, Math.min(300, chartWidth(host, 330) / 2.8)));
    host.innerHTML = `<div class="chart-empty" style="min-height:${ph}px;display:flex;align-items:center;justify-content:center">${outOfRange
      ? `所选时间段（${esc(rangeText)}）内没有该指标的记录。`
      : (ADE_METRIC_IDS.includes(mid) ? (adeHint || '该指标还没有数值。') : '该指标还没有数值。')}</div>`;
  }
}

/* ── 月度档案：批次列表 + 明细 + 编辑 ── */
function renderLabArchive(root) {
  const s = store.get();
  const list = sortedLabs().slice().reverse();
  root.innerHTML = `
    ${card({
      title: '月度档案',
      more: `<button type="button" class="btn sm" id="lbAdd2">录入化验批次</button>`,
      body: list.length ? `<div class="list">${list.map(L => {
        const dv = labDerived(L, { height: num(s.profile.height), dryWt: store.dryWtAt(L.date) });
        return listRow({
          t: mdLabel(L.date), l1: `${L.month || L.date.slice(0, 7)} · ${Object.keys(L.val || {}).length} 项`,
          l2: L.note || (L.src && L.src.length ? `来源 ${L.src.length} 份` : ''),
          badgeHtml: dv.ca_p != null ? badge(`钙磷乘积 ${dv.ca_p}`, dv.ca_p > 55 ? 'bad' : 'ok') : '',
          acts: `<button type="button" class="btn sm ghost" data-labopen="${esc(L.id)}">明细</button>
                 <button type="button" class="btn sm ghost" data-labdel="${esc(L.id)}" aria-label="删除">✕</button>`
        });
      }).join('')}</div>`
        : empty({ icon: '▦', title: '还没有化验批次', desc: '每月一次。录入后这里保留全部历史，可随时回看与修正。' })
    })}
    <div class="mt3"></div>
    ${card({
      title: '指标库',
      more: `<span class="sub">${METRICS.length} 项 + ${COMPUTED.length} 派生</span>`,
      body: `<div class="sub">按旧站 40 份化验单实际项目重建，项目代码与原单一致。目标为维持性血透常用控制目标，非个人医嘱。</div>
        <div class="mt3 table-wrap"><table>
          <thead><tr><th>分类</th><th class="n">项数</th><th>示例</th></tr></thead>
          <tbody>${CATS.map(c => {
            const g = METRICS.filter(x => x.cat === c);
            return `<tr><td>${esc(c)}</td><td class="n">${g.length}</td><td>${esc(g.slice(0, 3).map(x => x.name).join('、'))}</td></tr>`;
          }).join('')}</tbody></table></div>`
    })}
  `;
  $('#lbAdd2', root).onclick = () => openLabSheet(root);
  $$('[data-labopen]', root).forEach(b => b.onclick = () => openLabDetail(root, b.dataset.labopen));
  $$('[data-labdel]', root).forEach(b => b.onclick = () => {
    if (!confirm('删除该化验批次？')) return;
    store.removeLab(b.dataset.labdel);
    toast('已删除'); renderLabArchive(root);
  });
}/* ── 用药与调整闭环 ── */
function renderLabMeds(root) {
  const s = store.get();
  const mc = medChangeSummary(s.medChanges);
  const medById = new Map(s.meds.map(m => [m.id, m]));
  root.innerHTML = `
    ${card({
      title: '用药调整',
      more: `<button type="button" class="btn sm" id="mcAdd">记一条调整</button>`,
      body: `
        <div class="tiles c3">
          ${tile({ k: '待复查', v: String(mc.pending.length), lvl: mc.pending.length ? 'warn' : '' })}
          ${tile({ k: '已过期', v: String(mc.overdue.length), lvl: mc.overdue.length ? 'bad' : '' })}
          ${tile({ k: '已复核', v: String(mc.reviewed.length) })}
        </div>
        ${mc.all.length ? `<div class="mt3 list">${mc.all.slice().reverse().map(c => {
          const med = medById.get(c.medId);
          const st = c._st;
          return `<div class="mc-row">
            ${listRow({
              t: mdLabel(c.date),
              l1: `${med ? med.name : c.medId || '未指名'}：${c.from || '—'} → ${c.to || '—'}`,
              l2: [c.basisMetric ? `依据 ${(metricOf(c.basisMetric) || {}).name || c.basisMetric}${c.basisValue != null ? ' ' + c.basisValue : ''}` : '',
                   c.decidedBy ? `决定 ${c.decidedBy}` : '',
                   c.recheckDue ? `复查 ${c.recheckDue}` : ''].filter(Boolean).join(' · '),
              badgeHtml: badge(st.state === 'reviewed' ? '已复核' : st.overdue ? '已过期' : st.due ? '待复查' : '待复查', st.state === 'reviewed' ? 'ok' : st.overdue ? 'bad' : 'warn')
            })}
            <div class="mc-acts">
              ${st.state !== 'reviewed' ? `<button type="button" class="btn sm" data-mcreview="${esc(c.id)}">记复核结果</button>` : ''}
              <button type="button" class="btn sm ghost" data-mcdel="${esc(c.id)}" aria-label="删除">✕</button>
            </div>
          </div>`;
        }).join('')}</div>`
        : empty({ icon: '⚕', title: '还没有调整记录', desc: '化验偏离 → 调整用药 → 记一条事件（药名/从→到/依据指标/决定人/计划复查日）→ 下次化验提示该复查。' })}
      `
    })}
    <div class="mt3"></div>
    ${card({
      title: '用药方案',
      more: `<button type="button" class="btn sm" id="medAdd">新增</button>`,
      body: s.meds.length ? `<div class="list">${s.meds.map(m => listRow({
        l1: m.name, l2: [m.dose, m.freq].filter(Boolean).join(' · '),
        val: m.scope === 'dialysis' ? '透析' : (m.scope === 'other' ? '其他药' : '日常'),
        badgeHtml: m.end ? badge('已停', '') : badge('在用', 'ok'),
        acts: `<span class="med-start">${m.start ? '起 ' + esc(m.start) : '未设开始'}</span>
               <button type="button" class="btn sm ghost" data-mededit="${esc(m.id)}" aria-label="编辑 ${esc(m.name)}">改</button>
               <button type="button" class="btn sm ghost" data-meddel="${esc(m.id)}" aria-label="删除">✕</button>`
      })).join('')}</div>`
        : empty({ icon: '℞', title: '还没有用药方案', desc: '这里的药供「调整记录」和复查提示引用；日常服用的药请到「今日 → 用药」页添加。' })
    })}
  `;
  $('#mcAdd', root).onclick = () => openChangeSheet(root);
  $('#medAdd', root).onclick = () => openMedSheet(root);
  $$('[data-mededit]', root).forEach(b => b.onclick = () => openMedSheet(root, b.dataset.mededit));
  $$('[data-mcreview]', root).forEach(b => b.onclick = () => openReviewSheet(root, b.dataset.mcreview));
  $$('[data-mcdel]', root).forEach(b => b.onclick = () => {
    if (!confirm('删除该调整记录？')) return;
    store.removeMedChange(b.dataset.mcdel); toast('已删除'); renderLabMeds(root);
  });
  $$('[data-meddel]', root).forEach(b => b.onclick = () => {
    if (!confirm('删除该用药方案？')) return;
    store.removeMed(b.dataset.meddel); toast('已删除'); renderLabMeds(root);
  });
}

/* ── 抽屉：通用 ── */
function lbSheet(id, label) {
  let el = document.getElementById(id);
  if (el) return el;
  el = document.createElement('div');
  el.className = 'sheet'; el.id = id;
  el.setAttribute('hidden', '');
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', label);
  document.body.appendChild(el);
  return el;
}
function lbField(id, label, value, ph, mode) {
  return `<div class="field"><label for="${esc(id)}">${esc(label)}</label>
    <div class="ctrl"><input id="${esc(id)}" type="text"${mode ? ` inputmode="${mode}"` : ''} value="${esc(value == null ? '' : value)}" placeholder="${esc(ph || '')}"></div></div>`;
}

/* 录入化验批次：按分类列出全部指标，只填有值的 */
function openLabSheet(root, editId) {
  const s = store.get();
  const lab = editId ? s.labs.find(x => x.id === editId) : null;
  const el = lbSheet('labSheet', '录入化验批次');
  el.innerHTML = `
    <div class="grip" aria-hidden="true"></div>
    <div class="sheet-hd"><h2>${lab ? '修改化验批次' : '录入化验批次'}</h2>
      <button type="button" class="btn sm ghost" id="lbClose">关闭</button></div>
    <div class="stack">
      ${lbField('lb-date', '采样日期', lab ? lab.date : todayKey(), 'YYYY-MM-DD')}
      ${lbField('lb-note', '备注', lab ? lab.note : '', '如 本次含血常规+生化')}
      <div class="hint">只填化验单上有的项目，留空即未测。派生指标自动算，不用填。</div>
      <div class="chips scroll" id="lbSheetCats">
        ${CATS.map((c, i) => `<button type="button" class="chip" data-lscat="${esc(c)}" aria-pressed="${i === 0}">${esc(c)}</button>`).join('')}
      </div>
      <div id="lbSheetFields" class="lb-grid"></div>
      <div class="err-msg" id="lb-err" hidden style="color:var(--bad)"></div>
      <button type="button" class="btn primary big" id="lbSave">保存批次</button>
    </div>`;
  const vals = Object.assign({}, lab ? lab.val : {});
  const paintFields = cat => {
    const host = $('#lbSheetFields', el);
    /* ★ 12-08：派生指标（URR/spKt/V/肌酐下降率）不出现在录入表单 —— 它们由透前后值自动算，
       手填的值根本不会被 labAdequacy 读到，只会让人以为填了有用。 */
    host.innerHTML = METRICS.filter(m => m.cat === cat && !ADE_METRIC_IDS.includes(m.id)).map(m => `
      <div class="lb-f">
        <label for="lf-${esc(m.id)}">${esc(m.name)}<span class="lb-u">${esc(m.unit || '')}</span></label>
        <input id="lf-${esc(m.id)}" data-lf="${esc(m.id)}" type="text" inputmode="decimal"
          value="${vals[m.id] != null ? esc(vals[m.id]) : ''}" placeholder="—">
      </div>`).join('');
    $$('[data-lf]', host).forEach(inp => inp.oninput = () => {
      const v = inp.value.trim();
      if (v === '') delete vals[inp.dataset.lf];
      else vals[inp.dataset.lf] = v;
    });
  };
  paintFields(CATS[0]);
  $('#lbSheetCats', el).onclick = e => {
    const b = e.target.closest('[data-lscat]'); if (!b) return;
    $$('#lbSheetCats .chip', el).forEach(c => c.setAttribute('aria-pressed', String(c === b)));
    paintFields(b.dataset.lscat);
  };
  const err = $('#lb-err', el);
  $('#lbClose', el).onclick = () => closeSheet('labSheet');
  $('#lbSave', el).onclick = () => {
    const date = $('#lb-date', el).value.trim();
    const fail = m => { err.textContent = m; err.removeAttribute('hidden'); };
    if (!isYmd(date)) return fail('采样日期要写成 YYYY-MM-DD 且真实存在（如 2026-02-31 不算）');
    const out = {};
    let bad = '';
    Object.keys(vals).forEach(k => {
      const n = num(vals[k]);
      if (n == null) { bad = `${(metricOf(k) || {}).name || k} 的值不是数字`; return; }
      out[k] = n;
    });
    if (bad) return fail(bad);
    if (!Object.keys(out).length) return fail('至少填一项指标');
    err.setAttribute('hidden', '');
    store.upsertLab({
      id: lab ? lab.id : undefined, date, month: date.slice(0, 7),
      val: out, note: $('#lb-note', el).value.trim(),
      src: lab ? lab.src : [], edited: true
    });
    closeSheet('labSheet'); toast(`已保存 ${date}（${Object.keys(out).length} 项）`);
    /* ★ 2026-12-10：原来固定 render(root,'archive') —— 抽屉可能是在「本月报告」里打开的，
       保存完页面却跳成了月度档案，URL 还停在报告页。按当前分段重绘。 */
    render(root, currentRoute().seg);
  };
  openSheet('labSheet');
}

/* 批次明细 */
function openLabDetail(root, id) {
  const s = store.get();
  const ov = effTargets(s);
  const lab = s.labs.find(x => x.id === id);
  if (!lab) return;
  const list = sortedLabs();
  const i = list.findIndex(x => x.id === id);
  const prev = i > 0 ? list[i - 1] : null;
  const a = assessLab(lab, prev, { metrics: METRICS, computed: COMPUTED, overrides: ov, height: num(s.profile.height), dryWt: store.dryWtAt(lab.date) });
  const el = lbSheet('labDetail', '化验明细');
  el.innerHTML = `
    <div class="grip" aria-hidden="true"></div>
    <div class="sheet-hd"><h2>${esc(lab.date)} 明细</h2>
      <button type="button" class="btn sm ghost" id="ldClose">关闭</button></div>
    <div class="sub">${a.items.length} 项 · 偏离 ${a.badN} · 临界 ${a.warnN} · 在目标内 ${a.okN}</div>
    <div class="mt3 table-wrap"><table>
      <thead><tr><th>指标</th><th class="n">数值</th><th>目标</th><th>判定</th></tr></thead>
      <tbody>${a.items.map(x => `<tr>
        <td>${esc(x.name)}${x.computed ? '（派生）' : ''}</td>
        <td class="n">${fmtMetric(x.id, x.v)}</td>
        <td>${esc(targetText(x.id, ov))}</td>
        <td>${x.hasTarget ? badge(x.label, x.lvl) : '<span class="sub">—</span>'}</td></tr>`).join('')}
      </tbody></table></div>
    <div class="mt3 row wrap">
      <button type="button" class="btn sm" id="ldEdit">修改本批</button>
      <button type="button" class="btn sm ghost" id="ldReport">看报告</button>
    </div>`;
  $('#ldClose', el).onclick = () => closeSheet('labDetail');
  $('#ldEdit', el).onclick = () => { closeSheet('labDetail'); openLabSheet(root, id); };
  $('#ldReport', el).onclick = () => { closeSheet('labDetail'); LUI.labId = id; location.hash = '#/labs/report'; };
  openSheet('labDetail');
}

/* 覆盖个人目标 */
function openTargetSheet(root, id) {
  const s = store.get();
  const m = metricOf(id);
  const cur = targetOf(id, effTargets(s));
  const el = lbSheet('targetSheet', '设置个人目标');
  el.innerHTML = `
    <div class="grip" aria-hidden="true"></div>
    <div class="sheet-hd"><h2>${esc(m ? m.name : id)} 目标</h2>
      <button type="button" class="btn sm ghost" id="tgClose">关闭</button></div>
    <div class="sub">指标库默认 ${esc(targetText(id, {}))} ${esc(m ? m.unit : '')}。医生给了不同目标时在这里覆盖。</div>
    ${id === 'sbp' || id === 'dbp' ? '<div class="mt1 sub">血压项目前与血压页同一套目标（医嘱 → 年龄档 → 默认 140/90）；在这里保存后，以你的覆盖为准。</div>' : ''}
    <div class="mt3 row wrap">
      ${lbField('tg-lo', '下限', cur && cur[0] != null ? cur[0] : '', '留空＝无下限', 'decimal')}
      ${lbField('tg-hi', '上限', cur && cur[1] != null ? cur[1] : '', '留空＝无上限', 'decimal')}
    </div>
    <div class="err-msg" id="tg-err" hidden style="color:var(--bad)"></div>
    <div class="mt3 row wrap">
      <button type="button" class="btn primary" id="tgSave">保存</button>
      <button type="button" class="btn ghost" id="tgReset">恢复默认</button>
    </div>`;
  const err = $('#tg-err', el);
  $('#tgClose', el).onclick = () => closeSheet('targetSheet');
  $('#tgReset', el).onclick = () => { store.setTarget(id, null); closeSheet('targetSheet'); toast('已恢复默认目标'); render(root, 'report'); };
  $('#tgSave', el).onclick = () => {
    const lo = $('#tg-lo', el).value.trim(), hi = $('#tg-hi', el).value.trim();
    const a = lo === '' ? null : num(lo), b = hi === '' ? null : num(hi);
    if (lo !== '' && a == null) { err.textContent = '下限不是数字'; err.removeAttribute('hidden'); return; }
    if (hi !== '' && b == null) { err.textContent = '上限不是数字'; err.removeAttribute('hidden'); return; }
    if (a != null && b != null && a > b) { err.textContent = '下限不能大于上限'; err.removeAttribute('hidden'); return; }
    if (a == null && b == null) { err.textContent = '至少填一个边界'; err.removeAttribute('hidden'); return; }
    store.setTarget(id, [a, b]);
    closeSheet('targetSheet'); toast('目标已覆盖'); render(root, 'report');
  };
  openSheet('targetSheet');
}/* 记一条用药调整 */
function openChangeSheet(root) {
  const s = store.get();
  const el = lbSheet('mcSheet', '记录用药调整');
  const lastLab = sortedLabs().slice(-1)[0];
  el.innerHTML = `
    <div class="grip" aria-hidden="true"></div>
    <div class="sheet-hd"><h2>用药调整</h2>
      <button type="button" class="btn sm ghost" id="mcClose">关闭</button></div>
    <div class="stack">
      <div class="field"><label for="mc-med">药品</label>
        <select id="mc-med">
          <option value="">未指名</option>
          ${s.meds.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}
        </select></div>
      ${lbField('mc-date', '调整日期', todayKey(), 'YYYY-MM-DD')}
      <div class="row wrap">
        ${lbField('mc-from', '从', '', '如 25mg 每日1次')}
        ${lbField('mc-to', '到', '', '如 25mg 每日2次')}
      </div>
      <div class="field"><label for="mc-basis">依据指标</label>
        <select id="mc-basis">
          <option value="">无</option>
          ${METRICS.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}
          ${COMPUTED.map(m => `<option value="${esc(m.id)}">${esc(m.name)}（派生）</option>`).join('')}
        </select></div>
      ${lbField('mc-basisv', '依据数值', lastLab ? '' : '', '可空', 'decimal')}
      ${lbField('mc-by', '决定人', '', '如 主治医生')}
      ${lbField('mc-due', '计划复查日', '', 'YYYY-MM-DD，可空')}
      <div class="err-msg" id="mc-err" hidden style="color:var(--bad)"></div>
      <button type="button" class="btn primary big" id="mcSave">保存</button>
      <div class="hint">本站只记录调整事实，不给用药建议。加减药一律由肾内科医生决定。</div>
    </div>`;
  const err = $('#mc-err', el);
  $('#mcClose', el).onclick = () => closeSheet('mcSheet');
  $('#mcSave', el).onclick = () => {
    const date = $('#mc-date', el).value.trim();
    const due = $('#mc-due', el).value.trim();
    const fail = m => { err.textContent = m; err.removeAttribute('hidden'); };
    if (!isYmd(date)) return fail('调整日期要写成 YYYY-MM-DD 且真实存在');
    if (due && !isYmd(due)) return fail('复查日要写成 YYYY-MM-DD 且真实存在');
    if (due && due < date) return fail('复查日不能早于调整日期');
    const from = $('#mc-from', el).value.trim(), to = $('#mc-to', el).value.trim();
    if (!from && !to) return fail('至少填「从」或「到」之一');
    err.setAttribute('hidden', '');
    store.addMedChange({
      date, medId: $('#mc-med', el).value || '', from, to,
      basisMetric: $('#mc-basis', el).value || '',
      basisValue: $('#mc-basisv', el).value.trim() === '' ? null : num($('#mc-basisv', el).value),
      decidedBy: $('#mc-by', el).value.trim(), recheckDue: due, verdict: 'pending'
    });
    closeSheet('mcSheet'); toast('已记录调整'); renderLabMeds(root);
  };
  openSheet('mcSheet');
}

/* 记复核结果 */
function openReviewSheet(root, id) {
  const s = store.get();
  const c = s.medChanges.find(x => x.id === id);
  if (!c) return;
  const el = lbSheet('rvSheet', '记录复核结果');
  el.innerHTML = `
    <div class="grip" aria-hidden="true"></div>
    <div class="sheet-hd"><h2>复核结果</h2>
      <button type="button" class="btn sm ghost" id="rvClose">关闭</button></div>
    <div class="sub">${esc(c.from || '—')} → ${esc(c.to || '—')}${c.recheckDue ? ` · 计划复查 ${esc(c.recheckDue)}` : ''}</div>
    <div class="mt3 field"><label>结论</label>
      <div class="chips" id="rvVerdict">
        ${[['effective', '有效'], ['partial', '部分有效'], ['ineffective', '无效'], ['stopped', '已停药']].map(([k, n]) =>
          `<button type="button" class="chip" data-rv="${k}" aria-pressed="${c.verdict === k}">${n}</button>`).join('')}
      </div></div>
    ${lbField('rv-result', '复查所见', c.result || '', '如 PTH 从 388 降到 260')}
    <div class="err-msg" id="rv-err" hidden style="color:var(--bad)"></div>
    <button type="button" class="btn primary big mt3" id="rvSave">保存复核</button>`;
  let verdict = c.verdict && c.verdict !== 'pending' ? c.verdict : '';
  $('#rvVerdict', el).onclick = e => {
    const b = e.target.closest('[data-rv]'); if (!b) return;
    verdict = b.dataset.rv;
    $$('#rvVerdict .chip', el).forEach(x => x.setAttribute('aria-pressed', String(x.dataset.rv === verdict)));
  };
  const err = $('#rv-err', el);
  $('#rvClose', el).onclick = () => closeSheet('rvSheet');
  $('#rvSave', el).onclick = () => {
    if (!verdict) { err.textContent = '请选一个结论'; err.removeAttribute('hidden'); return; }
    store.updateMedChange(id, { verdict, result: $('#rv-result', el).value.trim(), reviewedAt: todayKey() });
    closeSheet('rvSheet'); toast('已记录复核'); renderLabMeds(root);
  };
  openSheet('rvSheet');
}

/* 新增/编辑用药方案（每个药都有开始日期，可改） */
function openMedSheet(root, editId) {
  const med = editId ? store.get().meds.find(x => x.id === editId) : null;
  const el = lbSheet('medSheet', med ? '编辑用药方案' : '新增用药方案');
  el.innerHTML = `
    <div class="grip" aria-hidden="true"></div>
    <div class="sheet-hd"><h2>${med ? '编辑用药' : '用药方案'}</h2>
      <button type="button" class="btn sm ghost" id="mdClose">关闭</button></div>
    <div class="stack">
      ${lbField('md-name', '药名', med ? med.name : '', '如 碳酸镧咀嚼片')}
      ${lbField('md-dose', '剂量', med ? med.dose : '', '如 500mg/粒，日总量 3g')}
      ${lbField('md-freq', '频次', med ? med.freq : '', '如 随餐嚼服 / 每次透析时注射')}
      <div class="field"><label>范围</label>
        <div class="chips" id="mdScope">
          <button type="button" class="chip" data-ms="daily" aria-pressed="${!med || (med.scope !== 'dialysis' && med.scope !== 'other')}">日常</button>
          <button type="button" class="chip" data-ms="dialysis" aria-pressed="${med && med.scope === 'dialysis'}">透析中</button>
          <button type="button" class="chip" data-ms="other" aria-pressed="${med && med.scope === 'other'}">其他药</button>
        </div></div>
      ${lbField('md-start', '开始日期', med ? (med.start || '') : todayKey(), 'YYYY-MM-DD')}
      ${med ? lbField('md-end', '停药日期（可空）', med.end || '', '留空＝在用') : ''}
      <div class="err-msg" id="md-err" hidden style="color:var(--bad)"></div>
      <button type="button" class="btn primary big" id="mdSave">保存</button>
      <div class="hint">「其他药」＝不绑血压也不绑透析的日常药，在「今日 → 用药」页按次记录。</div>
    </div>`;
  let scope = med ? (med.scope || 'daily') : 'daily';
  $('#mdScope', el).onclick = e => {
    const b = e.target.closest('[data-ms]'); if (!b) return;
    scope = b.dataset.ms;
    $$('#mdScope .chip', el).forEach(x => x.setAttribute('aria-pressed', String(x.dataset.ms === scope)));
  };
  const err = $('#md-err', el);
  $('#mdClose', el).onclick = () => closeSheet('medSheet');
  $('#mdSave', el).onclick = () => {
    const name = $('#md-name', el).value.trim();
    const start = $('#md-start', el).value.trim();
    const fail = m => { err.textContent = m; err.removeAttribute('hidden'); };
    if (!name) return fail('请填药名');
    if (start && !isYmd(start)) return fail('开始日期要写成 YYYY-MM-DD 且真实存在');
    const endEl = $('#md-end', el);
    const end = endEl ? endEl.value.trim() : (med ? med.end : '');
    if (end && !isYmd(end)) return fail('停药日期要写成 YYYY-MM-DD 且真实存在');
    if (start && end && end < start) return fail('停药日期不能早于开始日期');
    err.setAttribute('hidden', '');
    store.upsertMed({
      id: med ? med.id : undefined,
      name, dose: $('#md-dose', el).value.trim(), freq: $('#md-freq', el).value.trim(),
      scope, start, end, metricId: med ? med.metricId : '', note: med ? med.note : ''
    });
    closeSheet('medSheet'); toast(med ? '已更新用药' : '已新增用药'); renderLabMeds(root);
  };
  openSheet('medSheet');
}