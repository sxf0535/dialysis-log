/* ============================================================
   健康档案 · 我的（P0：数据与设置可用；总览/复诊摘要留结构）
   ============================================================ */
import { store, aiConfig, aiLocal } from '../store.js';
import { MED_EX_PHRASE } from '../variant.config.js';
import { SHIFT, LIMITS } from '../schema.js';
import { dayKey } from '../calc.js';
import { renderTodayCard, renderVisitSummary, renderTimeline } from './summary.js';
import { renderExpense } from './expense.js';
import { resetOnboard } from './onboard.js';
import { isDemo, loadDemo, clearDemo, DEMO_NOTE } from '../demoData.js';
import { $, $$, esc, toast, card, tile, field } from '../ui/components.js';
import { AI_MACRO_MAX, aiMacroCheck } from '../aiMacro.js';
import {
  AI_MEM_MAX, AI_MEM_PIN_MAX, AI_MEM_PIN_CHARS,
  aiMemChars, aiMemLen, aiMemCanAdd, aiMemAdd, aiMemSet, aiMemRemove, aiMemTogglePin, aiMemInject
} from '../aiMemory.js';

export function render(root, seg) {
  if (seg === 'summary') return renderVisitSummary(root);
  if (seg === 'timeline') return renderTimeline(root);
  if (seg === 'expense') return renderExpense(root);
  if (seg === 'data') return renderData(root);
  return renderProfile(root);
}

/* ── 总览（P4 完整；P0 可编辑基线） ── */
function renderProfile(root) {
  const p = store.get().profile;
  const names = ['周日','周一','周二','周三','周四','周五','周六'];
  root.innerHTML = `
    ${card({
      title: '患者基线',
      more: `<span class="sub">影响判定线与派生计算</span>`,
      body: `
        <div class="stack">
          ${field({ id: 'pf-height', label: '身高', value: p.height ?? '', unit: 'cm', hint: 'BMI 的分母' })}
          ${field({ id: 'pf-birth', label: '出生年份', value: p.birthYear ?? '', unit: '年', hint: '透前血压参考线按 60 岁分档' })}
          ${field({ id: 'pf-start', label: '开始透析', type: 'month', value: p.dialysisStart || '', hint: '透析龄，解释残余肾功能趋势' })}
          ${field({ id: 'pf-disease', label: '原发病', type: 'text', value: p.primaryDisease || '', placeholder: '如：糖尿病肾病' })}
          ${field({ id: 'pf-center', label: '透析中心', type: 'text', value: p.center || '' })}
          <div class="field">
            <label>每周排班</label>
            <div class="sched-grid" id="pfSchedule" role="group" aria-label="每周排班，点击循环切换班次">
              ${names.map((n, i) => {
                const det = (p.scheduleDetail || {})[i];
                const on = det ? true : (p.schedule || []).includes(i);
                const sh = det && det.shift ? det.shift : '';
                const shName = sh ? (SHIFT.find(x => x.id === sh) || {}).name : (on ? '未设' : '');
                return `<button type="button" class="sched-cell${on ? ' on' : ''}" data-dow="${i}"
                  aria-pressed="${on}" aria-label="${n}${shName ? ' ' + shName : ' 未安排'}">
                  <span class="sd-dow">${n.replace('周', '')}</span>
                  <span class="sd-shift">${esc(shName)}</span>
                </button>`;
              }).join('')}
            </div>
            <div class="hint">点一下＝上午 → 再点＝下午 → 再点＝取消。班次用于日历标记与血压场景猜测。</div>
          </div>
          ${field({ id: 'pf-hours', label: '每次时长', value: firstHours(p) ?? '', unit: '小时', hint: '统一设置到所有排班日；单次可在透析表单里改' })}
          <button type="button" class="btn primary" id="pfSave">保存基线</button>
        </div>`
    })}
`;

  /* 排班：循环点击 上午→下午→取消（去掉夜档，用户 2026-12-04 决定） */
  const CYCLE = ['', 'AM', 'PM'];
  $('#pfSchedule', root).onclick = e => {
    const b = e.target.closest('[data-dow]'); if (!b) return;
    const dow = Number(b.dataset.dow);
    const cur = (store.get().profile.scheduleDetail || {})[dow];
    const curShift = cur && cur.shift ? cur.shift : '';
    // 老数据只有 schedule 没有 detail：视为已排班但班次未设，第一次点给上午
    const onLegacy = !cur && (store.get().profile.schedule || []).includes(dow);
    const idx = onLegacy ? 0 : CYCLE.indexOf(curShift);
    const next = CYCLE[(idx + 1) % CYCLE.length];
    const hv = $('#pf-hours', root).value;
    /* ★ 2026-12-11：与 pfSave 同口径 —— 点排班格不能绕过时长范围校验 */
    if (hv !== '' && !(Number(hv) >= LIMITS.hours[0] && Number(hv) <= LIMITS.hours[1])) { toast(`每次时长请填 ${LIMITS.hours.join('–')} 小时`); return; }
    store.setScheduleDay(dow, next, hv ? Number(hv) : null);
    paintSched(root);
    /* ★ 2026-12-06：今日状态卡读的是 scheduleOf(profile, today)，排班一变它就该跟着变。
       原来只重绘格子，把今天取消排班后卡上还写「今天是透析日」（用户能看见的矛盾）。 */
    renderTodayCard(root);
  };
  $('#pfSave', root).onclick = () => {
    /* ★ 2026-12-10：原来不校验范围 —— 身高 0 会让 BMI 变成 Infinity / NaN，
       出生年份离谱会让年龄档失效，时长 0 会让超滤率算不出来。 */
    const hv = $('#pf-hours', root).value;
    const hRaw = $('#pf-height', root).value, bRaw = $('#pf-birth', root).value;
    const height = hRaw === '' ? null : Number(hRaw);
    const birthYear = bRaw === '' ? null : Number(bRaw);
    const thisYear = new Date().getFullYear();
    if (height != null && !(height >= 80 && height <= 250)) { toast('身高请填 80–250 厘米'); return; }
    if (birthYear != null && !(birthYear >= 1900 && birthYear <= thisYear)) { toast(`出生年份请填 1900–${thisYear}`); return; }
    if (hv !== '' && !(Number(hv) >= LIMITS.hours[0] && Number(hv) <= LIMITS.hours[1])) { toast(`每次时长请填 ${LIMITS.hours.join('–')} 小时`); return; }
    if (hv) store.setScheduleHours(Number(hv));
    store.setProfile({
      height, birthYear,
      dialysisStart: $('#pf-start', root).value || '',
      primaryDisease: $('#pf-disease', root).value || '',
      center: $('#pf-center', root).value || ''
    });
    toast('基线已保存');
    renderProfile(root);
  };
  renderTodayCard(root);
}

/** 取排班里第一个非空时长（用于"每次时长"输入框默认值） */
function firstHours(p) {
  const det = (p && p.scheduleDetail) || {};
  for (const k of Object.keys(det)) {
    if (det[k] && det[k].hours != null) return det[k].hours;
  }
  return null;
}

/** 重绘排班格子（只改这一处，不重建整个表单，保住焦点与已填值） */
function paintSched(root) {
  const p = store.get().profile;
  const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  $$('#pfSchedule .sched-cell', root).forEach(b => {
    const i = Number(b.dataset.dow);
    const det = (p.scheduleDetail || {})[i];
    const on = det ? true : (p.schedule || []).includes(i);
    const sh = det && det.shift ? det.shift : '';
    const shName = sh ? (SHIFT.find(x => x.id === sh) || {}).name : (on ? '未设' : '');
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', names[i] + (shName ? ' ' + shName : ' 未安排'));
    const el = b.querySelector('.sd-shift');
    if (el) el.textContent = shName;
  });
}

/* 云状态的文字版：标签 + 时间 + 错误原文 / 提示。
   ★ 2026-12-10：原来 cloudState.error / note 没有任何渲染方 —— 同步卡住时界面只有"云出错"三个字。 */
function syncText(cs) {
  const names = { synced: '已同步', conflict: '有冲突', error: '同步出错', offline: '离线待传', empty: '云端为空', pushing: '同步中', pulling: '同步中', idle: '云已启用' };
  const t = names[cs.status] || String(cs.status || '');
  const at = cs.at ? '（' + String(cs.at).slice(0, 16).replace('T', ' ') + '）' : '';
  const err = cs.error ? '：' + String(cs.error) : '';
  const note = cs.note ? '。' + String(cs.note) : '';
  return '同步状态：' + t + at + err + note;
}
/* 云状态变化时只刷新这一行，不重渲染整页（保住正在填的东西） */
store.subscribe(() => {
  const el = document.getElementById('syncLine');
  if (el) el.textContent = syncText(store.cloudStatus());
});

/* ── 数据与设置（P0 可用；P1 接入云同步） ── */
function renderData(root) {
  const c = store.counts();
  const meta = store.getMeta();
  /* 本机模式：没有后端可连。下面的文案、卡片都按它分叉 ——
     开源版用户看到的第一屏不该出现"云端""口令""同步"这些词。 */
  const cs = store.cloudStatus();
  const local = !!cs.local;
  const lh = store.localHealth();
  const curBase = store.cloud.getBase();
  const customBase = curBase && curBase !== '/api/data' ? curBase : '';
  /* 本机存储出问题时必须常驻提示 —— 写失败时改动只在内存里，刷新就没了；
     读失败时原文另存了一份，得让人知道怎么取回。 */
  const warnBox = (lh.writeFailed || lh.readFailed) ? `
    <div class="card" role="alert" style="border-color:var(--bad)">
      <div class="stack-2">
        ${lh.writeFailed ? '<div class="hint"><b>本机存储写入失败</b>（可能是隐私模式或空间已满）：当前改动只在内存里，刷新页面就没了。请先导出备份，再清理浏览器空间。</div>' : ''}
        ${lh.readFailed ? '<div class="hint"><b>本机存储里的档案曾经无法解析</b>：原文已另存，没有被覆盖。先把那份原文导出来留存，再决定是导入备份还是清空重来。</div><div><button type="button" class="btn sm" id="btnCorrupt">导出那份损坏的原文</button></div>' : ''}
      </div>
    </div>
    <div class="mt3"></div>` : '';
  const theme = document.documentElement.getAttribute('data-theme') || 'auto';
  const scale = getComputedStyle(document.documentElement).getPropertyValue('--scale').trim() || '1';
  root.innerHTML = `
    ${warnBox}
    ${card({
      title: '数据概览',
      more: `<span class="sub">schema v${store.schemaVersion()}</span>`,
      body: `<div class="tiles c4">
        ${tile({ k: '血压', v: String(c.bp) })}
        ${tile({ k: '透析', v: String(c.sessions) })}
        ${tile({ k: '化验', v: String(c.labs) })}
        ${tile({ k: '用药', v: String(c.meds) })}
      </div>
      <div class="mt3 sub">调整事件 ${c.medChanges} 条 · 干体重 ${c.dryWeights} 条 · 处方 ${c.prescriptions} 条</div>
      <div class="mt2 sub">${meta.lastExportAt ? '上次导出：' + esc(String(meta.lastExportAt).slice(0, 16).replace('T', ' ')) : '尚未导出过备份'}</div>`
    })}

    <div class="mt3"></div>

    ${card({
      title: local ? '备份与恢复' : '备份与云端恢复',
      body: `<div class="stack-2">
        <div class="row wrap">
          <button type="button" class="btn primary grow" id="btnExport">导出备份（JSON）</button>
          <button type="button" class="btn grow" id="btnImport">从文件导入</button>
        </div>
        <input type="file" id="fileInput" accept="application/json,.json,.csv,.txt,text/plain,text/csv" hidden>
        ${local ? '' : '<div class="row wrap"><button type="button" class="btn sm" id="btnSyncNow">立即同步</button></div>'}
        <div class="hint">${local
          ? '数据只存在这台设备的浏览器里，没有服务器副本。清理浏览器数据、换手机、卸载都会丢 —— 请定期导出，自己存网盘或 U 盘。导入会整份替换这台设备上的档案。'
          : '数据存在这台设备的浏览器里；输口令登录后自动双向同步（打开页面自动合并、改动自动上传，换设备输同一口令即可）。建议每月导出一次存网盘或 U 盘。导入只换本机，不会覆盖云端记录。'}</div>
        ${local ? '' : '<div class="hint" id="syncLine"></div>'}
        <details class="mt2" id="baseBox">
          <summary class="sub">高级：后端地址</summary>
          <div class="stack-2 mt2">
            <div class="hint">默认连同一个站点下的 /api/data，不用填。只有把后端单独部署在别处时才需要改；跨域部署还要求服务端设置 ALLOWED_ORIGINS 与 ALLOW_QUERY_TOKEN（见 docs/self-host.md）。</div>
            <div class="field"><label for="cloudBase">后端地址</label>
              <div class="ctrl"><input id="cloudBase" type="text" value="${esc(customBase)}" placeholder="/api/data（同域，默认）" spellcheck="false"></div></div>
            <div class="row wrap">
              <button type="button" class="btn sm" id="baseSave">保存</button>
              <button type="button" class="btn sm ghost" id="baseReset">恢复默认</button>
            </div>
            <div class="hint" id="baseMsg"></div>
          </div>
        </details>
        <button type="button" class="btn sm ghost" id="btnOnboard">重新显示上手引导</button>
      </div>`
    })}

    <div class="mt3"></div>

    ${(() => {
      /* 邮件备份开关：只是「要不要发信」，不碰任何凭证。
         凭证（SMTP 授权码、cron_secret）始终在云端环境变量里，页面读不到也不该读。
         ★ 本机模式整块不显示：发信是服务端定时任务干的，本机版根本没有那个东西，
           摆一个开关在这儿只会让人以为"关掉就不会丢数据"。 */
      if (local) return '';
      const on = (store.getPrefs() || {}).mailBackup !== false;
      return card({
        title: '邮件备份',
        more: `<span class="sub">${on ? '已开启' : '已关闭'}</span>`,
        body: `<div class="stack-2">
          <div class="row wrap">
            <span class="sub grow">每天凌晨把全量档案（含 AI 解读）发到邮箱</span>
            <button type="button" class="chip" id="btnMailBk" aria-pressed="${on}">${on ? '已开启' : '已关闭'}</button>
          </div>
          <div class="hint">${on
            ? '云端定时任务每天 02:30 自动发信。关掉后当天不再发，数据、同步、导出都不受影响。'
            : '已关闭：定时任务仍会按时触发，但读到这个开关就直接跳过，不发邮件。'}</div>
        </div>`
      });
    })()}

    <div class="mt3"></div>

    ${(() => {
      /* 示例数据：只在纯本机模式下给。
         ★ 云端模式下必须关掉 —— 载入等于整份替换档案，随后任何一次自动推送
           都会把这份假记录写进真实云端档案（本项目真发生过这种事：
           验收脚本的假数据被同步进生产档案，事后靠墓碑才清干净）。 */
      const demoOn = isDemo();
      const hasData = store.hasLocalData();
      return card({
        title: '示例数据',
        more: demoOn ? '<span class="sub">已载入</span>' : '',
        body: `<div class="stack-2">
          <div class="hint">${DEMO_NOTE}</div>
          ${local ? `
            <div class="row wrap">
              <button type="button" class="btn${demoOn ? '' : ' primary'} grow" id="btnDemoLoad">${demoOn ? '重新载入' : '载入示例数据'}</button>
              ${demoOn ? '<button type="button" class="btn danger grow" id="btnDemoClear">清除示例数据</button>' : ''}
            </div>
            ${!demoOn && hasData ? '<div class="hint">当前档案里已经有你自己的记录 —— 载入会<b>整份替换</b>，建议先导出备份。</div>' : ''}`
            : '<div class="hint">云端模式下不提供：示例数据一旦推送，会和你的真实档案混在一起，很难再分开。</div>'}
        </div>`
      });
    })()}

    <div class="mt3"></div>

    ${(() => {
      const ai = aiConfig.get();
      const mode = aiConfig.mode();                 // none | sealed | plain | meta
      const ready = aiConfig.ready();
      const locked = aiConfig.locked();
      const status = {
        none: '未配置',
        sealed: locked ? '已加密 · 未解锁' : '已加密 · 已解锁',
        plain: '已配置（旧版明文）',
        meta: ready ? '本次有效' : '未配置'
      }[mode] || '未配置';
      const keyHint = mode === 'sealed'
        ? (locked ? '已加密保存。输入口令解锁，或重新填一个 Key 覆盖。' : '已解锁（Key 在内存里，页面关闭后失效）。')
        : (mode === 'plain'
          ? '旧版本留下的明文 Key 还能用；重新填一遍并设口令即可改成加密保存。'
          : '不填口令保存 = 只在本次打开期间有效，磁盘上不存；填了口令 = 加密保存，下次打开要输口令解锁。');
      return card({
        title: 'AI 接入',
        more: `<span class="sub">${status}</span>`,
        body: `<div class="stack-2">
          ${field({ id: 'ai-base', label: 'API 地址', type: 'text', value: ai.base, placeholder: 'https://api.deepseek.com', hint: '填服务商的 base 地址即可（如 https://api.deepseek.com 或 …/v1），程序会自动补 /v1/chat/completions 与 /models；必须支持浏览器直连（CORS）', attrs: 'spellcheck="false"' })}
          ${field({ id: 'ai-key', label: 'API Key', type: 'password', value: '', placeholder: locked ? '已加密保存 · 留空则不改动' : 'sk-...', hint: keyHint })}
          ${field({ id: 'ai-model', label: '模型名', type: 'text', value: ai.model, placeholder: 'deepseek-chat', hint: '调用消耗的是你自己的模型额度；不知道写什么就先拉到下面列表里点一个' })}
          ${field({ id: 'ai-pass', label: '口令（加密 Key 用）', type: 'password', value: '', placeholder: mode === 'sealed' ? '解锁 / 重新保存时填' : '留空 = 不落盘', hint: '只用来加密这台设备上的 Key，不上传、不进档案。忘了就「清除配置」重新填 Key。' })}
          <button type="button" class="btn sm" id="aiModels">从地址拉取可用模型</button>
          <div class="chips" id="aiModelList" hidden></div>
          <div class="row wrap">
            <button type="button" class="btn primary grow" id="aiTest">测试连接</button>
            <button type="button" class="btn grow" id="aiSave">保存配置</button>
            ${locked ? '<button type="button" class="btn sm" id="aiUnlock">解锁</button>' : ''}
            ${mode === 'sealed' && !locked ? '<button type="button" class="btn sm ghost" id="aiLock">锁定</button>' : ''}
            ${mode !== 'none' ? '<button type="button" class="btn sm ghost" id="aiClear">清除配置</button>' : ''}
          </div>
          <div class="hint" id="aiMsg">${ready ? '测试连接会发一句「回复 OK」，不发送任何健康数据。' : (locked ? '输入口令点「解锁」，或重新填 Key 保存。' : '填完点「测试连接」，通过了再点「保存配置」。')}</div>
          <div class="hint">⚠️ 别在公用电脑上填。Key 加密存在这台浏览器里（口令只有你知道）；用 AI 处理健康数据时，内容会发给第三方模型。</div>
        </div>`
      });
    })()}

    <div class="mt3"></div>

    <section class="card" id="aiMacroCard">${mkInner()}</section>

    <div class="mt3"></div>

    <section class="card" id="aiMemCard">${mnInner()}</section>

    <div class="mt3"></div>

    ${card({
      title: '外观',
      body: `<div class="stack">
        <div class="field">
          <label>主题</label>
          <div class="chips" id="themeChips">
            ${[['auto','跟随系统'],['light','浅色'],['dark','深色']].map(([id,n]) =>
              `<button type="button" class="chip" data-theme-set="${id}" aria-pressed="${theme === id || (id==='auto' && !document.documentElement.getAttribute('data-theme'))}">${n}</button>`).join('')}
          </div>
        </div>
        <div class="field">
          <label>字号</label>
          <div class="chips" id="scaleChips">
            ${[['1','标准'],['1.15','大字号'],['1.3','特大']].map(([v,n]) =>
              `<button type="button" class="chip" data-scale="${v}" aria-pressed="${Math.abs(parseFloat(scale)-parseFloat(v))<0.01}">${n}</button>`).join('')}
          </div>
          <div class="hint">大字号模式下行高同步放大，布局不破</div>
        </div>
      </div>`
    })}

    <div class="mt3"></div>

    ${card({
      title: '危险操作',
      body: `<button type="button" class="btn danger" id="btnReset">清空本机全部数据</button>
        <div class="hint mt2">${local
          ? '<b>本机模式没有云端副本</b>，清空后无法恢复。清空前请先导出备份。'
          : '只清这台设备，<b>云端数据保留</b>；重新打开并输口令会从云端恢复。清空前请先导出备份。'}</div>`
    })}

    <div class="mt3"></div>

    ${card({
      title: '边界声明',
      body: `<div class="sub" style="line-height:1.8">本站只做记录、计算与可视化。所有参考区间与判定线来自公开指南与共识，<b>不是个人医嘱</b>。指标偏离时的处理一律由肾内科医生决定。出现明显不适应立即联系透析中心。</div>`
    })}`;

  $('#btnExport', root).onclick = async () => {
    const text = store.exportJSON();
    const name = `健康档案_${dayKey(new Date())}.json`;   // 本地日（UTC slice 凌晨会错一天）

    /* 手机优先走系统分享：
       微信/QQ/部分安卓内嵌浏览器会无视 a.download 给的文件名，改按 MIME 猜后缀，
       application/json 认不出来就存成 .csv / .txt —— 双击被 Excel 打开，看着像表格坏了。
       分享面板由操作系统定文件名，不会错。桌面浏览器没有 share，自动落到下面的下载。 */
    try {
      const file = new File([text], name, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: '健康档案备份' });
        store.setMeta({ lastExportAt: new Date().toISOString() });
        toast('已导出备份');
        renderData(root);
        return;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;   // 用户自己取消，不算失败也不提示
      /* 其他异常（不支持/被拒）继续走普通下载 */
    }

    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 600);
    store.setMeta({ lastExportAt: new Date().toISOString() });
    toast('已导出备份');
    renderData(root);
  };
  $('#btnImport', root).onclick = () => $('#fileInput', root).click();
  /* 引导条的 × 是"永久收起"，得有地方能找回来，否则那条 toast 就是在骗人 */
  $('#btnOnboard', root).onclick = () => {
    resetOnboard();
    toast('已恢复。回首页就能看到引导条');
    renderData(root);
  };
  /* 同步状态那一行：渲染时填一次，之后由模块级的 subscribe 只刷这一行 */
  const sl = $('#syncLine', root);
  if (sl) sl.textContent = syncText(cs);
  /* 本机存储读不出来的原文：给一条取回的路（写失败没有可导出的东西，只能提示） */
  const bc = $('#btnCorrupt', root);
  if (bc) bc.onclick = () => {
    const raw = store.exportCorrupt();
    if (!raw) { toast('没有找到那份原文'); return; }
    const blob = new Blob([raw], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `健康档案_损坏原文_${dayKey(new Date())}.txt`;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 600);
    toast('已导出损坏的那份原文');
  };
  /* 后端地址：只有把后端单独部署在别处的人才需要；默认同域 /api/data */
  const baseMsg = $('#baseMsg', root);
  $('#baseSave', root).onclick = () => {
    const v = $('#cloudBase', root).value.trim();
    if (v && !/^(\/|https?:\/\/)/i.test(v)) { baseMsg.textContent = '地址要以 / 开头（同域路径）或以 https:// 开头'; return; }
    if (/^http:\/\//i.test(v) && !/^http:\/\/(localhost|127\.0\.0\.1)([:/]|$)/i.test(v)) {
      baseMsg.textContent = '不建议用 http：口令会明文传输，请改成 https://';
      return;
    }
    store.cloud.setBase(v);
    baseMsg.textContent = v ? '已保存。重新打开页面后生效。' : '已恢复默认（同域 /api/data）。';
  };
  $('#baseReset', root).onclick = () => {
    $('#cloudBase', root).value = '';
    store.cloud.setBase('');
    baseMsg.textContent = '已恢复默认（同域 /api/data）。';
  };

  /* 示例数据：载入前必须问一句 —— 它会整份替换档案，不可撤销（除非自己有备份） */
  const demoLoad = $('#btnDemoLoad', root);
  if (demoLoad) demoLoad.onclick = () => {
    const c = store.counts();
    const total = c.bp + c.sessions + c.labs + c.meds;
    const msg = isDemo()
      ? '重新生成一份示例数据？（当前示例会被替换）'
      : (total > 0
        ? `当前有 ${total} 条自己的记录，载入示例会整份替换掉它们。\n\n确定继续？建议先导出备份。`
        : '载入一份虚构的三个月示例数据？');
    if (!confirm(msg)) return;
    const r = loadDemo();
    if (!r.ok) { toast('载入失败：' + (r.error || '未知')); return; }
    toast(`已载入示例数据：血压 ${r.after.bp} · 透析 ${r.after.sessions} · 化验 ${r.after.labs}`);
    renderData(root);
  };
  const demoClear = $('#btnDemoClear', root);
  if (demoClear) demoClear.onclick = () => {
    if (!confirm('清除示例数据？清空后是空档案，从零开始记你自己的。')) return;
    clearDemo();
    toast('示例数据已清除');
    renderData(root);
  };
  /* 本机模式下这张卡整块不渲染，元素不存在 —— 必须先判空，别让绑定把手滑的 null 抛出去 */
  /* 立即同步：自动链路只在「有改动」或「打开页面」时跑；云端为空时需要一个手动出口 */
  const syncNow = $('#btnSyncNow', root);
  if (syncNow) syncNow.onclick = async () => {
    syncNow.disabled = true;
    try {
      const r = await store.syncNow();
      toast(r.ok ? ('已同步' + (r.note ? '：' + r.note : ''))
        : ('同步没成功：' + (r.error || r.status || '未知原因')), { duration: r.ok ? 3000 : 6000 });
    } finally {
      syncNow.disabled = false;
      renderData(root);
    }
  };
  const mbk = $('#btnMailBk', root);
  if (mbk) mbk.onclick = () => {
    const on = (store.getPrefs() || {}).mailBackup !== false;
    store.setPrefs({ mailBackup: !on });
    renderData(root);
    toast(on ? '已关闭邮件备份' : '已开启邮件备份');
  };
  $('#fileInput', root).onchange = e => {
    const f = e.target.files[0]; if (!f) return;
    e.target.value = '';   // ★ 2026-12-11：复位，否则重选同一文件不触发 onchange，第二次导入无反应
    const rd = new FileReader();
    rd.onload = () => {
      const text = String(rd.result);
      /* ★ 2026-12-10：导入是整份替换、不可撤销 —— 先校验再确认，别误选一个文件就清空本机。
         （同页的「载入示例」「清空」都有确认框，导入原来没有。） */
      const p = store.previewImport(text);
      if (!p.ok) { toast('导入失败：' + p.error); return; }
      const c = p.counts, b = p.before;
      const msg = '导入会用这份备份整份替换这台设备上的数据，不能撤销。\n\n' +
        '备份里：血压 ' + c.bp + ' 条 · 透析 ' + c.sessions + ' 场 · 化验 ' + c.labs + ' 批\n' +
        '本机现有：血压 ' + b.bp + ' 条 · 透析 ' + b.sessions + ' 场 · 化验 ' + b.labs + ' 批\n\n' +
        (b.bp + b.sessions + b.labs + b.meds + b.medChanges + b.dryWeights + b.prescriptions > 0
          ? '本机现有记录会被覆盖，强烈建议先「导出备份」。\n\n' : '') +
        '继续导入？';
      if (!confirm(msg)) return;
      const r = store.importJSON(text);
      if (!r.ok) { toast('导入失败：' + r.error); return; }
      toast(`已导入本机：血压 ${r.after.bp} · 透析 ${r.after.sessions} · 化验 ${r.after.labs}（云端记录未被覆盖）` +
        (r.saved ? '' : '。⚠️ 本机存储写入失败（可能是空间已满或隐私模式），请检查后重试'));
      renderData(root);
    };
    rd.readAsText(f, 'utf-8');
  };
  $('#themeChips', root).onclick = e => {
    const b = e.target.closest('[data-theme-set]'); if (!b) return;
    const v = b.dataset.themeSet;
    if (v === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', v);
    store.setMeta({ theme: v });
    renderData(root);
    toast('主题已切换');
  };
  $('#scaleChips', root).onclick = e => {
    const b = e.target.closest('[data-scale]'); if (!b) return;
    document.documentElement.style.setProperty('--scale', b.dataset.scale);
    store.setMeta({ scale: Number(b.dataset.scale) });
    renderData(root);
    toast('字号已调整');
  };
  $('#btnReset', root).onclick = () => {
    /* 本机模式没有云端兜底，确认框必须说清"删了就没了" —— 同一个按钮，
       两种模式下的后果差一个量级，文案不能共用。
       ★ 2026-12-10：改走 wipeDevice()：档案之外，AI Key、AI 记忆与口令表、对话记录、
       以及这台设备上保存的云端口令也一并清掉 —— 原来只清档案，凭据都留着。 */
    const msg = local
      ? '清空这台设备上的全部数据？\n\n包括：档案、AI Key、AI 记忆与口令表、对话记录。\n本机模式没有云端副本，清空后无法恢复。\n强烈建议先导出备份。'
      : '清空这台设备上的全部数据？\n\n包括：档案、AI Key、AI 记忆与口令表、对话记录，以及这台设备上保存的云端口令。\n云端数据不受影响；重新打开并输口令会从云端恢复。\n建议先导出备份。';
    if (!confirm(msg)) return;
    store.wipeDevice();
    toast(local ? '已清空本机' : '已清空本机（云端数据保留，重新打开并输口令恢复）');
    renderData(root);
  };

  /* ── AI 接入：读表单 → 测试（OpenAI 兼容）→ 加密存本机独立键 ── */
  const aiMsg = $('#aiMsg', root);
  const aiSay = t => { if (aiMsg) aiMsg.textContent = t; };
  const readAi = () => {
    const typed = ($('#ai-key', root).value || '').trim();
    const cur = aiConfig.get();
    return {
      base: ($('#ai-base', root).value || '').trim(),
      typed,                                  // 表单里现填的 Key（没填就是空）
      key: typed || cur.key,                  // 测试/拉模型用：没重填就用已解锁（或旧版明文）的那个
      model: ($('#ai-model', root).value || '').trim(),
      passphrase: ($('#ai-pass', root).value || '')
    };
  };
  const needKey = () => (aiConfig.locked() ? '先在口令栏填口令点「解锁」，或在 Key 栏重填一个' : '先填 API 地址和 Key');
  $('#aiSave', root).onclick = async () => {
    const cfg = readAi();
    if (!cfg.base || !cfg.model) { aiSay('地址和模型名都要填'); return; }
    /* ★ 2026-12-10：地址不校验协议 —— 填成 http:// 会把 Key 明文发出去。本机 Ollama 除外。 */
    if (/^http:\/\//i.test(cfg.base) && !/^http:\/\/(localhost|127\.0\.0\.1)([:/]|$)/i.test(cfg.base)) {
      aiSay('不建议用 http：Key 会明文传输，请改成 https://（本机 Ollama 除外）');
      return;
    }
    if (!cfg.typed && aiConfig.mode() === 'none') { aiSay('Key 还没填'); return; }
    const r = await aiConfig.save({ base: cfg.base, key: cfg.typed, model: cfg.model, passphrase: cfg.passphrase });
    if (!r.ok) { aiSay(r.error); return; }
    renderData(root);
    toast({ sealed: '已加密保存：下次打开要输口令解锁', meta: '已保存：Key 只在本次打开期间有效', plain: '已保存（仍是明文）' }[r.mode] || '已保存');
  };
  /* 拉取可用模型：GET {root}/models（OpenAI 兼容），把返回的 id 列成可点的 chip。
     顺带充当「地址对不对」的探针——拉得到模型就说明 base 路径没错。 */
  const aiModels = $('#aiModels', root);
  if (aiModels) aiModels.onclick = async () => {
    const cfg = readAi();
    if (!cfg.base || !cfg.key) { aiSay(needKey() + '，再拉模型'); return; }
    const url = aiConfig.modelsUrl(cfg.base);
    const box = $('#aiModelList', root);
    box.hidden = false;
    box.innerHTML = '<span class="sub">正在拉取…</span>';
    try {
      const r = await fetch(url, {
        headers: { 'Authorization': 'Bearer ' + cfg.key },
        signal: AbortSignal.timeout(20000)
      });
      if (!r.ok) {
        const t = await r.text().catch(() => '');
        box.innerHTML = '';
        box.hidden = true;
        aiSay(`拉取失败 HTTP ${r.status}（${url}）${r.status === 404 ? ' —— 这个地址下没有 /models，说明 API 地址填错了' : ''}${t ? '：' + t.slice(0, 100) : ''}`);
        return;
      }
      const j = await r.json().catch(() => null);
      /* 兼容三种常见形态：{data:[{id}]} / {models:[{name}]} / 裸数组 */
      const arr = Array.isArray(j) ? j
        : (j && Array.isArray(j.data) ? j.data
        : (j && Array.isArray(j.models) ? j.models : []));
      const ids = arr.map(x => typeof x === 'string' ? x
        : (x && (x.id || x.name || x.model)) || '').filter(Boolean);
      if (!ids.length) {
        box.hidden = true;
        aiSay(`拉取成功（HTTP 200）但没解析到模型名，请手填模型名。返回片段：${JSON.stringify(j).slice(0, 100)}`);
        return;
      }
      const show = ids.slice(0, 60);
      box.innerHTML = show.map(m => `<button type="button" class="chip" data-m="${esc(m)}"
        aria-pressed="${m === cfg.model}">${esc(m)}</button>`).join('');
      $$('[data-m]', box).forEach(b => b.onclick = () => {
        $('#ai-model', root).value = b.dataset.m;
        $$('[data-m]', box).forEach(x => x.setAttribute('aria-pressed', String(x.dataset.m === b.dataset.m)));
        aiSay(`已选 ${b.dataset.m}，记得点「保存配置」`);
      });
      aiSay(`拉到 ${ids.length} 个模型${ids.length > show.length ? `（列表太长，显示前 ${show.length} 个）` : ''}，点一个填进模型名。`);
    } catch (e) {
      const m = String(e && e.message || e);
      box.hidden = true;
      aiSay(/Failed to fetch|NetworkError|load failed/i.test(m)
        ? `连不上 ${url}：CORS 不支持或地址写错`
        : `拉取失败：${m.slice(0, 120)}`);
    }
  };
  $('#aiTest', root).onclick = async () => {
    const cfg = readAi();
    if (!cfg.base || !cfg.model) { aiSay('先填完地址、模型名'); return; }
    if (!cfg.key) { aiSay(needKey()); return; }
    /* base 只填到域名也行：自动补 /v1/chat/completions */
    const url = aiConfig.chatUrl(cfg.base);
    aiSay('正在测试 ' + url + ' …');
    try {
      /* 只发一句无关文本，绝不携带任何健康数据。
         ★ max_tokens 必须给够：思考型模型（DeepSeek V4、Qwen3、GLM 等）的推理段
         和正文共用这一份预算，推理先扣。给 8 会全被思考吃光，服务端仍回 HTTP 200 +
         content:""，看起来像「模型名错」，实际是预算不够（实测案例：8 个 token 全花在思考上）。 */
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cfg.key },
        body: JSON.stringify({ model: cfg.model, messages: [{ role: 'user', content: '回复 OK' }], max_tokens: 1024 }),
        signal: AbortSignal.timeout(20000)
      });
      if (!r.ok) {
        const t = await r.text().catch(() => '');
        /* 404＝路径不存在（地址填错），不是模型名错：模型名错会返回 400 并明说 model not exist */
        const tip = r.status === 404
          ? `（路径不存在：实际请求的是 ${url}，检查地址；可点「拉取可用模型」验证域名是否可用）`
          : '';
        aiSay(`连接失败 HTTP ${r.status}${tip}${t ? '：' + t.slice(0, 120) : ''}`);
        return;
      }
      const j = await r.json().catch(() => null);
      const ch = j && Array.isArray(j.choices) ? j.choices[0] : null;
      const msgObj = ch && ch.message ? ch.message : null;
      const reply = msgObj ? String(msgObj.content || '').trim() : '';
      /* ★ 空返回要分清病因，别一律怪模型名：
         200 + 空 content 有四种成因，模型名错只是其中一种（服务端宽容时才会静默给空）。
         finish_reason / reasoning_content 是区分它们唯一靠得住的信号。 */
      const fin = (ch && ch.finish_reason) || '';
      const think = msgObj ? String(msgObj.reasoning_content || msgObj.reasoning || '').trim() : '';
      if (reply) {
        aiSay(`连接成功：${reply.slice(0, 40)}（模型 ${cfg.model}）`);
      } else if (fin === 'length') {
        aiSay(`连上了，但输出预算先被思考吃光了（finish_reason=length${think ? '，已思考 ' + think.length + ' 字' : ''}）：不是模型名的问题，换个非思考模型或调大回复上限`);
      } else if (!msgObj) {
        aiSay('连上了，但响应不是 OpenAI 格式（没有 choices[0].message）：这个地址可能不是 chat/completions 兼容端点');
      } else if (think) {
        aiSay(`连上了，模型只给了思考过程没有正文（finish_reason=${fin || '无'}）：换一个对话模型试`);
      } else if (fin === 'content_filter') {
        aiSay('连上了，但内容被服务端安全策略拦掉了（finish_reason=content_filter）');
      } else {
        aiSay(`连上了，但返回内容为空（finish_reason=${fin || '无'}）：模型名「${cfg.model}」可能不对，点「从地址拉取可用模型」核对`);
      }
    } catch (e) {
      const m = String(e && e.message || e);
      aiSay(/Failed to fetch|NetworkError|load failed/i.test(m)
        ? '连不上：多半是 CORS 不支持或地址写错（换支持浏览器直连的服务商）'
        : '连接失败：' + m.slice(0, 120));
    }
  };
  const aiUnlock = $('#aiUnlock', root);
  if (aiUnlock) aiUnlock.onclick = async () => {
    const pass = ($('#ai-pass', root).value || '');
    if (!pass) { aiSay('先在口令栏填口令'); return; }
    const r = await aiConfig.unlock(pass);
    if (!r.ok) { aiSay(r.error); return; }
    renderData(root);
    toast('已解锁');
  };
  const aiLock = $('#aiLock', root);
  if (aiLock) aiLock.onclick = () => { aiConfig.lock(); renderData(root); toast('已锁定：Key 已从内存里清掉'); };
  const aiClear = $('#aiClear', root);
  if (aiClear) aiClear.onclick = () => {
    if (!confirm('清除本机保存的 AI 配置（含 API Key）？')) return;
    aiConfig.clear();
    renderData(root);
    toast('AI 配置已清除');
  };

  /* ── 口令表 / 长期记忆：委托绑定（重绘只换卡片内部，绑在 section 上不会丢） ── */
  const mc = $('#aiMacroCard', root);
  if (mc) mc.onclick = e => mkAct(e, root);
  const nc = $('#aiMemCard', root);
  if (nc) nc.onclick = e => mnAct(e, root);
}

/* ════════════════════════════════════════════════════════════
   AI 快捷口令 / AI 长期记忆
   ------------------------------------------------------------
   ★ 两张卡共用一套「一条条短文本 + 加/改/删」的形态：口令多两栏（触发词 +
     内容），记忆多一个置顶。分成两张卡而不是合成一张：合成后卡里会有两个
     列表、两个开关、几十条内容，手机上太重，折叠也折叠不干净。
   ★ 重绘只换卡片内部（paintMk / paintMn），不调 renderData(root)。
     「我的」这一页很长，整页重建会把滚动位置打回顶部 —— 改一条记忆
     要重新滑回来，这是纯粹的自伤。
   ★ 2026-12-10：这两个键不再放在 prefs 里（那样会随档案上云、跟着备份导出），
     改存本机独立键 aiLocal —— 只在这台设备上，不同步、不进导出。
   ════════════════════════════════════════════════════════════ */

let mkEdit = -1;        // -1 不在编辑；数字 = 编辑该下标；'new' = 新增
let mnEdit = -1;
let mnExpand = false;   // 普通区是否展开全部
let mnShowText = false; // 是否展开「发给模型的样子」

function paintMk(root) {
  const sec = $('#aiMacroCard', root);
  if (sec) sec.innerHTML = mkInner();
}
function paintMn(root) {
  const sec = $('#aiMemCard', root);
  if (sec) sec.innerHTML = mnInner();
}

function mkInner() {
  const list = aiLocal.get().aiMacro;
  const rows = list.map((it, i) => (i === mkEdit ? mkEditRow(it, i) : mkViewRow(it, i))).join('');
  const add = mkEdit === 'new' ? mkEditRow({ key: '', text: '' }, 'new') : '';
  const empty = list.length ? '' : '<div class="mkempty">还没有。点下面加一条，比如触发词 <b>aa</b>，内容写「${MED_EX_PHRASE}」。</div>';
  return `<div class="card-hd"><h2>AI 快捷口令</h2><span class="sub">${list.length}/${AI_MACRO_MAX} 条</span></div>
    <div class="mklist">${empty}${rows}${add}</div>
    ${mkEdit === 'new' ? '' : '<button type="button" class="btn sm" data-mk="add">＋ 加一条</button>'}
    <div class="hint">对话里打「<b>aa</b>」这种触发词就出一张卡：本地直出、不消耗模型调用。内容要写你平时说的那句话；不是服药的说法（涨水、费用）也能存，会交给 AI 解析。整句完全等于触发词才生效，多一个字就走正常对话。<br>只存在这台设备：不随档案同步、不进备份导出，换设备或清浏览器数据会丢。</div>`;
}

function mkViewRow(it, i) {
  return `<div class="mkrow">
    <span class="mkkey">${esc(it.key)}</span>
    <span class="mktx">${esc(it.text)}</span>
    <span class="mkacts">
      <button type="button" class="lnk" data-mk="edit" data-i="${i}">改</button>
      <button type="button" class="lnk" data-mk="del" data-i="${i}">删</button>
    </span>
  </div>`;
}

function mkEditRow(it, i) {
  return `<div class="mkrow edit">
    <input class="mkkey-in" id="mkKeyIn" type="text" value="${esc(it.key)}"
      placeholder="触发词，如 aa" maxlength="16" spellcheck="false" autocapitalize="off">
    <textarea class="mktx-in" id="mkTxIn" rows="2" maxlength="80"
      placeholder="你平时打的那句话，如 ${MED_EX_PHRASE}">${esc(it.text)}</textarea>
    <span class="mkacts">
      <button type="button" class="btn primary sm" data-mk="save" data-i="${i}">保存</button>
      <button type="button" class="lnk" data-mk="cancel">取消</button>
    </span>
  </div>`;
}

function mkAct(e, root) {
  const b = e.target.closest('[data-mk]');
  if (!b) return;
  const act = b.dataset.mk;
  const i = b.dataset.i;
  const cur = aiLocal.get().aiMacro;
  if (act === 'add') { mkEdit = 'new'; paintMk(root); const el = $('#mkKeyIn', root); if (el) el.focus(); return; }
  if (act === 'cancel') { mkEdit = -1; paintMk(root); return; }
  if (act === 'edit') { mkEdit = Number(i); paintMk(root); const el = $('#mkKeyIn', root); if (el) el.focus(); return; }
  if (act === 'del') {
    if (!confirm(`删掉口令「${cur[Number(i)] ? cur[Number(i)].key : ''}」？`)) return;
    cur.splice(Number(i), 1);
    aiLocal.set({ aiMacro: cur });
    mkEdit = -1;
    paintMk(root);
    toast('已删除');
    return;
  }
  if (act === 'save') {
    const key = ($('#mkKeyIn', root).value || '').trim();
    const text = ($('#mkTxIn', root).value || '').trim();
    const idx = i === 'new' ? -1 : Number(i);
    const chk = aiMacroCheck(key, text, cur, idx);
    if (!chk.ok) { toast(chk.msg); return; }
    if (idx < 0) cur.push({ key, text });
    else cur[idx] = { key, text };
    aiLocal.set({ aiMacro: cur });
    mkEdit = -1;
    paintMk(root);
    toast(`已保存「${key}」`);
  }
}

function mnInner() {
  const loc = aiLocal.get();
  const list = loc.aiMem;
  const on = loc.aiMemOn;
  const chars = aiMemChars(list);
  const left = Math.max(0, AI_MEM_MAX - chars);

  /* 显示顺序 = 置顶在前。index 必须带原始下标，否则置顶/删除会点错行 */
  const idx = list.map((x, i) => ({ x, i }));
  const pins = idx.filter(o => o.x.pin);
  const rest = idx.filter(o => !o.x.pin);
  const shown = mnExpand ? rest : rest.slice(0, 3);
  const row = (o) => (o.i === mnEdit ? mnEditRow(o.x, o.i) : mnViewRow(o.x, o.i));

  const pinHtml = pins.length
    ? `<div class="mkgroup">置顶 · 每次排在前面</div>${pins.map(row).join('')}`
    : '';
  const restHtml = rest.length
    ? `<div class="mkgroup">其他</div>${shown.map(row).join('')}`
    : '';
  const more = rest.length > 3
    ? `<button type="button" class="lnk" data-mn="expand">${mnExpand ? '收起' : `展开其余 ${rest.length - 3} 条`}</button>`
    : '';
  const addRow = mnEdit === 'new' ? mnEditRow({ text: '', pin: false }, 'new') : '';
  const empty = list.length ? '' : '<div class="mkempty">还没有。写长期不变的事，比如「干体重 62.5，周二四六透析」「我说涨水指的是透析间期增重」。</div>';
  const textView = mnShowText && list.length
    ? `<div class="mkpre">${esc(aiMemInject(list))}</div>` : '';

  return `<div class="card-hd"><h2>AI 长期记忆</h2>
    <span class="sub">${list.length} 条 · 还剩 ${left} 字</span></div>
    <div class="mkline">
      <button type="button" class="chip" data-mn="on" aria-pressed="${on}">${on ? '每次提问带上' : '暂时不带'}</button>
      <span class="sub">置顶 ${pins.length}/${AI_MEM_PIN_MAX} 条</span>
    </div>
    <div class="mklist">${empty}${pinHtml}${restHtml}${addRow}</div>
    <div class="mkline">
      ${mnEdit === 'new' ? '' : '<button type="button" class="btn sm" data-mn="add">＋ 加一条</button>'}
      ${more}
      ${list.length ? `<button type="button" class="lnk" data-mn="text">${mnShowText ? '收起全文' : '看全文'}</button>` : ''}
    </div>
    ${textView}
    <div class="hint">只写长期不变的事：干体重、透析日、称呼、你说某个词是什么意思。别写单次数值（会过期，模型会当真）和口令（口令在上面那张表）。置顶区最多 ${AI_MEM_PIN_CHARS} 字。这段每次都会随提问发给模型；只存在这台设备，不随档案同步、不进备份导出（换设备或清浏览器数据会丢）。</div>`;
}

function mnViewRow(it, i) {
  return `<div class="mkrow${it.pin ? ' pin' : ''}">
    <span class="mktx">${esc(it.text)}</span>
    <span class="mkacts">
      <button type="button" class="lnk" data-mn="pin" data-i="${i}">${it.pin ? '取消置顶' : '置顶'}</button>
      <button type="button" class="lnk" data-mn="edit" data-i="${i}">改</button>
      <button type="button" class="lnk" data-mn="del" data-i="${i}">删</button>
    </span>
  </div>`;
}

function mnEditRow(it, i) {
  return `<div class="mkrow edit">
    <textarea class="mktx-in" id="mnTxIn" rows="2" maxlength="200"
      placeholder="一句长期有效的陈述，如 干体重 62.5，周二四六透析">${esc(it.text)}</textarea>
    <span class="mkacts">
      <button type="button" class="btn primary sm" data-mn="save" data-i="${i}">保存</button>
      <button type="button" class="lnk" data-mn="cancel">取消</button>
    </span>
  </div>`;
}

function mnAct(e, root) {
  const b = e.target.closest('[data-mn]');
  if (!b) return;
  const act = b.dataset.mn;
  const i = b.dataset.i;
  const cur = aiLocal.get().aiMem;

  if (act === 'on') {
    aiLocal.set({ aiMemOn: aiLocal.get().aiMemOn === false });
    paintMn(root);
    return;
  }
  if (act === 'expand') { mnExpand = !mnExpand; paintMn(root); return; }
  if (act === 'text') { mnShowText = !mnShowText; paintMn(root); return; }
  if (act === 'add') {
    const chk = aiMemCanAdd(cur, 'x');
    if (!chk.ok) { toast(chk.msg); return; }
    mnEdit = 'new'; paintMn(root);
    const el = $('#mnTxIn', root); if (el) el.focus();
    return;
  }
  if (act === 'cancel') { mnEdit = -1; paintMn(root); return; }
  if (act === 'edit') { mnEdit = Number(i); paintMn(root); const el = $('#mnTxIn', root); if (el) el.focus(); return; }
  if (act === 'pin') {
    const r = aiMemTogglePin(cur, Number(i));
    if (!r.ok) { toast(r.msg); return; }
    aiLocal.set({ aiMem: r.list });
    paintMn(root);
    return;
  }
  if (act === 'del') {
    if (!confirm('删掉这条记忆？')) return;
    aiLocal.set({ aiMem: aiMemRemove(cur, Number(i)) });
    mnEdit = -1;
    paintMn(root);
    toast('已删除');
    return;
  }
  if (act === 'save') {
    const i2 = i === 'new' ? -1 : Number(i);
    const text = ($('#mnTxIn', root).value || '').trim();
    if (!text) { toast('内容空着'); return; }
    if (i2 < 0) {
      const chk = aiMemCanAdd(cur, text);
      if (!chk.ok) { toast(chk.msg); return; }
      aiLocal.set({ aiMem: aiMemAdd(cur, text) });
    } else {
      /* 改的时候要先扣掉自己那条再算余量，否则「改长一点」明明总量没超也会被拒 */
      const restChars = aiMemChars(cur.filter((_, k) => k !== i2));
      if (restChars + aiMemLen(text) > AI_MEM_MAX) {
        toast(`记忆已满 ${AI_MEM_MAX} 字，这条改完会超；先删几条再来`);
        return;
      }
      aiLocal.set({ aiMem: aiMemSet(cur, i2, text) });
    }
    mnEdit = -1;
    paintMn(root);
    toast('已保存');
  }
}