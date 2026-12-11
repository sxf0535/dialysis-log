/**
 * api/health-backup.js —— 每日备份：读云端档案 → 打包 → 邮件发送
 * ---------------------------------------------------------------
 * 由 edgeone.json 的 schedules 定时触发（POST /api/health-backup）。
 * 不存 Blob，唯一落地就是邮件附件 —— 所以这封邮件必须能独立恢复全部数据。
 *
 * 🔴 备份范围的两个坑：
 *    1. data/health-v2.json 只有档案正文（bp/sessions/labs/meds…）
 *    2. AI 解读**不在**档案里，是独立的 data/ai-report-<日期>.json
 *       只发 1 会丢掉全部解读，恢复后站点上所有日报都是空的。
 *
 * 🔴 为什么手写 SMTP 不用 nodemailer：
 *    EdgeOne 部署时是否安装 package.json 依赖未经验证。手写只依赖 node:tls，
 *    已实测 465 端口连通、TLS 握手成功、能读到 QQ 的 220 banner。
 *
 * 环境变量（EdgeOne 控制台 → 项目设置 → 环境变量）：
 *    BP_SMTP_HOST  默认 smtp.qq.com
 *    BP_SMTP_PORT  默认 465
 *    BP_SMTP_USER  发件邮箱
 *    BP_SMTP_PASS  授权码（不是登录密码）
 *    BP_MAIL_TO    收件邮箱，多个用逗号分隔；不填则发给 BP_SMTP_USER 自己
 *    CRON_SECRET   必填，定时任务与手动触发都要带
 *
 * 手动测试：
 *    curl "https://<域名>/api/health-backup?cron_secret=<CRON_SECRET>"
 */
import { getStore } from "@edgeone/pages-blob";
import tls from "node:tls";

const STORE_NAME = "bp-records";
const KEY_HEALTH = "data/health-v2.json";
const AI_REPORT_PREFIX = "data/ai-report-";

/** 常量时间比较：逐字符比完整个串，长度不同也走完循环（=== 会在第一个不同处提前返回）。 */
function safeEq(a, b) {
  const x = String(a), y = String(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x.charCodeAt(i) | 0) ^ (y.charCodeAt(i) | 0);
  return diff === 0;
}

const store = () => getStore({ name: STORE_NAME, consistency: "strong" });

export async function onRequestGet(context) {
  return run(context);
}
export async function onRequestPost(context) {
  return run(context);
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

/* 北京时间日期（函数跑在 UTC，直接用 toISOString 会差一天） */
function bjDay() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

async function run(context) {
  const { request } = context;
  const E = Object.assign({}, (context.env || {}), (typeof process !== "undefined" ? process.env : {}));

  /* ── 1) 鉴权 ── */
  const url = new URL(request.url);
  const secret = E.CRON_SECRET || "";
  if (!secret) return json({ ok: false, error: "服务端没配 CRON_SECRET，拒绝执行" }, 500);

  let bodySecret = "";
  if (request.method === "POST") {
    try {
      const raw = await request.text();
      if (raw) bodySecret = String((JSON.parse(raw) || {}).cron_secret || "");
    } catch (e) { /* payload 不是 JSON 就算了 */ }
  }
  const given = url.searchParams.get("cron_secret") || request.headers.get("x-cron-secret") || bodySecret;
  if (!safeEq(given || "", secret)) return json({ ok: false, error: "cron_secret 不对" }, 401);

  /* ── 2) 读档案 ── */
  const s = store();
  let health;
  try {
    health = await s.get(KEY_HEALTH, { type: "json", consistency: "strong" });
  } catch (e) {
    return json({ ok: false, stage: "read-health", error: e.message }, 500);
  }
  if (!health || !health.archive) {
    return json({ ok: false, stage: "read-health", error: "云端没有档案（archive 为空）" }, 500);
  }

  /* ── 2.5) 开关：页面「我的 → 数据 → 邮件备份」关掉后，这里直接跳过 ──
   * 设计取舍：定时器仍每天触发（cron 是部署级配置，运行时改不了），
   * 但读到开关就不发信 —— 不用重新部署，也不会产生额外邮件。
   * 🔴 开关只表达「要不要发」，不携带任何凭证；凭证始终在环境变量里。 */
  const prefs = (health.archive && health.archive.prefs) || {};
  if (prefs.mailBackup === false) {
    return json({
      ok: true, skipped: true,
      reason: "用户在页面里关闭了邮件备份（prefs.mailBackup = false）",
      savedAt: health.savedAt || "",
    });
  }

  /* ── 3) 收 AI 解读（不在档案里，必须单独取） ── */
  const aiReports = {};
  try {
    const { blobs } = await s.list({ prefix: AI_REPORT_PREFIX });
    const aiKeys = (blobs || [])
      .map((b) => String((b && b.key) || ""))
      .filter((k) => k.endsWith(".json"))
      .sort();
    for (const key of aiKeys) {
      try {
        const doc = await s.get(key, { type: "json", consistency: "strong" });
        if (doc && doc.day) aiReports[doc.day] = doc;
      } catch (e) { /* 单个坏也不阻断整体备份 */ }
    }
  } catch (e) {
    /* list 失败不阻断：至少把档案发出去 */
  }

  /* ── 4) 打包 ── */
  const day = bjDay();
  const payload = {
    format: "health-archive-backup/v1",
    exportedAt: new Date().toISOString(),
    savedAt: health.savedAt || "",
    counts: {
      bp: (health.archive.bp || []).length,
      sessions: (health.archive.sessions || []).length,
      labs: (health.archive.labs || []).length,
      meds: (health.archive.meds || []).length,
      aiReports: Object.keys(aiReports).length,
    },
    archive: health.archive,
    aiReports,
  };
  const text = JSON.stringify(payload, null, 2);
  const bytes = Buffer.byteLength(text, "utf8");
  /* ★ 2026-12-10：附件体积上限。原来只算字节数、不设上限 —— 档案涨到邮箱拒收之前，
     每天都会发一封发不出去的信（base64 之后还要再大三分之一）。 */
  const maxBytes = Number(E.BP_MAIL_MAX_BYTES) || 20 * 1024 * 1024;
  if (bytes > maxBytes) {
    return json({
      ok: false, stage: "size",
      error: "备份体积 " + fmtKb(bytes) + " 超过上限 " + fmtKb(maxBytes) + "，未发送",
      counts: payload.counts,
    }, 413);
  }

  /* ── 5) 发邮件 ── */
  const user = E.BP_SMTP_USER || "";
  const pass = E.BP_SMTP_PASS || "";
  if (!user || !pass) {
    return json({ ok: false, stage: "smtp-config", error: "缺 BP_SMTP_USER 或 BP_SMTP_PASS" }, 500);
  }
  const to = String(E.BP_MAIL_TO || user).split(",").map((x) => x.trim()).filter(Boolean);
  const host = E.BP_SMTP_HOST || "smtp.qq.com";
  const port = Number(E.BP_SMTP_PORT || 465);

  const subject = "健康档案备份 " + day + " · " + fmtKb(bytes);
  const bodyText = [
    "健康档案每日备份",
    "",
    "日期：" + day,
    "导出时间：" + payload.exportedAt,
    "档案保存于：" + (payload.savedAt || "未知"),
    "",
    "记录条数：血压 " + payload.counts.bp + " · 透析 " + payload.counts.sessions +
      " · 化验 " + payload.counts.labs + " · 用药 " + payload.counts.meds,
    "AI 解读：" + payload.counts.aiReports + " 天",
    "",
    "附件是完整备份（档案 + 全部 AI 解读），可独立恢复。",
    "恢复方式：把附件解压/打开后，用站点设置里的「导入档案」载入 archive 字段。",
    "",
    "本邮件由云端定时任务自动发送。",
  ].join("\r\n");

  try {
    await smtpSend({
      host, port, user, pass, to,
      from: user,
      subject,
      bodyText,
      attachment: { filename: "health-" + day + ".json", content: text, mime: "application/json" },
    });
  } catch (e) {
    /* 不回显 detail（里面可能带收件地址）与收件人：备份邮件的响应不该把地址再广播一遍。
       ★ 2026-12-11：e.message 本身也可能带地址（SMTP 报错常含 RCPT 地址），先掩掉再回显 */
    return json({
      ok: false, stage: "smtp",
      error: String(e.message || e).replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<email>'),
      counts: payload.counts,
    }, 502);
  }

  return json({
    ok: true, day, bytes, counts: payload.counts,
    aiDays: Object.keys(aiReports).length,
  });
}

function fmtKb(n) {
  return (n / 1024).toFixed(0) + " KB";
}

/* ─────────────────────────── SMTP（零依赖） ───────────────────────────
   协议：220 就绪 → EHLO → AUTH LOGIN → MAIL FROM → RCPT TO → DATA → "." → QUIT
   QQ 邮箱要点：
     - 必须先 AUTH，未认证不许 MAIL FROM
     - From 必须等于认证账号，不能伪造
     - 465 是隐式 TLS，连上就是加密的，不需要 STARTTLS
   ──────────────────────────────────────────────────────────────────── */
function smtpSend(o) {
  return new Promise((resolve, reject) => {
    const sock = tls.connect({
      host: o.host, port: o.port, servername: o.host,
      rejectUnauthorized: true,
    });
    const t0 = Date.now();
    let buf = "";
    let waiter = null;
    let finished = false;

    const fail = (msg, detail) => {
      if (finished) return;
      finished = true;
      try { sock.destroy(); } catch (e) {}
      const err = new Error(msg);
      err.detail = detail || "";
      reject(err);
    };
    const done = (v) => {
      if (finished) return;
      finished = true;
      try { sock.destroy(); } catch (e) {}
      resolve(v);
    };

    /* 读一行（按 \r\n 切） */
    const nextLine = () => new Promise((res) => { waiter = res; pump(); });
    function pump() {
      if (!waiter) return;
      const i = buf.indexOf("\r\n");
      if (i < 0) return;
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const w = waiter;
      waiter = null;
      w(line);
    }

    /* 读完整响应：250-xxx 是续行，250 xxx（第4位空格）是结束 */
    async function resp() {
      const lines = [];
      for (;;) {
        const line = await nextLine();
        lines.push(line);
        if (line.length >= 4 && line[3] === " ") break;
        if (line.length < 4) break;
      }
      return { code: lines[0] ? lines[0].slice(0, 3) : "", lines };
    }

    const send = (s) => sock.write(s);

    sock.setTimeout(20000);
    sock.on("timeout", () => fail("SMTP 超时 20s"));
    sock.on("error", (e) => fail("SMTP 连接错误：" + (e.code || e.message)));
    sock.on("close", () => { if (!finished) fail("SMTP 连接被对端关闭"); });
    sock.on("data", (d) => { buf += d.toString("binary"); pump(); });

    (async () => {
      let r = await resp();                                    // 220
      if (!r.code.startsWith("2")) return fail("开场不是 220", r.lines.join(" | "));

      send("EHLO health-backup\r\n");
      r = await resp();                                        // 250
      if (!r.code.startsWith("2")) return fail("EHLO 被拒", r.lines.join(" | "));

      send("AUTH LOGIN\r\n");
      r = await resp();                                        // 334
      if (r.code !== "334") return fail("AUTH LOGIN 未返回 334", r.lines.join(" | "));

      send(Buffer.from(o.user, "utf8").toString("base64") + "\r\n");
      r = await resp();                                        // 334
      if (r.code !== "334") return fail("用户名未被接受", r.lines.join(" | "));

      send(Buffer.from(o.pass, "utf8").toString("base64") + "\r\n");
      r = await resp();                                        // 235
      if (!r.code.startsWith("2")) return fail("认证失败（授权码错或被风控）", r.lines.join(" | "));

      send("MAIL FROM:<" + o.from + ">\r\n");
      r = await resp();
      if (!r.code.startsWith("2")) return fail("MAIL FROM 被拒", r.lines.join(" | "));

      for (const addr of o.to) {
        send("RCPT TO:<" + addr + ">\r\n");
        r = await resp();
        if (!r.code.startsWith("2")) return fail("RCPT TO 被拒（收件地址见服务端配置，不回显）", r.lines.join(" | "));
      }

      send("DATA\r\n");
      r = await resp();                                        // 354
      if (r.code !== "354") return fail("DATA 未返回 354", r.lines.join(" | "));

      const msg = buildMime(o);
      /* dot-stuffing：行首的 . 要变成 .. */
      send(msg.replace(/\r\n\./g, "\r\n..") + "\r\n.\r\n");
      r = await resp();                                        // 250
      if (!r.code.startsWith("2")) return fail("邮件未被接收", r.lines.join(" | "));

      send("QUIT\r\n");
      done({ code: r.code, ms: Date.now() - t0 });
    })().catch((e) => fail("SMTP 流程异常：" + e.message));
  });
}

/* 组装 MIME：text/plain + 一个 json 附件 */
function buildMime(o) {
  const B = "----health_backup_" + Date.now().toString(36);
  const b64 = (s) => Buffer.from(s, "utf8").toString("base64");
  const wrap76 = (s) => (s.match(/.{1,76}/g) || []).join("\r\n");

  const encSubject = "=?UTF-8?B?" + b64(o.subject) + "?=";
  const encFrom = "=?UTF-8?B?" + b64("健康档案备份") + "?= <" + o.from + ">";

  const lines = [
    "From: " + encFrom,
    "To: " + o.to.join(", "),
    "Subject: " + encSubject,
    "Date: " + new Date().toUTCString(),
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="' + B + '"',
    "",
    "This is a multi-part message in MIME format.",
    "",
    "--" + B,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrap76(b64(o.bodyText)),
    "",
    "--" + B,
    'Content-Type: ' + o.attachment.mime + '; name="' + o.attachment.filename + '"',
    "Content-Transfer-Encoding: base64",
    'Content-Disposition: attachment; filename="' + o.attachment.filename + '"',
    "",
    wrap76(b64(o.attachment.content)),
    "",
    "--" + B + "--",
    "",
  ];
  return lines.join("\r\n");
}
