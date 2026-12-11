/* ============================================================
   健康档案 · P5 打磨：提醒 / 无障碍 / 性能 / 安装
   ★ 提醒只在站内提示，不用系统通知权限（避免打扰与权限弹窗）
   ★ 所有交互元素满足触控与键盘可达；图表有等价文字读数
   ============================================================ */
import { store } from './store.js';
import { todayKey, todayStatus, medChangeSummary } from './calc.js';
import { $, $$, toast } from './ui/components.js';

/** 站内提醒：漏记透析 / 化验超期 / 调整过期待复查 */
export function computeReminders() {
  const s = store.get();
  const today = todayKey();
  const out = [];
  const st = todayStatus({
    bp: store.allBp(), sessions: s.sessions, labs: s.labs,
    changes: s.medChanges, profile: s.profile
  }, today);
  if (st.isDialysisDay && !st.session) {
    out.push({ id: 'hd-today', lvl: 'warn', text: '今天是透析日，还没有记录', hash: '#/dialysis/session' });
  }
  if (st.labDaysAgo != null && st.labDaysAgo > 45) {
    out.push({ id: 'lab-old', lvl: 'warn', text: `最近化验已是 ${st.labDaysAgo} 天前`, hash: '#/labs/report' });
  }
  const mc = medChangeSummary(s.medChanges, today);
  if (mc.overdue.length) {
    out.push({ id: 'mc-overdue', lvl: 'bad', text: `${mc.overdue.length} 条用药调整已过复查日`, hash: '#/labs/meds' });
  }
  // 近 7 天血压记录过少
  if (st.weekN === 0 && store.allBp().length > 0) {
    out.push({ id: 'bp-gap', lvl: 'warn', text: '近 7 天没有血压记录', hash: '#/bp/today' });
  }
  return out;
}

/** 顶栏提醒铃：有提醒才显示，点开列出 */
export function paintReminderBell() {
  const acts = $('#appbar .acts');
  if (!acts) return;
  const list = computeReminders();
  let bell = $('#btnBell');
  if (!list.length) { if (bell) bell.remove(); return; }
  if (!bell) {
    bell = document.createElement('button');
    bell.type = 'button'; bell.id = 'btnBell';
    bell.className = 'btn sm ghost bell';
    bell.setAttribute('aria-label', '站内提醒');
    acts.insertBefore(bell, acts.firstChild);
  }
  const worst = list.some(x => x.lvl === 'bad') ? 'bad' : 'warn';
  bell.innerHTML = `<span class="bell-dot ${worst}" aria-hidden="true"></span>${list.length}`;
  bell.onclick = () => {
    const first = list[0];
    toast(list.map(x => x.text).join('；'));
    if (first) setTimeout(() => { location.hash = first.hash; }, 900);
  };
}

/** 无障碍：给动态区域补 aria-live，给图标按钮补标签 */
export function applyA11y() {
  const root = $('#viewRoot');
  if (root && !root.hasAttribute('aria-live')) {
    root.setAttribute('aria-live', 'polite');
    root.setAttribute('aria-busy', 'false');
  }
  // 跳过导航链接
  if (!$('#skipLink')) {
    const a = document.createElement('a');
    a.id = 'skipLink'; a.className = 'skip-link';
    /* ★ 2026-12-05：原来 href="#viewRoot"，点一下 location.hash 变成 #viewRoot，
       parseHash 解析失败 → 静默跳回 #/bp/today（把用户正在看的页面换掉）。
       改成不碰 hash，只移动焦点。 */
    a.href = '#';
    a.textContent = '跳到正文';
    a.onclick = e => {
      e.preventDefault();
      const v = $('#viewRoot');
      if (!v) return;
      if (!v.hasAttribute('tabindex')) v.setAttribute('tabindex', '-1');
      v.focus();
      v.scrollIntoView();
    };
    document.body.insertBefore(a, document.body.firstChild);
  }
  // 图表已有 role=img 与 aria-label；确保每个 svg 都有可读名
  $$('#viewRoot svg.chart').forEach(svg => {
    if (!svg.getAttribute('aria-label')) svg.setAttribute('aria-label', '趋势图');
  });
}

/** PWA：注册 Service Worker（仅 http/https；file:// 单文件不注册） */
export function setupPWA() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
  // 单文件产物没有独立 sw.js，跳过；多文件部署时才有
  if (!document.querySelector('link[rel="manifest"]')) return;
  navigator.serviceWorker.register('sw.js').catch(() => { /* 注册失败不影响使用 */ });
}

/** 安装提示（beforeinstallprompt）。
 *  ★ 2026-12-05：原来把按钮 append 到 #appbar .acts，而 paintAppBar 每次路由变化
 *    都 innerHTML 重写整个顶栏 → 按钮切一次页面就没了，且 beforeinstallprompt
 *    只触发一次，不会再来。改成把 deferred 存模块级，由 paintInstallBtn() 在每次
 *    renderAll 里重新挂上。 */
let installDeferred = null;
export function paintInstallBtn() {
  const acts = $('#appbar .acts');
  if (!acts) return;
  let b = $('#btnInstall');
  if (!installDeferred) { if (b) b.remove(); return; }
  if (b) return;                                   // 已经在位，不重建（保住焦点）
  b = document.createElement('button');
  b.type = 'button'; b.id = 'btnInstall'; b.className = 'btn sm ghost';
  b.textContent = '安装';
  b.onclick = async () => {
    if (!installDeferred) return;
    installDeferred.prompt();
    await installDeferred.userChoice;
    installDeferred = null;
    const cur = $('#btnInstall');
    if (cur) cur.remove();
  };
  acts.appendChild(b);
}
export function setupInstall() {
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    installDeferred = e;
    paintInstallBtn();
  });
  /* 用户装完/拒绝后事件不再触发，清掉按钮 */
  window.addEventListener('appinstalled', () => { installDeferred = null; paintInstallBtn(); });
}