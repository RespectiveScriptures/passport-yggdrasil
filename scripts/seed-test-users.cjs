// 生成 10 个测试账号的 D1 SQL（真实 PBKDF2-SHA256 100k 哈希，与线上 verifyPassword 兼容）
const crypto = require("node:crypto");
const enc = new TextEncoder();
function hex(buf) { return Buffer.from(buf).toString("hex"); }
function pbkdf2(password, saltHex, iterations) {
  return crypto.pbkdf2Sync(password, Buffer.from(saltHex, "hex"), iterations, 32, "sha256").toString("hex");
}
function uuid() { return crypto.randomUUID().replace(/-/g, ""); }
const now = Date.now();
const rows = [];
for (let i = 1; i <= 10; i++) {
  const uid = uuid();
  const pid = uuid();
  const email = `test${String(i).padStart(2, "0")}@qxwk.local`;
  const name = `Tester_${String(i).padStart(2, "0")}`;
  const password = `QxwkTest${String(i).padStart(2, "0")}!`;
  const salt = hex(crypto.randomBytes(16));
  const h = pbkdf2(password, salt, 100_000);
  const stored = `pbkdf2$100000$${salt}$${h}`;
  rows.push(
    `INSERT OR IGNORE INTO users (id, email, password_hash, created_at) VALUES ('${uid}', '${email}', '${stored}', ${now});`,
    `INSERT OR IGNORE INTO profiles (id, user_id, name, model, created_at) SELECT '${pid}', id, '${name}', 'default', ${now} FROM users WHERE email = '${email}';`
  );
}
require("node:fs").writeFileSync(__dirname + "/seed-test-users.sql", rows.join("\n") + "\n");
console.log("emails/密码（请转告用户）：");
for (let i = 1; i <= 10; i++) console.log(`test${String(i).padStart(2, "0")}@qxwk.local / QxwkTest${String(i).padStart(2, "0")}! / 角色Tester_${String(i).padStart(2, "0")}`);
