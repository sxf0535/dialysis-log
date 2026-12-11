/**
 * 每日备份.js —— 新站（健康档案）云端快照（给定时任务调用）
 * ---------------------------------------------------------------
 * 2026-12-04 新写，替换旧站那套（每日备份.js + 双向同步.js + bp-data.js）。
 *
 * 🔴 架构前提（与旧站不同，别照搬旧逻辑）：
 *    新站是「云端唯一真相」—— 手机/电脑都直接读写云端 data/health-v2.json，
 *    本地没有独立数据源。所以备份 = 把云端那份整份拉到本地存快照，
 *    **不做**旧站那种「云端 ∪ 本地 → 写回本地」的双向合并。
 *    也**绝不**改写 data/health.json（那是 P6 迁移的输入源，改了会破坏 migrate 脚本）。
 *
 * 做一件事：
 *   GET $HA_HOST/api/data?health=1（带口令）
 *   → 存 _backup/快照/health-<运行日>.json
 *   一天一份、只增不覆盖；每份约 50KB，不清理。
 *
 * 用法：node 每日备份.js
 * 退出码：
 *   0 = 成功，快照已存
 *   1 = 云端拿到了，但本地写入失败（磁盘 / 权限）—— 数据还在云端，重跑即可
 *   2 = 云端拉取失败（网络 / 域名 / 口令）—— 本次没有快照
 *   3 = 云端返回 ok 但 archive 为空 —— 云端没数据，属异常，必须人工看
 * ---------------------------------------------------------------
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
/* 开源版不设默认域名：数据发往哪里必须由使用者显式指定 */
const HOST = (process.env.HA_HOST || '').replace(/\/+$/, '');
if (!HOST) { console.log('🔴 缺 HA_HOST（例：HA_HOST=https://your-site.example.com）'); process.exit(2); }
const TOKEN_FILE = path.join(ROOT, '.bp-token');
const SNAP_DIR = path.join(ROOT, '_backup', '快照');
const OUT = path.join(ROOT, '_backup', '备份日志.md');

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
         p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

console.log('=== 健康档案每日备份 ' + today() + ' ===');

/* ---------- 0) 口令 ---------- */
let TOKEN = process.env.BP_TOKEN || '';
if (!TOKEN && fs.existsSync(TOKEN_FILE)) {
  TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim();
}
if (!TOKEN) {
  console.log('🔴 找不到口令（.bp-token 或环境变量 BP_TOKEN），无法拉云端。');
  process.exit(2);
}
/* ★ 2026-12-10：原「口令自检」已删。它比对的是云函数里早已不存在的兜底哈希常量：
   换过口令后只会永远打印「不一致」，既误导，又把一个能离线还原的哈希带进了公开仓库。
   口令只从环境变量 BP_TOKEN 或同目录的 .bp-token 读，不硬编码、不打印、不落日志。 */

/* ---------- 1) 拉云端 ---------- */
(async () => {
  let doc = null;
  let failReason = '';
  try {
    const r = await fetch(HOST + '/api/data?health=1', {
      headers: { 'X-BP-Token': TOKEN },
      signal: AbortSignal.timeout(30000),
    });
    if (r.status === 401) {
      failReason = '401 unauthorized —— 口令不对（.bp-token 与云端不一致）';
    } else if (r.status === 429) {
      /* 云端按 IP 限流：同一出口 1 小时内输错 AUTH_MAX_FAIL（当前 100）次会被锁。
         正常情况下备份用对的口令不会触发；触发说明有别的程序在拿这台机器的 IP 试口令。 */
      const j = await r.json().catch(() => null);
      failReason = '429 限流锁定 —— 该出口 IP 口令输错太多，约 ' +
        Math.ceil(((j && Number(j.retryAfter)) || 3600) / 60) + ' 分钟后解锁';
    } else if (r.status === 418) {
      failReason = '418 —— 域名没绑到 EdgeOne 项目，要去控制台重新绑定';
    } else if (!r.ok) {
      failReason = 'HTTP ' + r.status + ' ' + (r.statusText || '');
    } else {
      const j = await r.json();
      if (!j || j.ok !== true) {
        failReason = '云端返回 ok=false：' + (j && j.error ? j.error : '未知');
      } else {
        doc = j;
      }
    }
  } catch (e) {
    failReason = '请求异常：' + (e && e.message ? e.message : String(e)) + '（网络或域名解析问题）';
  }

  if (!doc) {
    console.log('[1/2] 云端拉取 ✕ ' + failReason);
    console.log('🔴 本次没有快照。数据仍在云端，但本地今天这一份没留。');
    process.exit(2);
  }

  if (!doc.archive) {
    console.log('[1/2] 云端拉取 ⚠️ 返回 ok=true 但 archive 为空');
    console.log('🔴 云端没有健康档案数据 —— 这不正常（旧站迁移过 44 条血压），必须人工检查。');
    process.exit(3);
  }

  const a = doc.archive;
  const n = (k) => (Array.isArray(a[k]) ? a[k].length : 0);
  console.log('[1/2] 云端拉取 ✅ savedAt=' + (doc.savedAt || '(空)') +
    '｜血压 ' + n('bp') + ' 条 / 服药事件 ' + n('events') + ' 条 / 化验 ' + n('labs') +
    ' 批 / 用药 ' + n('meds') + ' 条 / 处方 ' + n('prescriptions') + ' 条');

  /* ---------- 2) 存快照（原子写：先 tmp 再 rename，避免半截文件） ---------- */
  try {
    fs.mkdirSync(SNAP_DIR, { recursive: true });
    const dst = path.join(SNAP_DIR, 'health-' + today() + '.json');
    const payload = JSON.stringify({
      _backupAt: stamp(),
      _source: HOST + '/api/data?health=1',
      savedAt: doc.savedAt || '',
      archive: doc.archive,
    }, null, 2);
    const tmp = dst + '.tmp';
    fs.writeFileSync(tmp, payload, 'utf8');
    fs.renameSync(tmp, dst);

    const kb = (fs.statSync(dst).size / 1024).toFixed(1);
    const files = fs.readdirSync(SNAP_DIR).filter((f) => /^health-\d{4}-\d{2}-\d{2}\.json$/.test(f));
    const total = files.reduce((s, f) => s + fs.statSync(path.join(SNAP_DIR, f)).size, 0);
    const totalStr = total < 1024 * 1024
      ? (total / 1024).toFixed(0) + ' KB'
      : (total / 1024 / 1024).toFixed(1) + ' MB';
    console.log('[2/2] 本地快照 ✅ _backup/快照/health-' + today() + '.json（' + kb +
      ' KB，累计 ' + files.length + ' 份，共 ' + totalStr + '）');

    /* 追加一行到备份日志，便于人工翻历史（不含任何数值） */
    try {
      const line = '| ' + stamp() + ' | ' + (doc.savedAt || '(空)') + ' | 血压 ' + n('bp') +
        ' / 事件 ' + n('events') + ' / 化验 ' + n('labs') + ' / 用药 ' + n('meds') +
        ' / 处方 ' + n('prescriptions') + ' | ' + kb + ' KB |\n';
      if (!fs.existsSync(OUT)) {
        fs.writeFileSync(OUT, '# 健康档案 · 备份日志\n\n只记条数与体积，不记任何数值。\n\n| 备份时间 | 云端 savedAt | 条数 | 快照体积 |\n|---|---|---|---|\n', { encoding: 'utf8' });
      }
      fs.appendFileSync(OUT, line, { encoding: 'utf8' });
    } catch (e) {
      console.log('      （备份日志没写上，不影响快照：' + (e && e.message) + '）');
    }

    console.log('✅ 备份完成：云端档案已拉到本地，今日快照已留。');
    process.exit(0);
  } catch (e) {
    console.log('[2/2] 本地快照 ✕ 失败：' + (e && e.message));
    console.log('🟠 云端数据没丢，但本地这一份没存上 —— 检查磁盘空间与目录权限后重跑。');
    process.exit(1);
  }
})();
