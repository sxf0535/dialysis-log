/* ============================================================
   健康档案 · 费用录入共用组件（「我的→费用」与「透析→本次→透析费用」共用）
   ★ 一次透析的钱每次都不一样（血滤/普通透析、药费时有时无），所以透析页
     不做固定清单模板，直接现场手输；但录入交互必须与费用页完全一致 ——
     本模块把「原因菜单 + 原价/自费双格 + 数字键盘 + 校验 + 写账」收成一份，
     两页只传前缀（ex / hf）和各自的保存后回调，规则不再有两份。
   ★ 键盘规则沿用费用页：整数 5 位 + 小数 2 位、不跳格；两格共用一个键盘，
     点格子切换写入目标；自费必填、原价可空、自费 > 原价当场拦。
   ★ 日期是本地日语义（date），透析页默认当前查看日、费用页默认今天。
   ★ 所有顶层名带 fee 前缀：单文件构建把本模块放进共享作用域，
     裸名 money/bind 等会与费用页/透析页撞名（12-05 踩过）。
   ============================================================ */
import { store } from '../store.js';
import { EXPENSE_REASONS } from '../schema.js';
import { dayKey, mdLabel } from '../calc.js';
import { $, $$, esc, toast, field, ICON_BACK } from '../ui/components.js';

const feeReasonName = id => (EXPENSE_REASONS.find(x => x.id === id) || {}).name || '其他';
const feeMoney = n => Number(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/* 列表行紧凑写法：整数不带 .00 —— 390 宽的行内正文放不下「原价 ¥520.00 · 医保 ¥380.00」 */
const feeMoneyShort = n => (Number(n) % 1 === 0 ? String(Number(n)) : feeMoney(n));
/* 原价只在 > 0 时才算「有」：老记录没有这个字段，0 视为没填 */
const feeOrigOf = r => (Number(r.origAmount) > 0 ? Number(r.origAmount) : 0);

/** 新建一份空草稿；date 默认今天，透析页会传当前查看日 */
function feeFreshDraft(date) {
  return { id: '', date: date || dayKey(new Date()), reason: 'hd', orig: '', amount: '', note: '', slot: 'self' };
}

/** 确认行里的日期：今年写「12/11」，跨年才带全 —— 一行放得下比重复一遍重要 */
const feeDateTag = d => (String(d).slice(0, 4) === String(new Date().getFullYear()) ? mdLabel(d) : d);

/** 键盘下方那一行：原因 + 自费 + 原价 + 医保 + 日期，拼成一句（与旧费用页逐字一致） */
function feeConfirmLine(d) {
  const parts = [esc(feeReasonName(d.reason))];
  if (d.amount) parts.push(`自费 <b>${esc(feeMoney(d.amount))}</b>`);
  if (d.orig) parts.push(`原价 <b>${esc(feeMoney(d.orig))}</b>`);
  if (d.amount && d.orig) {
    const a = Number(d.orig) - Number(d.amount);
    parts.push(a < 0 ? '自费高于原价，请核对' : `医保 ${esc(feeMoney(a))}`);
  }
  if (!d.amount) parts.push('还差自费金额');
  if (!d.amount && !d.orig) return '点选原因，再用键盘输金额';
  parts.push(esc(feeDateTag(d.date)));
  return parts.join(' · ');
}

/**
 * 录入表单 HTML（即费用页「记一笔」卡片的 body 部分）。
 * pfx: 'ex'（费用页）/ 'hf'（透析页），用来生成 id 和 data 属性，避免两页互相抓错节点。
 * opts: { maxDate, dateHint, saveLabel, desc }
 */
function feeFormHTML(pfx, d, opts) {
  const o = opts || {};
  const maxDate = o.maxDate || dayKey(new Date());
  const dateHint = o.dateHint || '默认今天；补记以前的改这里';
  const label = d.id ? '保存修改' : (o.saveLabel || '保 存');
  return `
    ${o.desc ? `<div class="sub">${o.desc}</div>` : ''}
    <div class="field">
      <label>费用原因</label>
      <div class="chips exreason" id="${pfx}Reasons">
        ${EXPENSE_REASONS.map(x => `<button type="button" class="chip"
          data-reason="${esc(x.id)}" aria-pressed="${x.id === d.reason}">${esc(x.name)}</button>`).join('')}
      </div>
    </div>
    <div class="field">
      <label for="${pfx}Date">日期</label>
      <input id="${pfx}Date" type="date" value="${esc(d.date)}" max="${esc(maxDate)}">
      <div class="hint">${esc(dateHint)}</div>
    </div>
    <div class="slots c2" id="${pfx}Slots" role="tablist" aria-label="金额录入">
      <div class="slot" role="tab" data-${pfx}slot="orig" tabindex="0" aria-selected="${d.slot === 'orig'}">
        <div class="k">原价</div>
        <div class="v${d.orig ? '' : ' ph'}">${d.orig ? esc(d.orig) : '—'}</div>
        <div class="u">元（医保前）</div>
      </div>
      <div class="slot" role="tab" data-${pfx}slot="self" tabindex="0" aria-selected="${d.slot !== 'orig'}">
        <div class="k">自费</div>
        <div class="v${d.amount ? '' : ' ph'}">${d.amount ? esc(d.amount) : '—'}</div>
        <div class="u">元</div>
      </div>
    </div>
    <div class="slothint">点格子切换要填的那一格；原价可空，留空就只记自费</div>
    <div class="mt2 numpad compact" id="${pfx}Pad">
      ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" data-${pfx}key="${n}">${n}</button>`).join('')}
      <button type="button" data-${pfx}key="." aria-label="小数点">.</button>
      <button type="button" data-${pfx}key="0">0</button>
      <button type="button" class="fn" data-${pfx}key="back" aria-label="退格">${ICON_BACK}</button>
    </div>
    <div class="mt2 padline" id="${pfx}Confirm">${feeConfirmLine(d)}</div>
    <div class="mt2">
      ${field({ id: pfx + 'Note', label: '备注（可空）', type: 'text', value: d.note, placeholder: '如：血滤 / 补记 / 退费' })}
    </div>
    <button type="button" class="btn primary big mt2" id="${pfx}Save">${label}</button>`;
}

/** 校验草稿；返回 { ok, msg, amount, orig, note }，不通过时 msg 可直接 toast */
function feeValidate(d) {
  const amt = Number(d.amount);
  if (!d.amount || !Number.isFinite(amt) || amt <= 0) {
    return { ok: false, msg: '请先输自费金额（点「自费」格子再按键盘）' };
  }
  if (amt > 99999.99) return { ok: false, msg: '自费超过 99,999.99 元，请核对' };
  let orig = 0;
  if (d.orig) {
    const o = Number(d.orig);
    if (!Number.isFinite(o) || o <= 0) return { ok: false, msg: '原价不是有效金额' };
    if (o > 99999.99) return { ok: false, msg: '原价超过 99,999.99 元，请核对' };
    if (o < amt) return { ok: false, msg: `自费 ${feeMoney(amt)} 高于原价 ${feeMoney(o)}，请核对` };
    orig = Math.round(o * 100) / 100;
  }
  const date = d.date || dayKey(new Date());
  if (date > dayKey(new Date())) return { ok: false, msg: '日期不能晚于今天' };
  return { ok: true, amount: Math.round(amt * 100) / 100, orig, note: (d.note || '').trim(), date };
}

/**
 * 绑定录入表单事件。
 * root: 视图根；pfx: 'ex' / 'hf'；d: 草稿对象（原地改，跨重绘保留）。
 * hooks.onSaved(result)：写账成功后调用，由调用方负责重绘和 toast。
 * 返回 { paint }，外部在改了草稿字段后可手动刷新表单显示。
 */
function feeBindForm(root, pfx, d, hooks) {
  const h = hooks || {};
  const slots = $(`#${pfx}Slots`, root);
  const confirmEl = $(`#${pfx}Confirm`, root);
  const noteEl = $(`#${pfx}Note`, root);
  const dateEl = $(`#${pfx}Date`, root);
  const saveBtn = $(`#${pfx}Save`, root);
  if (!slots || !saveBtn) return { paint() {} };
  const keyOf = () => (d.slot === 'orig' ? 'orig' : 'amount');

  const paint = () => {
    $$(`[data-${pfx}slot]`, slots).forEach(el => {
      const isOrig = el.dataset[pfx + 'slot'] === 'orig';
      el.setAttribute('aria-selected', String(isOrig === (d.slot === 'orig')));
      const v = el.querySelector('.v');
      const val = isOrig ? d.orig : d.amount;
      v.textContent = val || '—';
      v.classList.toggle('ph', !val);
    });
    if (confirmEl) confirmEl.innerHTML = feeConfirmLine(d);
    saveBtn.textContent = d.id ? '保存修改' : (h.saveLabel || '保 存');
  };

  slots.onclick = e => {
    const b = e.target.closest(`[data-${pfx}slot]`); if (!b) return;
    d.slot = b.dataset[pfx + 'slot'] === 'orig' ? 'orig' : 'self';
    paint();
  };
  const reasons = $(`#${pfx}Reasons`, root);
  if (reasons) reasons.onclick = e => {
    const b = e.target.closest('[data-reason]'); if (!b) return;
    d.reason = b.dataset.reason;
    $$('[data-reason]', root).forEach(x => x.setAttribute('aria-pressed', String(x.dataset.reason === d.reason)));
    paint();
  };
  if (dateEl) dateEl.onchange = () => { d.date = dateEl.value || dayKey(new Date()); paint(); };
  if (noteEl) noteEl.oninput = () => { d.note = noteEl.value; };

  const pad = $(`#${pfx}Pad`, root);
  if (pad) pad.onclick = e => {
    const b = e.target.closest(`[data-${pfx}key]`); if (!b) return;
    const k = b.dataset[pfx + 'key'];
    const f = keyOf();
    let v = d[f];
    if (k === 'back') v = v.slice(0, -1);
    else if (k === '.') { if (!v.includes('.')) v = (v || '0') + '.'; }
    else {
      const [ip, dp] = v.split('.');
      if (v.includes('.')) { if ((dp || '').length < 2) v += k; }
      else if ((ip || '').length < 5) v += k;
    }
    d[f] = v;
    paint();
  };

  saveBtn.onclick = () => {
    const r = feeValidate(d);
    if (!r.ok) { toast(r.msg); return; }
    const wasEdit = !!d.id;
    store.upsertExpense({
      id: d.id, date: r.date, reason: d.reason,
      amount: r.amount,
      /* 两格都清空时显式写 null：改一笔老记录时才能把填错的原价抹掉 */
      origAmount: r.orig > 0 ? r.orig : null,
      note: r.note
    });
    if (h.onSaved) h.onSaved({ result: r, wasEdit, draft: d });
  };
  return { paint };
}

/* 导出给两页使用（单文件构建靠共享作用域，具名 import 会被剥掉） */
export { feeReasonName, feeMoney, feeMoneyShort, feeOrigOf, feeFreshDraft, feeConfirmLine, feeFormHTML, feeValidate, feeBindForm };
