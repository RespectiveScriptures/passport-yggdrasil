// 本地开发辅助：把 keys-test 密钥转成 .dev.vars（dotenv 双引号 + \n 转义），一次性脚本
const { readFileSync, writeFileSync } = require("fs");
const p = "D:/Users/各自经/Documents/deepseek-harness/default-workspace/passport-yggdrasil";
const esc = (s) => s.replace(/\r?\n/g, "\\n");
const priv = esc(readFileSync(p + "/keys-test/private.pem", "utf8"));
const pub = esc(readFileSync(p + "/keys-test/public.pem", "utf8"));
writeFileSync(
  p + "/.dev.vars",
  "ADMIN_TOKEN=dev-admin-token-123\n" +
    'PRIVATE_KEY_PEM="' + priv + '"\n' +
    'PUBLIC_KEY_PEM="' + pub + '"\n'
);
console.log("dev.vars written");
