/* ============================================================
   AI 相关隐私与凭据验收（2026-12-10）
   跑法：node build/verify_ai_privacy.mjs      （不联网）

   覆盖本轮改掉的三件事：
     A. AI Key 不再明文落盘（aiCrypto + aiConfig：加密 / 解锁 / 锁定 / 旧版明文兼容）
     B. AI 记忆与口令表不再随档案上云、不进导出（aiLocal + 迁移）
     C. 「清空本机」连凭据一起清（wipeDevice），而「清除示例数据」用的 reset() 不清
   ============================================================ */
const LS = new Map();
const SS = new Map();
const mkStorage = m => ({
  getItem: k => (m.has(k) ? m.get(k) : null),
  setItem: (k, v) => { m.set(k, String(v)); },
  removeItem: k => { m.delete(k); }
});
globalThis.localStorage = mkStorage(LS);
globalThis.sessionStorage = mkStorage(SS);
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });

let pass = 0, fail = 0;
const ck = (n, ok, x) => {
  ok ? pass++ : fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  [' + JSON.stringify(x) + ']' : ''));
};
const wait = ms => new Promise(r => setTimeout(r, ms));

const { aiSeal, aiOpen, aiCryptoAvailable } = await import('../app/js/aiCrypto.js');
const { emptyArchive, normalize } = await import('../app/js/schema.js');
/** 新的模块实例 = 模拟"重新打开页面"：内存里的东西（解封的 Key）都没了 */
const fresh = async tag => {
  const m = await import('../app/js/store.js?' + tag);
  m.store.init();
  return m;
};
const postOk = () => ({ ok: true, status: 200, json: async () => ({ ok: true, savedAt: new Date().toISOString() }) });
const getOk = (savedAt, archive) => ({ ok: true, status: 200, json: async () => ({ ok: true, savedAt, archive }) });

console.log('\n=== A. Key 不再明文落盘 ===');
{
  const box = await aiSeal('sk-secret-123', 'pw-1');
  ck('A1 加密后能用对口令解回来', (await aiOpen(box, 'pw-1')) === 'sk-secret-123');
  let threw = false;
  try { await aiOpen(box, 'pw-2'); } catch (e) { threw = true; }
  ck('A2 口令错解不开', threw);
  ck('A3 密文里没有明文 Key', !JSON.stringify(box).includes('sk-secret-123'));
  const box2 = await aiSeal('sk-secret-123', 'pw-1');
  ck('A4 每次封装的 salt / iv 都不同', box.salt !== box2.salt && box.iv !== box2.iv);
  let tampered = false;
  try { await aiOpen(Object.assign({}, box, { ct: box.ct.slice(0, -4) + 'AAAA' }), 'pw-1'); } catch (e) { tampered = true; }
  ck('A5 密文被改动解不开', tampered);
  ck('A6 本环境支持 Web Crypto', aiCryptoAvailable() === true);
}
{
  LS.clear(); SS.clear();
  const { aiConfig } = await fresh('a1');
  ck('A7 没配过时 mode=none', aiConfig.mode() === 'none' && aiConfig.ready() === false);
  const r = await aiConfig.save({ base: 'https://api.example.com', key: 'sk-abc', model: 'm1', passphrase: 'pw' });
  const raw = LS.get('healthArchive.ai');
  ck('A8 填口令保存 → sealed', r.ok && r.mode === 'sealed', r);
  ck('A9 落盘内容里没有明文 Key', !raw.includes('sk-abc') && !JSON.parse(raw).key, raw.slice(0, 60));
  ck('A10 本次会话里 Key 可用', aiConfig.ready() && aiConfig.get().key === 'sk-abc');
  aiConfig.lock();
  ck('A11 锁定后拿不到 Key', aiConfig.locked() && aiConfig.ready() === false && aiConfig.get().key === '');
  ck('A12 口令错解锁失败', (await aiConfig.unlock('nope')).ok === false);
  ck('A13 口令对解锁成功', (await aiConfig.unlock('pw')).ok === true && aiConfig.get().key === 'sk-abc');
}
{
  const { aiConfig } = await fresh('a2');          // 重新打开页面
  ck('A14 重新打开后处于锁定状态', aiConfig.locked() && aiConfig.ready() === false);
  ck('A15 重新打开后落盘内容仍无明文', !LS.get('healthArchive.ai').includes('sk-abc'));
  await aiConfig.unlock('pw');
  ck('A16 输入口令后恢复可用', aiConfig.ready() && aiConfig.get().key === 'sk-abc');
  const r = await aiConfig.save({ base: 'https://api.example.com', key: '', model: 'm2', passphrase: '' });
  ck('A17 不重填 Key 只改模型：仍是 sealed 且已解锁', r.ok && r.mode === 'sealed' && aiConfig.ready() && aiConfig.get().model === 'm2', r);
}
{
  LS.set('healthArchive.ai', JSON.stringify({ base: 'https://old.example', key: 'sk-legacy', model: 'old' }));
  const { aiConfig } = await fresh('a3');
  ck('A18 旧版明文 Key 仍能用（兼容）', aiConfig.mode() === 'plain' && aiConfig.ready() && aiConfig.get().key === 'sk-legacy');
  const r = await aiConfig.save({ base: 'https://old.example', key: 'sk-legacy', model: 'old', passphrase: 'pw2' });
  ck('A19 重新保存后变成密文', r.ok && r.mode === 'sealed' && !LS.get('healthArchive.ai').includes('sk-legacy'), r);
}
{
  LS.clear();
  const { aiConfig } = await fresh('a4');
  const r = await aiConfig.save({ base: 'https://api.example.com', key: 'sk-mem', model: 'm', passphrase: '' });
  ck('A20 不填口令保存 → meta（Key 不落盘）', r.ok && r.mode === 'meta' && !LS.get('healthArchive.ai').includes('sk-mem'), r);
  ck('A21 本次会话仍可用', aiConfig.ready() && aiConfig.get().key === 'sk-mem');
  const again = await fresh('a5');
  ck('A22 重新打开后 Key 不在（要重填）', again.aiConfig.ready() === false && again.aiConfig.get().key === '');
  ck('A23 没填 Key 时保存被拒', (await again.aiConfig.save({ base: 'https://api.example.com', key: '', model: 'm', passphrase: '' })).ok === false);
}

console.log('\n=== B. 记忆与口令表不再随档案走 ===');
{
  LS.clear(); SS.clear();
  const a = normalize(JSON.parse(JSON.stringify(emptyArchive())));
  a.prefs.aiMem = [{ text: '医生说可以自己加量', pin: true }];
  a.prefs.aiMacro = [{ key: 'aa', text: '刚吃了氨氯地平100mg1粒' }];
  a.bp = [{ id: 'b1', at: '2026-12-01T10:00:00.000Z', sys: 120, dia: 80 }];
  LS.set('healthArchive.v2', JSON.stringify(a));
  const { store, aiLocal } = await fresh('b1');
  ck('B1 旧档案里的记忆搬到本机独立键', aiLocal.get().aiMem.length === 1 && aiLocal.get().aiMem[0].text === '医生说可以自己加量');
  ck('B2 档案里已经不带记忆', store.get().prefs.aiMem === undefined && store.get().prefs.aiMacro === undefined);
  ck('B3 导出 JSON 里没有记忆与口令表', !store.exportJSON().includes('医生说可以自己加量') && !store.exportJSON().includes('氨氯地平'));
  ck('B4 落盘的档案里也没有', !LS.get('healthArchive.v2').includes('医生说可以自己加量'));

  let pushed = '';
  globalThis.fetch = async (url, opt) => {
    if (opt && opt.method === 'POST') { pushed = String(opt.body || ''); return postOk(); }
    return getOk(a.meta.savedAt, a);
  };
  store.cloud.setToken('t');
  store.addBp({ sys: 130, dia: 85 });
  await wait(900);
  ck('B5 推送体里没有记忆', pushed.length > 0 && !pushed.includes('医生说可以自己加量') && !pushed.includes('氨氯地平'), pushed.length);

  const remote = JSON.parse(JSON.stringify(a));
  remote.prefs.aiMem = [{ text: '别的设备写的记忆', pin: false }];
  remote.meta.savedAt = '2026-12-09T00:00:00.000Z';
  globalThis.fetch = async (url, opt) => (opt && opt.method === 'POST') ? postOk() : getOk(remote.meta.savedAt, remote);
  await store.cloudPullMerge();
  ck('B6 云端带来的记忆不进档案、也不覆盖本机的',
    store.get().prefs.aiMem === undefined && aiLocal.get().aiMem.length === 1 && aiLocal.get().aiMem[0].text === '医生说可以自己加量');

  const imp = normalize(JSON.parse(JSON.stringify(emptyArchive())));
  imp.prefs.aiMem = [{ text: '备份里的记忆', pin: false }];
  const r = store.importJSON(JSON.stringify(imp));
  ck('B7 导入旧备份时记忆搬到本机', r.ok && aiLocal.get().aiMem[0].text === '备份里的记忆', aiLocal.get().aiMem);

  aiLocal.set({
    aiMem: [{ text: '  ok  ', pin: 1 }, { text: '' }, null, { text: 'x'.repeat(300) }],
    aiMacro: [{ key: 'a', text: 'b' }, { key: '', text: 'x' }]
  });
  const g = aiLocal.get();
  ck('B8 坏条目被过滤、空白被裁、超长被截',
    g.aiMem.length === 2 && g.aiMem[0].text === 'ok' && g.aiMem[0].pin === true && g.aiMem[1].text.length === 200 && g.aiMacro.length === 1, g);
  const copy = aiLocal.get();
  copy.aiMem[0].text = '改';
  ck('B9 读到的是副本（改它不影响存储）', aiLocal.get().aiMem[0].text === 'ok');
}

console.log('\n=== C. 清空本机连凭据一起清；清除示例数据不清 ===');
{
  LS.clear(); SS.clear();
  const { store, aiConfig, aiLocal } = await fresh('c1');
  await aiConfig.save({ base: 'https://api.example.com', key: 'sk-x', model: 'm', passphrase: 'pw' });
  aiLocal.set({ aiMem: [{ text: '记忆', pin: false }] });
  SS.set('healthArchive.chat', '{"msgs":[]}');
  store.cloud.setToken('tok');
  store.addBp({ sys: 120, dia: 80 });
  ck('C1 准备：档案、Key、记忆、对话、云端口令都在',
    store.counts().bp === 1 && aiConfig.mode() === 'sealed' && aiLocal.get().aiMem.length === 1 && SS.has('healthArchive.chat') && store.cloud.getToken() === 'tok');

  store.reset();                                   // 「清除示例数据」走的就是它
  ck('C2 reset() 只清档案，Key / 记忆 / 对话 / 云端口令都还在',
    store.counts().bp === 0 && aiConfig.mode() === 'sealed' && aiLocal.get().aiMem.length === 1 && SS.has('healthArchive.chat') && store.cloud.getToken() === 'tok');

  store.addBp({ sys: 121, dia: 81 });
  store.wipeDevice();                              // 「清空本机全部数据」
  ck('C3 wipeDevice 后档案为空', store.counts().bp === 0);
  ck('C4 AI 配置与 Key 被清', aiConfig.mode() === 'none' && aiConfig.ready() === false && !LS.has('healthArchive.ai'));
  ck('C5 记忆与口令表被清', aiLocal.get().aiMem.length === 0 && aiLocal.get().aiMacro.length === 0 && !LS.has('healthArchive.aiLocal'));
  ck('C6 对话记录被清', !SS.has('healthArchive.chat'));
  ck('C7 云端口令被清（回到本机模式）', store.cloud.getToken() === '' && store.cloudStatus().local === true);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
