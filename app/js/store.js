/* ============================================================
   健康档案 · store：单一状态 + 订阅 + 本地持久化 + 云同步
   v2 §6.2：业务代码只调语义操作，不碰裸 JSON。

   ★ 同步模型（2026-12-04 重写，替换掉"本地优先"的旧实现）：
     1) 记录级时间戳：每条记录带 updatedAt，合并时同 id 取较新者。
        旧实现是"本地一律覆盖远端"，结果电脑的旧副本会赢过手机的新改动。
     2) 墓碑：删除写进档案 meta.deleted = { id: ISO }，随档案上云。
        旧实现把删除记在本机 localStorage、不进档案，合并又是并集，
        于是"手机删掉的记录在电脑复活并被推回云端"。
     3) profile / targets / prefs 字段级合并：一边空取另一边，
        两边都有值且不同才按档案 savedAt 决胜（修"云端 height 155 被本地 null 盖掉"）。
     4) 血压按 id 去重（旧实现用内容键，编辑一条就合并出两条重复）；
        排序统一用时间戳（旧实现按字符串比，Z 与 +08:00 混排会错位）。
     5) 回推条件看"本地有云端没有的东西"，不是"血压条数更多"。
   ============================================================ */
import { emptyArchive, emptySession, normalize, migrate, uid, SCHEMA, KIND, ARRAY_KEYS } from './schema.js';
import { DEFAULT_BASE } from './variant.config.js';
import { projectBp, ts, dayKey, decorateBpWindows } from './calc.js';
import { toast } from './ui/components.js';
import { aiSeal, aiOpen, aiCryptoAvailable } from './aiCrypto.js';

const KEY = 'healthArchive.v2';
const META = 'healthArchive.meta.v2';

let state = emptyArchive();
const subs = new Set();
/* 本机偏好（不进档案、不上云）：主题/字号/导出时间等 */
let meta = { lastExportAt: '', theme: 'auto', scale: 1 };

/* ── 本地适配器 ── */
let readFailed = false;        // 本机存储里的档案读得出来但解析不了（原文已另存）
let corruptBackedUp = false;   // 损坏原文是否成功另存（备份失败时启动提示要改口）
const localAdapter = {
  read() {
    let s;
    try { s = localStorage.getItem(KEY); } catch (e) { return null; }
    if (!s) return null;
    try { return JSON.parse(s); }
    catch (e) {
      /* ★ 2026-12-10：原文读得出来但解析不了 = 档案损坏。原来只 console.warn 然后返回 null，
         应用当"没有本机数据"启动，下一次写入就把原文覆盖掉 —— 唯一的副本没了。
         现在先把原文另存一份（KEY + '.corrupt'，只留第一次的），再按空档案启动。 */
      try { if (!localStorage.getItem(KEY + '.corrupt')) localStorage.setItem(KEY + '.corrupt', s); corruptBackedUp = true; }
      catch (e2) { console.error('损坏档案备份失败（存储可能已满）', e2); }
      readFailed = true;
      console.warn('读取本地档案失败', e);
      return null;
    }
  },
  write(data) {
    try { localStorage.setItem(KEY, JSON.stringify(data)); return true; }
    catch (e) { console.error('写入本地档案失败', e); return false; }
  },
  clear() {
    /* ★ 2026-12-11：连损坏副本一起清 —— .corrupt 里是整份明文病历，
       「清空本机」用于送修/转让，只清 KEY 会把它留在设备上。 */
    try { localStorage.removeItem(KEY); localStorage.removeItem(KEY + '.corrupt'); } catch (e) {}
  }
};

/* 写本机存储并维护"写失败"状态：失败时数据只在内存里，界面必须持续提示，直到写成功。 */
let localWriteFailed = false;
let writeWarned = false;       // 这一轮失败已经弹过 toast（写成功后复位）
function writeLocal(s) {
  const ok = localAdapter.write(s);
  if (ok) { localWriteFailed = false; writeWarned = false; }
  else localWriteFailed = true;
  return ok;
}

/* ── 云适配器 ──
   接口：GET  /api/data?health=1        → { ok, savedAt, archive }
         POST /api/data {action:'health_put', archive, baseSavedAt}
   ★ 新站用独立 blob key（data/health-v2.json），与旧站 bp/med/labs 完全隔离。
   ★ 口令只存本机 localStorage，绝不写进代码或产物；未输入口令时云端不可用。
   ★ 跨域说明：EdgeOne 云函数不受理 OPTIONS 预检，所以走
     「?token= 查询参数 + text/plain POST」绕开预检（与旧站手机版同一做法）。
     安全边界仍是口令：无口令一律 401，CORS 不是鉴权层。
   ★ 乐观锁：写入带 baseSavedAt，云端更新过则 409，先拉再存，不覆盖别的设备。 */
const TOKEN_KEY = 'healthArchive.token';
const TOKEN_COOKIE = 'ha_access_token';
const CLOUD_BASE_KEY = 'healthArchive.cloudBase';
/* AI 接入配置：独立 localStorage 键 —— ★ 绝不进 emptyArchive()/ARRAY_KEYS，
   否则会随档案上云、随导出备份流出（Key 泄露）。它只在当前浏览器里。
   （键名常量 AI_KEY 与读写实现见文件后部的 aiConfig。） */

/* ── 运行模式：local（本机）/ cloud（云端） ──
   local 是默认形态：档案只写这个浏览器，云端那几个方法一律短路，一个请求都不发。
   cloud 只在配了访问口令时成立。
   ★ 模式不单独存一个开关，由「有没有口令」现算：两处状态一旦漂移，就会出现
     「顶栏写着已同步、其实从没连上过」这种谎报 —— 本项目历史上真出过
     （见 main.js 口令门那段注释，2026-12-04 夜里）。少一个变量，少一类故障。 */
function isLocalMode() {
  return !cloud.getToken();
}
/** 本机模式下云端方法的统一返回。调用方看到 local:true 就该当"没有云端"处理。 */
function noCloud() {
  return { ok: false, local: true, error: '本机模式：未连接云端' };
}

/* 口令存储：Cookie 优先 + localStorage 兜底（双写）。
   ★ 2026-12-05 改：原来只存 localStorage。实测 iOS / 微信 / 安卓套壳 WebView 对 localStorage
     的跨会话留存不稳，口令一丢就退化成「本机模式」——页面照常打开，却再也不拉云端，
     用户看到旧数据还以为同步正常（2026-12-04 夜里的真实故障）。
     老站 m.html 早就为此改用 Cookie（注释原文：「对 Cookie 的跨会话留存比 localStorage 稳」）。
   ★ Cookie 是明文口令、且会随请求自动发给服务器 —— 但本站本来就走 ?token= 查询参数传口令
     （云函数不受理 OPTIONS 预检），暴露面没有变大。SameSite=Lax + Secure 挡住 CSRF。 */
function readCookie(name) {
  try {
    const m = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  } catch (e) { return ''; }
}
function writeCookie(name, val) {
  try {
    const secure = location.protocol === 'https:' ? ';Secure' : '';
    document.cookie = name + '=' + encodeURIComponent(val) +
      ';max-age=' + (365 * 86400) + ';path=/;SameSite=Lax' + secure;
  } catch (e) { /* file:// 或隐私模式下 Cookie 不可用：靠 localStorage 兜底 */ }
}

/** ★ 2026-12-05：口令改走请求头，不再挂在 URL 上。
 *  云函数 tokenOf() 头优先（x-bp-token），其次才查 ?token=，两边都认。
 *  同域时用头：口令不再进浏览器历史、服务器访问日志、运营商日志。
 *  跨域时退回 ?token=：自定义头会触发 OPTIONS 预检，而 EdgeOne 云函数不受理预检，
 *  那样请求会直接失败 —— 所以只在确认同域时才用头。 */
function authParts(base, token, query = '') {
  let same;
  try { same = new URL(base, location.href).origin === location.origin; } catch (e) { /* 解析不了按跨域处理（same 保持 undefined） */ }
  if (same) return { url: base + query, headers: { 'X-BP-Token': token } };
  const sep = query ? '&' : '?';
  return { url: base + query + sep + 'token=' + encodeURIComponent(token), headers: {} };
}

export const cloud = {
  getToken() {
    const c = readCookie(TOKEN_COOKIE);
    if (c) return c;
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  },
  setToken(t) {
    const v = t ? String(t) : '';
    /* 双写：Cookie 给移动端稳留存，localStorage 给老设备/已存量的平滑过渡 */
    if (v) writeCookie(TOKEN_COOKIE, v);
    else {
      try {
        document.cookie = TOKEN_COOKIE + '=;max-age=0;path=/;SameSite=Lax' +
          (location.protocol === 'https:' ? ';Secure' : '');
      } catch (e) {}
    }
    try {
      if (v) localStorage.setItem(TOKEN_KEY, v);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (e) {}
    /* ★ 12-06：口令变化要立刻反映到顶栏（btnNet 的「本机/已同步」标签）。
       以前不发通知，清除口令后顶栏还挂着「已同步」，直到下一次写入才更新。 */
    emit();
  },
  getBase() {
    try { return localStorage.getItem(CLOUD_BASE_KEY) || DEFAULT_BASE; } catch (e) { return DEFAULT_BASE; }
  },
  /** 设置后端地址。留空 / 传 null 恢复默认（同域 /api/data）。
   *  ★ 2026-12-10：原来只有 getBase、没有写入口 —— 文档说"跨域部署在设置里填完整地址"，
   *    设置页里却根本没有这一项。切换后端后作废乐观锁基线（cloudBase）与合并基线，
   *    下次同步会先撞 409 再拉取合并，不会拿旧基线去覆盖新后端。 */
  setBase(url) {
    const v = String(url || '').trim();
    try {
      if (v) localStorage.setItem(CLOUD_BASE_KEY, v); else localStorage.removeItem(CLOUD_BASE_KEY);
    } catch (e) {}
    cloudBase = '';
    clearBase();
    cloudState = { status: 'idle', at: nowIso(), error: '', note: v ? '已切换后端地址，下次同步生效' : '已恢复默认后端地址（同域）' };
    emit();
  },
  /** 当前是不是本机模式（= 没配口令）。视图用它决定文案，别自己拼 !getToken()。 */
  isLocal() { return isLocalMode(); },

  /** 探一次「这个站后面有没有后端」。只在启动、且本机还没口令时调用。
   *  只看响应头 Content-Type：云函数一律回 JSON（未授权也是 401 + JSON 体），
   *  纯静态托管回的是 HTML 或 404 页面。探不到、超时、跨域被挡 —— 全部按本机模式
   *  继续跑，绝不因为探测失败把人挡在门外。 */
  async probe() {
    try {
      const base = this.getBase();
      const url = base + (base.indexOf('?') >= 0 ? '&' : '?') + 'health=ping';
      const r = await fetch(url, { cache: 'no-store' });
      const ct = String(r.headers.get('content-type') || '').toLowerCase();
      return ct.indexOf('json') >= 0;
    } catch (e) { return false; }
  },

  /** 拉某一天的 AI 解读（只读）。
   *  与病历完全分开的后端 key（data/ai-report-<day>.json），所以这里也不碰 archive。
   *  返回 { ok:true, text, model, savedAt } / { ok:false, error } —— 没有那天就是 text:''，
   *  不是错误：还没到生成时间本来就该空着。 */
  async getAiReport(day) {
    /* ★ 本机模式直接短路：AI 解读本来就存在云端（data/ai-report-<day>.json），
       本机没有这个仓库，发请求只是白等一次超时。 */
    if (isLocalMode()) return noCloud();
    const token = this.getToken();
    if (!token) return noCloud();
    if (!navigator.onLine) return { ok: false, error: '当前离线', offline: true };
    try {
      const { url, headers } = authParts(this.getBase(), token, '?ai_report=' + encodeURIComponent(day));
      const r = await fetch(url, { cache: 'no-store', headers });
      if (r.status === 401) return { ok: false, error: '口令不正确', badToken: true };
      if (!r.ok) return { ok: false, error: 'HTTP ' + r.status };
      return await r.json();
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  },

  /** 拉取云端档案。返回 {ok, savedAt, archive} 或 {ok:false, error} */
  async pull() {
    if (isLocalMode()) return noCloud();
    const token = this.getToken();
    if (!token) return noCloud();
    if (!navigator.onLine) return { ok: false, error: '当前离线', offline: true };
    try {
      const { url, headers } = authParts(this.getBase(), token, '?health=1');
      const r = await fetch(url, { cache: 'no-store', headers });
      if (r.status === 401) {
        const j = await r.json().catch(() => null);
        const left = j && typeof j.attemptsLeft === 'number' ? j.attemptsLeft : null;
        return {
          ok: false, badToken: true, attemptsLeft: left, status: 401,
          error: left == null ? '口令不正确' : ('口令不正确（本小时还可试 ' + left + ' 次）'),
        };
      }
      /* 429 = 同一 IP 本小时输错 5 次，被锁到窗口结束（云端 authGate）。
         ★ 这不是「口令错」，是「暂时不许试」——所以不清口令、也不提示重输。 */
      if (r.status === 429) {
        const j = await r.json().catch(() => null);
        const ra = (j && Number(j.retryAfter)) || 3600;
        return {
          ok: false, locked: true, retryAfter: ra, status: 429,
          error: '口令输错次数过多，已锁定 ' + Math.ceil(ra / 60) + ' 分钟',
        };
      }
      if (!r.ok) return { ok: false, error: '云端返回 HTTP ' + r.status, status: r.status };
      const j = await r.json();
      if (!j || !j.ok) return { ok: false, error: (j && j.error) || '读取失败' };
      return { ok: true, savedAt: j.savedAt || '', archive: j.archive || null };
    } catch (e) {
      return { ok: false, error: '连接云端失败：' + (e && e.message) };
    }
  },

  /** 推送本地档案。baseSavedAt 为上次拉取时的云端时间戳（乐观锁基线） */
  async push(archive, baseSavedAt) {
    if (isLocalMode()) return noCloud();
    const token = this.getToken();
    if (!token) return noCloud();
    if (!navigator.onLine) return { ok: false, error: '当前离线', offline: true };
    try {
      const { url, headers } = authParts(this.getBase(), token);
      const r = await fetch(url, {
        method: 'POST',
        // text/plain 避免触发预检（云函数不受理 OPTIONS）
        headers: Object.assign({ 'Content-Type': 'text/plain;charset=utf-8' }, headers),
        body: JSON.stringify({ action: 'health_put', archive, baseSavedAt: baseSavedAt || '' })
      });
      if (r.status === 401) {
        const j = await r.json().catch(() => null);
        const left = j && typeof j.attemptsLeft === 'number' ? j.attemptsLeft : null;
        return {
          ok: false, badToken: true, attemptsLeft: left, status: 401,
          error: left == null ? '口令不正确' : ('口令不正确（本小时还可试 ' + left + ' 次）'),
        };
      }
      if (r.status === 429) {
        const j2 = await r.json().catch(() => null);
        const ra = (j2 && Number(j2.retryAfter)) || 3600;
        return {
          ok: false, locked: true, retryAfter: ra, status: 429,
          error: '口令输错次数过多，已锁定 ' + Math.ceil(ra / 60) + ' 分钟',
        };
      }
      const j = await r.json().catch(() => null);
      if (r.status === 409) {
        return { ok: false, conflict: true, status: 409, savedAt: (j && j.savedAt) || '', error: (j && j.error) || '云端已被其他设备更新' };
      }
      if (!r.ok || !j || !j.ok) return { ok: false, error: (j && j.error) || ('写入失败 HTTP ' + r.status), status: r.status };
      return { ok: true, savedAt: j.savedAt || '', counts: j.counts || null };
    } catch (e) {
      return { ok: false, error: '连接云端失败：' + (e && e.message) };
    }
  },

  /** 关页兜底推送：keepalive 让请求在页面关闭后仍能送达。
   *  ★ body 超 60KB 时浏览器会直接丢弃 keepalive 请求，改走普通请求（尽力而为）。
   *  ★ 返回 'keepalive'（浏览器保证卸载后仍会发出）/ 'normal'（不保证）/ false（没发出去）。
   *    调用方只有拿到 'keepalive' 才能认为"已送达"，否则必须留着 dirty 等下次补推。 */
  pushBeacon(archive, baseSavedAt) {
    const token = this.getToken();
    if (!token) return false;
    try {
      const { url, headers } = authParts(this.getBase(), token);
      const body = JSON.stringify({ action: 'health_put', archive, baseSavedAt: baseSavedAt || '' });
      /* 浏览器限的是字节数不是字符数：中文按 UTF-8 算 3 字节，必须按字节量 */
      const bytes = (typeof TextEncoder !== 'undefined') ? new TextEncoder().encode(body).length : body.length;
      const keepalive = bytes < 60000;
      fetch(url, {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'text/plain;charset=utf-8' }, headers),
        body,
        keepalive
      });
      return keepalive ? 'keepalive' : 'normal';
    } catch (e) { return false; }
  }
};

/* 云端基线时间戳：上次成功拉取/推送时的云端 savedAt */
let cloudBase = '';
let cloudState = { status: 'idle', at: '', error: '', note: '' };
/* 自动上云：任何本地写入后防抖推送，手机录入直接进云端，不用手动点保存。
   冲突时先拉云端合并再推；离线时排队，联网补推。 */
let autoTimer = null;
/* 429 锁定到期后自动补传的闹钟（见 runAutoPush） */
let lockTimer = null;
/* 推送失败（非口令、非锁定）的指数退避重试闹钟：30s → 60s → 120s → 240s → 480s → 600s，最多 6 次。
   没有它，500 / 网络抖动之后要等下一次本地写入或重开页面才补推。 */
let retryTimer = null;
let retryCount = 0;
const RETRY_MAX = 6;
function clearRetry() {
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  retryCount = 0;
}
function scheduleRetry() {
  if (retryTimer || retryCount >= RETRY_MAX) return;
  const wait = Math.min(30 * Math.pow(2, retryCount), 600);
  retryCount++;
  retryTimer = setTimeout(() => { retryTimer = null; runAutoPush(); }, wait * 1000);
}
/** 值得重试的失败：网络异常（拿不到 status）、5xx、409（合并后再推一次）。
 *  401 口令错 / 400 参数错重试也没用；429 有 lockTimer 单独处理。 */
function retryable(r) {
  if (!r || r.ok || r.badToken || r.locked) return false;
  if (r.status == null) return true;
  return r.status >= 500 || r.status === 409;
}
let autoBusy = false;
let autoQueued = false;
/* 有本地写入尚未确认上云（关页时据此决定要不要立刻 flush） */
let dirty = false;
/* ★ 2026-12-10：清空本机的代次。reset() 会 +1；飞行中的推送在每个 await 之后核对它，
   对不上就整段作废 —— 否则「清空」撞上一次正在进行的推送，那次推送成功后会把
   cloudBase 写成新值，随后空档案就能拿着这个新基线通过乐观锁，把云端覆盖掉。 */
let resetGen = 0;

function emit() { subs.forEach(fn => { try { fn(state); } catch (e) { console.error(e); } }); }

/* ── 小工具 ── */
const nowIso = () => new Date().toISOString();
function cloneJson(o) { return JSON.parse(JSON.stringify(o)); }
/** 记录被改写：打记录级时间戳（合并时靠它决胜） */
function touchRec(rec) { if (rec) rec.updatedAt = nowIso(); return rec; }
/** 记墓碑：删除必须随档案上云，否则别的设备会把这条记录复活 */
function markDeleted(id) {
  if (!id) return;
  state.meta.deleted = state.meta.deleted || {};
  state.meta.deleted[String(id)] = nowIso();
}
function clearDeleted(id) {
  if (state.meta.deleted) delete state.meta.deleted[String(id)];
}
/** 按时刻排序：必须用时间戳比，Z 与 +08:00 混排时字符串比较会错位 */
function sortByAt(list) {
  return list.sort((a, b) => (ts(a.at || a.date) || 0) - (ts(b.at || b.date) || 0));
}
/** a 是否比 b 新：先比记录级 updatedAt，打平比整份档案 savedAt，再打平本地优先 */
function recordNewer(a, b, aAt, bAt) {
  const ta = Date.parse(a && a.updatedAt) || 0;
  const tb = Date.parse(b && b.updatedAt) || 0;
  if (ta !== tb) return ta > tb;
  const sa = Date.parse(aAt) || 0;
  const sb = Date.parse(bAt) || 0;
  if (sa !== sb) return sa > sb;
  return true;
}
function isEmptyVal(v) {
  if (v === null || v === undefined || v === '') return true;
  /* ★ 空数组也算「没设」（2026-12-07 修的真 bug）：
     原来 [] 被当成「有值」，于是「本机记忆有内容 / 云端记忆是空数组」被当作
     两边都有值的冲突，谁 savedAt 新谁赢 —— 手机上加的长期记忆，在电脑记完一笔
     血压后拉一次云端，云端那份 [] 就把记忆抹掉了。症状正是「明明写了，问 AI 它说
     你没告诉过我」。customMeds（自定义药名）、favMetrics（常用指标）同理。
     代价：删光所有条目后若没推上云，下次拉取会把它们带回来。记忆是逐条删、
     删完立刻 persist 上推，实际影响远小于「配置凭空消失」，接受。 */
  if (Array.isArray(v) && v.length === 0) return true;
  /* ★ 2026-12-10：空对象也算「没设」。原来 {} 不算，于是「本机刚清空、云端有值」时，
     较新的本机那份 {} 会赢过云端 —— 实测 profile.scheduleDetail（每星期几的班次与时长）
     在「清空本机 → 拉云端合并」之后被清成 {}，并随合并结果推回云端。 */
  if (typeof v === 'object' && Object.keys(v).length === 0) return true;
  return false;
}
/** 字段级合并：一边空取另一边；两边都有值且不同 → 取档案较新的一方。
 *  返回 side 供上层统计"谁贡献了什么"（local=要推上云，remote=本机要刷新）。 */
function pickField(a, b, localNewer) {
  if (isEmptyVal(a) && isEmptyVal(b)) return { v: a, side: 'none' };
  if (isEmptyVal(a)) return { v: b, side: 'remote' };
  if (isEmptyVal(b)) return { v: a, side: 'local' };
  if (JSON.stringify(a) === JSON.stringify(b)) return { v: a, side: 'none' };
  return localNewer ? { v: a, side: 'local' } : { v: b, side: 'remote' };
}
/** 内容键：只用于"老记录缺 id、两边各自补了随机 id"的二次去重 */
function contentKeyOf(kind, r) {
  if (kind === 'bp') {
    const t = ts(r.at);
    return `bp|${t == null ? r.at : Math.floor(t / 60000)}|${r.sys}|${r.dia}|${r.hr == null ? '' : r.hr}`;
  }
  const t = ts(r.at || r.date);
  return `ev|${t == null ? (r.at || r.date) : Math.floor(t / 60000)}|${r.type}|${r.title}|${r.note}`;
}

function persist(opts) {
  /* push:false —— 只落本机、不上云（清空本机 / 导入 / 撤销载入 / 覆盖式载入用） */
  const push = !(opts && opts.push === false);
  state.meta.rev = (state.meta.rev || 0) + 1;
  state.meta.savedAt = nowIso();
  const ok = writeLocal(state);
  /* ★ 2026-12-05：写失败原来只 console.error，界面毫无提示 —— 隐私模式或配额满时
     改动只留在内存里，刷新就没了。改为提示一次（不刷屏）。
     ★ 2026-12-10：改成"每一轮失败提示一次"（写成功后复位），并且数据页常驻一条警告
     直到写成功 —— 原来只提示一次，之后的失败全部静默。 */
  if (!ok && !writeWarned) {
    writeWarned = true;
    try { toast('本机存储写入失败（可能是隐私模式或空间已满）。当前改动只在内存里，请尽快到「我的 · 数据与设置 → 备份与云端恢复」导出备份。', { duration: 9000 }); } catch (e) {}
  }
  emit();
  if (push) scheduleAutoPush();
  return ok;
}

/** 防抖自动上云（600ms 内的连续写入合并成一次推送） */
function scheduleAutoPush() {
  if (!cloud.getToken()) return;                 // 未设口令：仅本机
  dirty = true;
  clearRetry();                                  // 有新的本地写入：作废挂起的退避重试，重新按防抖走
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = setTimeout(() => { autoTimer = null; runAutoPush(); }, 600);
}

async function runAutoPush() {
  if (autoBusy) { autoQueued = true; return; }
  if (!cloud.getToken()) return;
  if (!navigator.onLine) { cloudState = { status: 'offline', at: nowIso(), error: '离线，联网后自动补传', note: '' }; emit(); return; }
  autoBusy = true;
  cloudState = { status: 'pushing', at: '', error: '', note: '' }; emit();
  let note = '';
  let conflicts = 0;
  /* ★ 2026-12-10：清空本机后，这次推送的结果一律作废（见 resetGen） */
  const gen = resetGen;
  const stale = () => { autoBusy = false; cloudState = { status: 'idle', at: '', error: '', note: '' }; emit(); return true; };
  /* ★ 2026-12-11：基线快照必须在推送前取。推上去的是调用瞬间的 state，飞行期间用户再编辑，
     不能把那些还没上云的编辑标成共同祖先 —— 否则补推一旦失败，下次三路合并会判
     「本地没改、云端改过」，云端旧值覆盖本地新编辑。（原实现在推送成功后快照当前内存态，有此 P0。） */
  let baseSnap = snapshotBase();
  let r = await cloud.push(state, cloudBase);
  if (gen !== resetGen) return stale();
  /* 冲突：云端被别的设备改过 → 拉云端按时间戳合并再推，双方记录都不丢 */
  if (!r.ok && r.conflict) {
    const pull = await cloud.pull();
    if (gen !== resetGen) return stale();
    if (pull.ok && pull.archive) {
      const m = mergeArchives(state, pull.archive, loadBase());
      state = m.out;
      conflicts = m.stats.conflict;
      cloudBase = pull.savedAt || '';
      writeLocal(state);
      baseSnap = snapshotBase();
      r = await cloud.push(state, cloudBase);
      if (gen !== resetGen) return stale();
      if (r.ok) note = '已自动合并其他设备的改动';
    }
  }
  autoBusy = false;
  if (r.ok) {
    dirty = false;
    clearRetry();
    cloudBase = r.savedAt || '';
    if (conflicts) note = (note ? note + '；' : '') + '有 ' + conflicts + ' 处设置在两台设备上改成了不同值，已保留较新的一台';
    cloudState = { status: 'synced', at: nowIso(), error: '', note };
    saveBase(baseSnap);               // ★ 实际推上去的那份才是新的共同祖先
    try { localStorage.setItem(META, JSON.stringify(Object.assign(meta, { lastCloudPushAt: cloudState.at }))); } catch (e) {}
  } else {
    cloudState = { status: r.conflict ? 'conflict' : 'error', at: nowIso(), error: r.error, note: r.locked ? '锁定期间只存本机，解锁后自动补传' : '' };
    /* 429 锁定：这次推送没到云端，dirty 仍是 true。定个到期闹钟自动补传——
       否则「锁定时录入了、解锁后没刷新页面」这条就永远停在本地，
       正是 2026-12-04「手机录了电脑看不到」那一类故障。 */
    if (r.locked) {
      const wait = Math.min(Math.max(Number(r.retryAfter) || 60, 5), 3600) + 2;
      if (lockTimer) clearTimeout(lockTimer);
      lockTimer = setTimeout(() => { lockTimer = null; scheduleAutoPush(); }, wait * 1000);
    } else if (retryable(r)) {
      /* 5xx / 网络抖动 / 合并后仍 409：退避重试，别让这条永远停在本机 */
      scheduleRetry();
    }
  }
  emit();
  if (autoQueued) { autoQueued = false; scheduleAutoPush(); }
}

/** 页面即将卸载/切后台：把挂起的推送立刻发出去 */
function flushPush() {
  if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
  if (!dirty || !cloud.getToken() || !navigator.onLine) return;
  /* ★ 只有走了 keepalive（浏览器保证卸载后仍会发出）才清 dirty。
     body 超 60KB 时 keepalive 会被浏览器直接丢弃 —— 这时必须留着 dirty，
     靠下次打开/回前台的合并把本机独有的记录补推上云，绝不能当成"已送达"。 */
  if (cloud.pushBeacon(state, cloudBase) === 'keepalive') dirty = false;
}

/* ── 合并基线（共同祖先）──
   ★ 2026-12-10：profile / targets / prefs 原来按"整份档案谁新"决胜 —— 两台设备各改一个字段时，
   较新的一方同时赢下两个字段，另一台的改动被静默丢弃。
   有了共同祖先就能分清"谁改的哪个字段"。基线 = 上次与云端一致时的这三块内容，
   只存在本机（不进档案、不上云），每次推送成功 / 拉取合并后更新。 */
function snapshotBase() {
  return { profile: cloneJson(state.profile), targets: cloneJson(state.targets), prefs: cloneJson(state.prefs) };
}
function saveBase(snap) {
  try { meta.base = snap || snapshotBase(); localStorage.setItem(META, JSON.stringify(meta)); } catch (e) {}
}
function clearBase() {
  try { delete meta.base; localStorage.setItem(META, JSON.stringify(meta)); } catch (e) {}
}
function loadBase() {
  const b = meta && meta.base;
  return b && typeof b === 'object' ? b : null;
}

/** 三路合并的一个字段：有共同祖先时，谁相对祖先变了谁赢；两边都改成了不同的值才算冲突。
 *  祖先里没有这个键（老档案 / 新加的字段）就退回两路规则。 */
function pickField3(a, b, bv, localNewer) {
  if (bv === undefined) return pickField(a, b, localNewer);
  const aChanged = JSON.stringify(a) !== JSON.stringify(bv);
  const bChanged = JSON.stringify(b) !== JSON.stringify(bv);
  if (!aChanged && !bChanged) return { v: a, side: 'none' };
  if (aChanged && !bChanged) return { v: a, side: 'local' };
  if (!aChanged && bChanged) return { v: b, side: 'remote' };
  if (JSON.stringify(a) === JSON.stringify(b)) return { v: a, side: 'none' };
  /* 两边都改成了不同的值：取档案较新的一方，并记一次冲突 —— 界面要说出来，不能悄悄丢。 */
  return { v: localNewer ? a : b, side: localNewer ? 'local' : 'remote', conflict: true };
}

/** 两份对象是否逐键相等（不看键顺序） */
function sameObj(a, b) {
  if (!a || !b) return a === b;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every(k => JSON.stringify(a[k]) === JSON.stringify(b[k]));
}

/** 这份档案是不是"全新的空档案"：没有任何记录，profile / targets / prefs 都还是默认值。
 *  用来区分"换成了另一份档案"和"用户把每个字段都改掉了"。
 *  注意不能只看"是不是空值"：默认排班是 [2,4,6]、不是空数组。 */
function isBlankArchive(A) {
  const def = normalize(emptyArchive());
  return ARRAY_KEYS.every(k => !(A[k] || []).length)
    && sameObj(A.profile, def.profile) && sameObj(A.targets, def.targets) && sameObj(A.prefs, def.prefs);
}

/**
 * 合并两份档案。返回 { out, stats }：
 *   stats.push —— 本机有、云端没有的东西（需要推回云端）
 *   stats.pull —— 云端有、本机没有的东西（本机要刷新重绘）
 *   stats.conflict —— 两边都改成了不同值的设置字段数（取较新一方，界面要提示）
 * 规则见文件头。绝不静默丢任何一方的记录。
 * @param baseObj 可选的共同祖先 { profile, targets, prefs }（见 loadBase）
 */
function mergeArchives(local, remote, baseObj) {
  const L = normalize(cloneJson(local));
  const R = normalize(cloneJson(remote));
  /* ★ 安全阀：任何一边是"空档案"时不用基线，退回两路规则（空值不盖有值）。
     否则「本地档案被换空 / 清了缓存，基线却还在」时，三路合并会认为"用户把每个字段都清空了"，
     把云端的 profile / targets / prefs 整片抹掉（repro-reset 实测过）。 */
  const B = baseObj && typeof baseObj === 'object' && !isBlankArchive(L) && !isBlankArchive(R) ? baseObj : null;
  const lAt = L.meta.savedAt || '';
  const rAt = R.meta.savedAt || '';
  const localNewer = (Date.parse(lAt) || 0) >= (Date.parse(rAt) || 0);
  const stats = { push: 0, pull: 0, conflict: 0 };
  /* 老记录缺 id：normalize 会各自补随机 id，同一条在两边拿到不同 id，要按内容键再合一次。
     ★ 2026-12-10：只对"至少一边缺 id"的内容键去重。原来对所有记录都去重 ——
     同一分钟数值完全相同的两条真实记录（比如同药同剂量记两次）会被误删一条。 */
  const legacyKeys = new Set();
  [local, remote].forEach(src => {
    ['bp', 'events'].forEach(k => {
      (Array.isArray(src && src[k]) ? src[k] : []).forEach(r => {
        if (r && typeof r === 'object' && !r.id) legacyKeys.add(contentKeyOf(k, r));
      });
    });
  });

  /* 1) 墓碑并集（同 id 取较新的删除时刻） */
  const del = {};
  [R.meta.deleted, L.meta.deleted].forEach(m => {
    Object.keys(m || {}).forEach(id => {
      const t = Date.parse(m[id]) || 0;
      if (!(id in del) || t > (Date.parse(del[id]) || 0)) del[id] = m[id];
    });
  });

  /* 2) 数组按 id 并集：同 id 取 updatedAt 较新者；墓碑晚于最后修改的记录丢弃 */
  const out = R;
  ARRAY_KEYS.forEach(k => {
    const lMap = new Map(); (L[k] || []).forEach(r => lMap.set(r.id, r));
    const rMap = new Map(); (R[k] || []).forEach(r => rMap.set(r.id, r));
    const merged = [];
    new Set([...lMap.keys(), ...rMap.keys()]).forEach(id => {
      const a = lMap.get(id), b = rMap.get(id);
      let rec;
      if (a && !b) { rec = a; stats.push++; }
      else if (!a && b) { rec = b; stats.pull++; }
      else {
        const localWins = recordNewer(a, b, lAt, rAt);
        rec = localWins ? a : b;
        if (JSON.stringify(a) !== JSON.stringify(b)) { if (localWins) stats.push++; else stats.pull++; }
      }
      /* 墓碑生效：删除时刻 ≥ 记录最后修改时刻 → 这条记录已被删 */
      const td = Date.parse(del[id]);
      if (Number.isFinite(td) && (Date.parse(rec.updatedAt) || 0) <= td) {
        if (b) stats.push++;   // 云端还留着 → 删除要推上去
        if (a) stats.pull++;   // 本机还留着 → 本机要跟着删
        return;
      }
      merged.push(rec);
    });
    out[k] = merged;
  });

  /* 2b) bp / events 二次去重：只处理"至少一边缺 id"的老记录（见上面 legacyKeys）。 */
  ['bp', 'events'].forEach(k => {
    const seen = new Set();
    out[k] = out[k].filter(r => {
      const c = contentKeyOf(k, r);
      if (!legacyKeys.has(c)) return true;        // 两边都有 id 的同值记录：是真的两条
      if (seen.has(c)) return false;
      seen.add(c); return true;
    });
  });

  /* 3) profile / targets / prefs 字段级合并。
        有共同祖先（B）就走三路：谁相对祖先变了谁赢；两边都改且不一样才算冲突。 */
  const mergeObj = (a, b, base) => {
    const o = {};
    new Set([...Object.keys(a || {}), ...Object.keys(b || {}), ...Object.keys(base || {})]).forEach(key => {
      const r = pickField3(a ? a[key] : undefined, b ? b[key] : undefined, base ? base[key] : undefined, localNewer);
      o[key] = r.v;
      if (r.side === 'local') stats.push++;
      else if (r.side === 'remote') stats.pull++;
      if (r.conflict) stats.conflict++;
    });
    return o;
  };
  out.profile = mergeObj(L.profile, R.profile, B && B.profile);
  out.targets = mergeObj(L.targets, R.targets, B && B.targets);
  out.prefs = mergeObj(L.prefs, R.prefs, B && B.prefs);

  /* 4) meta：保留较新一方的自定义字段，savedAt/rev/deleted 取合并结果 */
  out.meta = Object.assign({}, localNewer ? L.meta : R.meta, {
    savedAt: stats.push > 0 ? nowIso() : (localNewer ? lAt : rAt),
    rev: Math.max(L.meta.rev || 0, R.meta.rev || 0),
    deleted: del
  });

  /* 5) 统一排序（与各 mutator 的排序口径一致） */
  sortByAt(out.bp);
  sortByAt(out.events);
  ['sessions', 'labs', 'medChanges', 'dryWeights', 'prescriptions'].forEach(k => {
    out[k].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  });
  /* ★ 2026-12-11：expenses 与 upsertExpense 同口径倒序 —— 漏了它，合并后「最近记录」
     按并集顺序而非日期倒序，slice(0,12) 取到的不是最近 12 笔 */
  out.expenses.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return { out, stats };
}

/* ════════════════════════════════════════════════════════════
   AI 的口令表与长期记忆（独立键：不上云、不进导出、不随备份走）
   ★ 2026-12-10：它们原来放在档案的 prefs 里 —— 会随档案同步到云端、跟着备份导出。
     记忆里可能写着「医生说可以自己加量」这类话，口令表里是用户说过的原话（常含药名剂量）。
     按项目自己的规矩（Key 属于设备），这两样也只留在这台设备上。
     代价：换设备、清浏览器数据后要重新写；旧档案里的那两份在启动时一次性搬过来。
   ════════════════════════════════════════════════════════════ */
const AI_LOCAL_KEY = 'healthArchive.aiLocal';
function aiLocalNorm(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  /* 按码点截断（slice 会把 emoji 切成半个代理对） */
  const cut = (s, n) => Array.from(String(s == null ? '' : s)).slice(0, n).join('');
  return {
    aiMacro: (Array.isArray(o.aiMacro) ? o.aiMacro : [])
      .map(x => ({ key: cut(String((x && x.key) || '').trim(), 16), text: cut(String((x && x.text) || '').trim(), 80) }))
      .filter(x => x.key && x.text).slice(0, 30),
    aiMem: (Array.isArray(o.aiMem) ? o.aiMem : [])
      .map(x => ({ text: cut(String((x && x.text) || '').trim(), 200), pin: !!(x && x.pin) }))
      .filter(x => x.text).slice(0, 60),
    aiMemOn: o.aiMemOn !== false
  };
}
let aiLocalState = (() => {
  try { return aiLocalNorm(JSON.parse(localStorage.getItem(AI_LOCAL_KEY) || 'null')); }
  catch (e) { return aiLocalNorm(null); }
})();
export const aiLocal = {
  /** 读出来的都是副本：改它不会影响存储 */
  get() {
    return {
      aiMacro: aiLocalState.aiMacro.map(x => Object.assign({}, x)),
      aiMem: aiLocalState.aiMem.map(x => Object.assign({}, x)),
      aiMemOn: aiLocalState.aiMemOn
    };
  },
  set(patch) {
    aiLocalState = aiLocalNorm(Object.assign({}, aiLocalState, patch || {}));
    try { localStorage.setItem(AI_LOCAL_KEY, JSON.stringify(aiLocalState)); return true; }
    catch (e) { return false; }
  },
  clear() {
    aiLocalState = aiLocalNorm(null);
    try { localStorage.removeItem(AI_LOCAL_KEY); } catch (e) {}
  },
  /** 旧档案里带来的那两份：本地还没有内容时才接管（不覆盖这台设备上已经写过的） */
  adopt(prefs) {
    if (!prefs || typeof prefs !== 'object') return false;
    const has = (Array.isArray(prefs.aiMem) && prefs.aiMem.length) || (Array.isArray(prefs.aiMacro) && prefs.aiMacro.length);
    if (!has || aiLocalState.aiMem.length || aiLocalState.aiMacro.length) return false;
    return this.set({ aiMacro: prefs.aiMacro, aiMem: prefs.aiMem });
  }
};

/* ════════════════════════════════════════════════════════════
   AI 接入配置（独立键：不上云、不进导出、不随备份走）
   ★ 2026-12-10：Key 不再明文落盘。存的是用口令封好的密文（见 aiCrypto.js）；
     解封后的 Key 只在内存里（aiSession），页面关掉就没了，下次要输口令解锁。
     不填口令保存 = Key 只在本次打开期间有效，磁盘上什么都不留。
     旧版本留下的明文 Key 仍能用（兼容），界面会提示重新保存以加密。
   测试/调用由视图层直接 fetch OpenAI 兼容端点，store 只负责存取，不碰网络。
   ════════════════════════════════════════════════════════════ */
const AI_KEY = 'healthArchive.ai';
let aiSession = null;            // 解封后的 Key（明文），只在内存
function aiStored() {
  try {
    const o = JSON.parse(localStorage.getItem(AI_KEY) || 'null');
    if (!o || typeof o !== 'object') return { base: '', model: '', plain: '', box: null };
    return {
      base: String(o.base || '').trim(),
      model: String(o.model || '').trim(),
      plain: String(o.key || '').trim(),                       // 旧版明文
      box: o.box && typeof o.box === 'object' ? o.box : null     // 新版密文
    };
  } catch (e) { return { base: '', model: '', plain: '', box: null }; }
}
export const aiConfig = {
  /* 从 chat/completions 地址推导「模型列表」地址（GET {root}/models）。
     用户可能填 https://api.deepseek.com、.../v1、.../v1/chat/completions 三种形态，
     统一去掉末尾的 completions/messages/models 再拼 /models。
     纯函数，不碰网络，便于单测。 */
  modelsUrl(base) {
    let u = String(base || '').trim().split(/[?#]/)[0].replace(/\/+$/, '');
    if (!u) return '';
    u = u.replace(/\/(chat\/completions|completions|messages|models)$/i, '');
    return u + '/models';
  },
  /* 从用户填的 base 推导真正的对话端点（POST /chat/completions）。
     用户只会填「服务商 base」，很少填完整端点，所以必须替他们补路径：
       https://api.deepseek.com            → + /v1/chat/completions
       https://api.deepseek.com/v1         → + /chat/completions
       https://api.deepseek.com/v1/        → 同上（去尾斜杠）
       https://.../v1/chat/completions     → 原样
       https://.../v1/models               → 去掉 /models 再补
     OpenAI 兼容网关通常把版本写进路径（/openai/v1、/compatible-mode/v1），
     所以规则是「只有域名才补 /v1，已有路径就只补 /chat/completions」。纯函数，便于单测。 */
  chatUrl(base) {
    let u = String(base || '').trim().split(/[?#]/)[0].replace(/\/+$/, '');
    if (!u) return '';
    if (/\/chat\/completions$/i.test(u)) return u;
    u = u.replace(/\/(models|completions)$/i, '');
    if (/^https?:\/\/[^/]+$/i.test(u)) return u + '/v1/chat/completions';
    return u + '/chat/completions';
  },
  /** 当前可用的配置。Key 只在「已解锁」或「旧版明文」时才有值。 */
  get() {
    const s = aiStored();
    return { base: s.base, model: s.model, key: aiSession != null ? aiSession : s.plain };
  },
  /** 落盘状态：none 没配 / sealed 密文 / plain 旧版明文 / meta 只有地址与模型（Key 不落盘） */
  mode() {
    const s = aiStored();
    return s.box ? 'sealed' : (s.plain ? 'plain' : ((s.base || s.model) ? 'meta' : 'none'));
  },
  locked() { return this.mode() === 'sealed' && aiSession == null; },
  ready() {
    const c = this.get();
    return !!(c.base && c.key && c.model);
  },
  cryptoOk() { return aiCryptoAvailable(); },
  /** 保存。key 留空 = 只改地址/模型，保留已存的 Key。
   *  填了口令 → Key 加密落盘；没填 → Key 只在本次打开期间有效，磁盘上不存。
   *  @returns {Promise<{ok:boolean, mode?:string, error?:string}>} */
  async save({ base, key, model, passphrase }) {
    const s = aiStored();
    const b = String(base || '').trim(), m = String(model || '').trim(), k = String(key || '').trim();
    if (!b || !m) return { ok: false, error: '地址和模型名都要填' };
    if (!k && !s.box && !s.plain) return { ok: false, error: 'Key 还没填' };
    const pass = String(passphrase || '');
    let rec;
    if (!k) {
      rec = s.box ? { base: b, model: m, box: s.box } : (s.plain ? { base: b, model: m, key: s.plain } : { base: b, model: m });
    } else if (pass) {
      if (!aiCryptoAvailable()) return { ok: false, error: '这台浏览器不支持 Web Crypto，无法加密保存；可以不填口令，Key 只在本次打开期间有效' };
      try { rec = { base: b, model: m, box: await aiSeal(k, pass) }; }
      catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    } else {
      rec = { base: b, model: m };
    }
    try { localStorage.setItem(AI_KEY, JSON.stringify(rec)); }
    catch (e) { return { ok: false, error: '本机存储写入失败' }; }
    if (k) aiSession = k;
    return { ok: true, mode: this.mode() };
  },
  /** 用口令解锁（解封到内存，不回写磁盘） */
  async unlock(passphrase) {
    const s = aiStored();
    if (!s.box) return { ok: false, error: '没有加密保存的 Key' };
    try { aiSession = await aiOpen(s.box, String(passphrase || '')); return { ok: true }; }
    catch (e) { return { ok: false, error: '口令不对，或这份密文已损坏' }; }
  },
  lock() { aiSession = null; },
  clear() {
    aiSession = null;
    try { localStorage.removeItem(AI_KEY); return true; } catch (e) { return false; }
  }
};

/** 导入文件的解析与校验（不改本机状态）。importJSON 与 previewImport 共用。
 *  ★ 2026-12-05：任何 JSON 对象都会被接受并整份换掉本机档案，误选一个文件就静默清空 → 先查 kind。
 *  ★ 2026-12-10：再补三道 —— 版本比本程序新的不硬吞；记录字段不是数组、或数组里混进非对象
 *    元素（null / 字符串）的不再放进来（原来会在合并时抛 TypeError，同步静默中断）。 */
function validateImport(text) {
  let d;
  try { d = JSON.parse(text); } catch (e) { return { ok: false, error: '不是有效的 JSON：' + e.message }; }
  if (!d || typeof d !== 'object' || Array.isArray(d)) return { ok: false, error: '文件内容不是档案对象' };
  if (d.kind !== KIND) return { ok: false, error: '这不是健康档案的备份文件（kind 字段不符），已取消导入' };
  const v = Number(d.schema);
  if (Number.isFinite(v) && v > SCHEMA) {
    return { ok: false, error: `这份备份来自更新的版本（schema ${v}，本程序支持到 ${SCHEMA}），请先更新程序再导入` };
  }
  for (const k of ARRAY_KEYS) {
    if (d[k] == null) continue;                       // 老备份可能缺字段，按空数组处理
    if (!Array.isArray(d[k])) return { ok: false, error: `备份里的 ${k} 不是数组，文件可能已损坏，已取消导入` };
    const bad = d[k].findIndex(x => !x || typeof x !== 'object' || Array.isArray(x));
    if (bad >= 0) return { ok: false, error: `备份里 ${k} 的第 ${bad + 1} 条不是有效记录，文件可能已损坏，已取消导入` };
  }
  const n = k => (Array.isArray(d[k]) ? d[k].length : 0);
  return { ok: true, schema: Number.isFinite(v) ? v : 1, counts: { bp: n('bp'), sessions: n('sessions'), labs: n('labs') } };
}

/* ── 多标签页协调 ──
   ★ 2026-12-10：state 只在 init() 读一次。A 标签页录入后，B 标签页的内存态还是旧的，
   B 下一次 persist 会把旧内存态整份写回 —— A 刚录的记录被抹掉（两边推送都失败时就真丢了）。
   做法：监听 storage 事件，对方一写就把本机存储里那份按合并规则并进内存（并集 + 墓碑）。
   只更新内存并发事件（页脚计数会跟着变），不重渲染当前视图 —— 不打断正在录入的人。
   局限：file:// 下浏览器通常不发 storage 事件，那种场景仍是各开各的。 */
function syncFromStorage() {
  const raw = localAdapter.read();
  if (!raw) return;
  try {
    const other = migrate(raw);
    const { out, stats } = mergeArchives(state, other);
    if (stats.pull || stats.push) { state = out; emit(); }
  } catch (e) { /* 读不出来就维持现状 */ }
}
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('storage', e => { if (e && e.key === KEY) syncFromStorage(); });
}

export const store = {
  /* 生命周期 */
  init() {
    const raw = localAdapter.read();
    /* ★ 旧档案里的 AI 记忆 / 口令表（原来在 prefs 里）：一次性搬到本机独立键，之后不再随档案走 */
    if (raw && raw.prefs) aiLocal.adopt(raw.prefs);
    state = raw ? migrate(raw) : emptyArchive();
    try {
      const m = localStorage.getItem(META);
      if (m) meta = Object.assign(meta, JSON.parse(m));
    } catch (e) {}
    /* 本机根本没有档案（清过缓存 / 换了设备）：不存在"共同祖先"，旧基线必须作废。
       ★ 2026-12-11：必须在读 META 之后 —— clearBase 会把 meta 写盘，放在读之前
       会把主题/字号等已存偏好覆盖成默认值。 */
    if (!raw) clearBase();
    /* 老版本把删除记在本机 meta.deleted（数组，不进档案、不上云）。
       一次性搬进档案墓碑，否则这些删除永远传不到别的设备。 */
    if (Array.isArray(meta.deleted) && meta.deleted.length) {
      state.meta.deleted = state.meta.deleted || {};
      const at = state.meta.savedAt || nowIso();
      meta.deleted.forEach(id => { if (id && !state.meta.deleted[String(id)]) state.meta.deleted[String(id)] = at; });
      delete meta.deleted;
      try { localStorage.setItem(META, JSON.stringify(meta)); } catch (e) {}
    }
    /* normalize 可能补齐新字段（id / updatedAt / prefs / 墓碑）或迁入旧本机键；
       与读入原文不同就落盘一次，保证磁盘与内存同构（云推送/导出才带得上）。 */
    if (raw && JSON.stringify(state) !== JSON.stringify(raw)) writeLocal(state);
    if (readFailed) {
      try {
        toast(corruptBackedUp
          ? '本机存储里的档案无法解析，原文已另存（healthArchive.v2.corrupt）。当前显示的是空档案 —— 请到「我的 · 数据与设置」导出备份并检查。'
          : '本机存储里的档案无法解析，且原文备份失败（存储可能已满）。当前显示的是空档案 —— 请先不要清浏览器数据，到「我的 · 数据与设置」检查并导出。', { duration: 12000 });
      } catch (e) {}
    }
    emit();
    return state;
  },
  get() { return state; },
  /** 个人偏好（随档案云同步）：常用指标 / 自定义药名 */
  getPrefs() { return state.prefs; },
  setPrefs(patch) {
    state.prefs = Object.assign({}, state.prefs, patch);
    persist(); return state.prefs;
  },
  /** ★ 血压唯一读取口：独立记录 + 场次投影（读取时合并，不重复存）。
   *  改场次血压后血压页立刻同步，永不出现"透析页改了血压页还是旧值"。
   *  ★ 2026-12-05：读取时按场次真实时间窗再判一次场景（decorateBpWindows）。
   *    场景是派生不是存值 —— 事后改开始/结束时间，历史记录的判定跟着变，
   *    不需要迁移数据，也不会像以前那样把 11:58 下机后的记录判成「透中」。 */
  allBp() {
    const proj = projectBp(state.sessions, state.bp);
    const rows = sortByAt(state.bp.concat(proj));
    return decorateBpWindows(rows, state.sessions, state.profile);
  },
  /** 只要独立记录（编辑/删除血压时用，投影不可直接改） */
  ownBp() { return state.bp; },
  subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
  getMeta() { return meta; },
  setMeta(patch) {
    meta = Object.assign(meta, patch);
    try { localStorage.setItem(META, JSON.stringify(meta)); } catch (e) {}
    emit();
  },

  /* 血压 */
  addBp(rec) {
    const r = touchRec(Object.assign({ id: uid('bp'), at: nowIso(), ctx: 'other' }, rec));
    state.bp.push(r);
    sortByAt(state.bp);
    persist(); return r;
  },
  updateBp(id, patch) {
    const i = state.bp.findIndex(x => x.id === id);
    if (i < 0) return null;
    state.bp[i] = touchRec(Object.assign({}, state.bp[i], patch));
    persist(); return state.bp[i];
  },
  removeBp(id) {
    const i = state.bp.findIndex(x => x.id === id);
    if (i < 0) return null;
    const [gone] = state.bp.splice(i, 1);
    markDeleted(id);
    persist(); return { gone, index: i };
  },
  restoreBp(gone, index) {
    state.bp.splice(Math.min(index, state.bp.length), 0, gone);
    clearDeleted(gone.id);
    touchRec(gone);
    persist();
  },
  /** 服药事件（与迁移数据同构：events type=medTaken，title=药名，note=剂量）。
   *  list: [{name, dose}]，at 缺省用当前时刻（与血压同一时间戳）。 */
  addMedEvents(list, at) {
    const iso = at || nowIso();
    /* ★ 必须用本地日（calc.dayKey）。iso.slice(0,10) 取的是 UTC 日，
       北京时间 00:00–07:59 录入的服药会被记到前一天。 */
    const day = dayKey(iso) || String(iso).slice(0, 10);
    const out = [];
    (list || []).forEach(m => {
      if (!m || !m.name) return;
      const ev = touchRec({ id: uid('ev'), date: day, type: 'medTaken', title: m.name, note: m.dose || '', at: iso });
      state.events.push(ev);
      out.push(ev);
    });
    if (out.length) {
      sortByAt(state.events);
      persist();
    }
    return out;
  },
  /** 某时刻（分钟级）的服药事件，供血压记录行展示 */
  medsAt(iso) {
    const t = new Date(iso).getTime();
    if (!isFinite(t)) return [];
    const min = Math.floor(t / 60000);
    return (state.events || []).filter(e => e.type === 'medTaken' && e.at && Math.floor(new Date(e.at).getTime() / 60000) === min);
  },
  removeMedEvents(ids) {
    const set = new Set(ids || []);
    const gone = (state.events || []).filter(e => set.has(e.id));
    if (!gone.length) return { gone: [] };
    gone.forEach(e => markDeleted(e.id));
    state.events = state.events.filter(e => !set.has(e.id));
    persist();
    return { gone };
  },
  /** 撤销删除服药事件（供 toast 的「撤销」；与 restoreBp 同构） */
  restoreEvents(list) {
    (list || []).forEach(g => {
      if (!g || !g.id) return;
      clearDeleted(g.id);
      /* ★ 2026-12-11：恢复必须打新时间戳（与 restoreBp 同构）。原来只清本机墓碑，
         记录的 updatedAt 仍是旧值：若删除已推上云而撤销那次推送失败/离线，
         下次合并判「墓碑时刻 ≥ 修改时刻」会把刚恢复的记录再删掉，静默丢数据。 */
      touchRec(g);
      if (!(state.events || []).some(e => e.id === g.id)) state.events.push(g);
    });
    sortByAt(state.events);
    persist();
  },
  /** 改一条事件的药名 / 剂量 / 时间。服药行只有这三个字段可改。 */
  updateEvent(id, patch) {
    const e = (state.events || []).find(x => x.id === id);
    if (!e) return null;
    Object.assign(e, patch || {});
    if (e.at) {
      const d = dayKey(e.at);
      if (d) e.date = d;          // date 必须跟着 at 走，否则时间轴会归到前一天
    }
    touchRec(e);
    sortByAt(state.events);
    persist();
    return e;
  },

  /* 透析场次 */
  upsertSession(s) {
    if (!s.id) s.id = uid('hd');
    const i = state.sessions.findIndex(x => x.id === s.id);
    if (i >= 0) state.sessions[i] = touchRec(Object.assign({}, state.sessions[i], s));
    else state.sessions.push(touchRec(s));
    state.sessions.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    persist(); return s;
  },
  removeSession(id) {
    const i = state.sessions.findIndex(x => x.id === id);
    if (i < 0) return null;
    const [gone] = state.sessions.splice(i, 1);
    markDeleted(id);
    persist(); return { gone, index: i };
  },
  /** 取某日期之前最近一条处方（用于"沿用上次"） */
  latestRxBefore(date) {
    const list = state.prescriptions.filter(p => p.date && p.date <= date);
    list.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return list[list.length - 1] || null;
  },
  /** 取某日期之前最近一次透后体重（算 IDWG）。
   *  ★ 排除漏透场次（没做就没有透后体重）
   *  ★ 严格早于该日（同日多次不能互为"上次"）
   *  返回 {wt, date} 便于界面注明"上次是哪天"，无值返回 null。 */
  lastPostBefore(date) {
    const list = state.sessions.filter(s =>
      s.date && String(s.date) < String(date) &&
      s.status !== 'missed' && s.missed !== true &&
      s.post && s.post.wt != null);
    list.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    if (!list.length) return null;
    const last = list[list.length - 1];
    return { wt: Number(last.post.wt), date: String(last.date) };
  },
  /** 当前干体重（干体重时间线的最新一条） */
  currentDryWt() {
    const list = (state.dryWeights || []).filter(x => x.date && x.kg != null);
    list.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    return list.length ? list[list.length - 1].kg : null;
  },

  /* ── P2 排班 ── */
  /** 设置某天的班次；shift 传 '' 表示取消该天。schedule 自动同步。
      ★ 老数据只有 schedule 没有 scheduleDetail：先把已排班日补进 detail（班次留空不猜），
        否则改一天会把其余排班日从 schedule 里抹掉（实测过的丢数据 bug）。 */
  setScheduleDay(dow, shift, hours) {
    const d = Number(dow);
    if (!(d >= 0 && d <= 6)) return null;
    const det = Object.assign({}, state.profile.scheduleDetail || {});
    (state.profile.schedule || []).forEach(k => {
      const n = Number(k);
      if (n >= 0 && n <= 6 && !det[n]) det[n] = { shift: '', hours: null };
    });
    if (shift === 'AM' || shift === 'PM') {
      det[d] = { shift, hours: hours != null ? Number(hours) : (det[d] && det[d].hours) || null };
    } else {
      delete det[d];
    }
    state.profile.scheduleDetail = det;
    state.profile.schedule = Object.keys(det).map(Number).sort((a, b) => a - b);
    persist();
    return state.profile.scheduleDetail;
  },
  /** 统一设置每次时长（用户固定 3 小时，改一次即可） */
  setScheduleHours(hours) {
    const h = hours != null && Number(hours) > 0 ? Number(hours) : null;
    const det = Object.assign({}, state.profile.scheduleDetail || {});
    Object.keys(det).forEach(k => { det[k] = Object.assign({}, det[k], { hours: h }); });
    state.profile.scheduleDetail = det;
    persist(); return det;
  },
  /** 记一次漏透（只需日期+原因，其余段不填）
   *  ★ 2026-12-05：原来把整份 emptySession 盖到已有场次上，会把当天已录的
   *     pre / rx / post / intra / adequacy 全部清空。改成只改漏透相关字段。 */
  addMissed({ date, shift = '', reason = '', note = '' }) {
    const i = state.sessions.findIndex(x => x.date === date);
    if (i >= 0) {
      const cur = state.sessions[i];
      state.sessions[i] = touchRec(Object.assign({}, cur, {
        status: 'missed', missed: true, missedReason: reason,
        note: note || cur.note || ''
      }));
      state.sessions.sort((a, b) => String(a.date).localeCompare(String(b.date)));
      persist(); return state.sessions[i];
    }
    const s = emptySession(date, shift);
    s.id = uid('hd');
    s.status = 'missed'; s.missed = true; s.missedReason = reason; s.note = note;
    state.sessions.push(touchRec(s));
    state.sessions.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    persist(); return s;
  },
  /** 取某日的场次 */
  sessionOn(date) { return state.sessions.find(x => String(x.date) === String(date)) || null; },

  /* 化验 */
  upsertLab(lab) {
    if (!lab.id) lab.id = uid('lab');
    const i = state.labs.findIndex(x => x.id === lab.id);
    if (i >= 0) state.labs[i] = touchRec(Object.assign({}, state.labs[i], lab));
    else state.labs.push(touchRec(lab));
    state.labs.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    persist(); return lab;
  },

  /* 用药与调整 */
  upsertMed(m) {
    if (!m.id) m.id = uid('med');
    const i = state.meds.findIndex(x => x.id === m.id);
    if (i >= 0) state.meds[i] = touchRec(Object.assign({}, state.meds[i], m));
    else state.meds.push(touchRec(m));
    persist(); return m;
  },
  addMedChange(c) {
    /* ★ 本地日，不用 nowIso().slice(0,10)（那是 UTC 日，凌晨录入会记到前一天） */
    const r = touchRec(Object.assign({ id: uid('mc'), date: dayKey(new Date()), verdict: 'pending' }, c));
    state.medChanges.push(r);
    state.medChanges.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    persist(); return r;
  },

  removeMedChange(id) {
    const i = state.medChanges.findIndex(x => x.id === id);
    if (i < 0) return null;
    const [gone] = state.medChanges.splice(i, 1);
    markDeleted(id);
    persist(); return gone;
  },
  updateMedChange(id, patch) {
    const i = state.medChanges.findIndex(x => x.id === id);
    if (i < 0) return null;
    state.medChanges[i] = touchRec(Object.assign({}, state.medChanges[i], patch));
    persist(); return state.medChanges[i];
  },
  removeMed(id) {
    const i = state.meds.findIndex(x => x.id === id);
    if (i < 0) return null;
    const [gone] = state.meds.splice(i, 1);
    markDeleted(id);
    persist(); return gone;
  },
  removeLab(id) {
    const i = state.labs.findIndex(x => x.id === id);
    if (i < 0) return null;
    const [gone] = state.labs.splice(i, 1);
    markDeleted(id);
    persist(); return gone;
  },

  /* 档案与设置 */
  setProfile(patch) { state.profile = Object.assign({}, state.profile, patch); persist(); },
  setTarget(metricId, range) {
    if (range == null) delete state.targets[metricId];
    else state.targets[metricId] = range;
    persist();
  },
  addDryWeight(rec) {
    const r = touchRec(Object.assign({ id: uid('dw') }, rec));
    state.dryWeights.push(r);
    state.dryWeights.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    persist(); return r;
  },
  removeDryWeight(id) {
    const i = state.dryWeights.findIndex(x => x.id === id);
    if (i < 0) return null;
    const [gone] = state.dryWeights.splice(i, 1);
    markDeleted(id);
    persist(); return gone;
  },
  /** 费用：新增/修改走同一个 upsert（改的时候带 id），删除走墓碑 */
  upsertExpense(e) {
    const r = Object.assign({}, e);
    if (!r.id) r.id = uid('ex');
    const i = state.expenses.findIndex(x => x.id === r.id);
    if (i >= 0) state.expenses[i] = touchRec(Object.assign({}, state.expenses[i], r));
    else state.expenses.push(touchRec(r));
    state.expenses.sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    persist(); return r;
  },
  removeExpense(id) {
    const i = state.expenses.findIndex(x => x.id === id);
    if (i < 0) return null;
    const [gone] = state.expenses.splice(i, 1);
    markDeleted(id);
    persist(); return gone;
  },
  /** 处方版本（新增或更新） */
  upsertPrescription(p) {
    if (!p.id) p.id = uid('rx');
    const i = state.prescriptions.findIndex(x => x.id === p.id);
    if (i >= 0) state.prescriptions[i] = touchRec(Object.assign({}, state.prescriptions[i], p));
    else state.prescriptions.push(touchRec(p));
    state.prescriptions.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    persist(); return p;
  },
  removePrescription(id) {
    const i = state.prescriptions.findIndex(x => x.id === id);
    if (i < 0) return null;
    const [gone] = state.prescriptions.splice(i, 1);
    markDeleted(id);
    persist(); return gone;
  },
  /** 某日期时点的干体重（该日之前最近一条；无则最早一条兜底） */
  dryWtAt(date) {
    const list = (state.dryWeights || []).filter(x => x.date && x.kg != null)
      .slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
    if (!list.length) return null;
    const before = list.filter(x => String(x.date) <= String(date));
    return (before.length ? before[before.length - 1] : list[0]).kg;
  },

  /* 导入导出 */
  exportJSON() {
    return JSON.stringify(Object.assign({}, state, { exportedAt: nowIso() }), null, 2);
  },
  /** ★ 导入只换本机、不推云：导入旧备份不该覆盖云端较新的记录。
   *  下次打开时会与云端按时间戳合并，本机独有的记录自动补推上去。 */
  importJSON(text) {
    const v = validateImport(text);
    if (!v.ok) return v;
    const before = this.counts();
    const imp = JSON.parse(text);
    /* 旧备份里带着 AI 记忆 / 口令表：导入是整份恢复，这两份也一并搬到本机独立键 */
    if (imp.prefs && ((Array.isArray(imp.prefs.aiMem) && imp.prefs.aiMem.length) || (Array.isArray(imp.prefs.aiMacro) && imp.prefs.aiMacro.length))) {
      aiLocal.set({ aiMacro: imp.prefs.aiMacro, aiMem: imp.prefs.aiMem });
    }
    state = migrate(imp);
    clearBase();                       // 导入的是另一份档案：旧的共同祖先不再成立
    const saved = persist({ push: false });
    return { ok: true, saved, before, after: this.counts() };
  },
  /** 只解析与校验、不改本机：给界面做「导入前确认」用 */
  previewImport(text) {
    const v = validateImport(text);
    return v.ok ? { ok: true, schema: v.schema, counts: v.counts, before: this.counts() } : v;
  },
  /** ★ 清空只清本机：旧实现会把空档案推上云端，等于把云端一起清空。
   *  2026-12-10 补完：光 persist({push:false}) 不够 —— cloudBase 还是旧值，
   *  下一次录入的自动推送会拿着它通过乐观锁，把云端那份替换成空档案。
   *  现在：取消一切挂起的推送、作废基线与 dirty、飞行中的推送结果整段丢弃；
   *  下次推送因基线不匹配收到 409 → 自动「拉云端 → 合并 → 再推」，云端记录原样回来
   *  （合并那一步靠 isEmptyVal 把 {} 也当空，见该函数注释）。 */
  reset() {
    resetGen++;
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
    clearRetry();
    if (lockTimer) { clearTimeout(lockTimer); lockTimer = null; }
    autoQueued = false;
    dirty = false;
    cloudBase = '';
    cloudState = { status: 'idle', at: '', error: '', note: '' };
    clearBase();
    state = emptyArchive();
    localAdapter.clear();
    persist({ push: false });
  },
  /** 「清空本机全部数据」：档案 + 这台设备上的凭据与 AI 数据。
   *  ★ 2026-12-10：原来只清档案 —— AI Key、AI 记忆与口令表、对话记录、云端口令都留着。
   *    说是"清空这台设备"，其实把能读整份档案的凭据留在了设备上（送修、转让、别人拿到浏览器数据都看得见）。
   *  （「清除示例数据」走的是 reset()，那只是清档案，不该顺手把 Key 和口令清掉。） */
  wipeDevice() {
    this.reset();
    aiConfig.clear();
    aiLocal.clear();
    try { sessionStorage.removeItem('healthArchive.chat'); } catch (e) {}
    /* 旧本机迁移键也要清，否则下次启动 normalize 会把自定义药名/常用指标捡回来 */
    try { localStorage.removeItem('ha_bp_meds'); localStorage.removeItem('ha_lab_favs'); } catch (e) {}
    cloud.setToken('');
  },
  counts() {
    return {
      bp: state.bp.length, sessions: state.sessions.length, labs: state.labs.length,
      meds: state.meds.length, medChanges: state.medChanges.length,
      dryWeights: state.dryWeights.length, prescriptions: state.prescriptions.length
    };
  },
  /** 本机是否已有任何记录（口令门判断用：本机有数据就不必再拦） */
  hasLocalData() {
    const c = this.counts();
    return c.bp + c.sessions + c.labs + c.meds + c.medChanges + c.dryWeights + c.prescriptions > 0
      || (state.events || []).length > 0;
  },
  schemaVersion() { return SCHEMA; },
  /** 本机存储的健康状况（给「我的 · 数据与设置」显示常驻警告用） */
  localHealth() {
    let corruptCopy = false;
    try { corruptCopy = !!localStorage.getItem(KEY + '.corrupt'); } catch (e) {}
    return { writeFailed: localWriteFailed, readFailed: readFailed || corruptCopy };
  },
  /** 读不出来的本机档案原文（localAdapter.read 另存的那份） */
  exportCorrupt() {
    try { return localStorage.getItem(KEY + '.corrupt') || ''; } catch (e) { return ''; }
  },

  /* ── 云同步（语义操作，视图只调这些） ── */
  cloud,
  cloudStatus() {
    const local = isLocalMode();
    return Object.assign({ enabled: !local, local, base: cloudBase, pending: dirty }, cloudState);
  },
  /** 门里走「先看本机旧数据」出口时调用：标明当前看到的不是云端最新，别让用户误以为已同步。
   *  状态用 offline（顶栏「离线待传」/页脚「离线，联网后补传」），联网或重输口令后会自愈。 */
  markLocalOnly() {
    cloudState = { status: 'offline', at: nowIso(), error: '', note: '当前显示本机旧数据，未连云端' };
    emit();
  },
  /** 联网后补推离线期间积压的写入 */
  retryAutoPush() { if (dirty) scheduleAutoPush(); },
  /** 手动立刻同步一次（设置页的「立即同步」）：把本机这一份推上云；
   *  云端被别的设备改过就自动拉取合并再推。
   *  ★ 2026-12-11：云端为空（刚部署 / 云端那份被删）时，自动链路不会推 ——
   *    cloudPullMerge 遇到空档案直接返回，只有下一次录入才会把本机这份送上去。
   *    这里不看 dirty，点了就推一次，给"本机有数据、云端是空的"一个出口。 */
  async syncNow() {
    if (!cloud.getToken()) return { ok: false, error: '本机模式：没有连云端' };
    if (!navigator.onLine) return { ok: false, error: '当前离线，联网后再试' };
    if (autoBusy) return { ok: false, error: '正在同步，稍等一下再点' };
    dirty = true;
    await runAutoPush();
    return { ok: cloudState.status === 'synced', status: cloudState.status,
      error: cloudState.error || '', note: cloudState.note || '' };
  },
  /** 关页 / 切后台时立刻把挂起的推送发出去 */
  flushPush,

  /** 打开/回前台时调用：拉云端并按时间戳合并进本地（双方记录都不丢）。
   *  合并后若本机有云端没有的东西（stats.push>0）则自动推回。
   *  返回 gained = 云端带来的变化条数（>0 时调用方应重绘）。 */
  async cloudPullMerge() {
    if (!cloud.getToken()) return { ok: false, error: '未设口令' };
    if (!navigator.onLine) return { ok: false, error: '离线' };
    const wasDirty = dirty;   // 拉取期间有人编辑过：基线等推送成功再立，别把未上云的编辑标成祖先
    const r = await cloud.pull();
    if (!r.ok) { cloudState = { status: 'error', at: nowIso(), error: r.error, note: '' }; emit(); return r; }
    if (!r.archive) { cloudBase = ''; cloudState = { status: 'empty', at: nowIso(), error: '', note: '' }; emit(); return { ok: true, empty: true }; }
    const { out, stats } = mergeArchives(state, r.archive, loadBase());
    state = out;
    cloudBase = r.savedAt || '';
    const saved = writeLocal(state);
    dirty = false;
    let note = stats.push ? '本机有云端没有的记录，已自动补传' : '';
    if (stats.conflict) note = (note ? note + '；' : '') + '有 ' + stats.conflict + ' 处设置在两台设备上改成了不同值，已保留较新的一台';
    cloudState = { status: 'synced', at: nowIso(), error: '', note };
    if (!stats.push && !wasDirty) saveBase();   // 云端已与本机一致：这就是新的共同祖先（有回推/拉取期间有编辑时由推送成功后更新）
    emit();
    if (stats.push > 0 || wasDirty) scheduleAutoPush();
    return { ok: true, gained: stats.pull, push: stats.push, conflict: stats.conflict, saved, counts: this.counts() };
  },

  /* ★ 2026-12-06：原 cloudPush() / cloudPull() / restorePrePull() / hasPrePull() 均已删
     （孤儿方法）。自动同步链路走 persist → scheduleAutoPush → runAutoPush（防抖 600ms、
     冲突拉云端按记录级时间戳合并再推、429 锁定到期补传）；
     UI 不再提供「覆盖本机 / 撤销载入 / 清除口令」入口。
     底层 cloud.push / cloud.pull 未动 —— 自动链路在用。 */
};
