// RSA 材质签名（Yggdrasil 规范: RSASSA-PKCS1-v1_5 + SHA-1）与 PEM 处理。零依赖。
import { enc } from "./crypto.js";

function pemToDer(pem) {
  const b64 = String(pem)
    .replace(/-----BEGIN [A-Z ]+-----/, "")
    .replace(/-----END [A-Z ]+-----/, "")
    .replace(/\s+/g, "");
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

/** 将 PEM 规范化为 Yggdrasil 要求的形态：每行 64 字符、\n 分隔、末尾带 \n */
export function normalizePem(pem, label) {
  const body = String(pem)
    .replace(/-----BEGIN [A-Z ]+-----/, "")
    .replace(/-----END [A-Z ]+-----/, "")
    .replace(/\s+/g, "");
  const lines = body.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

let cachedPrivateKey = null;
let cachedKeyPem = null;

/** env.PRIVATE_KEY_PEM: PKCS#8 PEM。返回已导入的 WebCrypto 私钥（签 SHA-1 用） */
async function privateKey(env) {
  const pem = env.PRIVATE_KEY_PEM;
  if (!pem) throw new Error("缺少 PRIVATE_KEY_PEM（wrangler secret put PRIVATE_KEY_PEM）");
  if (cachedPrivateKey && cachedKeyPem === pem) return cachedPrivateKey;
  cachedPrivateKey = await crypto.subtle.importKey(
    "pkcs8", pemToDer(pem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-1" },
    false, ["sign"]
  );
  cachedKeyPem = pem;
  return cachedPrivateKey;
}

/** 对字符串签名，返回 base64 */
export async function signBase64(env, text) {
  const key = await privateKey(env);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(text));
  const u8 = new Uint8Array(sig);
  let bin = "";
  for (const b of u8) bin += String.fromCharCode(b);
  return btoa(bin);
}

export function b64encode(str) {
  const u8 = enc.encode(str);
  let bin = "";
  for (const b of u8) bin += String.fromCharCode(b);
  return btoa(bin);
}
