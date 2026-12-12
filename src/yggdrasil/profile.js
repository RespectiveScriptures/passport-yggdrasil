// Yggdrasil Profile API: 按名字批量查询 / 按 UUID 查询
import { json, noContent, readJson, UUID_RE } from "../lib/helpers.js";
import { profilePayload } from "../lib/textures.js";

/** POST /api/profiles/minecraft —— body: ["名字", ...]（≤10），按输入顺序返回，不存在的跳过 */
export async function queryProfiles(request, env) {
  const body = await readJson(request);
  if (!Array.isArray(body) || body.length === 0 || body.length > 10 || body.some((n) => typeof n !== "string")) {
    return json({ error: "IllegalArgumentException", errorMessage: "Expecting a list of 1-10 names." }, 400);
  }
  const out = [];
  for (const name of body) {
    const row = await env.DB
      .prepare(`SELECT id, name FROM profiles WHERE name = ? COLLATE NOCASE LIMIT 1`)
      .bind(name)
      .first();
    if (row) out.push({ id: row.id, name: row.name });
  }
  return json(out);
}

/** GET /sessionserver/session/minecraft/profile/:uuid?unsigned=true */
export async function profileByUuid(request, env, uuid) {
  const key = uuid.replace(/-/g, "").toLowerCase();
  if (!UUID_RE.test(key)) return noContent();
  const row = await env.DB.prepare(`SELECT * FROM profiles WHERE id = ?`).bind(key).first();
  if (!row) return noContent();

  const unsigned = new URL(request.url).searchParams.get("unsigned") === "true";
  return json(await profilePayload(env, row, { unsigned }));
}
