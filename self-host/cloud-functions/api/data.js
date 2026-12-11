/**
 * /api/data —— 健康档案云同步接口（EdgeOne Makers Cloud Function）
 * ---------------------------------------------------------------
 * 只服务「健康档案」这一个前端：整份档案一个文档 + 每天一份 AI 解读。
 *
 *   口令不进代码：环境变量 BP_TOKEN_SHA256 存的是口令的 SHA-256。
 *   请求时在 X-BP-Token 头里带明文口令，服务端算哈希比对。
 *   未配置该环境变量时一律拒绝（fail-closed），避免「忘了配就全通」。
 *
 *   GET  /api/data?health=1
 *        → { ok, savedAt, archive:{...}|null }
 *   GET  /api/data?ai_report=YYYY-MM-DD
 *        → { ok, day, text, model, savedAt, chars }   没有那天就是 text:''
 *   POST /api/data
 *        { action:'health_put', archive:{schema:2,...}, baseSavedAt }
 *        { action:'ai_report_put', day:'YYYY-MM-DD', text:'…', model:'…', facts:{…} }
 *
 * 存储：Blob（strong 一致性）
 *        data/health-v2.json            整份档案（带 savedAt，乐观锁基线）
 *        data/health-v2-backup-*.json   每次写入前的旧版快照（滚动保留 12 份）
 *        data/ai-report-<日期>.json     AI 解读，与病历分开存
 *
 * CORS：默认**不发**任何 CORS 头（同域部署零影响）。跨域部署把允许的完整 origin
 *       写进环境变量 ALLOWED_ORIGINS，只有命中的 origin 才回显。
 *       EdgeOne 云函数不受理 OPTIONS 预检，所以跨域调用不能走"自定义请求头"——
 *       那时要开 ALLOW_QUERY_TOKEN=1 改用 ?token= 查询参数（会进浏览器历史与访问日志）。
 *       安全边界仍是口令：无口令请求一律 401，CORS 不是鉴权层。
 * ---------------------------------------------------------------
 */
import { getStore } from "@edgeone/pages-blob";

const STORE_NAME = "bp-records";
/* 健康档案（schema v2）：整份档案一个文档，带 savedAt 供前端做乐观锁基线。 */
const KEY_HEALTH = "data/health-v2.json";
const HEALTH_BACKUP_PREFIX = "data/health-v2-backup-";
/* AI 解读：一天一份，与病历分开存。
 * 🔴 为什么不用病历里的字段：AI 段是生成物，可能乱码、可能被模型写歪。
 *    放进 archive 就等于让它参与乐观锁与合并，写坏一次会污染整份病历。
 *    独立 key 的最坏后果只是「那天没有解读」，病历不动。 */
const AI_REPORT_PREFIX = "data/ai-report-";
const AI_REPORT_MAX = 800;          // 正文上限（防病态写入）
const AI_FACTS_MAX = 6000;          // 存档的 facts 上限（便于回溯 AI 当时看到什么）

const store = () => getStore({ name: STORE_NAME, consistency: "strong" });

async function sha256(str) {
  try {
    const { createHash } = await import("node:crypto");
    return createHash("sha256").update(String(str)).digest("hex");
  } catch (e) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(str)));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
}

function json(obj, status, extra) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: Object.assign({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      /* ★ 2026-12-10：不再默认带 Access-Control-Allow-Origin: *。
         那个头让任何网站都能跨域读走整份病历（只要口令从 URL 或别处泄露）。
         同域部署不需要它；确需跨域的用环境变量 ALLOWED_ORIGINS 显式放行，见 withCors。 */
    }, extra || {}),
  });
}

/** 常量时间比较：逐字符比完整个串，长度不同也走完循环。
 *  普通的 === 会在第一个不同的字符处提前返回，理论上能被计时侧信道逐字节猜。 */
function safeEq(a, b) {
  const x = String(a), y = String(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x.charCodeAt(i) | 0) ^ (y.charCodeAt(i) | 0);
  return diff === 0;
}

/* ---------- CORS ----------
 * 默认**不发**任何 CORS 头（同域部署零影响）。需要跨域部署时，把允许的完整 origin 写进
 * 环境变量 ALLOWED_ORIGINS（逗号分隔，如 https://my-site.example.com），只对命中的 origin
 * 回显，不命中就不发 —— 不再用 "*"。 */
function withCors(context, res) {
  try {
    const env = context.env || (typeof process !== "undefined" ? process.env : {}) || {};
    const allow = String(env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
    const origin = context.request.headers.get("origin");
    if (!origin || !allow.includes(origin)) return res;
    const h = new Headers(res.headers);
    h.set("Access-Control-Allow-Origin", origin);
    h.set("Vary", "Origin");
    h.set("Access-Control-Allow-Headers", "X-BP-Token, Content-Type");
    h.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  } catch (e) { return res; }
}

/* ---------- health_put 的串行化 ----------
 * ★ 2026-12-10：乐观锁原本是"读 → 比 → 写"，而 Blob 没有事务锁：两个请求拿同一个
 *   baseSavedAt 并发进来都会通过比对，后写的静默覆盖先写的。两层补救（都不是真正的
 *   条件写，存储层不提供）：
 *   1) 同一实例内串行 —— 并发请求排队，后一个读到的就是前一个刚写的；
 *   2) 写完回读核对（见 health_put 末尾）—— 被别的实例抢写就按 409 返回。
 *   残余风险：两个实例几乎同时"写 + 回读"且都先读到自己的值时，仍可能都报成功；
 *   根治要存储层条件写，或把合并规则搬到服务端。 */
let putChain = Promise.resolve();
function serializePut(fn) {
  const run = putChain.then(fn, fn);
  putChain = run.then(() => {}, () => {});
  return run;
}

/* ---------- 鉴权 ----------
 * 只认环境变量 BP_TOKEN_SHA256，读不到就拒绝一切请求（fail-closed）。
 * 注意：EdgeOne Makers 云函数里环境变量走 context.env，不是 process.env。
 *
 * 🔴 为什么不留兜底常量（2026-12-10 开源版移除）：
 *    写死在仓库里的哈希，一旦公开就等于公开了口令指纹。短口令（纯数字）
 *    可以直接离线爆破，几秒出结果，限流都拦不住（限流只挡在线猜）。
 *    所以开源版没有这个常量 —— 必须自己配环境变量。
 *
 * 算新口令的哈希：
 *   node -e "console.log(require('crypto').createHash('sha256').update('你的口令').digest('hex'))"
 * 把结果填到 EdgeOne 环境变量 BP_TOKEN_SHA256。
 *
 * ⚠️ 部署顺序：先在 EdgeOne 设好 BP_TOKEN_SHA256，再部署本文件。
 *    反过来做，站点会 401 拒绝所有口令（不会丢数据，云端档案原样保留）。 */
function expectHash(env) {
  const e = (env && env.BP_TOKEN_SHA256) || "";
  return e && String(e).length >= 32 ? String(e).toLowerCase() : "";
}

/** 查询参数里的口令要不要认：默认不认。
 *  ★ 2026-12-10：原来无条件接受 ?token=，口令会进浏览器历史、CDN 与访问日志。
 *    同域部署一律走请求头，不需要它。只有前端单独托管（跨域）时才需要 ——
 *    EdgeOne 云函数不受理 OPTIONS 预检，自定义头发不过去，只能退回查询参数。
 *    所以默认关闭，跨域部署的人用环境变量 ALLOW_QUERY_TOKEN=1 显式打开。 */
function queryTokenAllowed(env) {
  const e = env || (typeof process !== "undefined" ? process.env : {}) || {};
  const v = String(e.ALLOW_QUERY_TOKEN || "").toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

/** 取请求里带来的口令：头优先；查询参数只在 ALLOW_QUERY_TOKEN 打开时才认。都没带返回空串。 */
function tokenOf(request, env) {
  try {
    const h = request.headers && request.headers.get("x-bp-token");
    if (h) return String(h);
  } catch (e) { /* 头不可读就试查询参数 */ }
  if (!queryTokenAllowed(env)) return "";
  try {
    const q = new URL(request.url).searchParams.get("token");
    if (q) return String(q);
  } catch (e) { /* URL 解析不了按没带口令处理 */ }
  return "";
}

async function authorized(request, env) {
  const expect = expectHash(env);
  if (!expect || expect.length < 32) return false;
  const given = tokenOf(request, env);
  if (!given) return false;
  return safeEq(await sha256(given), expect);
}

const unauthorized = () => json({ ok: false, error: "unauthorized" }, 401);

/* ---------- 口令失败限流（2026-12-05 新增） ----------
 * 为什么要有：不限流时，脚本可以全速逐个试口令，病历就挂在这个速度上。
 *
 * 规则：同一 IP 在 60 分钟滚动窗口内输错 AUTH_MAX_FAIL 次 → 锁到窗口结束（最多 1 小时）。
 *       · 窗口自**第一次输错**起算，不是整点，避免攻击者卡在整点前后拿双份额度。
 *       · 一旦输对，计数立刻清零 —— 本人打错几次再输对，不会继续累积。
 *       · 阈值现在是 100（开源版）。早期是 5，配 6 位纯数字口令时够用；
 *         现在要求 20 位以上随机口令，放宽到 100 是为了不把正常用户误锁，
 *         真正挡住爆破的是口令长度，不是这个计数器。
 *         ★ 别用它当"口令可以弱一点"的理由 —— 限流只挡在线猜，挡不住离线爆破。
 *
 * 🔴 顺序不能反：必须先判锁、再验口令。
 *    若只在「验出错」之后拦，攻击者仍能全速逐个试（试错本来就没有回报，
 *    只有试对才有），锁就等于没锁。只有「锁住就不评估」才真正限住速度。
 *    代价必须说清：本人连错到阈值，会被锁最多 1 小时才能再进站。
 *
 * IP 来源：EdgeOne 云函数 context.clientIp（平台注入，客户端改不了）。
 *          只有拿不到时才退回 x-forwarded-for 的最后一跳，绝不取第一跳（可伪造）。
 *
 * 存储：data/authfail-<sha256(ip) 前 24 位>.json，内容 { f: 首次失败毫秒, n: 次数 }。
 *       按 IP 分文档，互不争用；过期数据不主动清理，只在该 IP 下次访问时被重置。
 * 已知取舍：同一 NAT 出口（公司/运营商共享 IP）共用额度；并发请求的读改写
 *          理论上可少计一两次，对「顺序爆破」这种主要威胁没有影响。
 */
const AUTH_MAX_FAIL = 100;
const AUTH_WINDOW_MS = 60 * 60 * 1000;
const AUTH_KEY_PREFIX = "data/authfail-";

function clientIpOf(context) {
  const ip = (context && context.clientIp) || "";
  if (ip) return String(ip).trim();
  try {
    const xf = String(context.request.headers.get("x-forwarded-for") || "");
    const last = xf.split(",").pop().trim();
    if (last) return last;
  } catch (e) { /* 头不可读就用占位 */ }
  return "unknown";
}

async function authKeyOf(context) {
  const ip = clientIpOf(context);
  return AUTH_KEY_PREFIX + (await sha256(ip)).slice(0, 24) + ".json";
}

/** 询锁：{ok:true,key,n,f} 可继续验证；{ok:false,retryAfter,key,n,f} 直接 429 */
async function authGate(context) {
  const key = await authKeyOf(context);
  let doc = null;
  try {
    doc = await store().get(key, { type: "json", consistency: "strong" });
  } catch (e) { /* 读不到按「没失败过」处理，不因存储抖动把本人锁死 */ }
  const now = Date.now();
  let f = (doc && Number(doc.f)) || 0;
  let n = (doc && Number(doc.n)) || 0;
  if (!f || !Number.isFinite(f) || now - f >= AUTH_WINDOW_MS) { f = 0; n = 0; }
  if (n >= AUTH_MAX_FAIL) {
    return {
      ok: false, key, n, f,
      retryAfter: Math.max(1, Math.ceil((f + AUTH_WINDOW_MS - now) / 1000)),
    };
  }
  return { ok: true, key, n, f };
}

function lockedResponse(retryAfter) {
  const mins = Math.max(1, Math.ceil(retryAfter / 60));
  return json({
    ok: false, locked: true, limit: AUTH_MAX_FAIL, retryAfter,
    error: "口令输错次数过多，已锁定 " + mins + " 分钟",
  }, 429, { "Retry-After": String(retryAfter) });
}

/** 清掉已过期的失败计数（5% 概率触发，避免每次失败都去 list）。
 *  ★ 2026-12-10：原来"过期数据不主动清理"，分布式爆破会让 data/authfail-*.json 无限增长。 */
async function sweepAuthFail() {
  const s = store();
  const { blobs } = await s.list({ prefix: AUTH_KEY_PREFIX });
  const now = Date.now();
  for (const b of (blobs || [])) {
    const key = String((b && b.key) || "");
    if (!key) continue;
    const doc = await s.get(key, { type: "json", consistency: "strong" }).catch(() => null);
    const f = doc && Number(doc.f);
    if (Number.isFinite(f) && now - f > AUTH_WINDOW_MS) await s.delete(key);
  }
}

/** 口令错误：记一次失败；到第 5 次直接回 429，否则回 401 并带上剩余次数 */
async function rejectAuth(state) {
  const n = state.n + 1;
  const f = state.f || Date.now();
  try { await store().setJSON(state.key, { f, n }); } catch (e) { /* 记不上也不放行 */ }
  if (Math.random() < 0.05) { try { await sweepAuthFail(); } catch (e) { /* 清理失败不影响本次判定 */ } }
  if (n >= AUTH_MAX_FAIL) {
    const retryAfter = Math.max(1, Math.ceil((f + AUTH_WINDOW_MS - Date.now()) / 1000));
    return lockedResponse(retryAfter);
  }
  return json({
    ok: false, error: "unauthorized", limit: AUTH_MAX_FAIL,
    attemptsLeft: AUTH_MAX_FAIL - n,
  }, 401);
}

/** 口令正确：清零失败计数（本人打错几次再输对，不该继续背账） */
async function clearAuthFail(state) {
  if (!state.n) return;
  try { await store().delete(state.key); } catch (e) { /* 清不掉只会多留一次额度，不影响安全 */ }
}

async function handleGet(context) {
  const { request, env } = context;
  /* 🔴 没带口令 ≠ 猜口令：空串不可能撞对，不该消耗失败额度。
     否则任何扫描器 / 误点 / 预取凑够 5 次，就把这个出口 IP 锁 1 小时，
     而锁定期内连正确口令也不放行、本人无法自解。
     ★ 2026-12-11：这条挪到 authGate 之前 —— authGate 要读一次 Blob，
       放在后面等于让每个无口令请求（扫描器的洪泛）都白读一次存储。
       先做这个不花钱的判断，语义不变：带了口令的请求照样先判锁再验口令。 */
  if (!tokenOf(request, env)) return unauthorized();
  /* 🔴 先判锁再验口令（理由见 authGate 上方注释），顺序反了等于没限流 */
  const gate = await authGate(context);
  if (!gate.ok) return lockedResponse(gate.retryAfter);
  if (!(await authorized(request, env))) return rejectAuth(gate);
  await clearAuthFail(gate);
  const s = store();
  try {
    const url = new URL(request.url);

    /* ---- AI 解读：读某一天的（与病历完全分开存） ----
     * GET /api/data?ai_report=2026-12-08
     *   → { ok, day, text, model, savedAt, chars }
     * 没有就返回空 text，不是 404 —— 前端「还没生成」是常态，不是错误。
     * 🔴 与 KEY_HEALTH 完全隔离：AI 段写崩、格式烂，都只是这一份没了，病历毫发无损。 */
    const wantAi = url.searchParams.get("ai_report");
    if (wantAi) {
      const day = String(wantAi).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        return json({ ok: false, error: "ai_report 参数需要 YYYY-MM-DD" }, 400);
      }
      const doc = await s.get(AI_REPORT_PREFIX + day + ".json", { type: "json", consistency: "strong" });
      if (doc && doc.text) {
        return json({
          ok: true, day, text: String(doc.text), model: String(doc.model || ""),
          savedAt: doc.savedAt || "", chars: String(doc.text).length,
        });
      }
      return json({ ok: true, day, text: "", model: "", savedAt: "", chars: 0 });
    }

    /* ---- 新站健康档案：整份读取（/health.html 用） ----
     * GET /api/data?health=1 → { ok, savedAt, archive:{...}|null }
     * 与 labs 一样是「一份文档」，带 savedAt 供前端做乐观锁基线。 */
    if (url.searchParams.get("health")) {
      const doc = await s.get(KEY_HEALTH, { type: "json", consistency: "strong" });
      if (doc && doc.archive) {
        return json({ ok: true, savedAt: doc.savedAt || "", archive: doc.archive });
      }
      return json({ ok: true, savedAt: "", archive: null });
    }

  } catch (e) {
    return json({ ok: false, error: "读取云端数据失败：" + (e && e.message) }, 500);
  }
}

async function handlePost(context) {
  const { request, env } = context;
  /* 🔴 同上：没带口令不消耗失败额度，也不为它读存储（理由见 handleGet） */
  if (!tokenOf(request, env)) return unauthorized();
  /* 🔴 同上：POST 也必须先判锁，否则拿 POST 爆破就绕过了 GET 的限制 */
  const gate = await authGate(context);
  if (!gate.ok) return lockedResponse(gate.retryAfter);
  if (!(await authorized(request, env))) return rejectAuth(gate);
  await clearAuthFail(gate);
  /* ★ 2026-12-10：体积上限挪到解析之前。原来先 await request.json() 再查 4MB，
     超大请求体已经被整个读进内存了。先看 Content-Length，再按文本读并限长。 */
  const MAX_BODY = 8 * 1024 * 1024;            // 字节；档案本身上限 4M 字符（见 health_put）
  const cl = Number(request.headers.get("content-length") || 0);
  if (cl > MAX_BODY) return json({ ok: false, error: "请求体过大（上限 8MB）" }, 413);
  let body;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ ok: false, error: "请求体过大（上限 8MB）" }, 413);
    body = JSON.parse(raw);
  } catch (e) {
    return json({ ok: false, error: "请求体不是合法 JSON" }, 400);
  }
  const action = body && body.action;
  const s = store();

  try {
    /* ---- 新站健康档案：整份写入（health_put） ----
     * POST { action:'health_put', archive:{schema:2,...}, baseSavedAt }
     * 乐观锁：baseSavedAt 与云端当前 savedAt 不一致 → 409，前端先拉再存。
     *   首次写入（云端还没有文档）允许 baseSavedAt 为空。
     * 每次写入前把旧版存 data/health-v2-backup-<时间戳>.json（保留最近 12 份）。
 * 🔴 只写 KEY_HEALTH 这一个 key。
     * 🔴 返回体只含状态与条数，不回数据内容。 */
    if (action === "health_put") {
      const archive = body.archive;
      if (!archive || typeof archive !== "object") {
        return json({ ok: false, error: "health_put 需要 archive 对象" }, 400);
      }
      if (Number(archive.schema) !== 2) {
        return json({ ok: false, error: "只接受 schema v2 档案，当前：" + archive.schema }, 400);
      }
      if (!Array.isArray(archive.bp)) {
        return json({ ok: false, error: "archive.bp 必须是数组" }, 400);
      }
      /* 体积与条数上限：防病态写入把存储撑爆 */
      const size = JSON.stringify(archive).length;
      if (size > 4 * 1024 * 1024) return json({ ok: false, error: "档案体积超出上限（4MB）" }, 400);
      const nBp = archive.bp.length;
      const nSess = Array.isArray(archive.sessions) ? archive.sessions.length : 0;
      const nLabs = Array.isArray(archive.labs) ? archive.labs.length : 0;
      if (nBp > 20000 || nSess > 3000 || nLabs > 600) {
        return json({ ok: false, error: "记录数超出上限" }, 400);
      }
      return await serializePut(async () => {
        const cur = await s.get(KEY_HEALTH, { type: "json", consistency: "strong" });
        const curSavedAt = (cur && cur.savedAt) || "";
        const base = String(body.baseSavedAt || "");
        if (curSavedAt && base !== curSavedAt) {
          return json({
            ok: false, conflict: true, savedAt: curSavedAt,
            error: "云端档案已被其他设备更新，请先载入最新再保存",
          }, 409);
        }
        /* 留旧版快照（最多 12 份，滚动清理） */
        if (cur && cur.archive) {
          /* ★ 2026-12-12：stamp 带毫秒（slice 23）——原来精确到秒，同秒两写会覆盖同一份备份 */
          const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 23);
          await s.setJSON(HEALTH_BACKUP_PREFIX + stamp + ".json", cur);
          try {
            const { blobs } = await s.list({ prefix: HEALTH_BACKUP_PREFIX });
            const keys = (blobs || []).map((b) => String(b && b.key || "")).filter(Boolean).sort();
            while (keys.length > 12) { await s.delete(keys.shift()); }
          } catch (e) { /* 清理失败不影响写入 */ }
        }
        const savedAt = new Date().toISOString();
        await s.setJSON(KEY_HEALTH, { v: 2, savedAt, archive });
        /* ★ 2026-12-10：写完回读核对。savedAt 变成了比我写的更新的值，说明被别的实例抢写了 ——
           按 409 返回，客户端会"拉云端 → 合并 → 再推"，数据最终收敛。
           只认"更新"的值：存储若最终一致，回读可能还停在旧值，那不是冲突。 */
        const back = await s.get(KEY_HEALTH, { type: "json", consistency: "strong" });
        const backAt = (back && back.savedAt) || "";
        if (backAt && backAt !== savedAt && backAt > savedAt) {
          return json({
            ok: false, conflict: true, savedAt: backAt,
            error: "云端档案刚被其他设备更新，请先载入最新再保存",
          }, 409);
        }
        return json({ ok: true, savedAt, counts: { bp: nBp, sessions: nSess, labs: nLabs } });
      });
    }

    /* ---- AI 解读：写某一天的（可覆盖，同一天重生成） ----
     * POST { action:'ai_report_put', day:'2026-12-08', text:'…', model:'…', facts:{…} }
     * 🔴 不加乐观锁：只有本机定时任务在写，不存在两个设备同时改同一天的情况。
     *    加了反而会让「重新生成」被 409 拦住。
     * 🔴 数字校验在调用方（生成脚本）做，服务端只管格式与体积 ——
     *    服务端不该假装自己懂血压，它只负责存。 */
    if (action === "ai_report_put") {
      const day = String(body.day || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        return json({ ok: false, error: "day 需要 YYYY-MM-DD" }, 400);
      }
      const text = String(body.text == null ? "" : body.text).trim();
      if (!text) return json({ ok: false, error: "text 不能为空（空报告不存，免得盖掉好的那份）" }, 400);
      if (text.length > AI_REPORT_MAX) {
        return json({ ok: false, error: "text 超出上限（" + AI_REPORT_MAX + " 字），实际 " + text.length }, 400);
      }
      const model = String(body.model == null ? "" : body.model).slice(0, 60);
      let facts = null;
      if (body.facts && typeof body.facts === "object") {
        try {
          const s2 = JSON.stringify(body.facts);
          if (s2.length <= AI_FACTS_MAX) facts = body.facts;
        } catch (e) { facts = null; }
      }
      const savedAt = new Date().toISOString();
      await s.setJSON(AI_REPORT_PREFIX + day + ".json", { v: 1, day, text, model, facts, savedAt });
      return json({ ok: true, day, savedAt, chars: text.length, model });
    }

    return json({ ok: false, error: "未知 action：" + action }, 400);
  } catch (e) {
    return json({ ok: false, error: "写入云端失败：" + (e && e.message) }, 500);
  }
}

/* ---------- 入口 ----------
 * 包一层 CORS：默认不发任何 CORS 头；只有 ALLOWED_ORIGINS 里登记的 origin 才回显（见 withCors）。 */
export async function onRequestGet(context) {
  return withCors(context, await handleGet(context));
}
export async function onRequestPost(context) {
  return withCors(context, await handlePost(context));
}
