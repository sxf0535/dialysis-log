/* ============================================================
   验收：本机模式（local）真的不发任何网络请求

   为什么要有这个脚本：
   「短路」这种东西最容易写成半吊子 —— 界面看着是本机版，后台还在偷偷
   fetch 一个不存在的 /api/data，每次打开白等一次超时。肉眼看不出来，
   只有数调用次数才能证明。

   做法：直接 import app/js/store.js，用最小 DOM 桩跑真实代码路径。
   （仓库根没有 package.json，Node 会把 .js 当 CommonJS，所以先复制到
     一个带 {"type":"module"} 的临时目录再导入。）

   跑：node build/verify_local_mode.mjs
   ============================================================ */
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(ROOT, 'build', '.tmp_verify');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
}

/* ── 准备临时 ESM 副本 ── */
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
cpSync(path.join(ROOT, 'app', 'js'), path.join(TMP, 'app', 'js'), { recursive: true });
writeFileSync(path.join(TMP, 'package.json'), '{"type":"module"}');

/* ── 最小 DOM 桩（store 只用到这些） ── */
const mem = new Map();
globalThis.localStorage = {
  getItem: k => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { mem.set(k, String(v)); },
  removeItem: k => { mem.delete(k); },
};
globalThis.document = { cookie: '' };
globalThis.location = { protocol: 'https:', href: 'https://example.test/', origin: 'https://example.test' };
/* Node 22 自带 navigator（只读 getter），只能重定义 */
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, writable: true, configurable: true });
globalThis.window = globalThis;

/* fetch 计数器：记录每一次调用 */
let fetchCalls = [];
let fetchMode = 'html';          // 'html' = 纯静态托管；'json' = 后面有云函数
globalThis.fetch = async (url) => {
  fetchCalls.push(String(url));
  const ct = fetchMode === 'json' ? 'application/json' : 'text/html; charset=utf-8';
  return new Response(fetchMode === 'json' ? '{"ok":true,"savedAt":"","archive":null}' : '<!doctype html>',
    { status: 200, headers: { 'content-type': ct } });
};

const { store } = await import(pathToFileURL(path.join(TMP, 'app', 'js', 'store.js')).href);
/* kind 是导入/导出的身份标识，写死字符串最容易和 schema 漂移 —— 直接取真值比 */
const { KIND } = await import(pathToFileURL(path.join(TMP, 'app', 'js', 'schema.js')).href);

/* ══════════════════ 1. 本机模式：所有云端方法短路 ══════════════════ */
console.log('\n[1] 没有口令 = 本机模式');
store.init();
ok('isLocal() 为真', store.cloud.isLocal() === true);
ok('cloudStatus().local 为真', store.cloudStatus().local === true);
ok('cloudStatus().enabled 为假', store.cloudStatus().enabled === false);

fetchCalls = [];
const rPull = await store.cloud.pull();
ok('pull() 返回 local:true', rPull.ok === false && rPull.local === true, JSON.stringify(rPull));
const rPush = await store.cloud.push(store.get(), '');
ok('push() 返回 local:true', rPush.ok === false && rPush.local === true, JSON.stringify(rPush));
const rAi = await store.cloud.getAiReport('2026-12-09');
ok('getAiReport() 返回 local:true', rAi.ok === false && rAi.local === true, JSON.stringify(rAi));
ok('pushBeacon() 返回 false', store.cloud.pushBeacon(store.get(), '') === false);
ok('★ 以上四次调用，fetch 一次都没发', fetchCalls.length === 0, '实际发了 ' + fetchCalls.length + ' 次：' + fetchCalls.join(', '));

/* 写入路径：不能因为短路把本地持久化也弄丢 */
const before = store.counts().bp;
const rec = store.addBp({ sys: 132, dia: 88, at: '2026-12-09T08:00:00+08:00', ctx: 'morning' });
await new Promise(r => setTimeout(r, 50));       // 等可能的防抖推送窗口过去
ok('addBp() 写进了档案', store.counts().bp === before + 1);
ok('本地 localStorage 有落盘', !!mem.get('healthArchive.v2'));
ok('★ 写入后仍然 0 次网络请求', fetchCalls.length === 0, '实际 ' + fetchCalls.length + ' 次');
ok('记录确实带 id / updatedAt', !!rec.id && !!rec.updatedAt);
ok('读回来能拿到', store.get().bp.some(x => x.id === rec.id));

/* ══════════════════ 2. 配了口令 = 回到云端模式 ══════════════════ */
console.log('\n[2] 有口令 = 云端模式（短路不能把云端一起堵死）');
mem.set('healthArchive.token', 'test-token-123');
ok('isLocal() 变假', store.cloud.isLocal() === false);
ok('cloudStatus().enabled 变真', store.cloudStatus().enabled === true);

fetchMode = 'json';
fetchCalls = [];
const rPull2 = await store.cloud.pull();
ok('pull() 真的发了请求', fetchCalls.length === 1, '实际 ' + fetchCalls.length + ' 次');
ok('pull() 走通了', rPull2.ok === true, JSON.stringify(rPull2));
ok('URL 带 health=1', fetchCalls[0].indexOf('health=1') >= 0, fetchCalls[0]);
/* ★ 这条是补的漏测：默认地址曾经写成空串，fetch 会把它解析成"当前页面地址"，
   于是请求打到 index.html 上，看着像在工作、其实永远拿不到档案。 */
ok('★ URL 指向 /api/data（不是页面自身）', fetchCalls[0].indexOf('/api/data?') === 0, fetchCalls[0]);

fetchMode = 'html';
mem.delete('healthArchive.token');

/* ══════════════════ 3. probe()：探测后端是否存在 ══════════════════ */
console.log('\n[3] probe() 判定');
fetchMode = 'json';
ok('后端回 JSON → 认为有后端', (await store.cloud.probe()) === true);
fetchMode = 'html';
ok('静态站点回 HTML → 认为没后端', (await store.cloud.probe()) === false);

const realFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error('ECONNREFUSED'); };
ok('网络直接失败 → 也不许抛，按没后端处理', (await store.cloud.probe()) === false);
globalThis.fetch = realFetch;

/* ══════════════════ 4. 刷新一次还在（模拟重新打开页面） ══════════════════ */
console.log('\n[4] 重新打开页面');
mem.delete('healthArchive.token');
fetchCalls = [];
/* 用不同的 query 让 Node 重新实例化模块 —— 等价于浏览器刷新后重新执行一遍 */
const { store: store2 } = await import(
  pathToFileURL(path.join(TMP, 'app', 'js', 'store.js')).href + '?reload=1');
store2.init();
ok('刷新后条数一致', store2.counts().bp === store.counts().bp,
  store2.counts().bp + ' vs ' + store.counts().bp);
ok('刷新后那条记录还在', store2.get().bp.some(x => x.id === rec.id));
ok('刷新后仍是本机模式', store2.cloudStatus().local === true);
ok('刷新过程 0 次网络请求', fetchCalls.length === 0, '实际 ' + fetchCalls.length + ' 次');

/* 清空后重开：必须是空档案，不能白屏或报错 */
store2.reset();
const { store: store3 } = await import(
  pathToFileURL(path.join(TMP, 'app', 'js', 'store.js')).href + '?reload=2');
const s3 = store3.init();
ok('清空后重开是空档案，不抛错', !!s3 && store3.counts().bp === 0);
ok('清空后 kind 仍然正确', s3.kind === KIND, s3.kind + ' vs ' + KIND);

/* ── 收尾 ── */
rmSync(TMP, { recursive: true, force: true });
console.log('\n' + (fail === 0 ? '全部通过' : '失败 ' + fail + ' 项') + '：' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail === 0 ? 0 : 1);
