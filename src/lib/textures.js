// profile / textures 组装（Yggdrasil 规范）
import { signBase64, b64encode } from "./sign.js";

/**
 * 组装完整 profile 响应体
 * @param row profiles 表行 {id, name, model, skin_url, cape_url}
 * @param opts { unsigned?: boolean, signatureCacheMs?: number }
 */
export async function profilePayload(env, row, opts = {}) {
  const profile = { id: row.id, name: row.name };
  // Yggdrasil 惯例：profile 总是带 properties 数组（无材质时为空数组）
  profile.properties = [];
  if (!row.skin_url && !row.cape_url) return profile;

  const textures = {};
  if (row.skin_url) {
    const t = { url: row.skin_url };
    if (row.model && row.model !== "default") t.metadata = { model: row.model };
    textures.SKIN = t;
  }
  if (row.cape_url) textures.CAPE = { url: row.cape_url };

  const value = JSON.stringify({
    timestamp: Date.now(),
    profileId: row.id,
    profileName: row.name,
    isPublic: true,
    textures,
  });

  const property = { name: "textures", value: b64encode(value) };
  if (!opts.unsigned) {
    property.signature = await signBase64(env, value);
  }
  profile.properties = [property];
  return profile;
}
