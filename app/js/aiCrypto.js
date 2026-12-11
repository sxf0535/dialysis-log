/* ============================================================
   AI Key 的静态加密（Web Crypto：PBKDF2 派生 + AES-GCM）
   ------------------------------------------------------------
   ★ 2026-12-10：原来 Key 是明文 JSON 躺在 localStorage 里 —— 拿到这台设备的浏览器
     数据文件就能读到，页面被注入脚本也能读。现在落盘的是密文；口令派生出的密钥只在
     内存里，页面关掉后磁盘上没有明文 Key。

   挡得住：翻这台设备浏览器数据文件的人、误把 localStorage 内容贴给别人的人。
   挡不住：已经能在这台设备上执行脚本的人 —— 解锁之后 Key 在内存里，恶意脚本同样拿得到。
   所以它和「不把 Key 写进 DOM / 不进档案 / 不进导出」是配套的，不是替代。

   纯函数：不碰 localStorage、不碰 DOM。Node 里能直接测（全局有 crypto.subtle）。
   ============================================================ */
const aicEnc = new TextEncoder();
const aicDec = new TextDecoder();
const AIC_ITER = 310000;      // PBKDF2-SHA256 迭代数：解锁在手机上约 0.3–1 秒

function aicB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return btoa(s);
}
function aicUnb64(str) {
  const s = atob(String(str || ''));
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}

/** 这台浏览器能不能加密保存（Web Crypto 只在安全上下文里有；https 与 file:// 一般都有） */
export function aiCryptoAvailable() {
  return !!(globalThis.crypto && globalThis.crypto.subtle && globalThis.crypto.getRandomValues);
}

async function aicDerive(passphrase, salt) {
  const base = await crypto.subtle.importKey('raw', aicEnc.encode(String(passphrase)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: AIC_ITER, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}

/** 用口令把一段文本封成 { v, kdf, salt, iv, ct }（都是 base64） */
export async function aiSeal(plain, passphrase) {
  if (!aiCryptoAvailable()) throw new Error('这台浏览器不支持 Web Crypto，无法加密保存');
  if (!String(passphrase || '')) throw new Error('口令不能为空');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await aicDerive(passphrase, salt);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, aicEnc.encode(String(plain)));
  return { v: 1, kdf: 'PBKDF2-SHA256-' + AIC_ITER, salt: aicB64(salt), iv: aicB64(iv), ct: aicB64(new Uint8Array(ct)) };
}

/** 解封；口令错会抛错（AES-GCM 的认证标签对不上） */
export async function aiOpen(box, passphrase) {
  if (!aiCryptoAvailable()) throw new Error('这台浏览器不支持 Web Crypto，无法解密');
  if (!box || box.v !== 1 || !box.salt || !box.iv || !box.ct) throw new Error('密文格式不认识');
  const key = await aicDerive(passphrase, aicUnb64(box.salt));
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: aicUnb64(box.iv) }, key, aicUnb64(box.ct));
  return aicDec.decode(pt);
}
