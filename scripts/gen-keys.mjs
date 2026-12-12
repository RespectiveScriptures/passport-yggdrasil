#!/usr/bin/env node
// 生成 Yggdrasil 材质签名密钥对（RSA 2048）
// 用法: node scripts/gen-keys.mjs [输出目录，默认 ./keys]
// 产物: keys/private.pem (PKCS#8) / keys/public.pem (SPKI)
// 部署: npx wrangler secret put PRIVATE_KEY_PEM < keys/private.pem
//       npx wrangler secret put PUBLIC_KEY_PEM  < keys/public.pem
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const outDir = resolve(process.argv[2] ?? "./keys");
mkdirSync(outDir, { recursive: true });

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

const privPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const pubPem = publicKey.export({ type: "spki", format: "pem" }).toString();

writeFileSync(join(outDir, "private.pem"), privPem, { mode: 0o600 });
writeFileSync(join(outDir, "public.pem"), pubPem);

console.log(`已生成:\n  ${join(outDir, "private.pem")}  (PKCS#8, 保管好，勿提交)\n  ${join(outDir, "public.pem")}    (SPKI)\n\n部署:\n  npx wrangler secret put PRIVATE_KEY_PEM < keys/private.pem\n  npx wrangler secret put PUBLIC_KEY_PEM  < keys/public.pem`);
