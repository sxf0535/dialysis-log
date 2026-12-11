/* ============================================================
   云函数 data.js 验收：CORS / 鉴权 / health_put 的乐观锁、串行化与回读核对
   跑法：node build/verify_cloud_data.mjs      （不联网；Blob 用内存替身）

   ★ 这是仓库里第一支后端测试。原来的 17 支只覆盖前端纯函数，
     云函数的 CORS、鉴权、乐观锁没有任何回归保护。
   ============================================================ */
import { register } from 'node:module';
import { createHash } from 'node:crypto';
register('./_stub_loader.mjs', import.meta.url);

const blob = await import('./_stub_edgeone_blob.mjs');
const { onRequestGet, onRequestPost } = await import('../self-host/cloud-functions/api/data.js');

let pass = 0, fail = 0;
const ck = (n, ok, x) => {
  ok ? pass++ : fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + JSON.stringify(x) + ']' : ''));
};

const TOKEN = 'test-token-0123456789abcdef';
const TOKEN_SHA = createHash('sha256').update(TOKEN).digest('hex');
const STORE = 'bp-records';
const KEY_HEALTH = 'data/health-v2.json';
const BACKUP_PREFIX = 'data/health-v2-backup-';

const mkArchive = (n = 1) => ({
  schema: 2, kind: 'dialysis-health-archive', sessions: [], labs: [],
  bp: Array.from({ length: n }, (_, i) => ({ id: 'bp' + i, at: '2026-12-01T10:00:00.000Z', sys: 120, dia: 80 }))
});
const hdr = (token, origin) => Object.assign(
  {},
  token ? { 'X-BP-Token': token } : {},
  origin ? { Origin: origin } : {}
);
const post = (body, opt = {}) => new Request('https://x.test/api/data', {
  method: 'POST',
  headers: Object.assign({ 'Content-Type': 'text/plain;charset=utf-8' }, hdr(opt.token === undefined ? TOKEN : opt.token, opt.origin)),
  body: JSON.stringify(body)
});
const get = (opt = {}) => new Request('https://x.test/api/data?health=1', {
  headers: hdr(opt.token === undefined ? TOKEN : opt.token, opt.origin)
});
const ctx = (request, env = {}) => ({ request, env: Object.assign({ BP_TOKEN_SHA256: TOKEN_SHA }, env), clientIp: '1.2.3.4' });
const put = (archive, baseSavedAt, opt) => onRequestPost(ctx(post({ action: 'health_put', archive, baseSavedAt }, opt)));
const savedAtNow = async () => (await (await onRequestGet(ctx(get()))).json()).savedAt;

console.log('\n=== A. CORS：默认不发头，命中 ALLOWED_ORIGINS 才回显 ===');
blob.__reset();
{
  const r1 = await onRequestGet(ctx(get({ origin: 'https://evil.example' })));
  ck('A1 未配置的 origin 拿不到 CORS 头', r1.headers.get('access-control-allow-origin') === null,
    r1.headers.get('access-control-allow-origin'));
  const r2 = await onRequestGet(ctx(get({ origin: 'https://evil.example' }), { ALLOWED_ORIGINS: 'https://my.example' }));
  ck('A2 origin 不在白名单仍不发', r2.headers.get('access-control-allow-origin') === null);
  const r3 = await onRequestGet(ctx(get({ origin: 'https://my.example' }), { ALLOWED_ORIGINS: 'https://other.example, https://my.example' }));
  ck('A3 白名单里的 origin 被回显', r3.headers.get('access-control-allow-origin') === 'https://my.example',
    r3.headers.get('access-control-allow-origin'));
  ck('A4 回显时带 Vary: Origin', (r3.headers.get('vary') || '').includes('Origin'), r3.headers.get('vary'));
  const r4 = await onRequestGet(ctx(get()));
  ck('A5 同域（无 Origin）正常 200', r4.status === 200, r4.status);
  const r5 = await onRequestPost(ctx(post({ action: 'health_put', archive: mkArchive(1), baseSavedAt: '' }, { origin: 'https://my.example' }),
    { ALLOWED_ORIGINS: 'https://my.example' }));
  ck('A6 POST 同样按白名单回显', r5.headers.get('access-control-allow-origin') === 'https://my.example' && r5.status === 200, r5.status);
}

console.log('\n=== B. 鉴权 ===');
blob.__reset();
{
  ck('B1 没带口令 → 401', (await onRequestGet(ctx(get({ token: '' })))).status === 401);
  ck('B2 错口令 → 401', (await onRequestGet(ctx(get({ token: 'wrong' })))).status === 401);
  ck('B3 对口令 → 200', (await onRequestGet(ctx(get()))).status === 200);
  ck('B4 没配 BP_TOKEN_SHA256 → 一律 401（fail-closed）',
    (await onRequestGet({ request: get(), env: {}, clientIp: '1.2.3.4' })).status === 401);
  const qUrl = 'https://x.test/api/data?health=1&token=' + encodeURIComponent(TOKEN);
  ck('B5 查询参数 ?token= 默认被拒（会进浏览器历史与访问日志）', (await onRequestGet(ctx(new Request(qUrl)))).status === 401);
  ck('B6 ALLOW_QUERY_TOKEN=1 时才接受（跨域部署显式打开）',
    (await onRequestGet(ctx(new Request(qUrl), { ALLOW_QUERY_TOKEN: '1' }))).status === 200);
  ck('B7 写接口也要口令', (await onRequestPost(ctx(post({ action: 'health_put', archive: mkArchive(1), baseSavedAt: '' }, { token: 'wrong' })))).status === 401);
}

console.log('\n=== C. health_put：乐观锁、串行化、回读核对、滚动快照 ===');
blob.__reset();
{
  const r1 = await put(mkArchive(1), '');
  const j1 = await r1.json();
  ck('C1 首次写入（基线为空）成功', r1.status === 200 && j1.ok === true && j1.counts.bp === 1, j1);

  const r2 = await put(mkArchive(2), '');
  ck('C2 拿着过期基线再写 → 409', r2.status === 409, r2.status);

  const r3 = await put(mkArchive(2), j1.savedAt);
  const j3 = await r3.json();
  ck('C3 换新基线写入成功', r3.status === 200 && j3.counts.bp === 2, j3);

  /* 两个请求拿同一个基线并发进来：串行化之后只能一个成功。
     没有串行化时两边都会通过比对，后写的把先写的覆盖掉、两边都回 200。
     ★ 先等 10ms：savedAt 只到毫秒，两次写入落在同一毫秒时基线检查分不出先后（现实中两台设备
       同毫秒推送的概率可以忽略，但测试里连写会撞上）。 */
  await new Promise(r => setTimeout(r, 10));
  const [a, b] = await Promise.all([put(mkArchive(3), j3.savedAt), put(mkArchive(4), j3.savedAt)]);
  const codes = [a.status, b.status].sort((x, y) => x - y);
  ck('C4 同基线并发：一成一冲突', codes[0] === 200 && codes[1] === 409, codes);

  /* 写完回读：模拟另一个实例在我们写完之后立刻抢写（savedAt 更新）。
     没有回读核对时这次写入会回 200，而云端其实已经是别人的版本。 */
  let armed = false;
  blob.__afterSet(async (key, value) => {
    if (!armed || key !== KEY_HEALTH) return;
    armed = false;
    const theirs = JSON.parse(JSON.stringify(value));
    theirs.savedAt = new Date(Date.parse(theirs.savedAt) + 1000).toISOString();
    theirs.archive = mkArchive(9);
    blob.__setRaw(STORE, key, theirs);
  });
  const base5 = await savedAtNow();
  armed = true;
  const r5 = await put(mkArchive(5), base5);
  const j5 = await r5.json();
  ck('C5 被别的实例抢写 → 回读发现并按 409 返回', r5.status === 409 && j5.conflict === true, j5);
  blob.__afterSet(null);

  /* 回读到的是更旧的值（存储最终一致）不算冲突 */
  let stale = false;
  blob.__afterSet(async (key, value) => {
    if (!stale || key !== KEY_HEALTH) return;
    stale = false;
    const older = JSON.parse(JSON.stringify(value));
    older.savedAt = new Date(Date.parse(older.savedAt) - 60000).toISOString();
    blob.__setRaw(STORE, key, older);
  });
  const base6 = await savedAtNow();
  stale = true;
  const r6 = await put(mkArchive(6), base6);
  ck('C6 回读到更旧的值不算冲突（避免最终一致存储下反复 409）', r6.status === 200, r6.status);
  blob.__afterSet(null);

  /* 滚动快照：每次写入前留旧版，最多 12 份。
     时间戳只精确到秒，短时间内连写会落到同一个 key 上 —— 所以先塞 20 份旧的，再写一次看清理。 */
  for (let i = 0; i < 20; i++) {
    blob.__setRaw(STORE, BACKUP_PREFIX + '2026-01-01T00-00-' + String(i).padStart(2, '0') + '.json', { v: 2, savedAt: '', archive: {} });
  }
  const r7 = await put(mkArchive(1), await savedAtNow());
  const snaps = blob.__keys(STORE, BACKUP_PREFIX);
  ck('C7 写入前留了一份旧版快照', r7.status === 200 && snaps.some(k => k.startsWith(BACKUP_PREFIX + '2026-12')), snaps.length);
  ck('C8 滚动快照只留最近 12 份', snaps.length === 12, snaps.length);

  const bad = await put({ schema: 1, bp: [] }, await savedAtNow());
  ck('C9 schema 不是 2 → 400', bad.status === 400, bad.status);
  const bad2 = await put({ schema: 2, bp: {} }, await savedAtNow());
  ck('C10 bp 不是数组 → 400', bad2.status === 400, bad2.status);

  /* 体积上限在解析之前：超限直接 413，不把整个请求体读进内存 */
  const big = await onRequestPost(ctx(new Request('https://x.test/api/data', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8', 'X-BP-Token': TOKEN },
    body: 'x'.repeat(9 * 1024 * 1024)
  })));
  ck('C11 请求体超过 8MB → 413（解析之前就拒）', big.status === 413, big.status);
}

console.log('\n=== D. 失败计数过期清理 ===');
blob.__reset();
{
  const keyOf = ip => 'data/authfail-' + createHash('sha256').update(ip).digest('hex').slice(0, 24) + '.json';
  blob.__setRaw(STORE, keyOf('9.9.9.9'), { f: Date.now() - 3 * 3600 * 1000, n: 7 });   // 3 小时前：已过窗口
  blob.__setRaw(STORE, keyOf('8.8.8.8'), { f: Date.now() - 5 * 60 * 1000, n: 2 });    // 5 分钟前：窗口内
  const rnd = Math.random;
  Math.random = () => 0;                       // 强制触发清理（平时 5% 概率）
  let r;
  try { r = await onRequestGet(ctx(get({ token: 'wrong' }))); } finally { Math.random = rnd; }
  ck('D1 错口令仍回 401', r.status === 401, r.status);
  const keys = blob.__keys(STORE, 'data/authfail-');
  ck('D2 过期的失败计数被清掉', !keys.includes(keyOf('9.9.9.9')), keys.length);
  ck('D3 窗口内的失败计数保留', keys.includes(keyOf('8.8.8.8')));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
