/* 本地 UI 验收脚本共用：拿到单文件产物的 file:// 地址，并防止跑到过期的产物。
   ★ 产物是仓库根的 index.html（build_single.py 输出）。改完 app/ 必须先跑
     python build/build_single.py，否则测的是旧代码 —— 这里做新鲜度检查，过期拒绝运行。
   ★ file:// 打开不需要口令门（main.js boot 对 file: 直接 startApp），
     也不用起本地服务；与 smoke.mjs 的 http 方式互补。
   ★ 时区：所有 UI 脚本都把浏览器钉在 Asia/Shanghai，但断言里有一部分是在 Node 侧
     读时间（new Date(e.at).getHours()、todayStr() 之类的本地日）。CI runner 是 UTC，
     两边会差 8 小时 —— 2026-12-11 首次推送时 verify_daily_meds.js 的 B12 就是这么挂的。
     这里把 Node 的时区对齐到页面时区，一处覆盖全部脚本；必须在任何 Date 之前执行，
     所以放在本文件最前面（各脚本都在顶部 require 本文件）。 */
'use strict';
process.env.TZ = 'Asia/Shanghai';
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'index.html');

function newestMtime(dir) {
  let t = 0;
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return 0; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) t = Math.max(t, newestMtime(p));
    else { try { t = Math.max(t, fs.statSync(p).mtimeMs); } catch (err) { /* 忽略 */ } }
  }
  return t;
}

function appUrl() {
  if (!fs.existsSync(DIST)) {
    throw new Error('缺少单文件产物 index.html —— 先跑 python build/build_single.py');
  }
  const distT = fs.statSync(DIST).mtimeMs;
  const srcT = Math.max(newestMtime(path.join(ROOT, 'app', 'js')), newestMtime(path.join(ROOT, 'app', 'css')));
  if (srcT > distT) {
    throw new Error('index.html 比 app/ 源码旧 —— 先跑 python build/build_single.py 再验收');
  }
  return pathToFileURL(DIST).href;
}

module.exports = { appUrl, DIST, ROOT };