/* ============================================================
   健康档案 · 跨板块聚合（P4）：今日状态 / 复诊摘要 / 统一时间轴
   ★ 全部事实走 calc 的 todayStatus / visitSummary / timeline
   ★ 只描述事实，不给医疗建议
   ============================================================ */
import { store } from '../store.js';
import { SHIFT } from '../schema.js';
import {
  fmt, mdLabel, todayKey, dayKey, dayDiff, todayStatus, visitSummary, timeline, tlWhen, REF
} from '../calc.js';
import { $, $$, esc, card, tile, empty, badge, listRow, segmented } from '../ui/components.js';

const KIND_NAME = { bp: '血压', dialysis: '透析', labs: '化验', medchange: '用药调整', drywt: '干体重', event: '事件' };
let SUM_UI = { days: 90 };
/* TL_UI 随时间轴一起声明（见 renderTimeline 上方），这里不再重复声明 */

/** 今日状态卡（放在「我的·总览」顶部） */
export function renderTodayCard(root) {
  const s = store.get();
  const st = todayStatus({
    bp: store.allBp(), sessions: s.sessions, labs: s.labs,
    changes: s.medChanges, profile: s.profile, targets: s.targets
  });
  const shName = st.shift ? (SHIFT.find(x => x.id === st.shift) || {}).name : '';
  /* ★ 2026-12-06：挂固定 id，可重复调用（排班改动后要就地刷新这张卡）。
     原实现每次 appendChild 一张新卡 —— 连调两次会叠出两张「今日状态」。 */
  const old = root.querySelector('#todayCard');
  if (old) old.remove();
  const host = document.createElement('div');
  host.innerHTML = card({
    id: 'todayCard',
    title: '今日状态',
    more: `<span class="sub">${esc(st.date)}</span>`,
    body: `
      <div class="tiles c3">
        ${tile({ k: '今日血压', v: String(st.bpN), unit: '次' })}
        ${tile({ k: '最近读数', v: st.lastBp ? `${st.lastBp.sys}/${st.lastBp.dia}` : '—', sm: true, lvl: st.lastBp ? st.lastBp.grade.lvl : '' })}
        ${tile({ k: '近7天达标', v: st.weekOkRate == null ? '—' : fmt(st.weekOkRate, 0), unit: '%' })}
      </div>
      <div class="mt3 list">
        ${listRow({
          l1: st.isDialysisDay ? `今天是透析日${shName ? '（' + shName + '）' : ''}` : '今天不是透析日',
          l2: st.session ? (st.session.missed ? '已记漏透' : st.session.ufRate != null ? `超滤率 ${fmt(st.session.ufRate, 1)}` : '已记录，待补数值') : (st.isDialysisDay ? '尚未记录' : ''),
          badgeHtml: st.session ? badge(st.session.missed ? '漏透' : '已记录', st.session.missed ? 'bad' : 'ok')
            : (st.isDialysisDay ? badge('待记录', 'warn') : '')
        })}
        ${listRow({
          l1: '最近化验',
          l2: st.lastLabDate ? `${st.lastLabDate} ${st.labDaysAgo != null ? `（${st.labDaysAgo} 天前）` : ''}` : '还没有化验记录',
          badgeHtml: st.labDaysAgo != null && st.labDaysAgo > 45 ? badge('超过45天', 'warn') : ''
        })}
        ${st.pendingChanges ? listRow({
          l1: '用药调整待复查', l2: `${st.pendingChanges} 条${st.overdueChanges ? `，其中 ${st.overdueChanges} 条已过期` : ''}`,
          badgeHtml: badge(st.overdueChanges ? '已过期' : '待复查', st.overdueChanges ? 'bad' : 'warn')
        }) : ''}
      </div>`
  });
  root.appendChild(host.firstElementChild);
}

/** 复诊摘要：一页纸，可打印 */
export function renderVisitSummary(root) {
  const s = store.get();
  const days = SUM_UI.days;
  const v = visitSummary({
    bp: store.allBp(), sessions: s.sessions, labs: s.labs,
    changes: s.medChanges, dryWeights: s.dryWeights, profile: s.profile,
    targets: s.targets,
    /* IDH 的症状证据记在档案级事件里（与趋势页同一来源） */
    events: s.events
  }, days);
  const has = v.bp.n || v.dialysis.total || v.labs.length;
  root.innerHTML = `
    ${card({
      title: '复诊摘要',
      more: `<button type="button" class="btn sm ghost" id="vsPrint">打印</button>`,
      body: `
        <div class="chart-tools">${segmented([{ id: '30', name: '近30天' }, { id: '90', name: '近90天' }, { id: '180', name: '近半年' }], String(days), 'data-vsdays')}</div>
        <div class="mt2 sub">${esc(v.from)} – ${esc(v.to)}。只列事实，不含用药建议。</div>
        ${has ? '' : `<div class="mt3">${empty({ icon: '▤', title: '该范围内还没有记录', desc: '换个时间范围，或先录入血压/透析/化验。' })}</div>`}
      `
    })}
    ${has ? `
    <div class="mt3"></div>
    ${card({
      title: '血压',
      body: `<div class="tiles c3">
        ${tile({ k: '记录', v: String(v.bp.n), unit: '条' })}
        ${tile({ k: '均值', v: v.bp.sys != null ? `${fmt(v.bp.sys, 0)}/${fmt(v.bp.dia, 0)}` : '—', sm: true })}
        ${tile({ k: '达标率', v: v.bp.okRate == null ? '—' : fmt(v.bp.okRate, 0), unit: '%' })}
      </div>
      <div class="mt2 sub">${v.bp.days} 天有记录；达标 ${v.bp.okN}/${v.bp.n} 条（高压&lt;140 且低压&lt;90）。</div>`
    })}
    <div class="mt3"></div>
    ${card({
      title: '透析',
      body: `<div class="tiles c3">
        ${tile({ k: '场次', v: `${v.dialysis.done}/${v.dialysis.total}`, sm: true })}
        ${tile({ k: '漏透', v: String(v.dialysis.missed), unit: '次', lvl: v.dialysis.missed ? 'bad' : '' })}
        ${tile({ k: '超滤率均值', v: v.dialysis.ufRateMean == null ? '—' : fmt(v.dialysis.ufRateMean, 1), sm: true })}
      </div>
      <div class="mt2 sub">超参考线 ${v.dialysis.ufRateOver}/${v.dialysis.ufRateN} 次（≤${REF.ufRate}）；
      IDH 成立 ${v.dialysis.idhN} 次（可判定 ${v.dialysis.judgeable} 次）；
      ${v.dialysis.ktvMean != null ? `Kt/V 均值 ${v.dialysis.ktvMean}（${v.dialysis.ktvN} 次）` : '无充分性数据'}。</div>`
    })}
    <div class="mt3"></div>
    ${card({
      title: '化验与干体重',
      body: `<div class="list">
        ${v.labs.length ? v.labs.map(L => listRow({ t: mdLabel(L.date), l1: `化验 ${L.n} 项` })).join('') : '<div class="sub">该范围无化验。</div>'}
        ${v.dryWeightChanges.map(x => listRow({ t: mdLabel(x.date), l1: `干体重 ${fmt(x.kg, 1)} kg`, l2: x.reason })).join('')}
      </div>`
    })}
    ${v.medChanges.length ? `<div class="mt3"></div>${card({
      title: '用药调整',
      body: `<div class="list">${v.medChanges.map(c => listRow({
        /* ★ 2026-12-11：listRow 内部已 esc，这里再 esc 会把 & < > 显示成实体 */
        t: mdLabel(c.date), l1: `${c.from || '—'} → ${c.to || '—'}`,
        l2: c.recheckDue ? `复查 ${c.recheckDue}` : '',
        badgeHtml: badge(c.st.state === 'reviewed' ? '已复核' : c.st.overdue ? '已过期' : '待复查', c.st.state === 'reviewed' ? 'ok' : c.st.overdue ? 'bad' : 'warn')
      })).join('')}</div>
      <div class="mt2 sub">待复查 ${v.pendingChanges} 条，已过期 ${v.overdueChanges} 条。</div>`
    })}` : ''}` : ''}
  `;
  $$('[data-vsdays]', root).forEach(b => b.onclick = () => { SUM_UI.days = Number(b.dataset.vsdays); renderVisitSummary(root); });
  const pb = $('#vsPrint', root);
  if (pb) pb.onclick = () => window.print();
}

/** 统一时间轴 */
const TL_PAGE = 80;                              // 首屏条数；再看就 40 条一跳
let TL_UI = { kind: '', shown: TL_PAGE, older: false };

/** 按自然日把一条记录归段（今天 / 昨天 / 最近 7 天 / 更早） */
function tlBucket(date, t) {
  const dk = date || dayKey(t);
  const dd = dayDiff(dk, todayKey());
  if (dd <= 0) return { key: 'today', label: '今天' };
  if (dd === 1) return { key: 'yesterday', label: '昨天' };
  if (dd < 7) return { key: 'week', label: '最近 7 天' };
  return { key: 'older', label: '更早' };
}

export function renderTimeline(root) {
  const s = store.get();
  const all = timeline({
    bp: store.allBp(), sessions: s.sessions, labs: s.labs,
    changes: s.medChanges, dryWeights: s.dryWeights, events: s.events
  }, 400);
  const rows = TL_UI.kind ? all.filter(x => x.kind === TL_UI.kind) : all;
  const kinds = [...new Set(all.map(x => x.kind))];
  const shown = rows.slice(0, TL_UI.shown);

  /* 已按时间降序，所以同一段必然连续；只在段首打一次标题，不重复 */
  const groups = [];
  shown.forEach(x => {
    const b = tlBucket(x.date, x.t);
    const last = groups[groups.length - 1];
    if (last && last.key === b.key) last.rows.push(x);
    else groups.push({ key: b.key, label: b.label, rows: [x] });
  });

  const rowHtml = x => {
    const w = tlWhen(x.t);
    const meta = [KIND_NAME[x.kind] || x.kind, x.sub, x.timed ? w.time : '', w.ago]
      .filter(Boolean).map(esc).join(' · ');
    return `
        <div class="tl-row k-${x.kind}">
          <span class="tl-date">${esc(mdLabel(x.date))}</span>
          <span class="tl-dot ${x.lvl}"></span>
          <div class="tl-main">
            <div class="tl-t">${esc(x.title)}${x.proj ? '<i class="tl-proj">投影</i>' : ''}</div>
            <div class="tl-s">${meta}</div>
          </div>
          <button type="button" class="btn sm ghost" data-tlgo="${x.kind}" aria-label="打开">›</button>
        </div>`;
  };

  const body = groups.map(g => {
    /* 「更早」默认收着：一进时间轴只铺最近几天的，想看再展开，不然整屏都是上月的事 */
    const folded = g.key === 'older' && !TL_UI.older;
    const head = g.key === 'older'
      ? `<div class="tl-grp"><button type="button" class="tl-grp-btn" data-tlolder aria-expanded="${!folded}">${esc(g.label)} · ${g.rows.length} 条 ${folded ? '▾' : '▴'}</button></div>`
      : `<div class="tl-grp">${esc(g.label)}<span class="sub">${g.rows.length} 条</span></div>`;
    return head + (folded ? '' : g.rows.map(rowHtml).join(''));
  }).join('');

  const rest = rows.length - shown.length;

  root.innerHTML = card({
    title: '时间轴',
    more: `<span class="sub">${rows.length} 条</span>`,
    body: `
      <div class="chips scroll" id="tlKinds">
        <button type="button" class="chip" data-tlk="" aria-pressed="${!TL_UI.kind}">全部</button>
        ${kinds.map(k => `<button type="button" class="chip" data-tlk="${k}" aria-pressed="${TL_UI.kind === k}">${esc(KIND_NAME[k] || k)}</button>`).join('')}
      </div>
      <div class="mt3">${rows.length
        ? `<div class="tl">${body}</div>
           ${rest > 0 ? `<button type="button" class="btn big ghost mt2" data-tlmore>再看 ${Math.min(40, rest)} 条（还有 ${rest} 条）</button>` : ''}`
        : empty({ icon: '⏱', title: '还没有记录', desc: '血压、透析、化验、用药调整都会按时间汇总在这里。' })}</div>
    `
  });
  $('#tlKinds', root).onclick = e => {
    const b = e.target.closest('[data-tlk]'); if (!b) return;
    TL_UI.kind = b.dataset.tlk;
    TL_UI.shown = TL_PAGE; TL_UI.older = false;     // 换筛选回到首屏，免得一进来就铺满
    renderTimeline(root);
  };
  const older = $('[data-tlolder]', root);
  if (older) older.onclick = () => { TL_UI.older = !TL_UI.older; renderTimeline(root); };
  const more = $('[data-tlmore]', root);
  if (more) more.onclick = () => { TL_UI.shown += 40; renderTimeline(root); };
  const HASH = { bp: '#/bp/today', dialysis: '#/dialysis/calendar', labs: '#/labs/archive', medchange: '#/labs/meds', drywt: '#/dialysis/rx', event: '#/me/summary' };
  $$('[data-tlgo]', root).forEach(b => b.onclick = () => { location.hash = HASH[b.dataset.tlgo] || '#/me/summary'; });
}