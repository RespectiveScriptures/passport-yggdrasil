// 加密与通用工具：PBKDF2 密码哈希、token/UUID、恒时比较。全部基于 WebCrypto，零依赖。

const enc = new TextEncoder();
const dec = new TextDecoder();

export function uuidNoHyphen() {
  return crypto.randomUUID().replace(/-/g, "");
}

export function randomToken() {
  // Yggdrasil accessToken 惯例为 UUID 形态字符串；客户端按不透明字符串透传
  return crypto.randomUUID();
}

/** PBKDF2-SHA256 派生，输出 hex */
async function pbkdf2(password, saltHex, iterations, bits = 256) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const salt = hexToBytes(saltHex);
  const bitsBuf = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, bits);
  return bytesToHex(new Uint8Array(bitsBuf));
}

export async function hashPassword(password) {
  const iterations = 100_000;
  const salt = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await pbkdf2(password, salt, iterations);
  return `pbkdf2$${iterations}$${salt}$${hash}`;
}

export async function verifyPassword(password, stored) {
  const [scheme, iterStr, salt, hash] = String(stored).split("$");
  if (scheme !== "pbkdf2") return false;
  const candidate = await pbkdf2(password, salt, Number(iterStr));
  return timingSafeEqual(candidate, hash);
}

export function timingSafeEqual(a, b) {
  const A = enc.encode(String(a)), B = enc.encode(String(b));
  const len = Math.max(A.length, B.length);
  let diff = A.length ^ B.length;
  for (let i = 0; i < len; i++) diff |= (A[i] ?? 0) ^ (B[i] ?? 0);
  return diff === 0;
}

export const bytesToHex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, "0")).join("");
export const hexToBytes = (hex) => {
  const clean = String(hex).replace(/[^0-9a-f]/gi, "");
  const out = new Uint8Array(clean.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
};
export { enc, dec };
