/* ============================================================
   首次使用引导：三步（定目标 → 第一条血压 → 第一次透析）

   ★ 为什么完成状态"从档案反推"、不存进度标记：
     存标记就得维护「标记说做完了、数据其实是空的」这种矛盾，而版本一升级、
     数据一导入就必然对不上。这三步的结果本来就写在档案里（有没有出生年份或
     靶值覆盖、有没有血压、有没有场次），直接读，永远骗不了人。

   ★ 为什么只占一行：首页首屏是「记一笔」键盘，这是每天最高频的动作，
     引导条多占一块就把键盘挤下去了。宁可它信息少，也不能挡路。

   ★ 三步全完成、或用户点过 × 之后，整块不再出现。
     不自动"完成即消失"得无声无息 —— 消失前 user 已经看到过结果，符合预期。
   ============================================================ */
import { store } from '../store.js';
import { bpTarget } from '../calc.js';
import { $, esc, toast, closeSheet, openSheet, sheetEl } from '../ui/components.js';
import { navigate } from '../router.js';

const OFF_KEY = 'onboardOff';

/** 三步的当前状态（每次都现算） */
export function onboardSteps() {
  const s = store.get();
  const p = s.profile || {};
  const tg = bpTarget(s.targets, p);
  /* 靶值算"定过"的两种情况：自己设了（from=user），或给了出生年份按年龄推（from=age）。
     都没有就是 140/90 通用默认值 —— 那不是"定过"，是"还没定"。 */
  const hasTarget = tg.from !== 'default';
  return [
    {
      id: 'target',
      done: hasTarget,
      title: '定下血压目标',
      desc: hasTarget
        ? `按${tg.from === 'user' ? '你设的值' : '出生年份估的参考线'}判达标：${tg.sys}/${tg.dia} mmHg`
        : '还没定。不设就用通用 140/90，达标率可能和医生的口径对不上',
      act: '设置'
    },
    {
      id: 'bp',
      done: s.bp.length > 0,
      title: '录第一条血压',
      desc: s.bp.length > 0
        ? `已有 ${s.bp.length} 条记录`
        : '首页键盘输入高压 → 低压 → 保存，一条就够看到趋势',
      act: '去录入'
    },
    {
      id: 'hd',
      done: s.sessions.length > 0,
      title: '记第一次透析',
      desc: s.sessions.length > 0
        ? `已有 ${s.sessions.length} 场记录`
        : '填干体重、涨水量、脱水量，自动算涨水占比与超滤率',
      act: '去记录'
    }
  ];
}

/** 还差几步（全完成返回 0） */
export function onboardTodo() {
  return onboardSteps().filter(x => !x.done).length;
}

/** 引导条 HTML：不该出现时返回空串（调用方直接拼进模板即可） */
export function onboardBar() {
  if (store.getMeta()[OFF_KEY]) return '';
  const todo = onboardTodo();
  if (!todo) return '';
  /* 一句话 + 一个按钮，压成一行。第一版写了两行（"还有 3 步（共 3 步）就能看懂自己的数据"），
     实测把首页的「保存」按钮挤出屏幕 —— 引导条不该抢那个按钮的位置。 */
  return `<div class="onboard" id="onboardBar">
    <div class="onboard-tx"><b>第一次用？</b>还有 ${todo} 步没走完</div>
    <button type="button" class="btn sm primary" id="obOpen">开始</button>
    <button type="button" class="onboard-x" id="obClose" aria-label="不再提示">×</button>
  </div>`;
}

/** 绑定引导条上的两个按钮。rerender：保存后要重绘当前页（不传就只关面板） */
export function bindOnboard(root, rerender) {
  const bar = $('#onboardBar', root);
  if (!bar) return;                       // 已完成或已关闭：没有条，不用绑
  const open = $('#obOpen', bar), off = $('#obClose', bar);
  if (open) open.onclick = () => openOnboardSheet(rerender);
  if (off) off.onclick = () => {
    store.setMeta({ [OFF_KEY]: true });
    bar.remove();
    toast('已收起。要再看：我的 · 数据与设置 → 重新显示上手引导');
  };
}

/** 让引导条重新出现（「我的 · 数据与设置」里的还原入口用）。
 *  ★ 有它才对得起引导条 × 那个提示：关掉之后必须真能找回来，
 *    否则"="永久消失"，而用户点 × 时想的通常只是"先别烦我"。 */
export function resetOnboard() { store.setMeta({ [OFF_KEY]: false }); }

/** 打开「三步上手」面板 */
export function openOnboardSheet(rerender) {
  const el = sheetEl('onboardSheet', '三步上手');
  const s = store.get();
  const p = s.profile || {};
  const tg = bpTarget(s.targets, p);
  const curBp = Array.isArray(s.targets && s.targets.bp) ? s.targets.bp : null;
  const steps = onboardSteps();

  el.innerHTML = `
    <div class="grip" aria-hidden="true"></div>
    <div class="sheet-hd"><h2>三步上手</h2>
      <button type="button" class="btn sm ghost" id="obDone">关闭</button></div>
    <div class="sub">走完三步，下面每一步都会打勾。随时可以从「我的」回来补。</div>

    <div class="mt3">
      ${steps.map((st, i) => `
        <div class="ob-step${st.done ? ' done' : ''}">
          <div class="ob-no" aria-hidden="true">${st.done ? '✓' : i + 1}</div>
          <div class="ob-bd">
            <b>${esc(st.title)}</b>
            <p>${esc(st.desc)}</p>
            ${st.id === 'target' ? `
              <div class="ob-form" id="obTargetForm">
                <div class="row ob-row3">
                  <label class="ob-f"><span>出生年份</span>
                    <input type="number" inputmode="numeric" id="ob-birth" value="${p.birthYear != null ? esc(String(p.birthYear)) : ''}" placeholder="如 1968"></label>
                  <label class="ob-f"><span>高压上限</span>
                    <input type="number" inputmode="numeric" id="ob-sys" value="${curBp && curBp[0] != null ? esc(String(curBp[0])) : ''}" placeholder="${tg.sys}"></label>
                  <label class="ob-f"><span>低压上限</span>
                    <input type="number" inputmode="numeric" id="ob-dia" value="${curBp && curBp[1] != null ? esc(String(curBp[1])) : ''}" placeholder="${tg.dia}"></label>
                </div>
                <div class="hint">上限留空＝按出生年份估（≥60 岁 160/90，否则 140/90）。有医嘱就照医嘱填，这是参考线不是处方。</div>
                <div class="err-msg" id="ob-err" hidden></div>
                <button type="button" class="btn primary sm mt2" id="obSave">保存目标</button>
              </div>` : ''}
          </div>
          ${st.done || st.id === 'target' ? '' : `<div class="ob-act">
            <button type="button" class="btn sm primary" data-obgo="${st.id}">${esc(st.act)}</button></div>`}
        </div>`).join('')}
    </div>`;

  const err = $('#ob-err', el);
  const fail = msg => { if (err) { err.textContent = msg; err.removeAttribute('hidden'); } };

  $('#obDone', el).onclick = () => closeSheet('onboardSheet');

  const save = $('#obSave', el);
  if (save) save.onclick = () => {
    if (err) err.setAttribute('hidden', '');
    const by = $('#ob-birth', el).value.trim();
    const sv = $('#ob-sys', el).value.trim();
    const dv = $('#ob-dia', el).value.trim();
    const birthYear = by === '' ? null : Number(by);
    if (by !== '' && (!Number.isFinite(birthYear) || birthYear < 1900 || birthYear > new Date().getFullYear())) {
      return fail('出生年份看起来不对');
    }
    /* 两个上限要么都填、要么都留空。只填一个没法判达标 —— 那半个值会被
       bpTarget 忽略掉，用户却以为设上了，这种"看起来生效其实没生效"最坑。 */
    if ((sv === '') !== (dv === '')) return fail('高压、低压上限要么都填，要么都留空');
    let range = null;
    if (sv !== '' && dv !== '') {
      const a = Number(sv), b = Number(dv);
      if (!Number.isFinite(a) || !Number.isFinite(b)) return fail('上限要填数字');
      if (a < 60 || a > 260) return fail('高压上限应在 60–260 之间');
      if (b < 30 || b > 160) return fail('低压上限应在 30–160 之间');
      if (a <= b) return fail('高压上限必须大于低压上限');
      range = [a, b];
    }
    if (birthYear !== p.birthYear) store.setProfile({ birthYear });
    store.setTarget('bp', range);
    closeSheet('onboardSheet');
    toast(range ? `目标已设为 ${range[0]}/${range[1]}` : '已按出生年份生成参考线');
    if (typeof rerender === 'function') rerender();
  };

  /* 另外两步：关面板，把人送到能干活的地方 —— 不在面板里造第二套录入 */
  el.querySelectorAll('[data-obgo]').forEach(b => {
    b.onclick = () => {
      const id = b.dataset.obgo;
      closeSheet('onboardSheet');
      if (id === 'bp') {
        const bar = $('#onboardBar', document);
        if (bar) bar.scrollIntoView({ block: 'start' });
        toast('在下面键盘输入高压 → 低压，然后保存');
      } else if (id === 'hd') {
        navigate('dialysis', 'session');
      }
    };
  });

  openSheet('onboardSheet');
  /* openSheet 会聚焦面板里第一个 input/button，而那个是「关闭」——
     打开就停在一个"关掉它"的按钮上，手感是错的。改聚焦第一个输入框。 */
  const b0 = $('#ob-birth', el);
  if (b0) setTimeout(() => b0.focus(), 80);
}
