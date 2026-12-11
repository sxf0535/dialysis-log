/* ============================================================
   健康档案 · 主入口：装配 App 骨架、绑定路由与导航
   ============================================================ */
import { store } from './store.js';
import { TABS, SEGMENTS, startRouter, onRoute, navigate, currentRoute } from './router.js';
import { $, $$, esc, toast, segmented, closeSheet } from './ui/components.js';
import * as bpView from './views/bp.js';
import * as dailyMedsView from './views/dailyMeds.js';
import * as dialysisView from './views/dialysis.js';
import * as labsView from './views/labs.js';
import * as meView from './views/me.js';
/* AI 抽屉：副作用导入，ask.js 自己挂 window.HA_ASK（它整段在 IIFE 里躲开单文件撞名）。
   单文件构建会把这行 import 剥掉，但 ask.js 已内联在前面，IIFE 照样执行过。 */
import './views/ask.js';
import { paintReminderBell, applyA11y, setupPWA, setupInstall, paintInstallBtn } from './polish.js';
import { hasUnsaved } from './views/dialysisForm.js';

const VIEWS = { bp: bpView, dialysis: dialysisView, labs: labsView, me: meView };
/* 数据型页面在宽屏放宽（表格/趋势为主） */
const WIDE = new Set(['labs', 'dialysis']);

/* 顶栏云状态标签（paintAppBar 与 paintCloudBadge 共用，避免两处口径漂移）
 *  ★ 2026-12-05：补上 empty —— 云端还没有档案时原来落到「云已启用」，误导。 */
function cloudLabelOf(cs) {
  if (!cs.enabled) return '本机';
  switch (cs.status) {
    case 'synced': return '已同步';
    case 'conflict': return '有冲突';
    case 'error': return '云出错';
    case 'offline': return '离线待传';
    case 'empty': return '云端为空';
    case 'pushing': case 'pulling': return '同步中';
    default: return '云已启用';
  }
}

/* ── 口令门 ──
   线上部署包是零数据空壳（build_deploy.py 强制扫描），数据只在云端。
   ★ 2026-12-05 改（方案 D）：门**始终先显示**，有口令就后台拉云端，**拉成功才撤门**。
     原来的规则是「没口令 + 本机也没数据才弹门」，本机有旧数据就静默进「本机模式」——
     页面照常打开却永远不拉云端，用户看到旧数据还以为同步正常（2026-12-04 夜里的真实故障）。
     现在只有「拉不到云端」才需要用户决策，且给一个「先看本机旧数据」出口，避免离线被锁死。
   ★ 例外：本地 file:// 打开的含数据单文件不需要口令，直接进。 */
function gateShow(msg) {
  const g = $('#gate');
  if (!g) return;
  g.removeAttribute('hidden');
  const m = $('#gateMsg');
  if (m) m.textContent = msg || '';
}
function gateHide() {
  const g = $('#gate');
  if (g) g.setAttribute('hidden', '');
}
/** 拉不到云端时的出口：本机有数据才给，没数据给也是空档案 */
function gateOfferLocal(msg) {
  gateShow(msg);
  const b = $('#gateLocal');
  if (b) {
    if (store.hasLocalData()) b.removeAttribute('hidden');
    else b.setAttribute('hidden', '');
  }
}
/** 门里点「先看本机旧数据」：进本机模式，但顶栏/页脚如实标明没连云端 */
function enterLocalOnly() {
  store.markLocalOnly();
  gateHide();
  startApp({ skipPull: true });
}
function bindGate() {
  const go = $('#gateGo'), tok = $('#gateTok'), local = $('#gateLocal');
  if (!go || !tok) return;
  /* ★ 2026-12-11：飞行中锁 —— 连点/回车不再并发两次 cloudPullMerge */
  let gateBusy = false;
  const submit = async () => {
    if (gateBusy) return;
    const v = tok.value.trim();
    if (!v) { gateShow('请输入口令'); return; }
    gateBusy = true;
    try {
    gateShow('验证中…');
    store.cloud.setToken(v);
    const r = await store.cloud.pull();
    if (!r.ok) {
      /* 429 锁定：口令没被评估，别清掉刚输入的值；也别让用户以为「密码错了」 */
      if (r.locked) {
        gateOfferLocal(r.error + '。锁定期间无法再试，可先看这台设备上的旧数据。');
        return;
      }
      if (r.badToken) {
        store.cloud.setToken('');
        gateShow(r.attemptsLeft == null
          ? '口令不对，再试一次'
          : '口令不对，本小时还可试 ' + r.attemptsLeft + ' 次');
      } else {
        /* ★ 2026-12-10：网络错误不是口令错。原来这里也清口令，于是一次抖动就让人掉回本机模式，
           之后每次打开都要重输。保留口令，只给「先看本机旧数据」的出口。 */
        gateOfferLocal('连不上云端：' + r.error + '（检查网络后重试）');
      }
      return;
    }
    /* 口令已验证通过：走正常进站流程（再合并一次云端并撤门） */
    enterWithCloud();
    } finally { gateBusy = false; }
  };
  go.onclick = submit;
  tok.onkeydown = e => { if (e.key === 'Enter') submit(); };
  if (local) local.onclick = enterLocalOnly;
}

/** 有口令时的进站流程：门先挡着 → 后台合并云端 → 成功才撤门。
 *  用户看到的就是「门闪一下自动消失」；拉不到就留在门上并给出口。 */
async function enterWithCloud() {
  gateShow('正在从云端读取…');
  if (!navigator.onLine) {
    gateOfferLocal('当前离线，读不到云端最新数据。');
    return;
  }
  let r;
  try { r = await store.cloudPullMerge(); }
  catch (e) { r = { ok: false, error: String(e && e.message) }; }
  if (!r || !r.ok) {
    if (r && r.locked) {
      /* 同 IP 本小时输错 5 次被锁：保留口令，给本机出口，别把已存的口令清掉 */
      gateOfferLocal(r.error + '。锁定期间无法再试，可先看这台设备上的旧数据。');
    } else if (r && r.badToken) {
      store.cloud.setToken('');
      gateShow('口令已失效，请重新输入');
    } else {
      gateOfferLocal('连不上云端：' + ((r && r.error) || '未知错误'));
    }
    return;
  }
  gateHide();
  startApp({ skipPull: true });
}

/* 顶栏心电装饰的波形数据：3 个 PQRST 周期，每周期 40 单位（viewBox 120×24）。
   周期构成：基线(11.5) → Q 小凹(13.7) → R 尖峰(2.3) → S 谷(21.7) → 回基线 → T 小圆波 → 长基线。
   ★ T 波刻意压小（控制点 -3.4）：一开始画大了，视觉上比 R 尖峰还抢眼，不像监护仪。
   ★ 波形本身是静止的，动的是盖在上面的遮罩窗口（见 components.css 的 ecg-sweep）：
     窗口左淡右实，从左向右扫过 —— 像监护仪的扫描笔，线头是实的、身后渐淡消失。 */
const ECG_CYCLE = 'h9 l2 2.2 l1.8 -11.4 l1.8 19.4 l1.8 -10.2 h.9 q3.2 -3.4 6 0 h16.7';
const ECG_D = 'M0 11.5' + ECG_CYCLE.repeat(3);

function paintAppBar(route) {
  const el = $('#appbar');
  const d = new Date();
  const dateStr = `${d.getMonth() + 1}月${d.getDate()}日`;
  const cs = store.cloudStatus();
  const netLabel = cloudLabelOf(cs);
  el.innerHTML = `
    <div class="brand">
      <span class="logo" aria-hidden="true">✚</span>
      <span class="title">健康档案</span>
    </div>
    <span class="ctx">${dateStr}</span>
    <span class="ecg" aria-hidden="true"><svg viewBox="0 0 120 24" preserveAspectRatio="none" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path vector-effect="non-scaling-stroke" d="${ECG_D}"/></svg></span>
    <div class="acts">
      <button type="button" class="btn sm ghost" id="btnNet" title="${esc(cloudTitleOf(cs))}">${netLabel}</button>
    </div>`;
  const nb = $('#btnNet');
  if (nb) nb.onclick = () => {
    /* 状态按钮点了就到地方（备份与云端恢复都在「数据与设置」页），
       不再 toast 报路径 —— 路径文案跟不上改版，跳转永远是对的 */
    navigate('me', 'data');
  };
}

function paintSegments(route) {
  const el = $('#segments');
  const items = SEGMENTS[route.tab];
  if (items.length < 2) { el.innerHTML = ''; return; }
  // ★ 只放一个 .shell：嵌套 shell 会让内层以已扣留白的父宽为基准，导致左缘错开
  el.innerHTML = `<div class="shell"><div class="seg-scroll">${segmented(items, route.seg, 'data-seg')}</div></div>`;
  $$('[data-seg]', el).forEach(b => b.onclick = () => navigate(route.tab, b.dataset.seg));
}

/* AI 入口：住在 .items 正中间那一格（第 3 / 共 5）。
   ★ 事件用委托绑（见 ask.js mountAsk）：这里每次路由变化都重写 innerHTML，
     绑在元素上的 onclick 会随旧节点一起消失。 */
const AI_BTN = `<button type="button" class="ai-fab" id="askBtn" aria-label="问档案：和 AI 对话" title="问档案">
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6a2 2 0 012-2h12a2 2 0 012 2v8a2 2 0 01-2 2h-7l-4 3v-3H6a2 2 0 01-2-2z"/><path d="M9 10h.01M12 10h.01M15 10h.01"/></svg>
    </button>`;

function paintTabBar(route) {
  const el = $('#tabbar');
  // ★ tabbar 自身不再包 shell；由外层 .tabbar-wrap > .shell 统一控宽
  const tabBtn = t => `<button type="button" data-tab="${t.id}" ${t.id === route.tab ? 'aria-current="page"' : ''}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${t.icon}"/></svg>${esc(t.name)}
    </button>`;
  /* 2 + AI + 2：四个板块往两侧让，AI 居中。
     板块数变了也不用改这里 —— 按一半切，AI 永远落在正中间。 */
  const mid = Math.ceil(TABS.length / 2);
  el.innerHTML = `<div class="items">` +
    TABS.slice(0, mid).map(tabBtn).join('') + AI_BTN +
    TABS.slice(mid).map(tabBtn).join('') + `</div>`;
  $$('[data-tab]', el).forEach(b => b.onclick = () => navigate(b.dataset.tab));
}

function paintView(route) {
  const root = $('#viewRoot');
  document.body.setAttribute('data-wide', WIDE.has(route.tab) ? '1' : '0');
  /* 「今日 → 用药」是独立视图（三张卡，不跟血压页共用渲染状态），
     在主入口按分段分发，不塞进 bpView，免得两个视图的局部状态互相踩。 */
  const mod = (route.tab === 'bp' && route.seg === 'meds') ? dailyMedsView : VIEWS[route.tab];
  try {
    mod.render(root, route.seg);
  } catch (e) {
    console.error(e);
    root.innerHTML = `<div class="errbox" role="alert">页面渲染出错：${esc(e.message)}</div>`;
  }
}

function paintFoot(route) {
  const c = store.counts();
  /* ★ 12-06：同步状态从页脚撤掉 —— 顶栏 btnNet 已经是状态位，两处重复展示；
     页脚只留数据量。离线提示仍由 netbar 全宽横幅承担。 */
  $('#pageFoot').innerHTML = `schema v${store.schemaVersion()} · 血压 ${c.bp} · 透析 ${c.sessions} · 化验 ${c.labs}`;
}

function paintNet() {
  const el = $('#netbar');
  if (navigator.onLine) { el.setAttribute('hidden', ''); return; }
  el.removeAttribute('hidden');
  el.innerHTML = `<div class="shell"><span>离线 · 记录已存本机，联网后自动补传</span></div>`;
}

function renderAll() {
  const route = currentRoute();
  paintAppBar(route);
  paintSegments(route);
  paintTabBar(route);
  paintView(route);
  paintFoot(route);
  paintReminderBell();
  paintInstallBtn();
  applyA11y();
}

/* 顶栏状态按钮的悬停说明：把云端的错误原文与提示带出来。
   ★ 2026-12-10：原来固定写"数据保存位置"，同步出错时用户只看得到"云出错"三个字，不知道错在哪。 */
function cloudTitleOf(cs) {
  const label = cloudLabelOf(cs);
  const extra = cs.error ? String(cs.error) : (cs.note ? String(cs.note) : '');
  return extra ? label + '：' + extra : label + ' · 数据保存位置';
}

/* 云状态变化时刷新顶栏标签（不打断当前视图的录入） */
let lastCloudLabel = '';
function paintCloudBadge() {
  const cs = store.cloudStatus();
  const label = cloudLabelOf(cs);
  const nb = $('#btnNet');
  if (!nb) return;
  nb.title = cloudTitleOf(cs);
  if (label === lastCloudLabel) return;
  lastCloudLabel = label;
  nb.textContent = label;
}

function applyPrefs() {
  const m = store.getMeta();
  if (m.theme && m.theme !== 'auto') document.documentElement.setAttribute('data-theme', m.theme);
  else document.documentElement.removeAttribute('data-theme');
  if (m.scale) document.documentElement.style.setProperty('--scale', String(m.scale));
}

/* 通过口令门之后才装配真正的应用 */
let started = false;
/** opts.skipPull：门里已经合并过云端（成功撤门 / 走本机出口），不必再拉一遍 */
function startApp(opts) {
  if (started) return;
  started = true;
  const skipPull = !!(opts && opts.skipPull);
  gateHide();                       // 门默认显示（防闪空档案），判定放行后立刻收掉
  applyPrefs();
  paintNet();
  window.addEventListener('online', () => { paintNet(); store.retryAutoPush(); });
  window.addEventListener('offline', paintNet);

  /* ★ 打开即从云端合并最新（按记录时间戳合并，双方记录都不丢）：
     修"电脑打开还是旧数据/手机录了电脑看不到"——以前只有手动点载入才拉云端。
     ★ 走门的正常路径已经在 enterWithCloud() 里合并过，这里跳过避免重复拉取。 */
  if (!skipPull && store.cloud.getToken()) {
    store.cloudPullMerge().then(r => {
      if (r && r.ok && !r.empty) renderAll();
    }).catch(() => {});
  }
  /* 回前台自动拉云端合并：手机录完切回电脑标签页即见最新，不用手动载入 */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (store.cloud.getToken()) {
        store.cloudPullMerge().then(r => {
          if (!r || !r.ok || !(r.gained > 0)) return;
          /* ★ 2026-12-05：正在填透析表单时不要强行整页重绘。
             填的值已由 dialysis.js 的 formOwns 保住，但整页重绘仍会打断输入焦点、
             滚动位置和刚点开的药单。改成只提示，等保存/切页时自然生效。 */
          if (currentRoute().tab === 'dialysis' && hasUnsaved()) {
            toast('云端有 ' + r.gained + ' 处更新，你正在填的表单未受影响，保存后可见');
            return;
          }
          renderAll();
        }).catch(() => {});
      }
    } else {
      /* 切后台：把挂起的推送立刻发出去，别等 600ms 防抖（关页就来不及了） */
      store.flushPush();
    }
  });
  /* 关页兜底：keepalive 请求在页面卸载后仍能送达。
     即便没送达也不丢数据——下次打开合并时会把本机独有记录补推上云。 */
  window.addEventListener('pagehide', () => store.flushPush());

  // 遮罩点击：AI 抽屉优先，其次才是普通 sheet
  const scrim = $('#scrim');
  const ASK = window.HA_ASK || { mountAsk() {}, closeAskIfOpen() { return false; } };
  if (scrim) scrim.onclick = () => { if (!ASK.closeAskIfOpen()) closeSheet(); };

  /* AI 对话抽屉：入口是 .items 中间那格，一次装配全局可用 */
  ASK.mountAsk();

  /* 确认卡保存后，关抽屉时重绘当前页（ask.js 的 needRefresh 会来敲这里）。
     不让 ask.js 直接 import 视图模块：抽屉不该依赖每个页面的内部实现。 */
  window.HA_REFRESH = renderAll;

  onRoute(() => {
    /* ★ 2026-12-10：路由变了还开着抽屉会写坏别的页面 —— 抽屉的保存回调往「当前视图」里画，
       路由却已经切走了（后退切页后点保存，血压页被画进别的板块）。AI 抽屉有自己的返回键处理，不动它。 */
    $$('.sheet.on').forEach(s => { if (s.id !== 'askSheet') closeSheet(s.id); });
    renderAll();
    window.scrollTo(0, 0);
  });
  startRouter();

  // 数据变更后刷新页脚计数与云端标签（不重渲染当前视图，避免打断录入）
  store.subscribe(() => { paintFoot(currentRoute()); paintCloudBadge(); paintReminderBell(); });

  setupPWA();
  setupInstall();
  document.documentElement.setAttribute('data-ready', '1');
}

function boot() {
  /* URL 带 ?token= 时直接用于进入（App 套壳 / 隐私模式会清 Cookie，
     靠书签里的 ?token= 免输口令）。用完立刻从地址栏抹掉。 */
  try {
    const pt = new URLSearchParams(location.search).get('token');
    if (pt) {
      store.cloud.setToken(pt);
      history.replaceState(null, '', location.pathname + (location.hash || ''));
    }
  } catch (e) {}

  store.init();
  /* 内嵌数据引导：仅本地 file:// 打开的"含数据单文件"会有 __HA_EMBED__。
     线上部署包强制零数据（build_deploy.py 扫描），所以这段线上永远不触发。
     只在本机还没有任何记录时导入一次，绝不覆盖用户已有数据。 */
  if (window.__HA_EMBED__ && !store.hasLocalData()) {
    try {
      store.importJSON(JSON.stringify(window.__HA_EMBED__));
      store.setMeta({ seededFrom: 'embed', seededAt: new Date().toISOString() });
    } catch (e) { console.warn('内嵌数据导入失败', e); }
  }

  /* ★ 本机 file:// 单文件：不需要口令，直接进。
     其余分三种：
       ① 已经有口令 → 走原来的门（拉云端，成功才撤门）
       ② 没口令     → 先探一次后端：探到就拦门（自建云端形态），
                       探不到直接进本机模式（纯静态托管 / 开源版默认形态）
   ★ ② 是开源版的关键：同一份产物既能当"双击就用的本机版"，也能部署成带云端的版本。
     探测失败一律按本机走 —— 宁可少拦一次门，也不把人挡在自己的数据外面。 */
  if (location.protocol === 'file:') { startApp(); return; }
  bindGate();
  if (store.cloud.getToken()) { enterWithCloud(); return; }
  gateShow('正在检查数据来源…');
  store.cloud.probe().then(alive => {
    if (alive) { gateShow(''); return; }   // 后面有后端：门留着等口令
    startApp();                            // 没有后端：本机模式直接进
  }).catch(() => startApp());
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
