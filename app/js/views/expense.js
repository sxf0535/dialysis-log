/* ============================================================
   健康档案 · 费用（我的 → 费用）
   ★ 两个金额：原价（医保前总费用，可空）+ 自费（必填）。
     自费仍是唯一必填项 —— 老习惯「只记自费」不被打断；
     原价留空时整笔记录与旧版完全一致（没有 origAmount 字段）。
   ★ 医保支付不单独存：= 原价 − 自费，只做展示，不落库。
     各地报销规则不同，一旦落库就要维护规则表，硬编码就是死代码。
   ★ reason 固定枚举（schema.EXPENSE_REASONS），不给自由输入：
     一旦能自由输入，「透析费/血透/透析」会碎成三类，分类统计全废。
   ★ 录入表单（原因菜单+双格+键盘+校验+写账）抽到 feeEntry.js，
     与透析页费用卡共用一份规则；本页只管账本 / 最近记录 / AI 交接。
   ★ 日期是本地日语义（date），默认今天、可改到过去补记；统计按月/年取 date，
     不用 at 的 UTC，凌晨录入不会串月。
   ============================================================ */
import { store } from '../store.js';
import { EXPENSE_REASONS } from '../schema.js';
import { dayKey, mdLabel } from '../calc.js';
import { aiFillTake } from '../aiFill.js';
import { feeMoney, feeMoneyShort, feeOrigOf, feeFreshDraft, feeFormHTML, feeBindForm } from './feeEntry.js';
import {
  $, $$, esc, toast, card, tile, empty
} from '../ui/components.js';

/* 录入暂存（跨重绘保留，切走页面重置） */
let draft = null;
const reasonName = id => (EXPENSE_REASONS.find(x => x.id === id) || {}).name || '其他';

/** 本月/今年账本：按 date 本地日取月/年，按 reason 分组；自费与原价分开累计 */
function book(rows) {
  const now = dayKey(new Date());
  const ym = now.slice(0, 7), yy = now.slice(0, 4);
  const month = rows.filter(r => String(r.date || '').startsWith(ym));
  const year = rows.filter(r => String(r.date || '').startsWith(yy));
  const sumSelf = list => list.reduce((a, r) => a + (Number(r.amount) || 0), 0);
  const sumOrig = list => list.reduce((a, r) => a + feeOrigOf(r), 0);
  const withOrig = list => list.filter(r => feeOrigOf(r) > 0);
  const groups = EXPENSE_REASONS.map(x => {
    const list = month.filter(r => r.reason === x.id);
    const o = withOrig(list);
    return { id: x.id, name: x.name, n: list.length, self: sumSelf(list), origN: o.length, orig: sumOrig(o) };
  });
  const mO = withOrig(month), yO = withOrig(year);
  /* 医保支付 = 原价 − 自费，只在两格都填了的记录上算（负数按 0，避免录错数据把总账拉歪） */
  const ins = list => list.reduce((a, r) => a + Math.max(0, feeOrigOf(r) - (Number(r.amount) || 0)), 0);
  return {
    month, year, groups,
    monthSelf: sumSelf(month), yearSelf: sumSelf(year),
    monthOrig: sumOrig(mO), yearOrig: sumOrig(yO),
    monthOrigN: mO.length, yearOrigN: yO.length,
    monthIns: ins(mO)
  };
}

export function renderExpense(root) {
  /* AI 的「去改」交接：把待填字段盖到草稿上，取一次就消费掉。
     ★ 必须在 feeFreshDraft() 之后覆盖，否则默认的「今天 / 透析费 / 空金额」会把预填冲掉。 */
  const passed = aiFillTake('expense');
  if (!draft) draft = feeFreshDraft();
  if (passed && passed.fields) {
    draft = Object.assign(feeFreshDraft(), {
      date: passed.fields.date || draft.date,
      reason: passed.fields.reason || draft.reason,
      orig: passed.fields.origAmount != null ? String(passed.fields.origAmount) : '',
      amount: passed.fields.amount != null ? String(passed.fields.amount) : '',
      note: passed.fields.note || ''
    });
  }
  const rows = (store.get().expenses || []).slice();
  const b = book(rows);
  const recent = rows.slice(0, 12);

  root.innerHTML = `
    ${card({
      title: '记一笔',
      more: `<span class="sub">自费必填 · 原价可空</span>`,
      body: feeFormHTML('ex', draft)
    })}

    <div class="mt3"></div>

    ${card({
      title: '本月账本',
      more: `<span class="sub">${esc(b.month.length)} 笔</span>`,
      body: `
        <div class="list">
          ${b.groups.map(g => `<div class="lrow">
            <div class="main"><div class="l1">${esc(g.name)}</div>
              <div class="l2">${g.n} 笔${g.origN ? ` · 原价 ¥${feeMoney(g.orig)}` : ''}</div></div>
            <span class="val">${g.n ? '¥' + feeMoney(g.self) : '—'}</span>
          </div>`).join('')}
        </div>
        <div class="mt3 tiles c2">
          ${tile({ k: '本月自费', v: '¥' + feeMoney(b.monthSelf), foot: `${b.month.length} 笔` })}
          ${tile({ k: '本月原价', v: '¥' + feeMoney(b.monthOrig), sm: true,
            foot: b.monthOrigN ? `${b.monthOrigN} 笔填了原价` : '还没填过原价' })}
          ${tile({ k: '今年自费', v: '¥' + feeMoney(b.yearSelf), sm: true, foot: `${b.year.length} 笔` })}
          ${tile({ k: '今年原价', v: '¥' + feeMoney(b.yearOrig), sm: true,
            foot: b.yearOrigN ? `${b.yearOrigN} 笔填了原价` : '还没填过原价' })}
        </div>
        <div class="mt2 sub">原价只累计填了的记录；医保 = 原价 − 自费，本月约 ¥${feeMoney(b.monthIns)}。</div>`
    })}

    <div class="mt3"></div>

    ${card({
      title: '最近记录',
      body: recent.length ? `<div class="list">${recent.map(r => {
        const o = feeOrigOf(r);
        const ins = o ? Math.max(0, o - (Number(r.amount) || 0)) : 0;
        return `
        <div class="lrow">
          <span class="t">${esc(mdLabel(r.date))}</span>
          <div class="main">
            <div class="l1">${esc(reasonName(r.reason))}</div>
            ${o ? `<div class="l3" title="原价 ¥${esc(feeMoney(o))} · 医保 ¥${esc(feeMoney(ins))}">原价 ${feeMoneyShort(o)} · 医保 ${feeMoneyShort(ins)}</div>` : ''}
            ${r.note ? `<div class="l4" title="${esc(r.note)}">${esc(r.note)}</div>` : ''}
          </div>
          <span class="val">¥${feeMoney(r.amount)}</span>
          <div class="acts">
            <button type="button" class="btn sm ghost" data-exedit="${esc(r.id)}" aria-label="修改这笔">改</button>
            <button type="button" class="btn sm ghost danger" data-exdel="${esc(r.id)}" aria-label="删除这笔">✕</button>
          </div>
        </div>`;
      }).join('')}</div>`
        : empty({ icon: '¥', title: '还没有费用记录', desc: '上面点原因、输金额、保存。自费必填，原价可空。' })
    })}`;

  feeBindForm(root, 'ex', draft, {
    saveLabel: '保 存',
    onSaved({ result, wasEdit }) {
      const line = result.orig > 0
        ? `已记 ${reasonName(draft.reason)} 自费 ¥${feeMoney(result.amount)}（原价 ¥${feeMoney(result.orig)}）`
        : `已记 ${reasonName(draft.reason)} ¥${feeMoney(result.amount)}`;
      draft = feeFreshDraft();
      renderExpense(root);
      toast(wasEdit ? '已保存修改' : line);
    }
  });
  bindList(root);
}

function bindList(root) {
  $$('[data-exedit]', root).forEach(b => b.onclick = () => {
    const r = (store.get().expenses || []).find(x => x.id === b.dataset.exedit);
    if (!r) return;
    draft = {
      id: r.id, date: r.date, reason: r.reason,
      orig: feeOrigOf(r) ? String(feeOrigOf(r)) : '',
      amount: String(r.amount), note: r.note || '', slot: 'self'
    };
    renderExpense(root);
    $('#exSave', root).scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  $$('[data-exdel]', root).forEach(b => b.onclick = () => {
    if (!confirm('删除这笔费用记录？')) return;
    store.removeExpense(b.dataset.exdel);
    if (draft.id === b.dataset.exdel) draft = feeFreshDraft();
    renderExpense(root);
    toast('已删除');
  });
}
