/* ============================================================
   健康档案 · 血压板块
   今日（录入台，单条 ≤8 秒）/ 趋势（P1）/ 报告（P1）
   ★ 日期一律走 calc.dayKey（本地日），不用 toISOString 的 UTC 日
   ★ 所有统计走 calc，视图内不另写公式
   ============================================================ */
import { store, cloud } from '../store.js';
import { BP_CTX, LIMITS, num, validateBp } from '../schema.js';
import {
  gradeBp, fmt, dayKey, todayKey, addDays, mdLabel, mdLabelY, ts,
  bpTarget, bpOk, bpStats, bpWindow, bpDaily, bpWeekly, bpByCtx,
  bpPrePostPairs, prePostSummary, bpMedSplit, dialysisMarks, GRADE_ORDER,
  clockCtx, windowOf, ctxAt, phaseOf, clockOf
} from '../calc.js';
import { $, $$, esc, toast, card, tile, empty, segmented, badge, listRow, field, openSheet, closeSheet, ICON_BACK } from '../ui/components.js';
import { bpReviewOf, bpReviewFacts } from '../bpReview.js';
import { aiReportCheck } from '../aiReportCheck.js';
import { bpLineChart, okRateBars, pairBars, chartWidth } from '../ui/chart.js';
import { onboardBar, bindOnboard } from './onboard.js';
import { isDemo, clearDemo } from '../demoData.js';

let pad = { slot: 'sys', sys: '', dia: '', hr: '' };
/* 6 秒撤销窗口内连删的累积栈：toast 只有一个，撤销要能恢复全部（见 data-del/data-meddel） */
let pendingUndo = [];
/* 降压药快捷录入：示例药名 + 默认剂量。
   ★ 开源版把原来的个人用药换成了通用示例。这些只是按钮候选，不是"应该吃的药"；
     自己录过的药名会自动出现在列表里（见 medCustomList），所以第一次手输一次即可。 */
const MED_NAMES = ['氨氯地平', '缬沙坦', '硝苯地平'];
const MED_DOSE_DEFAULT = {
  '氨氯地平': { num: '5', unit: 'mg', presets: ['5', '10'] },
  '缬沙坦': { num: '80', unit: 'mg', presets: ['80', '160'] },
  '硝苯地平': { num: '', unit: '粒', presets: [] }
};
let medSel = [];            // 选中药名
let medDose = {};           // 药名 → {num, unit}
let medOther = '';          // 其他药自定义名
/* bindPad 里赋值：药名/剂量一变，保存按钮文案和预览提示要跟着变（只记药 / 记血压） */
let repaintPadHints = () => {};
/* 趋势/报告的视图状态（切换分段后保留，符合"回来还是刚才那个视角"）
   ★ 趋势默认「近7天」：这是每天开进来最常看的窗口。 */
let trendUI = { range: 7, agg: 'raw', cmp: false, focus: false };
/* ★ reviewDay 记「用户手动翻到哪天」（空串 = 默认昨天）。
   放这里而不是组件内部：切区间会整页重绘，状态得活在组件外面。 */
let reportUI = { range: 30, reviewDay: '', reviewOpen: false };

const GRADE_NAME = { ok: '正常', hn: '正常高值', g1: '1级', g2: '2级', g3: '3级', low: '偏低' };
const GRADE_LVL = { ok: 'ok', hn: 'warn', g1: 'bad', g2: 'bad', g3: 'bad', low: 'warn' };

/** 保存提示里统一的同步状态后缀（记血压 / 只记用药 共用，避免两处文案走样） */function syncHint() {
  const cs = store.cloudStatus();
  /* 本机模式别说"设口令后自动上云"——开源版没有后端，让人去找口令等于指错路 */
  return cs.local ? ' · 已存本机'
    : cs.status === 'offline' ? ' · 离线，联网后自动补传'
    : ' · 自动同步云端';
}

/** 场景自动判定（不再提供按钮，仅保存时自动带上）。
 *  ★ 2026-12-05：先看**当天场次的真实时间窗**——
 *    窗口内 = 透中、开始前 2 小时内 = 透前、结束后 3 小时内 = 透后。
 *    这样 11:58 下机后测的那条不会再被"上午班 9–13 点"误判成透中。
 *    当天没有窗口（没点开始/老数据）才退回时钟＋排班口径。 */
function guessCtx(at = new Date()) {
  const prof = store.get().profile;
  const ses = store.sessionOn(dayKey(at));
  const w = ses ? windowOf(ses) : null;
  if (w) return ctxAt(at, [w], prof);
  return clockCtx(at, prof);
}

function ctxName(id) { return (BP_CTX.find(c => c.id === id) || {}).name || ''; }

export function render(root, seg) {
  if (seg === 'report') return renderReport(root);
  return renderToday(root);
}

/* ── 今日（默认首页）：录入 → 降压药 → 趋势图 → 血压记录 ── */
/** 示例数据提示条。
 *  ★ 为什么必须显眼：示例数据和真实记录长得一模一样。用户在示例上录了一条真血压，
 *    没有这条提示就再也分不清哪条是真的 —— 数据混了比没有更糟。 */
function demoBar() {
  if (!isDemo()) return '';
  return `<div class="onboard demo" id="demoBar">
    <div class="onboard-tx"><b>示例数据</b> · 不是你的记录</div>
    <button type="button" class="btn sm ghost" id="demoClear">清除</button>
  </div>`;
}

function renderToday(root) {
  const s = store.get();
  const today = todayKey();
  const all = store.allBp();
  const todays = all.filter(b => dayKey(b.at) === today);
  /* 今日流水账：血压与服药按时间混排。
     ★ 2026-12-05：原来服药挤成一行「另记服药：08:06 氨氯地平5mg、…」，
     既看不出是哪次血压之后吃的，也改不了、删不了。现在跟血压一样一条一行。 */
  const medList = ((s.events || [])
    .filter(e => e.type === 'medTaken' && e.at && dayKey(e.at) === today))
    .sort((a, b) => new Date(b.at) - new Date(a.at));
  const medToday = medList.length;
  const feed = [
    ...todays.map(b => ({ kind: 'bp', at: b.at, rec: b })),
    ...medList.map(e => ({ kind: 'med', at: e.at, rec: e }))
  ].sort((a, b) => {
    const ta = new Date(a.at).getTime(), tb = new Date(b.at).getTime();
    /* 同一分钟内：先量后吃，服药行排在血压行前面（列表是倒序）。
       编辑服药时间会把秒归零，若不这样处理，行会莫名其妙跳到血压行下面。 */
    if (Math.floor(ta / 60000) === Math.floor(tb / 60000) && a.kind !== b.kind) {
      return a.kind === 'med' ? -1 : 1;
    }
    return tb - ta;
  });
  /* 服药行往前找最近一次血压（12h 内），用来直接回答"这是哪次之后吃的" */
  const bpAsc = todays.slice().sort((a, b) => new Date(a.at) - new Date(b.at));
  const prevBpOf = iso => {
    const t = new Date(iso).getTime();
    let hit = null;
    bpAsc.forEach(b => {
      const bt = new Date(b.at).getTime();
      /* 同一分钟也算"之前"（先量后吃；服药时间的秒数常被编辑抽屉归零） */
      if (isFinite(bt) && isFinite(t) &&
          Math.floor(bt / 60000) <= Math.floor(t / 60000) && t - bt <= 12 * 3600e3) hit = b;
    });
    return hit;
  };
  const gapTxt = ms => {
    const m = Math.round(ms / 60000);
    if (m <= 0) return '同一分钟';
    return m < 60 ? `${m} 分钟` : `${(m / 60).toFixed(m % 60 ? 1 : 0)} 小时`;
  };
  const last = todays[todays.length - 1] || null;
  const dow = new Date().getDay();
  const isDia = (s.profile.schedule || []).includes(dow);
  /* 今天的场次：用来在摘要行写"透析中"而不是写死的"透析日" */
  const todaysSes = store.sessionOn(today);
  const hdPhase = todaysSes ? phaseOf(todaysSes) : 'idle';

  root.innerHTML = `
    ${demoBar()}
    ${onboardBar()}
    ${card({
      cls: 'hd-card',
      title: '血压',
      /* ★ 2026-12-05：标题行右侧原来是「时钟 + ⟳ 刷新按钮」，但保存用的是
         保存瞬间的真实时间（store.addBp 内部 new Date()），那个时钟只是预览、
         ⟳ 是上一个已修 bug 的遗留 —— 纯装饰，还让人以为时间可以手动改。
         换成「最近一次读数」：零额外高度，但打开首页就能一眼看到结论。 */
      more: last
        ? `<span class="lastbp">最近 <b>${esc(last.sys)}/${esc(last.dia)}</b>${badge(gradeBp(last.sys, last.dia).name, gradeBp(last.sys, last.dia).lvl)}</span>`
        : `<span class="sub">今天还没测</span>`,
      body: `
        <div class="slots" role="tablist" aria-label="录入项">
          ${['sys', 'dia', 'hr'].map(k => {
            const names = { sys: '高压', dia: '低压', hr: '心率' };
            const units = { sys: 'mmHg', dia: 'mmHg', hr: '次/分' };
            const v = pad[k];
            return `<div class="slot" role="tab" data-slot="${k}" tabindex="0"
              aria-selected="${pad.slot === k}">
              <div class="k">${names[k]}</div>
              <div class="v${v ? '' : ' ph'}">${v || '—'}</div>
              <div class="u">${units[k]}</div>
            </div>`;
          }).join('')}
        </div>
        <div class="mt2 numpad compact" id="numpad">
          ${[1,2,3,4,5,6,7,8,9].map(n => `<button type="button" data-key="${n}">${n}</button>`).join('')}
          <button type="button" class="fn" data-key="clear">清空</button>
          <button type="button" data-key="0">0</button>
          <button type="button" class="fn" data-key="back" aria-label="退格">${ICON_BACK}</button>
        </div>
        <div class="mt2 padline" id="padPreview"></div>
        <div class="mt2">
          <div class="chips hdmeds" id="medChips"></div>
          <div id="medDoseArea"></div>
        </div>
        <button type="button" class="btn primary big mt2" id="saveBp">保 存</button>
        <div class="mt2 sub" id="todayBrief"></div>`
    })}

    <div class="mt3"></div>
    <div id="todayTrend"></div>
    <div class="mt3"></div>

    ${card({
      title: '今日记录',
      body: feed.length
        ? `<div class="list">${feed.map(x => {
            /* 服药行：一条一行，能改能删；l2 直接写明"哪次血压之后多久吃的" */
            if (x.kind === 'med') {
              const e = x.rec;
              /* 不绑血压的日常药（碳酸氢钠之类）只写「日常用药」，
                 不再写「未关联血压」——它不是漏关联，本来就不该关联。 */
              const isOther = e.kind === 'daily' || (store.get().meds || []).some(m => m && m.scope === 'other' && m.name === e.title);
              const pb = isOther ? null : prevBpOf(e.at);
              const after = isOther ? '日常用药'
                : (pb ? `${pb.sys}/${pb.dia} 之后 · ${gapTxt(new Date(e.at) - new Date(pb.at))}` : '未关联血压');
              return listRow({
                t: clockOf(e.at),
                l1: `服药 ${e.title}${e.note ? ' ' + e.note : ''}`,
                l2: after,
                badgeHtml: badge('药', 'none'),
                acts: `<button type="button" class="btn sm ghost" data-mededit="${esc(e.id)}" aria-label="编辑这条服药">改</button>
                   <button type="button" class="btn sm ghost" data-meddel="${esc(e.id)}" aria-label="删除这条服药">✕</button>`
              });
            }
            const b = x.rec;
            const g = gradeBp(b.sys, b.dia);
            const meds = b._proj ? [] : store.medsAt(b.at);
            const medTxt = meds.length ? meds.map(m => m.title + (m.note ? ' ' + m.note : '')).join('、') : '';
            /* 投影记录（来自透析场次）只读：给跳转按钮，不给编辑/删除 */
            const acts = b._proj
              ? `<button type="button" class="btn sm ghost" data-proj="${esc(b._sessionId)}" aria-label="到透析记录里改">透析</button>`
              : `<button type="button" class="btn sm ghost" data-edit="${esc(b.id)}" aria-label="编辑这条">改</button>
                 <button type="button" class="btn sm ghost" data-del="${esc(b.id)}" aria-label="删除这条">✕</button>`;
            /* ★ 2026-12-05：透析类场景（透前/透中/透后）不再写成文字。
               它们原来全靠时钟猜，"透中"几乎必错（上午班 9–13 点全覆盖），
               而录入界面又没有纠正入口 —— 写着反而是误导。
               现在：落在真实透析窗口内的那条，**整行淡蓝底**，一看就知道在机器上；
               其它的不带透析字样，日常时段（晨起/睡前/不适）照旧显示。 */
            const win = b._win || null;
            const dctx = b.ctx || '';
            const isHd = dctx === 'preHD' || dctx === 'intraHD' || dctx === 'postHD';
            const ctx = isHd ? '' : (dctx ? ctxName(dctx) : '');
            const l2 = b._proj
              ? ['来自透析记录', win ? '透析期间' : ''].filter(Boolean).join(' · ')
              : [ctx, medTxt ? '服药：' + medTxt : (b.medTaken === true ? '已服药' : '')].filter(Boolean).join(' · ');
            /* 时间窗的完整区间放进 title / aria：颜色之外留一个可读的事实来源 */
            const winTxt = win && win.start
              ? `透析期间 ${clockOf(new Date(win.start).toISOString())}–${clockOf(new Date(win.end).toISOString())}`
              : '透析期间';
            return listRow({
              t: clockOf(b.at),
              l1: `${b.sys}/${b.dia}${b.hr != null ? `\u3000心率 ${b.hr}` : ''}`,
              l2,
              badgeHtml: badge(g.name, g.lvl) + (b.src === 'ai' ? ' ' + badge('AI 记的', 'none') : ''),
              acts,
              cls: win ? 'in-hd' : '',
              attrs: win ? `title="${esc(winTxt)}" aria-label="${esc(winTxt)} ${esc(`${b.sys}/${b.dia}`)}"` : ''
            });
          }).join('')}</div>`
        : empty({ icon: '＋', title: '今天还没有记录', desc: '用上面的键盘输入高压，会自动跳到低压和心率。' })
    })}
  `;

  bindPad(root);
  bindMeds(root);
  /* 首次使用引导条（三步全完成或点过 × 就不渲染，绑定也跟着跳过）。
     保存靶值后要重绘本页 —— 目标线变了，下面趋势图的分档也得跟着变。 */
  bindOnboard(root, () => render(root, 'today'));
  /* 示例数据提示条上的「清除」：首页就能摘掉，不用跑到设置里 */
  const dclr = $('#demoClear', root);
  if (dclr) dclr.onclick = () => {
    if (!confirm('清除示例数据？清空后是空档案，从零开始记你自己的。')) return;
    clearDemo();
    render(root, 'today');
  };
  /* 首屏摘要行：透析状态 / 今天几次（最近读数已移到卡片标题行，不重复） */
  const brief = $('#todayBrief', root);
  if (brief) {
    const phaseTxt = hdPhase === 'running'
      ? `透析中 · ${clockOf(todaysSes.startAt)} 开始`
      : (todaysSes && todaysSes.endAt
          ? `已下机 ${clockOf(todaysSes.endAt)}`
          : (isDia ? '透析日' : '非透析日'));
    brief.innerHTML = `${phaseTxt} · 今天已测 <b>${todays.length}</b> 次` +
      (medToday ? ` · 已服药 <b>${medToday}</b> 次` : '');
  }
  /* ★ 2026-12-05：删掉了时钟刷新与「回前台刷新显示时间」两段。
     时钟本身已从标题行移除，这两段随之无用；其中 visibilitychange 那段每次
     renderToday 都 addEventListener 且从不移除，还会一直攒回调。 */
  /* 趋势并入今日页：完整趋势控件（范围/聚合/聚焦/透后对比） */
  renderTrendInto($('#todayTrend', root), root);
}

/* ── 降压药录入（老版逻辑： chips 多选 + 每药剂量/单位 + 其他药自定义） ── */
function medCustomList() {
  /* 自定义药名存档案 prefs（随云同步）；老数据服药事件里出现过的药名也自动进候选。
     ★ 排除「今日 → 用药」里的日常药（scope=other）——
       它们不绑血压，记多了会跑回降压药 chips 里，等于没解绑。 */
  const otherNames = (store.get().meds || [])
    .filter(m => m && m.scope === 'other' && m.name).map(m => m.name);
  const fromEvents = [];
  (store.get().events || []).forEach(e => {
    if (e.type === 'medTaken' && e.title && e.kind !== 'daily' && !MED_NAMES.includes(e.title)
        && !otherNames.includes(e.title) && !fromEvents.includes(e.title)) fromEvents.push(e.title);
  });
  const saved = (store.getPrefs().customMeds || []).filter(n => !otherNames.includes(n));
  return fromEvents.concat(saved.filter(n => !fromEvents.includes(n))).slice(0, 10);
}
function medCustomAdd(n) {
  if (!n || MED_NAMES.includes(n)) return;
  const a = (store.getPrefs().customMeds || []).slice();
  if (a.includes(n)) return;
  a.unshift(n);
  store.setPrefs({ customMeds: a.slice(0, 8) });
}
function medDoseInit(n) {
  const d = MED_DOSE_DEFAULT[n];
  return d ? { num: d.num, unit: d.unit } : { num: '', unit: '粒' };
}
function paintMedChips(root) {
  const box = $('#medChips', root);
  if (!box) return;
  const names = MED_NAMES.concat(medCustomList().filter(n => !MED_NAMES.includes(n)));
  box.innerHTML = names.map(n =>
    `<button type="button" class="chip" data-med="${esc(n)}" aria-pressed="${medSel.includes(n)}">${esc(n)}</button>`).join('') +
    `<button type="button" class="chip" id="medOtherBtn" aria-pressed="${medOther ? 'true' : 'false'}">其他药…</button>`;
  $$('#medChips [data-med]', root).forEach(b => b.onclick = () => {
    const n = b.dataset.med;
    const i = medSel.indexOf(n);
    if (i >= 0) { medSel.splice(i, 1); delete medDose[n]; }
    else { medSel.push(n); medDose[n] = medDoseInit(n); }
    paintMedChips(root); paintDoseArea(root); repaintPadHints();
  });
  const ob = $('#medOtherBtn', root);
  if (ob) ob.onclick = () => {
    const n = prompt('其他药名（会记住，下次直接点）');
    if (!n || !n.trim()) return;
    const name = Array.from(n.trim()).slice(0, 20).join('');
    medCustomAdd(name);
    if (!medSel.includes(name)) { medSel.push(name); medDose[name] = medDoseInit(name); }
    medOther = name;
    paintMedChips(root); paintDoseArea(root); repaintPadHints();
  };
}
function paintDoseArea(root) {
  const area = $('#medDoseArea', root);
  if (!area) return;
  /* ★ 2026-12-05：提示语压成一行。原来两行长文本占了首屏黄金位置，
     而「每种药在这里填剂量和单位」在选中后自然就看得到。 */
  if (!medSel.length) { area.innerHTML = '<div class="hint">点药名可多选（不选＝这条血压未标注服药）</div>'; return; }
  area.innerHTML = medSel.map((n, i) => {
    const d = medDose[n] || medDoseInit(n);
    const def = MED_DOSE_DEFAULT[n];
    const dlId = 'doseOpts' + i;
    const dl = def && def.presets && def.presets.length
      ? `<datalist id="${dlId}">${def.presets.map(p => `<option value="${esc(String(p))}"></option>`).join('')}</datalist>` : '';
    const units = ['粒', 'mg'];
    if (d.unit && !units.includes(d.unit)) units.unshift(d.unit);
    return `<div class="doserow" data-dn="${esc(n)}">
      <span class="dn">${esc(n)}</span>
      <input class="dnum" type="text" inputmode="decimal" list="${dlId}" placeholder="剂量" value="${esc(d.num)}" aria-label="${esc(n)} 剂量">${dl}
      <select class="dunit" aria-label="${esc(n)} 单位">${units.map(u => `<option${u === d.unit ? ' selected' : ''}>${esc(u)}</option>`).join('')}</select>
      <button type="button" class="drm" data-drm="${esc(n)}" aria-label="移除 ${esc(n)}">✕</button>
    </div>`;
  }).join('');
  $$('.doserow', area).forEach(row => {
    const n = row.dataset.dn;
    $('.dnum', row).oninput = e => { medDose[n] = Object.assign({}, medDose[n] || medDoseInit(n), { num: e.target.value.trim() }); };
    $('.dunit', row).onchange = e => { medDose[n] = Object.assign({}, medDose[n] || medDoseInit(n), { unit: e.target.value }); };
    $('[data-drm]', row).onclick = () => {
      medSel = medSel.filter(x => x !== n); delete medDose[n];
      paintMedChips(root); paintDoseArea(root); repaintPadHints();
    };
  });
}
function bindMeds(root) { paintMedChips(root); paintDoseArea(root); repaintPadHints(); }

function bindPad(root) {
  const preview = $('#padPreview', root);
  const saveBtn = $('#saveBp', root);
  /* ★ 2026-12-05：血压三格全空 + 选了药 = 只记服药，不生成血压记录。
     真实用法是「先存血压，读数高再吃药」——第二次进表单只点药、不重填血压，
     原来会撞上「请先填高压和低压」，等于把正常流程堵死。 */
  const medOnly = () => pad.sys === '' && pad.dia === '' && medSel.length > 0;
  const paintPreview = () => {
    const s = num(pad.sys), d = num(pad.dia);
    if (s != null && d != null) {
      const g = gradeBp(s, d);
      preview.innerHTML = `${badge(g.name, g.lvl)} <span class="sub">保存前可核对分级</span>`;
    } else if (medOnly()) {
      preview.innerHTML = `<span class="sub">未填血压 · 只记录服药 ${medSel.length} 种（不生成血压记录）</span>`;
    } else {
      preview.innerHTML = `<span class="sub">高压、低压必填；心率可跳过</span>`;
    }
    /* 按钮文案跟着变，避免按下才知道要干什么 */
    if (saveBtn) saveBtn.textContent = medOnly() ? '只保存用药' : '保 存';
  };
  repaintPadHints = paintPreview;
  const paintSlots = () => {
    $$('.slot', root).forEach(el => {
      const k = el.dataset.slot;
      el.setAttribute('aria-selected', String(pad.slot === k));
      const v = $('.v', el);
      v.textContent = pad[k] || '—';
      v.classList.toggle('ph', !pad[k]);
    });
  };
  $$('.slot', root).forEach(el => {
    const pick = () => { pad.slot = el.dataset.slot; paintSlots(); };
    el.onclick = pick;
    el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } };
  });
  $('#numpad', root).onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const k = b.dataset.key;
    if (k === 'clear') { pad.sys = ''; pad.dia = ''; pad.hr = ''; pad.slot = 'sys'; }
    else if (k === 'back') {
      if (pad[pad.slot]) pad[pad.slot] = pad[pad.slot].slice(0, -1);
      else if (pad.slot === 'hr') { pad.slot = 'dia'; pad.dia = ''; }
      else if (pad.slot === 'dia') { pad.slot = 'sys'; pad.sys = ''; }
    } else {
      /* 老版 slotCap 逻辑：按首位数字决定 2 位还是 3 位，输满自动跳下一格。
         高压：首位 1/2/3 → 3 位（100–300），否则 2 位（50–99）
         低压：首位 1 → 3 位（100–180），否则 2 位（30–99）
         心率：固定 3 位，不自动跳 */
      const cur = pad[pad.slot];
      const cap = pad.slot === 'hr' ? 3
        : cur.length === 0 ? 3
        : pad.slot === 'dia' ? (cur[0] === '1' ? 3 : 2)
        : ('123'.includes(cur[0]) ? 3 : 2);
      if (cur.length >= cap) return;
      pad[pad.slot] = cur + k;
      if (pad[pad.slot].length === cap && pad.slot !== 'hr') {
        pad.slot = pad.slot === 'sys' ? 'dia' : 'hr';
      }
    }
    paintSlots(); paintPreview();
  };
  $('#saveBp', root).onclick = () => {
    const s = num(pad.sys), d = num(pad.dia), h = num(pad.hr);
    /* 只记用药：血压一格没填、但选了药 → 存服药事件，不生成血压记录。
       真实用法「先存血压，高了再吃药」，第二次进表单不该被血压校验拦住。
       注意：只填了高压或只填了低压时**不**走这条，宁可提示补全，
       免得人以为自己存了一条血压、其实只记了药。 */
    if (pad.sys === '' && pad.dia === '' && medSel.length) {
      const list = medSel.map(n => {
        const dose = medDose[n] || {};
        return { name: n, dose: dose.num ? `${dose.num}${dose.unit || '粒'}` : '' };
      });
      const at = new Date().toISOString();
      store.addMedEvents(list, at);
      const n = list.length;
      medSel = []; medDose = {}; medOther = '';
      renderToday(root);
      toast(`已记录服药 ${n} 种 ${clockOf(at)}${syncHint()}`);
      return;
    }
    if (s == null || d == null) { toast('请先填高压和低压'); return; }
    /* 规则交给 schema.validateBp（快录 / 编辑抽屉 / AI 填表同一套），这里只管文案 */
    const chk = validateBp({ sys: s, dia: d, hr: h });
    if (!chk.ok) {
      const msg = {
        missing: '请先填高压和低压',
        sysRange: `高压 ${s} 超出可录入范围 ${LIMITS.sys.join('–')}，请核对`,
        diaRange: `低压 ${d} 超出可录入范围 ${LIMITS.dia.join('–')}，请核对`,
        reversed: '高压应大于低压，请核对',
        hrRange: `心率 ${h} 超出范围，请核对`
      }[chk.code];
      toast(msg); return;
    }
    /* 保存时间=保存瞬间的真实当前时间（store.addBp 内部 new Date()），
       不受页面久开显示时间定格影响；显示时间仅作预览，⟳ 可刷新。 */
    const rec = store.addBp({ sys: s, dia: d, hr: h, ctx: guessCtx(), medTaken: medSel.length ? true : null });
    /* 选中的降压药随这条血压同一时间戳存服药事件（与老版/迁移数据同构） */
    const medN = medSel.length;
    if (medN) {
      store.addMedEvents(medSel.map(n => {
        const dose = medDose[n] || {};
        return { name: n, dose: dose.num ? `${dose.num}${dose.unit || '粒'}` : '' };
      }), rec.at);
    }
    const g = gradeBp(s, d);
    pad = { slot: 'sys', sys: '', dia: '', hr: '' };
    medSel = []; medDose = {}; medOther = '';
    renderToday(root);
    /* 录入即自动上云（防抖推送）；提示里告知同步状态 */
    const syncTxt = syncHint();
    toast(`已记录 ${clockOf(rec.at)} ${s}/${d} ${g.name}${medN ? ` · 服药 ${medN} 种` : ''}${syncTxt}`);
  };
  $$('[data-del]', root).forEach(b => b.onclick = () => {
    const id = b.dataset.del;
    const r = store.removeBp(id);
    if (!r) return;
    /* ★ 2026-12-11：6 秒内连删多条共用一个 toast —— 旧实现后一条覆盖前一条，
       前一条的撤销永久失效。pendingUndo 攒起来，撤销一次恢复全部。 */
    pendingUndo.push({ kind: 'bp', gone: r.gone, index: r.index });
    renderToday(root);
    const n = pendingUndo.length;
    toast(n > 1 ? `已删除 ${n} 条` : '已删除该条', { action: ['撤销', () => {
      const list = pendingUndo; pendingUndo = [];
      list.slice().reverse().forEach(u => {
        if (u.kind === 'bp') store.restoreBp(u.gone, u.index);
        else store.restoreEvents(u.list);
      });
      renderToday(root); toast('已恢复');
    }] });
  });
  $$('[data-edit]', root).forEach(b => b.onclick = () => openEdit(root, b.dataset.edit));
  /* 服药行的改/删：与血压行同一套交互（能撤销） */
  $$('[data-meddel]', root).forEach(b => b.onclick = () => {
    const r = store.removeMedEvents([b.dataset.meddel]);
    if (!r || !r.gone.length) return;
    pendingUndo.push({ kind: 'med', list: r.gone });
    renderToday(root);
    const n = pendingUndo.length;
    toast(n > 1 ? `已删除 ${n} 条` : '已删除服药记录', { action: ['撤销', () => {
      const list = pendingUndo; pendingUndo = [];
      list.slice().reverse().forEach(u => {
        if (u.kind === 'bp') store.restoreBp(u.gone, u.index);
        else store.restoreEvents(u.list);
      });
      renderToday(root); toast('已恢复');
    }] });
  });
  $$('[data-mededit]', root).forEach(b => b.onclick = () => openMedEdit(root, b.dataset.mededit));
  /* 投影记录跳到对应透析场次去改（血压页不直接改投影） */
  $$('[data-proj]', root).forEach(b => b.onclick = () => {
    const ses = store.get().sessions.find(x => x.id === b.dataset.proj);
    if (!ses) { toast('找不到对应的透析记录'); return; }
    location.hash = '#/dialysis/session';
    setTimeout(() => {
      const ev = new CustomEvent('ha:openSession', { detail: { date: ses.date } });
      window.dispatchEvent(ev);
    }, 60);
  });
  paintPreview();
}

/* ── 编辑抽屉：改数值/时间/服药，校验与录入同口径（场景已不提供按钮） ── */
function ensureSheet() {
  let el = document.getElementById('bpEditSheet');
  if (el) return el;
  el = document.createElement('div');
  el.className = 'sheet';
  el.id = 'bpEditSheet';
  el.setAttribute('hidden', '');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', '编辑血压记录');
  document.body.appendChild(el);
  return el;
}
function localInputValue(iso) {
  const d = new Date(iso);
  if (!isFinite(d.getTime())) return '';
  /* datetime-local 要 YYYY-MM-DDTHH:MM，正好是 calc 的日期键 + 时刻两个真相拼起来。
     原来这里手拼年月日时分（与 dayKey/clockOf 同体），已收敛。 */
  return `${dayKey(d)}T${clockOf(d)}`;
}
/* ── 编辑一条服药记录：药名 / 剂量 / 时间 ── */
function openMedEdit(root, id) {
  const ev = (store.get().events || []).find(x => x.id === id);
  if (!ev) { toast('找不到这条服药记录'); return; }
  const el = ensureSheet();
  const names = MED_NAMES.concat(medCustomList().filter(n => !MED_NAMES.includes(n)));
  el.innerHTML = `
    <div class="grip" aria-hidden="true"></div>
    <div class="sheet-hd"><h2>编辑服药</h2>
      <button type="button" class="btn sm ghost" id="edClose">关闭</button></div>
    <div class="stack">
      ${field({ id: 'md-name', label: '药名', type: 'text', value: ev.title || '', attrs: 'list="mdNames"' })}
      <datalist id="mdNames">${names.map(n => `<option value="${esc(n)}"></option>`).join('')}</datalist>
      ${field({ id: 'md-dose', label: '剂量（可空）', type: 'text', value: ev.note || '', placeholder: '如 100mg / 1粒' })}
      ${field({ id: 'md-at', label: '服药时间', type: 'datetime-local', value: localInputValue(ev.at) })}
      <div class="err-msg" id="md-err" hidden style="color:var(--bad);font-size:calc(var(--t-sub) * var(--scale))"></div>
      <button type="button" class="btn primary big" id="mdSave">保存修改</button>
    </div>`;
  $('#edClose', el).onclick = () => closeSheet('bpEditSheet');
  const err = $('#md-err', el);
  $('#mdSave', el).onclick = () => {
    const name = ($('#md-name', el).value || '').trim();
    const dose = ($('#md-dose', el).value || '').trim();
    const atRaw = $('#md-at', el).value;
    if (!name) { err.textContent = '药名不能为空'; err.hidden = false; return; }
    const t = atRaw ? new Date(atRaw) : new Date(ev.at);
    if (!isFinite(t.getTime())) { err.textContent = '时间格式不对'; err.hidden = false; return; }
    if (t.getTime() > Date.now() + 60000) { err.textContent = '服药时间不能在未来'; err.hidden = false; return; }
    const saved = store.updateEvent(id, { title: name, note: dose, at: t.toISOString() });
    closeSheet('bpEditSheet');
    renderToday(root);
    toast(`已改：${saved.title}${saved.note ? ' ' + saved.note : ''}`);
  };
  openSheet('bpEditSheet');
}

function openEdit(root, id) {
  const rec = store.get().bp.find(x => x.id === id);
  if (!rec) { toast('找不到这条记录'); return; }
  const el = ensureSheet();
  el.innerHTML = `
    <div class="grip" aria-hidden="true"></div>
    <div class="sheet-hd"><h2>编辑记录</h2>
      <button type="button" class="btn sm ghost" id="edClose">关闭</button></div>
    <div class="stack">
      ${field({ id: 'ed-sys', label: '高压', value: rec.sys, unit: 'mmHg' })}
      ${field({ id: 'ed-dia', label: '低压', value: rec.dia, unit: 'mmHg' })}
      ${field({ id: 'ed-hr', label: '心率（可空）', value: rec.hr ?? '', unit: '次/分' })}
      ${field({ id: 'ed-at', label: '测量时间', type: 'datetime-local', value: localInputValue(rec.at) })}
      <div class="field">
        <label>服药</label>
        <div class="chips" id="edMed">
          <button type="button" class="chip" data-em="1" aria-pressed="${rec.medTaken === true}">已服药</button>
          <button type="button" class="chip" data-em="0" aria-pressed="${rec.medTaken === false}">未服药</button>
          <button type="button" class="chip" data-em="" aria-pressed="${rec.medTaken == null}">未标注</button>
        </div>
      </div>
      <div class="err-msg" id="ed-err" hidden style="color:var(--bad);font-size:calc(var(--t-sub) * var(--scale))"></div>
      <button type="button" class="btn primary big" id="edSave">保存修改</button>
    </div>`;
  let em = rec.medTaken == null ? '' : (rec.medTaken ? '1' : '0');
  $('#edMed', el).onclick = e => {
    const b = e.target.closest('[data-em]'); if (!b) return;
    em = b.dataset.em;
    $$('#edMed .chip', el).forEach(c => c.setAttribute('aria-pressed', String(c.dataset.em === em)));
  };
  $('#edClose', el).onclick = () => closeSheet('bpEditSheet');
  const err = $('#ed-err', el);
  $('#edSave', el).onclick = () => {
    const s = num($('#ed-sys', el).value), d = num($('#ed-dia', el).value), h = num($('#ed-hr', el).value);
    const atv = $('#ed-at', el).value;
    const fail = m => { err.textContent = m; err.removeAttribute('hidden'); };
    if (s == null || d == null) return fail('高压和低压必填');
    const chk = validateBp({ sys: s, dia: d, hr: h });
    if (!chk.ok) {
      const msg = {
        missing: '高压和低压必填',
        sysRange: `高压需在 ${LIMITS.sys.join('–')} 之间`,
        diaRange: `低压需在 ${LIMITS.dia.join('–')} 之间`,
        reversed: '高压应大于低压',
        hrRange: `心率需在 ${LIMITS.hr.join('–')} 之间`
      }[chk.code];
      return fail(msg);
    }
    const nd = atv ? new Date(atv) : null;
    if (!nd || !isFinite(nd.getTime())) return fail('测量时间无效');
    /* ★ 2026-12-11：与费用页/AI 路径同口径，未来测量时间不收（+60s 容差抵分钟级输入舍入） */
    if (nd.getTime() > Date.now() + 60000) return fail('测量时间不能在未来');
    err.setAttribute('hidden', '');
    store.updateBp(id, { sys: s, dia: d, hr: h, at: nd.toISOString(), medTaken: em === '' ? null : em === '1' });
    closeSheet('bpEditSheet');
    renderToday(root);
    toast(`已更新为 ${s}/${d}`);
  };
  openSheet('bpEditSheet');
}

/* ── 趋势（并入今日页） ──
   双线（高压墨色 / 低压强调蓝）+ 目标带 + 透析日竖线 + 透后对比
   横轴按真实日期等比：没记的日子真的留白，斜率不被压平。
*/
const RANGES = [{ id: '7', name: '近7天' }, { id: '30', name: '近30天' }, { id: '90', name: '近90天' }, { id: '0', name: '全部' }];
/* ★ 2026-12-05：「今天」档只加在趋势卡上（days=1 直接复用 bpWindow 的区间逻辑）。
   一天之内血压会来回变，日均线把早高晚低抹平，「近7天」又只给 1/7 的分量；
   报告页不给这一档 —— 单日算达标率、环比"上一周期"没有意义。 */
const TREND_RANGES = [{ id: '1', name: '今天' }, ...RANGES];
/* 聚合档：跟着区间档排在同一行。单日只有一条记录，按日/按周都等于一个点，
   所以「今天」档把这两档**置灰而不是藏起来** —— 藏起来会让卡片少一行，点一下整页往上跳。 */
const TREND_AGGS = [
  { id: 'raw', name: '每一次' },
  { id: 'day', name: '按日', offHint: '今天只有当天记录，按日只剩一个点' },
  { id: 'week', name: '按周', offHint: '今天只有当天记录，按周只剩一个点' },
];
const AGG_OFF_IN_TODAY = ['day', 'week'];

function renderTrendInto(host, pageRoot) {
  const root = host || pageRoot;
  const s = store.get();
  const tg = bpTarget(s.targets, s.profile);
  const days = Number(trendUI.range) || 0;
  const today = todayKey();
  /* 「今天」档强制逐次显示：按日/按周在这一档只剩 1 个点，画不出走势 */
  const onlyToday = days === 1;
  const agg = onlyToday ? 'raw' : trendUI.agg;
  const win = bpWindow(store.allBp(), days, today);
  const scoped = win;
  const st = bpStats(scoped, tg);

  if (!store.allBp().length) {
    root.innerHTML = card({
      title: '血压趋势',
      body: empty({ icon: '╱', title: '还没有血压数据', desc: '在上面记录第一条后，这里会出现高压/低压双线、目标带与透析日标记。' })
    });
    return;
  }

  const rangeLabel = onlyToday ? '今天' : days ? `近 ${days} 天` : '全部';
  const from = days ? addDays(today, -(days - 1)) : (scoped.length ? dayKey(scoped[0].at) : today);
  const to = today;

  /* 聚合：日 / 周 / 原始点（「今天」档固定 raw，见上面的 onlyToday） */
  const daily = bpDaily(scoped, tg);
  let points;
  if (agg === 'raw') {
    points = scoped.map(r => ({ t: ts(r.at), sys: num(r.sys), dia: num(r.dia), hr: num(r.hr), n: 1, label: mdLabelY(dayKey(r.at)) + ' ' + clockOf(r.at), date: dayKey(r.at), time: clockOf(r.at), okRate: null }));
  } else if (agg === 'week') {
    points = bpWeekly(scoped, tg).map(w => ({ t: ts(new Date(+w.start.slice(0, 4), +w.start.slice(5, 7) - 1, +w.start.slice(8, 10), 12)), sys: w.sys, dia: w.dia, hr: w.hr, n: w.n, label: w.label, date: w.start, okRate: w.okRate }));
  } else {
    points = daily.map(d => ({ t: ts(new Date(+d.date.slice(0, 4), +d.date.slice(5, 7) - 1, +d.date.slice(8, 10), 12)), sys: d.sys, dia: d.dia, hr: d.hr, n: d.n, label: mdLabelY(d.date), date: d.date, okRate: d.okRate }));
  }
  /* 心率线：只有真的录过心率才画（老记录 hr 为空不该出现一条平线/空图例） */
  const hasHr = points.some(p => p.hr != null);

  /* 聚焦密集段：真实数据常是"某段时间天天测、之后长期空档"。
     全跨度下密集段会挤成几像素。聚焦＝把时间窗收窄到最长一段连续记录，
     ★ 横轴仍按真实日期等比，只是看得更近，不做等距排点。 */
  let focusInfo = null;
  let plotPoints = points;
  if (trendUI.focus && points.length > 2) {
    const GAP = 3 * 86400000;      // 相邻间隔 ≤3 天视为连续
    let bestStart = 0, bestLen = 1, curStart = 0, curLen = 1;
    for (let i = 1; i < points.length; i++) {
      if (points[i].t - points[i - 1].t <= GAP) { curLen++; }
      else { curStart = i; curLen = 1; }
      if (curLen > bestLen) { bestLen = curLen; bestStart = curStart; }
    }
    if (bestLen >= 3 && bestLen < points.length) {
      plotPoints = points.slice(bestStart, bestStart + bestLen);
      focusInfo = { n: bestLen, from: plotPoints[0].label, to: plotPoints[plotPoints.length - 1].label };
    }
  }

  const marks = dialysisMarks({
    from: focusInfo ? dayKey(plotPoints[0].t) : from,
    to: focusInfo ? dayKey(plotPoints[plotPoints.length - 1].t) : to,
    schedule: s.profile.schedule || [], sessions: s.sessions
  });

  /* 透后对比系列 */
  let cmpPoints = null;
  if (trendUI.cmp) {
    const post = bpDaily(win.filter(r => r.ctx === 'postHD'), tg);
    cmpPoints = post.map(d => ({ t: ts(new Date(+d.date.slice(0, 4), +d.date.slice(5, 7) - 1, +d.date.slice(8, 10), 12)), sys: d.sys, dia: d.dia }));
    if (focusInfo && cmpPoints.length) {
      const t0 = plotPoints[0].t, t1 = plotPoints[plotPoints.length - 1].t;
      cmpPoints = cmpPoints.filter(c => c.t >= t0 && c.t <= t1);
    }
    if (!cmpPoints.length) cmpPoints = null;
  }

  root.innerHTML = `
    ${card({
      title: '血压趋势',
      more: `<span class="sub">${st.n} 条 · ${onlyToday ? '今天' : st.days + ' 天'}</span>`,
      body: `
        <div class="chart-tools">
          ${segmented(TREND_RANGES, String(trendUI.range), 'data-range')}
          ${segmented(TREND_AGGS, agg, 'data-agg', onlyToday ? AGG_OFF_IN_TODAY : [])}
        </div>
        <div class="mt3" id="trendChart"></div>
        <div class="mt2 legend">
          <span class="l-sys"><i></i>高压</span>
          <span class="l-dia"><i></i>低压</span>
          ${hasHr ? '<span class="l-hr"><i></i>心率</span>' : ''}
          <span class="l-ref"><i></i>目标上限 ${tg.sys}/${tg.dia}</span>
          <span class="l-hd"><i></i>${marks.actual ? '透析日' : '排班透析日'}</span>
          ${cmpPoints ? '<span class="l-cmp"><i></i>透后</span>' : ''}
        </div>
        <div class="mt3 readout" id="trendRead" aria-live="polite"></div>
        <div class="mt3 row wrap">
          <button type="button" class="btn sm" id="btnCmp" aria-pressed="${trendUI.cmp}">${trendUI.cmp ? '隐藏透后对比' : '叠加透后对比'}</button>
          ${!onlyToday && points.length > 3 ? `<button type="button" class="btn sm" id="btnFocus" aria-pressed="${trendUI.focus}">${trendUI.focus ? '看完整时间轴' : '聚焦密集段'}</button>` : ''}
        </div>
        ${focusInfo ? `<div class="mt2 sub">已聚焦 ${esc(focusInfo.from)}–${esc(focusInfo.to)} 共 ${focusInfo.n} 个点（连续记录段）。横轴仍按真实日期等比；上方统计与下方明细仍是整个范围。</div>` : ''}
        ${points.length ? '' : '<div class="chart-empty">该范围内没有记录。换个时间范围试试。</div>'}
      `
    })}

    <div class="mt3"></div>

    ${card({
      title: '区间概览',
      more: `<span class="sub">${rangeLabel}</span>`,
      body: st.n ? `<div class="tiles c3">
          ${tile({ k: '平均高压', v: fmt(st.sys, 0), unit: 'mmHg' })}
          ${tile({ k: '平均低压', v: fmt(st.dia, 0), unit: 'mmHg' })}
          ${tile({ k: '达标率', v: st.okRate == null ? '—' : fmt(st.okRate, 0), unit: '%' })}
        </div>
        <div class="mt3 tiles c3">
          ${tile({ k: '高压范围', v: `${st.sysMin}–${st.sysMax}`, sm: true })}
          ${tile({ k: '低压范围', v: `${st.diaMin}–${st.diaMax}`, sm: true })}
          ${tile({ k: '平均心率', v: st.hr == null ? '—' : fmt(st.hr, 0), unit: '次/分' })}
        </div>
        <div class="mt3 sub">达标口径：高压 &lt;${tg.sys} 且低压 &lt;${tg.dia}，共 ${st.okN}/${st.n} 条。参考线来自公开指南，非个人医嘱。</div>`
        : empty({ icon: '∅', title: '该范围没有记录', desc: '扩大时间范围试试。' })
    })}

    <div class="mt3"></div>

    ${card({
      title: '按日明细',
      more: `<span class="sub">最近 ${Math.min(daily.length, 14)} 天</span>`,
      body: daily.length
        ? `<div class="table-wrap"><table>
            <thead><tr><th>日期</th><th class="n">条数</th><th class="n">高压</th><th class="n">低压</th><th>分级</th></tr></thead>
            <tbody>${daily.slice(-14).reverse().map(d => `<tr>
              <td>${esc(mdLabel(d.date))}</td><td class="n">${d.n}</td>
              <td class="n">${fmt(d.sys, 0)}</td><td class="n">${fmt(d.dia, 0)}</td>
              <td>${badge(d.grade.name, d.grade.lvl)}</td></tr>`).join('')}</tbody>
          </table></div>
          <div class="mt2 sub">表内为当日均值；分级按均值判定。图上默认「每一次」逐条显示，切「按日」看日均走势。</div>`
        : empty({ icon: '▤', title: '暂无可列的日期', desc: '换时间范围。' })
    })}
  `;

  paintTrendChart(root, plotPoints, marks, tg, cmpPoints, agg === 'raw');
  bindTrend(root, pageRoot);
}

function paintTrendChart(root, points, marks, tg, cmpPoints, scatter) {
  const host = $('#trendChart', root);
  const read = $('#trendRead', root);
  if (!host) return;
  if (!points.length) { host.innerHTML = ''; if (read) read.innerHTML = ''; return; }
  const w = chartWidth(host);
  /* ★ 2026-12-05：高度按宽度给（780 宽 → 300 高，约 2.6:1），
     不再固定 200/230 —— 宽屏下会拉成 5:1 的扁条，波动被压平。 */
  const h = Math.round(Math.max(200, Math.min(320, w / 2.6)));
  const hasHr = points.some(p => p.hr != null);
  host.innerHTML = bpLineChart({ points, marks, target: tg, width: w, height: h, compare: cmpPoints, scatter, showHr: hasHr });

  const say = i => {
    const p = points[i]; if (!p || !read) return;
    const g = gradeBp(p.sys, p.dia);
    read.innerHTML = `<span class="rd-date">${esc(p.label)}</span>
      <b>${fmt(p.sys, 0)}/${fmt(p.dia, 0)}</b>
      ${badge(g.name, g.lvl)}
      ${p.hr != null ? `<span class="rd-hr">心率 ${fmt(p.hr, 0)}</span>` : ''}
      <span class="sub">${p.n} 条${p.okRate != null ? ` · 达标 ${fmt(p.okRate, 0)}%` : ''}</span>`;
    const svg = $('#bpc', host);
    const cur = $('#bpc-cursor', host);
    $$('.pt', host).forEach(el => el.classList.toggle('on', el.dataset.i === String(i)));
    if (svg && cur) {
      const dot = $(`.pt[data-i="${i}"] .d-sys`, host);
      if (dot) { cur.setAttribute('x1', dot.getAttribute('cx')); cur.setAttribute('x2', dot.getAttribute('cx')); cur.setAttribute('visibility', 'visible'); }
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

  /* 图表级「就近取点」：真实数据日期密集时相邻点仅差几像素，
     单点热区无法覆盖手指触点。按 x 坐标取最近点，点图表任意位置都能读数。 */
  const svg = $('#bpc', host);
  if (svg && points.length) {
    const nearest = clientX => {
      const box = svg.getBoundingClientRect();
      const vb = svg.viewBox && svg.viewBox.baseVal;
      const scale = vb && vb.width ? box.width / vb.width : 1;
      const xInSvg = (clientX - box.left) / (scale || 1);
      let best = 0, bestD = Infinity;
      /* ★ 2026-12-11：读 svg 上挂的 x 坐标表，不依赖 .pt —— >120 点不画 dot，
         旧实现找不到任何 dot 恒返回 0，点图表任何位置都只读出最旧一点。 */
      (svg.getAttribute('data-xs') || '').split(',').forEach((x, i) => {
        const d = Math.abs(+x - xInSvg);
        if (d < bestD) { bestD = d; best = i; }
      });
      return best;
    };
    svg.addEventListener('click', e => { say(nearest(e.clientX)); });
    svg.addEventListener('mousemove', e => { say(nearest(e.clientX)); });
    /* 触摸：手指按下即读数，不阻断页面滚动 */
    svg.addEventListener('touchstart', e => {
      if (e.touches && e.touches[0]) say(nearest(e.touches[0].clientX));
    }, { passive: true });
  }
  say(points.length - 1);   // 默认显示最新一天
}

function bindTrend(root, pageRoot) {
  /* 切换范围/聚合只重绘趋势区，不整页重渲染（保住录入格与已选药） */
  const repaint = () => renderTrendInto(root, pageRoot || root);
  $$('[data-range]', root).forEach(b => b.onclick = () => { trendUI.range = Number(b.dataset.range); repaint(); });
  /* 置灰的聚合档（「今天」里的 按日/按周）点不动：disabled 已挡掉 click，这里再防一层 */
  $$('[data-agg]', root).forEach(b => b.onclick = () => { if (b.disabled) return; trendUI.agg = b.dataset.agg; repaint(); });
  const cmp = $('#btnCmp', root);
  if (cmp) cmp.onclick = () => { trendUI.cmp = !trendUI.cmp; repaint(); };
  const fc = $('#btnFocus', root);
  if (fc) fc.onclick = () => { trendUI.focus = !trendUI.focus; repaint(); };
}

/* ── 单日回顾（默认昨天，可用卡内箭头往前翻） ──
   ★ 只排版，不算数：所有数字来自 bpReviewOf（bpReview.js），视图里不做任何统计。
   ★ 为什么默认折叠：报告页是「区间视角」（近 7 天 / 30 天 / 全部），
     一张单日长卡展开会把「这 30 天怎么样」的叙事打断。折叠行给结论，要细节再展开。
   ★ 为什么用原生 <details>：零状态管理、天然可访问；打印前统一展开（见 btnPrint）。
     折叠状态记在 reportUI.reviewOpen，切区间重绘后不会自己弹回折叠。
   ★ 翻页只落在「有记录的日子」上（reviewDays），且不越过昨天。 */
function reviewCue(rev) {
  const miss = rev.n - rev.okN;
  const p = [`${rev.day.slice(5)}（${rev.dow}）`, `${rev.n} 次`,
    `平均 ${fmt(rev.sys, 0)}/${fmt(rev.dia, 0)}`];
  p.push(miss > 0 ? `${miss} 次未达标` : '全部达标');
  return p.join(' · ');
}

/* 有血压记录的日子（升序去重），只到昨天为止。
   ★ 翻页只落在这些天上：落在空白日会让整张卡消失，按钮跟着没了，就翻不回来了。
   ★ 今天不进列表——今天还没过完、也没有解读，拿它做「回顾」没有意义。 */
function reviewDays(allBp, yesterday) {
  const set = new Set();
  (allBp || []).forEach(b => {
    if (!b || !b.at) return;               // 空时间戳会算出 1970-01-01，必须先挡
    const k = dayKey(b.at);
    if (k && k <= yesterday) set.add(k);
  });
  return [...set].sort();
}

function renderReviewCard(s, tg, want) {
  const yesterday = addDays(todayKey(), -1);
  const days = reviewDays(s.bp || [], yesterday);
  if (!days.length) return null;

  /* 目标日：用户翻到的那天 → 没有就退到它之前最近的有记录的一天 → 再没有就取最早一天。
     退让是为了防止「昨天没量 → 整卡消失」，那样用户既看不到数据也找不到翻页入口。 */
  let day = want || yesterday;
  if (!days.includes(day)) {
    const before = days.filter(d => d <= day);
    day = before.length ? before[before.length - 1] : days[0];
  }
  const rev = bpReviewOf(s, day, { target: tg });
  if (!rev.n) return null;

  const i = days.indexOf(day);
  const prevDay = i > 0 ? days[i - 1] : '';
  const nextDay = (i >= 0 && i < days.length - 1) ? days[i + 1] : '';
  const isYday = day === yesterday;

  /* 染色只按「异常方向」给：
     最高值只在偏高（1/2/3 级）时染色，132/84 这种「正常高值」染成橙色会被读成"偏低有风险"；
     最低值只在真偏低时染色。平均值的染色沿用整体分级，没有这个问题。 */
  const lvlHi = g => (g.id === 'g3' || g.id === 'g2') ? 'bad' : (g.id === 'g1' ? 'warn' : '');
  const lvlLo = g => (g.id === 'low' ? 'bad' : '');
  /* ★ 用 sm 字阶：这张卡四格里有三格是「185/112」这种复合值，
     用常规 28px 在 1.3 倍字号下会横向溢出（CSS 里 .tile-v.sm 就是为此留的）。
     单位一律挪到 foot/unit 小字，别和数值挤同一行。 */
  const tiles = [
    tile({ k: '平均', v: `${fmt(rev.sys, 0)}/${fmt(rev.dia, 0)}`, foot: 'mmHg', sm: true, lvl: gradeBp(rev.sys, rev.dia).lvl }),
    tile({ k: '最高', v: `${rev.peak.sys}/${rev.peak.dia}`, foot: rev.peak.hm, sm: true, lvl: lvlHi(gradeBp(rev.peak.sys, rev.peak.dia)) }),
    tile({ k: '最低', v: `${rev.trough.sys}/${rev.trough.dia}`, foot: rev.trough.hm, sm: true, lvl: lvlLo(gradeBp(rev.trough.sys, rev.trough.dia)) }),
    /* 只有 1 次记录时没有"波动"可言，这一格明确说"次数不够"，不给 0 */
    rev.swing == null
      ? tile({ k: '波动', v: '—', foot: '需 2 次以上', sm: true })
      : tile({ k: '波动', v: String(rev.swing), unit: 'mmHg', foot: '高压极差', sm: true, lvl: rev.swingBig ? 'warn' : '' })
  ].join('');

  const lines = [];
  if (rev.morning || rev.evening) {
    const seg = [];
    if (rev.morning) seg.push(`晨起 <b>${fmt(rev.morning.sys, 0)}/${fmt(rev.morning.dia, 0)}</b>（${rev.morning.n} 次）`);
    if (rev.evening) seg.push(`睡前 <b>${fmt(rev.evening.sys, 0)}/${fmt(rev.evening.dia, 0)}</b>（${rev.evening.n} 次）`);
    lines.push(seg.join(' · '));
    /* 差值单独一行：挤在同一行结尾会被折行劈成「晨起比睡 / 前高 18」 */
    if (rev.morningEveningDelta != null) {
      const d = rev.morningEveningDelta;
      lines.push(d === 0 ? '晨起与睡前持平'
        : `晨起收缩压比睡前${d > 0 ? '高' : '低'} ${Math.abs(d)} mmHg`);
    }
  }
  if (rev.meds.length) {
    lines.push('服药 ' + rev.meds.length + ' 次：' + rev.meds
      .map(m => (m.hm ? `<span class="sub">${esc(m.hm)}</span> ` : '') + esc(m.name) +
        (m.dose ? ` <span class="sub">${esc(m.dose)}</span>` : ''))
      .join('、'));
  }
  if (rev.session) {
    const p = [];
    if (rev.session.gain != null) p.push('涨水 ' + rev.session.gain + ' kg');
    if (rev.session.uf != null) p.push('脱水 ' + rev.session.uf + ' mL');
    if (rev.session.dryWt != null) p.push('干体重 ' + rev.session.dryWt + ' kg');
    if (p.length) lines.push('透析' + (rev.session.shift === 'AM' ? '（上午）' : rev.session.shift === 'PM' ? '（下午）' : '') + '：' + p.join(' · '));
  }

  const tipsHTML = rev.tips.map(t => `<div class="bp-rev-tip ${t.level}">${esc(t.text)}</div>`).join('');
  const linesHTML = lines.map(t => `<div class="bp-rev-line">${t}</div>`).join('');

  return {
    day, rev, prevDay, nextDay,
    html: `<section class="card">
    <details class="bp-rev"${reportUI.reviewOpen ? ' open' : ''}>
      <summary>
        <span class="bp-rev-sum">
          <span class="bp-rev-t">${isYday ? '昨日回顾' : '单日回顾'}</span>
          <span class="bp-rev-meta">${esc(reviewCue(rev))}</span>
        </span>
        <span class="bp-rev-nav">
          <button type="button" class="bp-rev-arrow" data-rev="prev"${prevDay ? '' : ' disabled'} aria-label="前一天">‹</button>
          <button type="button" class="bp-rev-arrow" data-rev="next"${nextDay ? '' : ' disabled'} aria-label="后一天">›</button>
        </span>
        <span class="bp-rev-cue"></span>
      </summary>
      <div class="bp-rev-body">
        <div class="tiles">${tiles}</div>
        ${linesHTML ? `<div class="bp-rev-lines">${linesHTML}</div>` : ''}
        ${tipsHTML ? `<div class="bp-rev-tips">${tipsHTML}</div>` : ''}
        <div class="bp-rev-ai"></div>
        <div class="bp-rev-foot">数字由本机规则计算，不是医嘱；AI 那一段是每天 23:50 由定时任务生成的，仅供参考。</div>
      </div>
    </details>
  </section>`
  };
}

/* ── AI 解读：异步补进卡片 ──
   ★ 为什么不阻塞渲染：规则版是确定的、立刻能看；AI 段要一次网络请求，
     卡在上面等会让整个报告页转圈。先出数字，AI 段后到。
   ★ 没有口令 / 离线时整块不出现 —— 那不是错误，是「这台设备本来就没接云端」，
     显示一行红字只会让人以为坏了。
   ★ 拿到文本后再用同一份规则验一次：云端存的可能是旧版本写的，
     或者被人改过；校验不过宁可不显示，也不让编造的数字进报告页。 */
const AI_CACHE_TTL = 30 * 60e3;

function aiCacheKey(day) { return 'healthArchive.airep.' + day; }

function readAiCache(day) {
  try {
    const raw = localStorage.getItem(aiCacheKey(day));
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (!o || !o.at || !o.text) return null;
    if (Date.now() - o.at > AI_CACHE_TTL) return null;
    return o;
  } catch (e) { return null; }
}
function writeAiCache(day, j) {
  try {
    if (!j || !j.text) return;
    localStorage.setItem(aiCacheKey(day), JSON.stringify({ text: j.text, at: Date.now(), model: j.model || '' }));
  } catch (e) { /* 存不下就算了，下次再请求一次 */ }
}

function paintAi(box, text, bad) {
  box.innerHTML = `<div class="bp-rev-ai-hd">AI 解读${bad ? '' : ' · 仅供参考'}</div>` +
    `<div class="bp-rev-ai-tx">${esc(text)}</div>`;
}

function fillAiInto(root, day, rev) {
  const box = $('.bp-rev-ai', root);
  if (!box) return;
  const token = cloud.getToken();
  if (!token || !navigator.onLine) return;     // 没接云端：整块留空，不显示错误

  const facts = bpReviewFacts(rev);
  const cached = readAiCache(day);
  if (cached) {
    const v = aiReportCheck(cached.text, facts, rev.text);
    if (v.ok) paintAi(box, cached.text, false);
    return;
  }

  box.innerHTML = '<div class="bp-rev-ai-hd">AI 解读</div><div class="bp-rev-ai-tx bp-rev-ai-dim">正在取…</div>';
  cloud.getAiReport(day).then(j => {
    if (!root.contains(box)) return;           // 期间切了页面，别往已卸载的节点里写
    if (!j || !j.ok) {
      box.innerHTML = '<div class="bp-rev-ai-hd">AI 解读</div>' +
        `<div class="bp-rev-ai-tx bp-rev-ai-dim">取不到（${esc((j && j.error) || '网络')}）</div>`;
      return;
    }
    if (!j.text) {
      box.innerHTML = '<div class="bp-rev-ai-hd">AI 解读</div>' +
        '<div class="bp-rev-ai-tx bp-rev-ai-dim">这一天还没有解读（每天 23:50 生成，需要电脑开着）</div>';
      return;
    }
    const v = aiReportCheck(j.text, facts, rev.text);
    if (!v.ok) {
      box.innerHTML = '<div class="bp-rev-ai-hd">AI 解读</div>' +
        `<div class="bp-rev-ai-tx bp-rev-ai-dim">这一段没通过数字校验，先不显示（${esc(v.errs[0])}）</div>`;
      return;
    }
    writeAiCache(day, j);
    paintAi(box, j.text, false);
  }).catch(() => {
    if (root.contains(box)) box.innerHTML = '';
  });
}

/* ── 报告（P1） ──
   周/月均值、达标率、分级分布、场景对比、透前透后配对、服药对比。
   每个百分比都写清分子分母；服药未标注单独成组，不当作"未服药"。
*/
function renderReport(root) {
  const s = store.get();
  const tg = bpTarget(s.targets, s.profile);
  const today = todayKey();

  if (!store.allBp().length) {
    root.innerHTML = card({
      title: '血压报告',
      body: empty({ icon: '▤', title: '还没有可统计的数据', desc: '记录一周以上，这里会给出均值、达标率、分级分布与透前透后对比。', actionLabel: '去记一笔', actionAttr: 'id="goToday2"' })
    });
    const g = $('#goToday2', root);
    if (g) g.onclick = () => { location.hash = '#/bp/today'; };
    return;
  }

  const days = Number(reportUI.range) || 0;
  const allR = store.allBp();
  const win = bpWindow(allR, days, today);
  const st = bpStats(win, tg);
  const prevWin = days
    ? bpWindow(allR, days, addDays(today, -days)).filter(r => dayKey(r.at) >= addDays(today, -(days * 2 - 1)))
    : [];
  const prev = bpStats(prevWin, tg);
  const weekly = bpWeekly(win, tg);
  const byCtx = bpByCtx(win, tg, BP_CTX);
  const pairs = bpPrePostPairs(win);
  const pp = prePostSummary(pairs);
  const med = bpMedSplit(win, tg);
  const rangeLabel = days ? `近 ${days} 天` : '全部';
  /* 单日回顾与区间无关：默认昨天，可用卡内箭头往前翻（状态在 reportUI.reviewDay） */
  const review = renderReviewCard(s, tg, reportUI.reviewDay);

  /* 环比：仅上一周期有数据时才给，避免拿 0 当基线 */
  const delta = (cur, old) => (cur != null && old != null) ? Math.round((cur - old) * 10) / 10 : null;
  const dSys = delta(st.sys, prev.sys), dDia = delta(st.dia, prev.dia), dOk = delta(st.okRate, prev.okRate);
  const arrow = (d, invert = false) => {
    if (d == null) return '<span class="delta flat">无上一周期</span>';
    if (d === 0) return '<span class="delta flat">持平</span>';
    const good = invert ? d > 0 : d < 0;
    return `<span class="delta ${good ? 'dn' : 'up'}">${d > 0 ? '↑' : '↓'} ${Math.abs(d)}</span>`;
  };

  root.innerHTML = `
    ${card({
      title: '血压报告',
      more: `<button type="button" class="btn sm ghost" id="btnPrint">打印</button>`,
      body: `
        <div class="chart-tools">${segmented(RANGES, String(reportUI.range), 'data-rrange')}</div>
        <div class="mt3">
          ${tile({
            k: '达标率', hero: true,
            v: st.okRate == null ? '—' : fmt(st.okRate, 0), unit: '%',
            /* ★ 2026-12-05：语义色不自己发明阈值 —— 直接沿用「均值是否在目标内」
               这条已有的规则（bpOk），避免给达标率编一个没有依据的及格线。 */
            lvl: st.n ? (bpOk(st.sys, st.dia, tg) ? 'ok' : 'warn') : '',
            foot: st.n ? `${st.okN}/${st.n} 条 · 高压 <${tg.sys} 且 低压 <${tg.dia}` : ''
          })}
        </div>
        <div class="mt2 tiles">
          ${tile({ k: '平均高压', v: st.n ? fmt(st.sys, 0) : '—', unit: 'mmHg', lvl: st.n && st.sys >= tg.sys ? 'warn' : '' })}
          ${tile({ k: '平均低压', v: st.n ? fmt(st.dia, 0) : '—', unit: 'mmHg', lvl: st.n && st.dia >= tg.dia ? 'warn' : '' })}
        </div>
        <div class="mt3 sub">${rangeLabel}共 <b>${st.n}</b> 条、<b>${st.days}</b> 天有记录；达标 ${st.okN}/${st.n} 条（高压 &lt;${tg.sys} 且低压 &lt;${tg.dia}）。</div>
        ${days && prev.n ? `<div class="mt3 row wrap">
          <span class="sub">较上一个 ${days} 天：</span>
          <span class="sub">高压 ${arrow(dSys)}</span>
          <span class="sub">低压 ${arrow(dDia)}</span>
          <span class="sub">达标率 ${arrow(dOk, true)}</span>
        </div>
        <div class="mt2 sub">上一周期 ${prev.n} 条（${mdLabel(addDays(today, -(days * 2 - 1)))}–${mdLabel(addDays(today, -days))}）。</div>` : ''}
        ${!st.n ? '<div class="mt3 chart-empty">该范围内没有记录，换一个时间范围。</div>' : ''}
      `
    })}

    <div class="mt3"></div>

    ${review ? review.html + '<div class="mt3"></div>' : ''}

    ${card({
      title: '分级分布',
      more: `<span class="sub">${st.n} 条</span>`,
      body: st.n ? `<div class="stack-2">
        ${GRADE_ORDER.filter(id => st.grades[id] > 0).map(id => {
          const n = st.grades[id], pct = Math.round(n / st.n * 1000) / 10;
          return `<div class="dist-row">
            <span class="dist-name">${badge(GRADE_NAME[id], GRADE_LVL[id])}</span>
            <span class="dist-bar"><i class="${GRADE_LVL[id]}" style="width:${pct}%"></i></span>
            <span class="dist-val">${n} 条 · ${pct}%</span>
          </div>`;
        }).join('')}
        <div class="sub mt2">按单条记录判定（顺序判定：≥180/110 → ≥160/100 → ≥140/90 → &lt;90/60 → ≥120/80 → 正常）。</div>
      </div>` : empty({ icon: '∅', title: '无数据', desc: '换个时间范围。' })
    })}

    <div class="mt3"></div>

    ${card({
      title: '每周达标率',
      more: `<span class="sub">周一起算</span>`,
      body: weekly.length
        ? `<div id="weekBars"></div>
           <div class="mt3 table-wrap"><table>
            <thead><tr><th>周</th><th class="n">条数</th><th class="n">高压</th><th class="n">低压</th><th class="n">达标</th></tr></thead>
            <tbody>${weekly.slice().reverse().map(w => `<tr>
              <td>${esc(w.label)}</td><td class="n">${w.n}</td>
              <td class="n">${fmt(w.sys, 0)}</td><td class="n">${fmt(w.dia, 0)}</td>
              <td class="n">${w.okN}/${w.n}</td></tr>`).join('')}</tbody>
           </table></div>
           <div class="mt2 sub">只列有记录的周；空白周不补 0，避免把"没测"当成"不达标"。</div>`
        : empty({ icon: '▦', title: '暂无周数据', desc: '换个时间范围。' })
    })}

    <div class="mt3"></div>

    ${card({
      title: '分场景',
      more: `<span class="sub">${byCtx.length} 个场景</span>`,
      body: byCtx.length
        ? `<div class="table-wrap"><table>
            <thead><tr><th>场景</th><th class="n">条数</th><th class="n">高压</th><th class="n">低压</th><th class="n">达标率</th></tr></thead>
            <tbody>${byCtx.map(c => `<tr>
              <td>${esc(c.name)}</td><td class="n">${c.n}</td>
              <td class="n">${fmt(c.sys, 0)}</td><td class="n">${fmt(c.dia, 0)}</td>
              <td class="n">${fmt(c.okRate, 0)}%</td></tr>`).join('')}</tbody>
          </table></div>`
        : empty({ icon: '◷', title: '暂无场景数据', desc: '场景按测量时间与排班自动判定（见「今日记录」每行），记满几天后这里会分透前透后汇总。' })
    })}

    <div class="mt3"></div>

    ${card({
      title: '透前 → 透后',
      more: `<span class="sub">${pp.n} 天配对</span>`,
      body: pp.n ? `
        <div class="tiles c3">
          ${tile({ k: '透前均值', v: `${fmt(pp.preSys, 0)}/${fmt(pp.preDia, 0)}`, sm: true })}
          ${tile({ k: '透后均值', v: `${fmt(pp.postSys, 0)}/${fmt(pp.postDia, 0)}`, sm: true })}
          ${tile({ k: '高压降幅', v: (pp.dropSys > 0 ? '−' : '+') + Math.abs(pp.dropSys), unit: 'mmHg', sm: true })}
        </div>
        <div class="mt3" id="pairChart"></div>
        <div class="mt2 legend">
          <span><i style="border-color:var(--ink-3);background:var(--ink-3)"></i>透前</span>
          <span><i style="border-color:var(--accent);background:var(--accent)"></i>透后</span>
          <span class="sub">柱上方数字为当日高压降幅</span>
        </div>
        <div class="mt3 sub">${pp.n} 天中 ${pp.downN} 天透后低于透前。配对规则：同一天既有透前又有透后、且透后时间晚于透前，两侧各取当日均值。</div>
        <div class="mt2 sub">这是全天配对差值，<b>不等同于透析中低血压（IDH）判定</b>；IDH 需透析过程最低值与症状，见透析板块。</div>`
        : empty({ icon: '⇄', title: '还没有可配对的日子', desc: '同一天既有透前又有透后（按时间与排班自动判定），这里就会给出对比。' })
    })}

    <div class="mt3"></div>

    ${card({
      title: '服药与血压',
      more: `<span class="sub">配对观察</span>`,
      body: (med.taken.n || med.notTaken.n) ? `
        <div class="table-wrap"><table>
          <thead><tr><th>分组</th><th class="n">条数</th><th class="n">高压</th><th class="n">低压</th><th class="n">达标率</th></tr></thead>
          <tbody>
            <tr><td>已服药</td><td class="n">${med.taken.n}</td><td class="n">${med.taken.n ? fmt(med.taken.sys, 0) : '—'}</td><td class="n">${med.taken.n ? fmt(med.taken.dia, 0) : '—'}</td><td class="n">${med.taken.okRate == null ? '—' : fmt(med.taken.okRate, 0) + '%'}</td></tr>
            <tr><td>未服药</td><td class="n">${med.notTaken.n}</td><td class="n">${med.notTaken.n ? fmt(med.notTaken.sys, 0) : '—'}</td><td class="n">${med.notTaken.n ? fmt(med.notTaken.dia, 0) : '—'}</td><td class="n">${med.notTaken.okRate == null ? '—' : fmt(med.notTaken.okRate, 0) + '%'}</td></tr>
          </tbody>
        </table></div>
        ${med.diffSys != null ? `<div class="mt3 sub">已服药组高压比未服药组${med.diffSys > 0 ? '高' : med.diffSys < 0 ? '低' : '持平'}${med.diffSys !== 0 ? ' ' + Math.abs(med.diffSys) + ' mmHg' : ''}。这是观察性对比，不能推断因果。</div>` : '<div class="mt3 sub">两组都需有记录才给差值。</div>'}
        ${med.unknownN ? `<div class="mt2 sub">另有 ${med.unknownN} 条未标注服药状态，未计入以上两组。录入时可勾选「已服药」。</div>` : ''}`
        : `<div class="sub">还没有标注服药状态的记录。在「今日」页录入时勾选「已服药」，这里会给出服药与未服药的血压对比。</div>
           ${med.unknownN ? `<div class="mt2 sub">现有 ${med.unknownN} 条均未标注。</div>` : ''}`
    })}

    <div class="mt3"></div>

    ${card({
      title: '极值与波动',
      body: st.n ? `<div class="list">
        ${listRow({ t: mdLabel(dayKey(st.peak.at)), l1: `最高 ${st.peak.sys}/${st.peak.dia}`, l2: clockOf(st.peak.at) + ' · ' + ctxName((allR.find(b => b.at === st.peak.at) || {}).ctx), badgeHtml: badge(gradeBp(st.peak.sys, st.peak.dia).name, gradeBp(st.peak.sys, st.peak.dia).lvl) })}
        ${listRow({ t: mdLabel(dayKey(st.trough.at)), l1: `最低 ${st.trough.sys}/${st.trough.dia}`, l2: clockOf(st.trough.at) + ' · ' + ctxName((allR.find(b => b.at === st.trough.at) || {}).ctx), badgeHtml: badge(gradeBp(st.trough.sys, st.trough.dia).name, gradeBp(st.trough.sys, st.trough.dia).lvl) })}
        ${listRow({ l1: '平均动脉压', l2: '低压 + (高压−低压)/3', val: fmt(st.mapMean, 0) })}
      </div>` : empty({ icon: '↕', title: '无数据', desc: '换个时间范围。' })
    })}

    <div class="mt3"></div>
    ${card({ title: '口径说明', body: `<div class="sub" style="line-height:1.8">
      统计只计入高压与低压齐全的记录；日期按本机本地时区归日。达标率分母为该范围内有效记录条数，不是天数。
      目标上限默认 ${tg.sys}/${tg.dia} mmHg，可在「我的」按医嘱覆盖。所有参考线来自公开指南与共识，<b>不是个人医嘱</b>。
    </div>` })}
  `;

  /* 图表按实测宽度绘制 */
  const wb = $('#weekBars', root);
  if (wb) wb.innerHTML = okRateBars(weekly.slice(-8), { width: chartWidth(wb) });
  const pc = $('#pairChart', root);
  if (pc) pc.innerHTML = pairBars(pairs, { width: chartWidth(pc) });

  $$('[data-rrange]', root).forEach(b => b.onclick = () => { reportUI.range = Number(b.dataset.rrange); renderReport(root); });
  /* 折叠状态记进视图状态：切区间会整页重绘，不记的话刚展开就弹回折叠 */
  const revEl = $('.bp-rev', root);
  if (revEl) revEl.addEventListener('toggle', () => { reportUI.reviewOpen = revEl.open; });

  /* 单日回顾左右翻页。按钮在 <summary> 里，浏览器默认会把点击算成「展开/收起」，
     所以 preventDefault + stopPropagation 都要给，只放一个挡不住。 */
  $$('[data-rev]', root).forEach(b => b.onclick = e => {
    e.preventDefault();
    e.stopPropagation();
    if (!review) return;
    const d = b.dataset.rev === 'prev' ? review.prevDay : review.nextDay;
    if (!d) return;
    reportUI.reviewDay = d;
    renderReport(root);
  });

  /* AI 段异步补进来（不阻塞上面的数字） */
  if (review) fillAiInto(root, review.day, review.rev);

  const pb = $('#btnPrint', root);
  if (pb) pb.onclick = () => {
    /* 打印是整页打印，折叠着的细节不会进纸面；给医生的那版必须是完整的 */
    $$('.bp-rev', root).forEach(d => { d.open = true; });
    window.print();
  };
}