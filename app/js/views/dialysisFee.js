/* ============================================================
   健康档案 · 透析费用（「本次」页里、开始透析按钮下方的一张独立卡）
   ★ 一次透析的钱每次都不一样：血滤 / 普通透析费用不同，这次用帕利下次不用。
     固定清单模板只会逼人每次先改模板再点 —— 已去掉，改成现场手输。
   ★ 录入交互与「我的→费用」共用 feeEntry.js 那一份：原因菜单 + 原价/自费
     双格 + 数字键盘 + 校验，写进同一个 expenses 账本（账本/AI 都看得见）。
   ★ 日期 = 当前看的这一天（sessionUI.date），翻到昨天就记到昨天；草稿按日期
     隔离，翻天不串台。保存后清空这一天草稿、重绘整个「本次」页。
   ★ 保留「这天已记」只读列表：一次透析常有多笔（血滤费+药费），一眼看出记过没。
   ★ feeTemplates（固定费用模板）在本版已整体移除：schema 不声明该数组、ARRAY_KEYS 不含它、
     store 无对应增删方法，UI 更不再用。老档案里若还带这个字段，normalize() 的
     Object.assign(base, raw) 会让它原样留在档案里（不参与合并的数组规则、界面不显示、
     仍随导出与上云）—— 导入老备份不报错，但那些模板在本版没有入口。
   ★ 具名导入 → 构建时进 MODULES + PUBLIC；顶层名带 hf / fee 前缀，避开共享作用域撞名。
   ============================================================ */
import { store } from '../store.js';
import { dayKey } from '../calc.js';
import { feeMoney, feeReasonName, feeFreshDraft, feeFormHTML, feeBindForm } from './feeEntry.js';
import { esc, card, toast } from '../ui/components.js';

/* 草稿按日期存：翻到历史某天补记，不会把今天的数字带过去 */
const draftsByDate = Object.create(null);
function draftFor(date) {
  const d = draftsByDate[date];
  /* 空草稿把日期锚在看的这天；已经填了内容又改了日期的，保留用户的改动 */
  if (!d || (!d.amount && !d.orig && d.date !== date)) {
    draftsByDate[date] = feeFreshDraft(date);
  }
  return draftsByDate[date];
}

/** 透析费用卡：录入表单 + 这天已记（只读） */
export function feeCard(date) {
  const body = `
    ${feeFormHTML('hf', draftFor(date), {
      maxDate: dayKey(new Date()),
      dateHint: '默认这一天；改日期可补记 / 改到别天',
      saveLabel: '记下这笔费用',
      desc: '每次透析费用不一样，按这次实际发生的填；保存后进「我的 → 费用」同一本账。'
    })}
    ${feeRecent(date)}`;
  return card({ title: '透析费用', more: `<span class="sub">${esc(date)}</span>`, body });
}

/** 这一天已记的缴费：只列透析相关分类，一眼看出有没有重复记 */
function feeRecent(date) {
  const rows = (store.get().expenses || []).filter(e =>
    e.date === date && ['hd', 'hdmed'].includes(e.reason));
  if (!rows.length) return `<div class="mt3 sub">这天还没记透析缴费。</div>`;
  return `<div class="mt3 hfee-rec">
    <div class="sub">这天已记（点「我的 → 费用」可改删）：</div>
    ${rows.map(e => `<div class="hfee-rec-row">
      <span>${esc(feeReasonName(e.reason))}${e.note ? ` · ${esc(e.note)}` : ''}${
        Number(e.origAmount) > 0 ? ` · 原价 ¥${feeMoney(e.origAmount)}` : ''}</span>
      <span>¥${feeMoney(e.amount)}</span>
    </div>`).join('')}
  </div>`;
}

/** 绑定事件；rerender 由 dialysis.js 传入（重画整个「本次」页） */
export function bindFee(root, date, rerender) {
  const d = draftFor(date);
  feeBindForm(root, 'hf', d, {
    saveLabel: '记下这笔费用',
    onSaved({ result, wasEdit }) {
      const line = result.orig > 0
        ? `已记 ${feeReasonName(d.reason)} 自费 ¥${feeMoney(result.amount)}（原价 ¥${feeMoney(result.orig)}）`
        : `已记 ${feeReasonName(d.reason)} ¥${feeMoney(result.amount)}`;
      draftsByDate[date] = feeFreshDraft(date);
      rerender();
      toast(wasEdit ? '已保存修改' : line);
    }
  });
}
