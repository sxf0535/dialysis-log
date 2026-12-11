/* ============================================================
   健康档案 · 路由：hash 路由，四个一级板块 + 板块内分段
   形如 #/bp/today、#/dialysis/calendar、#/labs/report、#/me/data
   ============================================================ */
export const TABS = [
  { id: 'bp',       name: '今日', icon: 'M3 12h4l3-8 4 16 3-8h4' },
  { id: 'dialysis', name: '透析', icon: 'M12 3v18M5 8h14M5 16h14' },
  { id: 'labs',     name: '验血', icon: 'M9 3h6v4l4 12a2 2 0 01-2 2H7a2 2 0 01-2-2L9 7z' },
  { id: 'me',       name: '我的', icon: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0' }
];

export const SEGMENTS = {
  /* 一级叫「今日」：量血压、记日常用药都是今天要做的事。
     ★ id 一律不动（today / report），只换显示名 + 新增 meds ——
       老书签 #/bp/today、旧趋势链接 #/bp/trend、验收脚本都不会断。 */
  bp:       [{ id: 'today', name: '血压' }, { id: 'meds', name: '用药' }, { id: 'report', name: '报告' }],
  dialysis: [{ id: 'session', name: '本次' }, { id: 'calendar', name: '日历' }, { id: 'trend', name: '趋势' }, { id: 'rx', name: '处方' }],
  labs:     [{ id: 'trend', name: '趋势' }, { id: 'report', name: '本月报告' }, { id: 'archive', name: '月度档案' }, { id: 'meds', name: '用药调整' }],
  me:       [{ id: 'profile', name: '总览' }, { id: 'summary', name: '复诊摘要' }, { id: 'timeline', name: '时间轴' }, { id: 'expense', name: '费用' }, { id: 'data', name: '数据与设置' }]
};

const listeners = new Set();
let current = { tab: 'bp', seg: 'today' };

export function parseHash() {
  const h = (location.hash || '').replace(/^#\/?/, '');
  const [tab, seg] = h.split('/');
  const t = TABS.some(x => x.id === tab) ? tab : 'bp';
  const segs = SEGMENTS[t];
  /* 旧链接兼容：#/bp/trend 已并入今日页 */
  if (t === 'bp' && seg === 'trend') return { tab: t, seg: 'today' };
  const s = segs.some(x => x.id === seg) ? seg : segs[0].id;
  return { tab: t, seg: s };
}

export function currentRoute() { return current; }

export function navigate(tab, seg, replace) {
  const segs = SEGMENTS[tab] || SEGMENTS.bp;
  const s = segs.some(x => x.id === seg) ? seg : segs[0].id;
  const hash = `#/${tab}/${s}`;
  if (location.hash === hash) { apply(); return; }
  /* replace：换掉当前 history 条目，不多压一层。
     用于「AI 抽屉里点去改」——抽屉自己 pushState 过一个条目，
     如果这里再 push，用户要按两次返回才退得出去。 */
  if (replace) { location.replace(hash); return; }
  location.hash = hash;
}

export function onRoute(fn) { listeners.add(fn); return () => listeners.delete(fn); }

function apply() {
  current = parseHash();
  listeners.forEach(fn => { try { fn(current); } catch (e) { console.error(e); } });
}

export function startRouter() {
  window.addEventListener('hashchange', apply);
  if (!location.hash) location.replace('#/bp/today');
  apply();
}