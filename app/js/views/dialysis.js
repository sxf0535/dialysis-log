/* ============================================================
   健康档案 · 透析板块
   ------------------------------------------------------------
   ★ 2026-12-05 第三次改版（用户定稿的「快录」流程）：
     原来一张卡是状态条 + 四个按钮，另一张卡是五格表单，同一屏两个
     「本次透析」，顺序还打架（下机按钮会清空刚填的脱水量，切个日期数字又回来）。
     现在一张卡，一条主线：
        填涨水量 → 点「开始透析」→ 涨水量入库、格子清空、切到脱水量
        → 填脱水量 → 点「结束透析」→ 脱水量入库、记下时刻、本场结束
     每一步落库，没有「保存」按钮；纵横都不丢数据。
     要改这一场任何东西 → 标题右侧「修改」打开底部抽屉（原五段表单整体搬进去）。
   ------------------------------------------------------------
   只读不推断的三条：
     · 状态只看 startAt / endAt，跟「五项填齐没有」无关（齐不齐是副标）；
     · 历史日期不给「开始」按钮：那会把此刻写到过去那天，窗口跨日；
     · 透析期血压上色靠算出来的时间窗（calc.windowOf），不靠标签。
   ============================================================ */
import { store } from '../store.js';
import { modLabel, SHIFT, MISSED_REASONS, emptySession, num, LIMITS, uid } from '../schema.js';
import {
  REF, ufRate, fmt, todayKey, addDays, mdLabel, thisMonth, shiftMonth,
  monthGrid, monthSummary, scheduleOf, isMissed, sessionDerived,
  phaseOf, windowOf, clockOf, durText, ts, hoursOf
} from '../calc.js';
import { $, $$, card, tile, empty, badge, listRow, esc, toast, openSheet, closeSheet, ICON_BACK } from '../ui/components.js';
import { initForm, renderForm, resetForm, MED_PRESETS } from './dialysisForm.js';
import { makeMedManager } from '../ui/medManager.js';
import { renderDialysisTrend, renderDialysisRx } from './dialysisTrend.js';
import { feeCard, bindFee } from './dialysisFee.js';
import { aiFillTake } from '../aiFill.js';

export function render(root, seg) {
  /* AI 的「去改」交接：日期可能不是今天，先切过去再画。
     放在路由分流之前，这样即使当前在日历/趋势段，也能直接落到本次表单上。 */
  const pf = aiFillTake('session');
  if (pf && pf.fields && pf.fields.date) sessionUI.date = pf.fields.date;
  if (seg === 'calendar') return renderCalendar(root);
  if (seg === 'trend') return renderTrend(root);
  if (seg === 'rx') return renderRx(root);
  const out = renderSession(root);
  if (pf) openEdit(root, sessionUI.date, pf.fields);
  return out;
}

/* ── 本次 ──
   默认打开今天（或最近一个排班日）的场次。
*/
let sessionUI = { date: '' };

/* ★ 2026-12-12：接血压页投影行「透析」跳转（ha:openSession 原来全仓库无监听，是死事件：
   跳转后 sessionUI.date 不更新，若之前停在别的日期会渲染错场次）。
   单文件构建里本模块 IIFE 加载即注册，事件跨视图可达。 */
if (typeof window !== 'undefined') {
  window.addEventListener('ha:openSession', e => {
    const d = e && e.detail && e.detail.date;
    if (!d) return;
    sessionUI.date = d;
    if (location.hash.indexOf('#/dialysis/session') === 0) {
      const root = document.getElementById('viewRoot');
      if (root) renderSession(root);
    }
  });
}

/** 快录的暂存：正在键入的数字（一按按钮就落库并清空）
 *  ★ 12-06：加 `dw`（干体重）。它是**本场用的干体重**，不是档案里的那个 ——
 *    医生调整后，这一场按新值算超滤率/间期增重，不必为了改一个数去动档案。
 *    落库位置是 `session.rx.dryWt`（`summaryBlock` 与 `sessionDerived` 早就在读它，只是
 *    以前没有任何写入入口，等于恒为空）。`q.dw` 为空时显示档案干体重（预设）。 */
let q = { date: '', slot: 'gain', dw: '', gain: '', uf: '' };

/** 默认日期：**永远是今天**。
 *  ★ 2026-12-05：原来在「今天没场次、今天也不是排班日」时会自动回退到最近一个
 *    已过去的排班日，于是非透析日打开会落在上一场的只读小结上，键盘不见了 ——
 *    用户以为页面卡住、录不了。录入面留给今天，往前的记录用 ‹ › 或「最近场次」看。 */
function pickDate() {
  return todayKey();
}

/** 取该日的场次；没有就按排班给一个空场次骨架（不写库） */
function baseSession(date) {
  const ses = store.sessionOn(date);
  if (ses) return JSON.parse(JSON.stringify(ses));
  const sch = scheduleOf(store.get().profile, date);
  return emptySession(date, sch.shift || '');
}

/** 写库：合并字段 → 由时间戳定状态 → 存。所有快录动作都走这里。
 *  ★ upsertSession 不归一 status，状态必须在这里按 startAt/endAt 自己写，
 *    否则「有开始无结束」会带着旧值 done，日历显示成已记录。 */
function commit(date, patch, msg) {
  const base = baseSession(date);
  Object.assign(base, patch);
  base.missed = false;
  if (base.status === 'missed') base.status = 'done';
  if (base.startAt && !base.endAt) base.status = 'running';
  else if (base.endAt) base.status = base.status === 'partial' ? 'partial' : 'done';
  else base.status = base.status === 'partial' ? 'partial' : 'done';
  const saved = store.upsertSession(base);
  if (msg) toast(msg);
  return saved;
}

/** 记下上机：涨水量入库 + 开始时刻。
 *  涨水量写 pre.gain（kg），拟脱水 rx.targetUf 跟着换算成 mL —— 脱到干体重所需。
 *  fresh=true 表示今天那场已结束、这是另记一场：脱水量、时长、用药一并清掉，
 *  否则新一场会带着上一场的脱水值，超滤率直接算错。
 *  ★ 12-06：`dwKg` 是这一场用的干体重，写 `rx.dryWt`（`sessionDerived` / 「最近场次」
 *    读的就是它）。传 null 表示没改，沿用原值 —— 不因为"这次没碰"就把处方值抹掉。 */
function startHd(root, date, gainKg, fresh = false, dwKg = null) {
  const nowIso = new Date().toISOString();
  const base = baseSession(date);
  const rx = Object.assign({}, base.rx, { targetUf: Math.round(gainKg * 1000) });
  if (dwKg != null) rx.dryWt = dwKg;
  const patch = {
    startAt: nowIso, startAtSrc: 'manual', endAt: '', endAtSrc: '',
    pre: Object.assign({}, base.pre, { gain: gainKg }),
    rx,
    post: fresh
      ? Object.assign({}, base.post, { actualUf: null, durationActual: null, durationSrc: '' })
      : Object.assign({}, base.post, { durationActual: null, durationSrc: '' })
  };
  if (fresh) patch.medsGiven = [];
  commit(date, patch, `已开始 · ${clockOf(nowIso)}`);
  q.gain = '';
  q.slot = 'uf';
  renderSession(root);
}

/** 记下机：脱水量入库 + 结束时刻，时长 = 下机 − 上机（人改过才以人为准）。
 *  ★ 时长在这里算，不让它独立手填：开始时刻、结束时刻、时长三个数里只有两个是真的，
 *    手填第三个迟早和时刻对不上（改了时刻忘了改时长，超滤率就算错）。
 *    算出来不足 15 分钟的（两下误触）留空，宁可空着也不写一个 4 位数的超滤率。
 *  ★ 12-06：透析中若改过干体重，这里一起落库（开始那一刻还没定下来，结束才算这场的）。 */
function endHd(root, date, ufKg, dwKg = null) {
  const nowIso = new Date().toISOString();
  const base = baseSession(date);
  const st = ts(base.startAt);
  const h = st != null ? (ts(nowIso) - st) / 3600000 : null;
  const dur = h != null && h >= 0.25 ? Math.round(h * 10) / 10 : null;
  const patch = {
    endAt: nowIso, endAtSrc: 'manual',
    post: Object.assign({}, base.post, {
      actualUf: Math.round(ufKg * 1000), durationActual: dur, durationSrc: ''
    })
  };
  if (dwKg != null) patch.rx = Object.assign({}, base.rx, { dryWt: dwKg });
  commit(date, patch, `已结束 · ${clockOf(nowIso)}${dur != null ? ` · ${fmt(dur, 1)} h` : ''}`);
  q.uf = '';
  renderSession(root);
}

/** 本次用药：点一下即入库（促红素、铁剂多在下机前给，等「保存」容易忘） */
function toggleMed(root, date, medId) {
  const p = (store.get().meds || []).find(x => x && x.id === medId && x.scope === 'dialysis' && !x.end);
  if (!p) return;
  const base = baseSession(date);
  const list = Array.isArray(base.medsGiven) ? base.medsGiven.slice() : [];
  const i = list.findIndex(m => m && (m.medId ? m.medId === p.id : m.name === p.name));
  if (i >= 0) list.splice(i, 1);
  else list.push({ medId: p.id, name: p.name, dose: p.dose, unit: p.unit });
  commit(date, { medsGiven: list },
    i >= 0 ? `已移除 ${p.name}` : `已记 ${p.name}${p.dose ? ' ' + p.dose + p.unit : ''}`);
  renderSession(root);
}

/** 这场有没有真实测量值（涨水量 / 脱水量）。
 *  只看这两个：时长、血流量有预设值，空场次也会被预填，不能当「做过透析」的证据。
 *  用来区分「真没上机」和「填了数却没记时间」。 */
function hasMeasures(ses) {
  return !!(ses && ((ses.pre && ses.pre.gain != null) || (ses.post && ses.post.actualUf != null)));
}

/** 状态行：什么时候上机、下机、多久 —— 卡片里唯一的一行事实 */
function statusLine(ses, date) {
  const ph = ses ? phaseOf(ses) : 'idle';
  const st = ses ? clockOf(ses.startAt) : '';
  const en = ses ? clockOf(ses.endAt) : '';
  if (ph === 'running') {
    const t0 = ts(ses.startAt);
    const now = t0 != null ? Date.now() - t0 : null;
    const long = now != null && now > 8 * 3600000;
    return `<div class="hdline run"><span class="dot" aria-hidden="true"></span>
      <b>透析中</b><span class="tm">${esc(st)}</span><span>开始</span>
      ${now != null && now > 0 ? `<span>· 已 ${esc(durText(now))}</span>` : ''}
      ${long ? '<span>· 忘了点结束？</span>' : ''}</div>`;
  }
  if (ph === 'ended') {
    if (st && en) {
      const w = windowOf(ses);
      return `<div class="hdline done"><span class="dot" aria-hidden="true"></span>
        <b>已结束</b><span class="tm">${esc(st)}–${esc(en)}</span>
        ${w ? `<span>· 共 ${esc(durText(w.end - w.start))}</span>` : ''}</div>`;
    }
    if (en) return `<div class="hdline done"><span class="dot" aria-hidden="true"></span>
        <b>已结束</b><span class="tm">${esc(en)}</span><span>下机 · 开始时间未记录</span></div>`;
    if (st) return `<div class="hdline done"><span class="dot" aria-hidden="true"></span>
        <b>已结束</b><span class="tm">${esc(st)}</span><span>开始 · 结束时间未记录</span></div>`;
    return `<div class="hdline done"><span class="dot" aria-hidden="true"></span>
      <b>已记录</b><span>时间未知</span></div>`;
  }
  /* 填了数、却没有时间戳：说「未开始」会跟卡片里的数字打架（原来那套「已记录·时间未知」） */
  if (hasMeasures(ses)) {
    return `<div class="hdline"><span class="dot" aria-hidden="true"></span>
      <b>已记录</b><span>时间未知 · 点「开始透析」补上机时刻，或在「修改」里补时间段</span></div>`;
  }
  return `<div class="hdline"><span class="dot" aria-hidden="true"></span>
    <b>未开始</b><span>${date === todayKey() ? '还没上机' : '这天没有时间记录'}</span></div>`;
}

/** 当前键盘写到哪一格（渲染与接线共用一份，否则两处会各自漂移）
 *  干体重是用户主动选的（`q.slot`），其余按状态给默认：透析中＝脱水量，否则＝涨水量。 */
function quickCurKey(q, ph) {
  /* ★ 2026-12-12：结束后干体重格只读 —— q.slot 残留 'dw' 时键盘会写进看不见的格子，
     看似失灵。按可用格回退（与点格子的 usable 守卫同口径）。 */
  if (q.slot === 'dw' && quickUsable(ph).includes('dw')) return 'dw';
  return ph === 'running' ? 'uf' : 'gain';
}

/** 哪几格可以点（点不动的格子会置灰）：透析中能改干体重和脱水量；
 *  已结束只剩"记下一场"的涨水量 —— 这一场的数值要改走「修改」。 */
function quickUsable(ph) {
  if (ph === 'running') return ['dw', 'uf'];
  if (ph === 'ended') return ['gain'];
  return ['dw', 'gain'];
}

/** 快录三格（干体重 / 涨水量 / 脱水量）+ 12 键键盘 + 一个主按钮。
 *  键盘与首页血压页同尺寸同布局：1-9 / . 0 ⌫，正好四行，不做「下一项」也不做
 *  「清空」——退格就够；清空放在键盘下那一行右侧。
 *  ★ 2026-12-05：结束透析后不再把这一套收起来（原来变成只读小结，人以为卡住了、
 *    也回不到「能录」的样子）。现在结束＝数据落库 + 这一套**回到初始状态**：
 *    格子空着、干体重仍是处方的、按钮回到「开始透析」。今天已记录的那一场用
 *    上面一行小结交代（涨水/脱水/超滤率/用药），要改点「修改」。
 *  ★ 2026-12-06 用户要求：涨水量前面加「干体重」（预设为档案值），三格与血压页
 *    对应三格同宽同高（都用 `.slots` 三列，不再单独写 c2）。 */
function quickBlock(ses, date) {
  const ph = ses ? phaseOf(ses) : 'idle';
  const running = ph === 'running';
  const ended = ph === 'ended';
  const storeGain = ses && ses.pre && ses.pre.gain != null ? String(fmt(ses.pre.gain, 1)) : '';
  const storeUf = ses && ses.post && ses.post.actualUf != null ? String(fmt(ses.post.actualUf / 1000, 1)) : '';
  /* 已结束：库里那场的值不再回填到格子里 —— 格子属于下一场，空着才对 */
  const gain = ended ? q.gain : (q.gain !== '' ? q.gain : storeGain);
  const uf = ended ? q.uf : (q.uf !== '' ? q.uf : storeUf);
  /* 干体重：本场值优先（rx.dryWt），其次档案里的干体重（勾选记录时预填的就是它）。
     已结束时只显示那场的值、不给改（改走「修改」）—— 与脱水量同一条规矩。 */
  const dwStored = (ses && ses.rx && ses.rx.dryWt != null)
    ? String(fmt(ses.rx.dryWt, 1))
    : (store.currentDryWt() != null ? String(fmt(store.currentDryWt(), 1)) : '');
  const dw = ended ? dwStored : (q.dw !== '' ? q.dw : dwStored);
  const ready = running ? num(uf) != null : num(gain) != null;
  /* ★ 2026-12-05 晚：状态不再单独占一行（它会随状态出现/消失，键盘位置就跟着跳）。
     三个状态都说在键盘下这一行里，卡片从标题到键盘的距离恒定 ——
     与血压页「记一笔」逐像素对齐，切页时键盘像没动过。 */
  const stateTxt = running
    ? (() => {
        const t0 = ts(ses.startAt);
        const now = t0 != null ? Date.now() - t0 : null;
        const long = now != null && now > 8 * 3600000;
        return `透析中 ${clockOf(ses.startAt)} 开始${now != null && now > 0 ? ` · 已 ${durText(now)}` : ''}${long ? ' · 忘了点结束？' : ''}`;
      })()
    : ended
      ? '这场已记下 · 可直接记下一场'
      : '未开始 · 填涨水量后点「开始透析」';
  const curr = quickCurKey(q, ph);
  const usable = quickUsable(ph);
  const cell = (key, name, val) => `<div class="slot" role="tab" data-qk="${key}"
      tabindex="0" aria-selected="${key === curr}" aria-disabled="${!usable.includes(key)}">
      <div class="k">${name}</div>
      <div class="v${val ? '' : ' ph'}">${esc(val || '—')}</div>
      <div class="u">kg</div>
    </div>`;
  return `
    <div class="slots" role="tablist" aria-label="本次透析录入">
      ${cell('dw', '干体重', dw)}
      ${cell('gain', '涨水量', gain)}
      ${cell('uf', '脱水量', uf)}
    </div>
    <div class="mt2 numpad dec compact" id="qPad">
      ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" data-qkey="${n}">${n}</button>`).join('')}
      <button type="button" class="fn dot" data-qkey="." aria-label="小数点">.</button>
      <button type="button" data-qkey="0">0</button>
      <button type="button" class="fn" data-qkey="back" aria-label="退格">${ICON_BACK}</button>
    </div>
    <div class="mt2 padln">
      <span class="sub" id="qHint">${esc(stateTxt)}</span>
      <button type="button" class="btn sm ghost" id="qClear">清空</button>
    </div>
    ${medBlock(ses, ended)}
    <button type="button" class="btn primary big mt2" id="qMain"${ready ? '' : ' disabled'}>
      ${running ? '结束透析' : '开始透析'}</button>`;
}

/** 用药区：与血压页「记下服了什么药」同位置、同高度（.chips.hdmeds 锁 80px 两行）。
 *  ★ 2026-12-05 用户要求：「血压页数字键下面正好是用药名称，透析页也放」——
 *    这样两页切来切去时键盘、药名、主按钮都在同一水平线上。
 *  已结束：这一场的药已经定了，显示成只读 chip（点了会改到已存的记录里，所以不给按），
 *          要改去「最近场次」那一行的「修改」。 */
function hdActive() { return (store.get().meds || []).filter(m => m && m.scope === 'dialysis' && !m.end); }
/* ★2026-12-12：透析用药并入可管理清单。首次进透析页把预设（MED_PRESETS）按固定 id 一次性种子进
   meds[]（scope='dialysis'），之后用户可改/停用/删除，删了不复活（prefs 标记 + 尊重墓碑）。
   仅视图层种子，不进 store.init —— 免得污染 Node 逻辑测试。 */
function ensureHdSeed() {
  const st = store.get(); const prefs = st.prefs || {};
  if (prefs.dialysisSeeded) return;
  MED_PRESETS.forEach(x => store.upsertMed({ id: x.id, name: x.name, scope: 'dialysis',
    dose: x.dose, unit: x.unit, freq: '', start: '', end: '', metricId: '', note: x.note }));
  store.setPrefs({ dialysisSeeded: true });
}
const hdMgr = makeMedManager({ scope: 'dialysis', sheetId: 'hdMedSheet', p: 'hd',
  today: () => todayKey(), picked: new Set(),
  fields: ['name', 'dose', 'unit', 'freq', 'note'], candidates: MED_PRESETS,
  onChange: root => renderSession(root),
  title: { add: '新增透析用药', edit: '编辑透析用药', manage: '管理透析用药' } });

function medBlock(ses, ended) {
  const menu = hdActive();
  if (ended) {
    /* 已结束也把清单摆满：只列"给过的那两个"会在 84px 的框里留一大片空 ——
       框高必须与血压页一致（对齐的前提），所以用「全列 + 高亮给过的」把位置填满。 */
    const given = ((ses && ses.medsGiven) || []);
    const on = new Set(given.map(m => m && m.name).filter(Boolean));
    const names = new Set(menu.map(m => m.name));
    const extra = given.filter(m => m && !names.has(m.name));
    return `<div class="mt2 chips hdmeds">
      ${menu.map(p => `<span class="chip ro${on.has(p.name) ? ' on' : ''}">${esc(p.name)}${p.dose ? ' ' + esc(p.dose) + esc(p.unit) : ''}</span>`).join('')}
      ${extra.map(m => `<span class="chip ro on">${esc(m.name)}${m.dose ? ' ' + esc(m.dose) + esc(m.unit) : ''}</span>`).join('')}
      <button type="button" class="chip" id="hdMedManage" aria-label="管理透析用药清单">⚙ 管理</button>
    </div>
    <div class="medhint">高亮＝这一场给过 · 要改去「最近场次」那行的「修改」</div>`;
  }
  return `<div class="mt2 chips hdmeds" id="qMeds">
    ${menu.map(p => {
      const on = (ses && (ses.medsGiven || []).some(m => m && m.name === p.name));
      return `<button type="button" class="chip" data-qmed="${esc(p.id)}" aria-pressed="${on}">${esc(p.name)}${p.dose ? ' ' + esc(p.dose) + esc(p.unit) : ''}</button>`;
    }).join('')}
    <button type="button" class="chip" id="hdMedManage" aria-label="管理透析用药清单">⚙ 管理</button>
  </div>
  <div class="medhint">点药名可多选（不选＝这次未记录给药）·「⚙ 管理」增删改清单</div>`;
}

/** 今天这场已记录之后的一行小结（值都在库里，不是刚敲的）——
 *  ★ 2026-12-05 晚：不再挂在键盘上方。它会把键盘往下推一格，而且这一场的数据
 *    本来就该落到「最近场次」里去（那里每行是同一件事的正式说法）。
 *    键盘要复位给"下一场"，所以记录不进录入区，只进列表。 */

/** 已结束/历史场次：只读小结（数字都从库里来，不是刚才敲的） */
function summaryBlock(ses, date) {
  const dw = ses && ses.rx && ses.rx.dryWt != null ? ses.rx.dryWt : store.currentDryWt();
  const d = sessionDerived(ses || {}, { dryWt: dw, lastPost: store.lastPostBefore(date) });
  const gain = ses && ses.pre && ses.pre.gain != null ? ses.pre.gain : null;
  const ufKg = ses && ses.post && ses.post.actualUf != null ? ses.post.actualUf / 1000 : null;
  const h = ses ? hoursOf(ses, ses.rx && ses.rx.hours) : { h: null, from: null };
  const rate = ufKg != null && dw != null && h.h ? ufRate(ufKg * 1000, dw, h.h) : null;
  const meds = ((ses && ses.medsGiven) || []);
  const row = (k, v, note, b) => `<div class="dv-row"><span class="dv-rk">${esc(k)}</span>
    <span class="dv-rv">${esc(v)}</span>${note ? `<span class="dv-rn">${esc(note)}</span>` : ''}${b || ''}</div>`;
  const has = gain != null || ufKg != null;
  if (!has) {
    return `<div class="sub">${date === todayKey()
      ? '点「修改」可以补录这次透析（时间段、涨水量、脱水量）。'
      : '这天没有透析数值。要补录就点「修改」。'}</div>`;
  }
  return `<div class="derive hd-sum">
      ${row('涨水量', gain != null ? `${fmt(gain, 1)} kg` : '—',
        d.idwgPct != null ? `占干体重 ${fmt(d.idwgPct, 1)}%` : '',
        d.idwgPct != null ? badge(d.idwgPct >= REF.idwgPct ? `≥${REF.idwgPct}%` : `<${REF.idwgPct}%`, d.idwgPct >= REF.idwgPct ? 'warn' : 'ok') : '')}
      ${row('脱水量', ufKg != null ? `${fmt(ufKg, 1)} kg` : '—',
        ufKg != null && gain != null ? `差 ${fmt(Math.abs(gain - ufKg), 1)} kg` : '')}
      ${row('超滤率', rate != null ? `${fmt(rate, 1)} mL/kg/h` : '—',
        h.h != null ? `按 ${fmt(h.h, 1)} h${h.from === 'plan' ? '（处方）' : ''} 算` : '',
        rate != null ? badge(rate > REF.ufRate ? '高于参考线' : '在参考线内', rate > REF.ufRate ? 'bad' : 'ok') : '')}
      ${row('干体重', dw != null ? `${fmt(dw, 1)} kg` : '—',
        dw == null ? '未设置' : (ses && ses.rx && ses.rx.dryWt != null ? '本场使用' : '来自档案'))}
    </div>
    ${meds.length ? `<div class="mt2 chips">${meds.map(m =>
      `<span class="chip ro">${esc(m.name)}${m.dose ? ' ' + esc(m.dose) + esc(m.unit) : ''}</span>`).join('')}</div>` : ''}
    <div class="mt2 hint">这一场已结束。要改数值、时间段或用药点「修改」；这次不算了就点「删除」。</div>`;
}

/** 快录接线：键盘 → 当前格；主按钮 → 落库 */
function bindQuick(root, date, ses) {
  const ph = ses ? phaseOf(ses) : 'idle';
  const running = ph === 'running';
  const ended = ph === 'ended';
  const usable = quickUsable(ph);
  /* 主按钮只看它自己那一项（涨水量 / 脱水量）—— 不能跟着干体重变，
     否则改个干体重就把「开始透析」点亮了。 */
  const primary = running ? 'uf' : 'gain';
  const dwStored = (ses && ses.rx && ses.rx.dryWt != null)
    ? String(fmt(ses.rx.dryWt, 1))
    : (store.currentDryWt() != null ? String(fmt(store.currentDryWt(), 1)) : '');
  /* 已结束时格子只认「正在敲的数」，不再回显库里那场的值 */
  const shown = k => {
    if (k === 'dw') return ended ? dwStored : (q.dw !== '' ? q.dw : dwStored);
    if (ended) return q[k];
    if (q[k] !== '') return q[k];
    if (k === 'gain') return ses && ses.pre && ses.pre.gain != null ? fmt(ses.pre.gain, 1) : '';
    return ses && ses.post && ses.post.actualUf != null ? fmt(ses.post.actualUf / 1000, 1) : '';
  };
  const paint = () => {
    const curr = quickCurKey(q, ph);
    $$('[data-qk]', root).forEach(el => {
      const k = el.dataset.qk;
      el.setAttribute('aria-selected', String(k === curr));
      el.setAttribute('aria-disabled', String(!usable.includes(k)));
      const v = $('.v', el);
      const val = shown(k);
      v.textContent = val || '—';
      v.classList.toggle('ph', !val);
    });
    const btn = $('#qMain', root);
    if (btn) btn.disabled = num(shown(primary)) == null;
  };

  /* 点格子换输入目标（干体重也能改，不只是"看着"） */
  $$('[data-qk]', root).forEach(el => {
    const pick = () => {
      if (!usable.includes(el.dataset.qk)) return;
      q.slot = el.dataset.qk;
      paint();
    };
    el.onclick = pick;
    el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } };
  });

  const pad = $('#qPad', root);
  if (pad) pad.onclick = e => {
    const b = e.target.closest('[data-qkey]'); if (!b) return;
    const k = b.dataset.qkey;
    const cur = quickCurKey(q, ph);
    const maxInt = cur === 'dw' ? 3 : 2;   // 干体重可能上百公斤
    let v = q[cur];
    if (k === 'back') v = v.slice(0, -1);
    else if (k === '.') { if (!v.includes('.')) v = (v || '0') + '.'; }
    else {
      const [ip, dp] = v.split('.');
      if (v.includes('.')) { if ((dp || '').length < 1) v += k; }
      else if ((ip || '').length < maxInt) v += k;
    }
    q[cur] = v;
    paint();
  };
  /* 清空的是当前格；干体重清空 = 回到档案预设值 */
  const cl = $('#qClear', root);
  if (cl) cl.onclick = () => { q[quickCurKey(q, ph)] = ''; paint(); };

  const main = $('#qMain', root);
  if (main) main.onclick = () => {
    const dwKg = num(shown('dw'));
    /* ★ 2026-12-10：范围与处方页、schema 的 LIMITS.wt 统一（原来这里是 20–150，处方页是 20–200） */
    if (dwKg != null && (dwKg < LIMITS.wt[0] || dwKg > LIMITS.wt[1])) {
      toast(`干体重 ${dwKg} 超出可录入范围 ${LIMITS.wt.join('–')} kg，请核对`); return;
    }
    if (running) {
      const val = num(shown('uf'));
      if (val == null) { toast('先填脱水量'); return; }
      if (val < 0 || val > 8) { toast(`脱水量 ${val} 超出可录入范围 0–8 kg，请核对`); return; }
      endHd(root, date, val, dwKg);
    } else {
      const val = num(shown('gain'));
      if (val == null) { toast('先填涨水量'); return; }
      if (val < 0 || val > 30) { toast(`涨水量 ${val} 超出可录入范围 0–30 kg，请核对`); return; }
      /* 今天已经有一场：再按开始就是「另记一场」，同一个日期只有一条记录，
         所以必须说清楚会替换，不能默默把刚存的那场改成新一轮。 */
      if (ended) {
        const st = clockOf(ses.startAt), en = clockOf(ses.endAt);
        if (!confirm(`今天已经记过一场（${st && en ? st + '–' + en : '时间未记'}）。\n再按「开始」会另记一场，今天这条记录会被新的一场替换。确定？`)) return;
      }
      startHd(root, date, val, ended, dwKg);
    }
  };

  const meds = $('#qMeds', root);
  if (meds) meds.onclick = e => {
    const b = e.target.closest('[data-qmed]'); if (!b) return;
    toggleMed(root, date, b.dataset.qmed);
  };
  const hmc = $('#hdMedManage', root); if (hmc) hmc.onclick = () => hdMgr.openManageSheet(root);
}

function renderSession(root) {
  ensureHdSeed();
  const s = store.get();
  const dw = store.currentDryWt();   // 卡片底部提示用（档案值，不是本场值）
  if (!sessionUI.date) sessionUI.date = pickDate();
  const date = sessionUI.date;
  const ses = store.sessionOn(date);
  const sch = scheduleOf(s.profile, date);
  if (q.date !== date) q = { date, slot: 'gain', dw: '', gain: '', uf: '' };

  /* 漏透场次不进快录，给专门提示 */
  if (ses && isMissed(ses)) {
    root.innerHTML = `
      ${card({
        title: '透析记录',
        more: dateNav(date),
        body: `<div class="sub">${esc(mdLabel(date))} 已记为<b>漏透</b>，不录入体重与脱水量。</div>
          <div class="mt3 row wrap">
            <button type="button" class="btn sm" id="sUnmiss">改为已完成并录入</button>
            <button type="button" class="btn sm ghost danger" id="sDel">删除这条</button>
            <button type="button" class="btn sm ghost" id="sGoCal">看日历</button>
          </div>`
      })}
      <div class="mt3"></div>
      ${recentCard(s)}`;
    $('#sUnmiss', root).onclick = () => {
      store.upsertSession(Object.assign({}, ses, { status: 'done', missed: false, missedReason: '' }));
      renderSession(root); toast('已改为已完成，可录入数值');
    };
    $('#sDel', root).onclick = () => removeSession(root, date, ses);
    $('#sGoCal', root).onclick = () => { location.hash = '#/dialysis/calendar'; };
    bindDateNav(root);
    bindGoto(root);
    return;
  }

  /* 今天永远给录入面（就绪状态），只有别的日期才是只读小结：
     结束后把键盘收起来，人会以为「卡住了、录不了了」——用户 2026-12-05 的原话。 */
  const canQuick = date === todayKey();
  /* ★ 2026-12-05 晚：今天这一场已经结束了 → 上面这张卡只留「录入下一场」用的东西。
     键盘跟已结束的那一场没有任何关系，顶着「已结束 08:30–11:30 修改 删除」会让人
     以为下面填的是这一场（用户截图指出的）。所以状态行与「修改/删除」都撤掉，
     这一场的改动入口落到「最近场次」里它自己那一行上。 */
  const topEnded = canQuick && !!ses && phaseOf(ses) === 'ended';
  /* 已保存的场次才给「修改 / 删除」：空白的日期上挂着删除按钮，会让人以为删得掉什么 */
  const saved = !!ses && (hasMeasures(ses) || !!ses.startAt || !!ses.endAt);
  const acts = `<div class="row">
      ${dateNav(date)}
      ${topEnded ? ''
        : saved ? `<button type="button" class="btn sm ghost" id="hdEdit">修改</button>
          <button type="button" class="btn sm ghost danger" id="hdDel">删除</button>`
        : `<button type="button" class="btn sm ghost" id="hdEdit" title="补录这次的数据">补录</button>`}
    </div>`;
  /* ★ 今天这一页的状态写在键盘下那一行（quickBlock 里的 stateTxt），
     所以状态行只在「历史 / 只读小结页」出现 —— 那里没有键盘，位置跳不跳无所谓。 */
  const body = `${canQuick ? '' : statusLine(ses, date)}
    ${canQuick ? quickBlock(ses, date) : summaryBlock(ses, date)}
    <div class="mt2 sub">${sch.isScheduled ? '这天是排班日' : '这天不在排班内'}${dw != null ? ` · 档案干体重 ${fmt(dw, 1)} kg` : ' · 干体重未设置'}</div>`;

  root.innerHTML = `
    ${card({ cls: 'hd-card', title: '透析记录', more: acts, body })}
    <div class="mt3"></div>
    ${feeCard(date)}
    <div class="mt3"></div>
    ${recentCard(s)}`;

  if (canQuick) bindQuick(root, date, ses);
  bindFee(root, date, () => renderSession(root));
  if ($('#hdEdit', root)) $('#hdEdit', root).onclick = () => openEdit(root, date);
  if ($('#hdDel', root)) $('#hdDel', root).onclick = () => removeSession(root, date, ses);
  bindDateNav(root);
  bindGoto(root);
}

/** 「修改」抽屉：原五段表单整体搬进来
 *  @param {object} prefill AI 交接过来的字段（可选）：只覆盖给了值的槽位 */
function openEdit(root, date, prefill) {
  const el = ensureHdSheet();
  initForm(date, store.sessionOn(date), prefill);
  el.innerHTML = `
    <div class="grip" aria-hidden="true"></div>
    <div class="sheet-hd"><h2>修改 · ${esc(mdLabel(date))}</h2>
      <button type="button" class="btn sm ghost" id="hdSheetClose">关闭</button></div>
    <div id="hdFormHost"></div>`;
  /* 关闭按钮 / 保存走 done；Esc、点遮罩、路由切换由 closeSheet 触发 __onClose（见 components.closeSheet）——
     ★ 2026-12-10：原来只有 done 会 resetForm，Esc 与遮罩关掉后脏标记一直留着。 */
  el.__onClose = () => { resetForm(); };
  const done = () => { closeSheet('hdSheet'); renderSession(root); };
  renderForm($('#hdFormHost', el), done);
  $('#hdSheetClose', el).onclick = done;
  openSheet('hdSheet');
}

function ensureHdSheet() {
  let el = document.getElementById('hdSheet');
  if (el) return el;
  el = document.createElement('div');
  el.className = 'sheet'; el.id = 'hdSheet';
  el.setAttribute('hidden', '');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', '修改透析记录');
  document.body.appendChild(el);
  return el;
}

/** 删除整条场次（页面右上「删除」、最近场次每行的 ✕、日历日详情三处共用）。
 *  confirm 由浏览器给，删掉不可撤销 —— 单人站点没有回收站，问一句更稳妥。 */
function removeSession(root, date, ses) {
  if (!ses) return;
  if (!confirm(`删除 ${mdLabel(date)} 这次透析？\n数值、时间段、用药都会一起删掉，不能撤销。`)) return;
  store.removeSession(ses.id);
  /* 刚敲进去还没落库的数字也一并清掉，否则删完格子里还挂着一半。
     ★ 2026-12-10：原来漏了 dw。删的正是当前显示那天的场次时 q.date === date，
     不会触发下面 renderSession 的重置，「干体重」格于是是 undefined，按任意键就抛 TypeError。 */
  q = { date, slot: 'gain', dw: '', gain: '', uf: '' };
  renderSession(root);
  toast(`已删除 ${mdLabel(date)} 的透析记录`);
}

/** 「修改 / ✕」接线（最近场次卡片在多个分支复用）
 *  ★ 2026-12-05 晚：「修改」从卡片标题行搬到每一行上 —— 结束后上面那张卡是给
 *    下一场用的，改这一场要改哪一场就点哪一行。
 *  ★ 2026-12-06：删了卡头的「日历」按钮 —— 分段 tab 里本来就有「日历」，
 *    同屏两个去同一个地方的入口。 */
function bindGoto(root) {
  $$('[data-edit]', root).forEach(b => b.onclick = () => openEdit(root, b.dataset.edit));
  $$('[data-del]', root).forEach(b => b.onclick = () => {
    const date = b.dataset.del;
    removeSession(root, date, store.sessionOn(date));
  });
}

function dateNav(date) {
  return `<div class="row">
    <button type="button" class="btn sm ghost" id="sPrev" aria-label="前一天">‹</button>
    <span class="sub">${esc(mdLabel(date))}</span>
    <button type="button" class="btn sm ghost" id="sNext" aria-label="后一天">›</button>
  </div>`;
}
function bindDateNav(root) {
  const p = $('#sPrev', root), n = $('#sNext', root);
  if (p) p.onclick = () => { sessionUI.date = addDays(sessionUI.date, -1); renderSession(root); };
  if (n) n.onclick = () => { sessionUI.date = addDays(sessionUI.date, 1); renderSession(root); };
}
function recentCard(s) {
  const list = s.sessions.slice(-6).reverse();
  return card({
    title: '最近场次',
    body: list.length
      ? `<div class="list">${list.map(x => {
          const missed = isMissed(x);
          const ph = phaseOf(x);
          /* 干体重口径：本场 `rx.dryWt` 优先，其次档案当前值。原来一律用档案值，
             导致本场改过干体重后，列表里的超滤率与详情对不上。 */
          const d = sessionDerived(x, {
            dryWt: x.rx && x.rx.dryWt != null ? x.rx.dryWt : store.currentDryWt(),
            lastPost: store.lastPostBefore(x.date)
          });
          const range = x.startAt && x.endAt ? `${clockOf(x.startAt)}–${clockOf(x.endAt)}`
            : (x.startAt ? `${clockOf(x.startAt)} 开始` : '');
          const bg = missed ? badge('漏透', 'bad')
            : ph === 'running' ? badge('透析中')
            : ph === 'ended' && x.status === 'partial' ? badge('提前下机', 'warn')
            /* 正常结束不挂徽章（2026-12-05）：一个「已结束」占掉 60px，390 宽下正文只剩
               十三四个字，时段和超滤率都被折断。徽章留给「要人注意」的那几种状态。 */
            : ph === 'ended' ? ''
            : hasMeasures(x) ? badge('时间未记')
            : badge('未开始');
          /* 这一场的数值：涨水 / 脱水 / 超滤率。结束时键盘上方那个小结并到这里了，
             一处只有一个说法（用户 2026-12-05：结束就把数据放键盘下面、放最近场次）。
             分两行放：第二行时段 + 超滤率（短，一行放得下），第三行数值 + 用药
             （用药单行截断）—— 挤在一行会在「脱」「水」这种地方折开。 */
          const gainKg = x.pre && x.pre.gain != null ? x.pre.gain : null;
          const ufKg = x.post && x.post.actualUf != null ? x.post.actualUf / 1000 : null;
          const nums = [
            gainKg != null ? `涨水 ${fmt(gainKg, 1)}` : '',
            ufKg != null ? `脱水 ${fmt(ufKg, 1)}` : ''
          ].filter(Boolean).join(' / ');
          const meds = (x.medsGiven || [])
            .map(m => `${(m && m.name) || '?'}${m && m.dose ? ' ' + m.dose + (m.unit || '') : ''}`);
          const rateTxt = d.ufRate != null
            ? `超滤率 ${fmt(d.ufRate, 1)}${d.ufRate > REF.ufRate ? '（偏高）' : ''}`
            : (hasMeasures(x) ? `已填 ${d.n}/4 项` : '');
          const l2 = missed ? (MISSED_REASONS.find(r => r.id === x.missedReason) || {}).name || '原因未填'
            : ph === 'running'
              ? `${range}${ts(x.startAt) != null ? ` · 已 ${durText(Date.now() - ts(x.startAt))}` : ''}`
              : [range, rateTxt].filter(Boolean).join(' · ');
          const l3 = missed ? '' : (nums ? `${nums} kg` : '');
          const l4 = missed || !meds.length ? '' : `用药 ${meds.join('、')}`;
          return listRow({
            t: mdLabel(x.date),
            l1: missed ? '漏透' : ((x.modality || []).map(modLabel).join('+') || '常规透析')
              + (x.rx && x.rx.anticoag === 'none' ? ' · 无肝素' : ''),
            l2,
            l3,
            l4,
            badgeHtml: bg,
            /* 每行自带「修改 + ✕」：结束之后上面那张卡不再挂这一场的入口，
               要改就在它自己这一行上改。✕ 走 confirm，不用先进抽屉。 */
            acts: `<button type="button" class="btn sm ghost" data-edit="${esc(x.date)}" aria-label="修改 ${esc(x.date)} 这次透析">修改</button>
              <button type="button" class="btn sm ghost danger" data-del="${esc(x.date)}" aria-label="删除 ${esc(x.date)} 这次透析">✕</button>`
          });
        }).join('')}</div>`
      : empty({ icon: '◷', title: '还没有透析记录', desc: '填干体重、涨水量、脱水量、透析时长、血流量，自动算出涨水占比、超滤率与建议脱水量。' })
  });
}

/* ── 日历 ──
   五态：已记录 / 透析中 / 待补录 / 漏透 / 提前下机。
   ★ 未来日期的排班日不算漏记 —— 还没到，不能算漏。
*/
let calUI = { ym: '' };

/* 年月键与翻月走 calc 的 thisMonth / shiftMonth（唯一真相，与 dayKey 同一套本地口径）。
   原来这里各写一遍 `getFullYear()-padStart(getMonth()+1)`，两处同体 —— 已收敛。 */

const STATE_MARK = { done: '●', running: '◉', partial: '◐', missed: '✕', pending: '○', upcoming: '·', none: '' };
const STATE_NAME = { done: '已记录', running: '透析中', partial: '提前下机', missed: '漏透', pending: '待补录', upcoming: '将透析', none: '' };

function renderCalendar(root) {
  const s = store.get();
  if (!calUI.ym) calUI.ym = thisMonth();
  const [y, m] = calUI.ym.split('-').map(Number);
  const today = todayKey();
  const cells = monthGrid(y, m, { profile: s.profile, sessions: s.sessions, today });
  const sum = monthSummary(y, m, { profile: s.profile, sessions: s.sessions, today });
  const sumAll = monthSummary(y, m, { profile: s.profile, sessions: s.sessions, today, countFuture: true });
  const sch = s.profile.schedule || [];
  const det = s.profile.scheduleDetail || {};
  const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const schText = sch.length
    ? sch.map(d => names[d] + (det[d] && det[d].shift ? (SHIFT.find(x => x.id === det[d].shift) || {}).name : '')).join(' · ')
    : '未设置';

  root.innerHTML = `
    ${card({
      title: `${y}年${m}月`,
      more: `<div class="row"><button type="button" class="btn sm ghost" id="calPrev" aria-label="上个月">‹</button>
             <button type="button" class="btn sm ghost" id="calNext" aria-label="下个月">›</button></div>`,
      body: `
        <div class="cal-grid" role="grid" aria-label="透析日历">
          ${['一', '二', '三', '四', '五', '六', '日'].map(d => `<div class="cal-dow">${d}</div>`).join('')}
          ${cells.map(c => {
            if (c.blank) return '<div class="cal-cell blank"></div>';
            const mark = STATE_MARK[c.state] || '';
            const label = `${m}月${c.day}日 ${STATE_NAME[c.state] || (c.isScheduled ? '排班日' : '无安排')}`;
            return `<button type="button" class="cal-cell st-${c.state}${c.isToday ? ' today' : ''}"
              data-date="${c.date}" role="gridcell" aria-label="${esc(label)}"${c.isToday ? ' aria-current="date"' : ''}>
              <span class="cal-d">${c.day}</span>
              <span class="cal-m">${mark}</span>
              ${c.flag ? '<span class="cal-flag" aria-label="有异常">▲</span>' : ''}
            </button>`;
          }).join('')}
        </div>
        <div class="mt3 legend cal-legend">
          <span><b class="mk st-done">●</b>已记录</span>
          <span><b class="mk st-running">◉</b>透析中</span>
          <span><b class="mk st-pending">○</b>待补录</span>
          <span><b class="mk st-missed">✕</b>漏透</span>
          <span><b class="mk st-partial">◐</b>提前下机</span>
          <span><b class="mk st-upcoming">·</b>将透析</span>
          <span><b class="cal-flag">▲</b>超滤率超标或低血压</span>
        </div>
      `
    })}

    <div class="mt3"></div>

    ${card({
      title: '本月小结',
      more: `<span class="sub">${sum.scope}</span>`,
      body: `
        <div class="tiles c4">
          ${tile({ k: '应透', v: String(sum.scheduledN), unit: '次' })}
          ${tile({ k: '已记', v: String(sum.doneN), unit: '次' })}
          ${tile({ k: '漏透', v: String(sum.missedN), unit: '次', lvl: sum.missedN ? 'bad' : '' })}
          ${tile({ k: '待补录', v: String(sum.pendingN), unit: '次', lvl: sum.pendingN ? 'warn' : '' })}
        </div>
        <div class="mt3 sub">应透 ${sum.scheduledN} 次＝该月排班日数（${sum.scope}）。已记 ${sum.doneN}/${sum.scheduledN}${sum.doneRate != null ? ` = ${fmt(sum.doneRate, 0)}%` : ''}。
        ${sum.extraN ? `另有 ${sum.extraN} 次非排班日加透。` : ''}
        ${sum.flagN ? `${sum.flagN} 次有异常标记。` : ''}</div>
        <div class="mt2 sub">全月排班 ${sumAll.scheduledN} 次（含未来）；未来日期不计入漏记。</div>
        <div class="mt2 sub">当前排班：${esc(schText)}${!sch.length ? '（到「我的 · 总览」里设）' : ''}</div>
      `
    })}

    <div class="mt3"></div>

    ${card({
      title: '本月场次',
      body: (() => {
        const list = s.sessions.filter(x => String(x.date).slice(0, 7) === calUI.ym).slice().reverse();
        if (!list.length) return empty({ icon: '◷', title: '本月还没有透析记录', desc: '点日历上的排班日即可新建；真没做的那次可以记为漏透。' });
        return `<div class="list">${list.map(x => {
          const missed = isMissed(x);
          const dw = x.rx && x.rx.dryWt;
          const hEff = hoursOf(x, x.rx && x.rx.hours);
          const rate = missed ? null : ufRate(x.post && x.post.actualUf, dw, hEff.h);
          const ph = phaseOf(x);
          const range = x.startAt && x.endAt ? `${clockOf(x.startAt)}–${clockOf(x.endAt)}` : '';
          return listRow({
            t: String(x.date).slice(5),
            l1: missed ? '漏透' : ((x.modality || []).map(modLabel).join('+') || '常规透析')
              + (x.rx && x.rx.anticoag === 'none' ? ' · 无肝素' : ''),
            l2: missed ? (MISSED_REASONS.find(r => r.id === x.missedReason) || {}).name || '原因未填'
              : [range || (x.shift ? (SHIFT.find(f => f.id === x.shift) || {}).name : ''),
                  rate != null ? `超滤率 ${fmt(rate, 1)}${rate > REF.ufRate ? '（偏高）' : ''}` : '未填脱水量']
                  .filter(Boolean).join(' · '),
            badgeHtml: missed ? badge('漏透', 'bad')
              : ph === 'running' ? badge('透析中')
              : x.status === 'partial' ? badge('提前下机', 'warn')
              : ph === 'ended' ? badge('已结束', 'ok')
              : hasMeasures(x) ? badge('时间未记')
              : badge('未开始'),
            acts: `<button type="button" class="btn sm ghost" data-open="${esc(x.date)}">查看</button>`
          });
        }).join('')}</div>`;
      })()
    })}
  `;

  $('#calPrev', root).onclick = () => { calUI.ym = shiftMonth(calUI.ym, -1); renderCalendar(root); };
  $('#calNext', root).onclick = () => { calUI.ym = shiftMonth(calUI.ym, 1); renderCalendar(root); };
  $$('[data-date]', root).forEach(b => b.onclick = () => openDay(root, b.dataset.date));
  $$('[data-open]', root).forEach(b => b.onclick = () => openDay(root, b.dataset.open));
}

/* 点某日：已记录→查看/改；排班日→新建或记漏透 */
function openDay(root, date) {
  const s = store.get();
  const ses = store.sessionOn(date);
  const sch = scheduleOf(s.profile, date);
  const el = ensureDaySheet();
  const shiftName = sch.shift ? (SHIFT.find(x => x.id === sch.shift) || {}).name : '';
  const dw = store.currentDryWt();

  if (ses && !isMissed(ses)) {
    const hEff = hoursOf(ses, ses.rx && ses.rx.hours);
    const rate = ufRate(ses.post && ses.post.actualUf, ses.rx && ses.rx.dryWt, hEff.h);
    const ph = phaseOf(ses);
    el.innerHTML = `
      <div class="grip" aria-hidden="true"></div>
      <div class="sheet-hd"><h2>${esc(date)}\u3000${esc(shiftName)}</h2>
        <button type="button" class="btn sm ghost" id="dayClose">关闭</button></div>
      <div class="stack-2">
        ${listRow({ l1: '时间段', val: (ses.startAt && ses.endAt)
              ? `${clockOf(ses.startAt)}–${clockOf(ses.endAt)}`
              : (ses.startAt ? `${clockOf(ses.startAt)} 开始` : '未记录'),
            badgeHtml: badge(ph === 'running' ? '透析中' : ph === 'ended' ? '已结束'
              : hasMeasures(ses) ? '时间未记' : '未开始', ph === 'running' ? '' : 'ok') })}
        ${listRow({ l1: '干体重', val: ses.rx && ses.rx.dryWt != null ? fmt(ses.rx.dryWt, 1) + ' kg' : '—' })}
        ${listRow({ l1: '涨水量', val: ses.pre && ses.pre.gain != null ? fmt(ses.pre.gain, 1) + ' kg' : '—' })}
        ${listRow({ l1: '脱水量', val: ses.post && ses.post.actualUf != null ? fmt(ses.post.actualUf / 1000, 1) + ' kg' : '—' })}
        ${listRow({ l1: '透析时长', val: hEff.h != null ? fmt(hEff.h, 1) + ' h' + (hEff.from === 'window' ? '（时刻差）' : '') : '—' })}
        ${listRow({ l1: '血流量', val: ses.rx && ses.rx.qb != null ? fmt(ses.rx.qb, 0) + ' mL/min' : '—' })}
        ${listRow({ l1: '超滤率', val: rate != null ? fmt(rate, 1) + ' mL/kg/h' : '—', badgeHtml: rate != null ? badge(rate > REF.ufRate ? '高于参考线 ' + REF.ufRate : '在参考线内', rate > REF.ufRate ? 'bad' : 'ok') : '' })}
        ${listRow({ l1: '本次用药', val: (ses.medsGiven || []).length ? ses.medsGiven.map(m => `${(m && m.name) || '?'}${m && m.dose ? ' ' + m.dose : ''}${(m && m.unit) || ''}`).join('、') : '无' })}
        ${listRow({ l1: '症状（IDH）', val: idhEvents(ses).length ? idhEvents(ses).length + ' 条' : '无' })}
        ${idhEvents(ses).map(e => listRow({ t: e.time || '', l1: `症状 ${e.note || ''}`,
            acts: `<button type="button" class="btn sm ghost" data-idhdel="${esc(e.id)}" aria-label="删除这条症状">✕</button>` })).join('')}
      </div>
      <div class="mt3 row wrap">
        <button type="button" class="btn primary sm" id="dayEdit">修改这一场</button>
        <button type="button" class="btn sm" id="dayIdh">记症状</button>
        <button type="button" class="btn sm" id="dayToMissed">改为漏透</button>
        <button type="button" class="btn sm ghost" id="dayDel">删除这条</button>
      </div>`;
    $('#dayEdit', el).onclick = () => {
      /* ★ 2026-12-10：原来直接 renderSession —— URL 还停在 #/dialysis/calendar，页面却变成了「本次」。
         改成先跳到「本次」分段（路由会重绘），再打开修改抽屉。 */
      closeSheet('daySheet');
      sessionUI.date = date;
      location.hash = '#/dialysis/session';
      setTimeout(() => openEdit(root, date), 0);
    };
    $('#dayToMissed', el).onclick = () => {
      store.addMissed({ date, shift: ses.shift || sch.shift, reason: '', note: ses.note || '' });
      closeSheet('daySheet'); renderCalendar(root); toast('已改为漏透');
    };
    $('#dayDel', el).onclick = () => {
      if (!confirm(`删除 ${date} 的透析记录？`)) return;
      store.removeSession(ses.id);
      closeSheet('daySheet'); renderCalendar(root); toast('已删除');
    };
    $('#dayIdh', el).onclick = () => openIdhSheet(root, date);
    $$('[data-idhdel]', el).forEach(b => b.onclick = () => {
      if (!confirm('删除这条症状记录？')) return;
      const cur = store.sessionOn(date);
      if (!cur) return;
      cur.events = (cur.events || []).filter(e => e.id !== b.dataset.idhdel);
      store.upsertSession(cur);
      openDay(root, date);
      toast('已删除');
    });
  } else if (ses && isMissed(ses)) {
    el.innerHTML = `
      <div class="grip" aria-hidden="true"></div>
      <div class="sheet-hd"><h2>${esc(date)}\u3000漏透</h2>
        <button type="button" class="btn sm ghost" id="dayClose">关闭</button></div>
      <div class="field">
        <label>漏透原因</label>
        <div class="chips" id="missReason">
          ${MISSED_REASONS.map(r => `<button type="button" class="chip" data-mr="${r.id}" aria-pressed="${ses.missedReason === r.id}">${esc(r.name)}</button>`).join('')}
        </div>
        <div class="hint">可留空。漏透记录不参与超滤率等计算，但计入月度统计。</div>
      </div>
      <div class="mt3 row wrap">
        <button type="button" class="btn primary sm" id="missSave">保存原因</button>
        <button type="button" class="btn sm ghost" id="dayDel">删除这条</button>
      </div>`;
    let pick = ses.missedReason || '';
    $('#missReason', el).onclick = e => {
      const b = e.target.closest('[data-mr]'); if (!b) return;
      pick = pick === b.dataset.mr ? '' : b.dataset.mr;
      $$('#missReason .chip', el).forEach(c => c.setAttribute('aria-pressed', String(c.dataset.mr === pick)));
    };
    $('#missSave', el).onclick = () => {
      store.addMissed({ date, shift: ses.shift || sch.shift, reason: pick, note: ses.note || '' });
      closeSheet('daySheet'); renderCalendar(root); toast('已保存');
    };
    $('#dayDel', el).onclick = () => {
      if (!confirm(`删除 ${date} 的漏透记录？`)) return;
      store.removeSession(ses.id);
      closeSheet('daySheet'); renderCalendar(root); toast('已删除');
    };
  } else {
    el.innerHTML = `
      <div class="grip" aria-hidden="true"></div>
      <div class="sheet-hd"><h2>${esc(date)}${shiftName ? '\u3000' + esc(shiftName) : ''}</h2>
        <button type="button" class="btn sm ghost" id="dayClose">关闭</button></div>
      <div class="sub">${sch.isScheduled ? '这天是排班日' : '这天不在排班内'}。当前干体重 ${dw != null ? fmt(dw, 1) + ' kg' : '未设置'}。</div>
      <div class="mt3 stack-2">
        <button type="button" class="btn primary" id="dayNew">记录这次透析</button>
        <button type="button" class="btn" id="dayMiss">这次没做（记漏透）</button>
      </div>
      <div class="mt3 sub">「记录这次透析」进入录入页：今天是填涨水量→开始→填脱水量→结束。</div>`;
    $('#dayNew', el).onclick = () => {
      closeSheet('daySheet');
      sessionUI.date = date;
      location.hash = '#/dialysis/session';
    };
    $('#dayMiss', el).onclick = () => {
      store.addMissed({ date, shift: sch.shift || '', reason: '' });
      closeSheet('daySheet'); renderCalendar(root); toast('已记为漏透，可补原因');
    };
  }
  const cl = $('#dayClose', el);
  if (cl) cl.onclick = () => closeSheet('daySheet');
  openSheet('daySheet');
}

function ensureDaySheet() {
  let el = document.getElementById('daySheet');
  if (el) return el;
  el = document.createElement('div');
  el.className = 'sheet'; el.id = 'daySheet';
  el.setAttribute('hidden', '');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', '透析日详情');
  document.body.appendChild(el);
  return el;
}

/* ── IDH 症状记录入口（2026-12-11）──
   趋势页写着「症状只在事件里记过才算」，但原来全仓库没有记录入口，新数据 IDH 恒 0。
   这里补入口：写场次 events type:'idh'（time/note/at），与消费端 sessionIdh /
   dialysisSeries 的口径一致；老数据透中点自带 symptoms 的路径不受影响。 */
const IDH_SYMPTOMS = ['头晕', '恶心', '出冷汗', '抽筋', '心慌', '视物模糊'];
function idhEvents(ses) { return ((ses && ses.events) || []).filter(e => e && e.type === 'idh'); }
function ensureIdhSheet() {
  let el = document.getElementById('idhSheet');
  if (el) return el;
  el = document.createElement('div');
  el.className = 'sheet'; el.id = 'idhSheet';
  el.setAttribute('hidden', '');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', '记症状');
  document.body.appendChild(el);
  return el;
}
function openIdhSheet(root, date) {
  const el = ensureIdhSheet();
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  el.innerHTML = `
    <div class="grip" aria-hidden="true"></div>
    <div class="sheet-hd"><h2>记症状 · ${esc(date)}</h2>
      <button type="button" class="btn sm ghost" id="idhClose">关闭</button></div>
    <div class="sub">透析中低血压（IDH）的症状。记上之后，趋势页结合血压降幅才会判 IDH —— 不记不猜。</div>
    <div class="chips mt2" id="idhChips">${IDH_SYMPTOMS.map(s => `<button type="button" class="chip" data-sym="${esc(s)}" aria-pressed="false">${esc(s)}</button>`).join('')}</div>
    <div class="field mt2"><label for="idhTime">时刻</label>
      <div class="ctrl"><input id="idhTime" type="time" value="${hhmm}"></div></div>
    <div class="err-msg" id="idhErr" hidden style="color:var(--bad)"></div>
    <button type="button" class="btn primary big mt2" id="idhSave">保存症状</button>`;
  const picked = new Set();
  $('#idhChips', el).onclick = e => {
    const b = e.target.closest('[data-sym]'); if (!b) return;
    const k = b.dataset.sym;
    if (picked.has(k)) picked.delete(k); else picked.add(k);
    b.setAttribute('aria-pressed', String(picked.has(k)));
  };
  $('#idhClose', el).onclick = () => closeSheet('idhSheet');
  $('#idhSave', el).onclick = () => {
    const err = $('#idhErr', el);
    if (!picked.size) { err.textContent = '至少选一个症状'; err.hidden = false; return; }
    const t = $('#idhTime', el).value || hhmm;
    const [y, m, d] = date.split('-').map(Number);
    const [hh, mi] = t.split(':').map(Number);
    const at = new Date(y, m - 1, d, hh, mi).toISOString();
    const cur = store.sessionOn(date);
    if (!cur) { closeSheet('idhSheet'); return; }
    cur.events = (cur.events || []).concat([{ id: uid('ev'), type: 'idh', time: t, note: [...picked].join('、'), at }]);
    store.upsertSession(cur);
    closeSheet('idhSheet');
    openDay(root, date);
    toast('已记症状');
  };
  openSheet('idhSheet');
}

/* ── 趋势三主线 / 处方与干体重：实现在 dialysisTrend.js ── */
function renderTrend(root) { renderDialysisTrend(root); }
function renderRx(root) { renderDialysisRx(root); }
