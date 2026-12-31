// ApiKeyCasa (大肥鱼 apikey.casa) 凭证捕获 for Surge
// 捕获网页登录的 auth_token (Authorization 头) 与 refresh_token
// (登录/刷新接口响应体，或刷新请求体)，存入 $persistentStore。
// 本脚本只读不改请求/响应，Token 不打日志、不外传。

const STORE_KEY = "apikey_casa_accounts";

function getHeader(headers, name) {
  if (!headers) return null;
  const lower = name.toLowerCase();
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === lower) return headers[k];
  }
  return null;
}

function b64UrlDecode(str) {
  let s = String(str).replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  let buf = 0, bits = 0;
  for (const c of s) {
    if (c === "=") break;
    const v = chars.indexOf(c);
    if (v < 0) continue;
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((buf >> bits) & 0xff);
    }
  }
  try { return decodeURIComponent(escape(out)); } catch (e) { return out; }
}

function jwtClaims(token) {
  try {
    const parts = String(token).split(".");
    if (parts.length < 2) return {};
    return JSON.parse(b64UrlDecode(parts[1])) || {};
  } catch (e) { return {}; }
}

function identityFromClaims(c) {
  const id = c.user_id ?? c.uid ?? c.id ?? c.sub ?? null;
  const email = c.email || null;
  const name = c.username || c.name || null;
  return { id: id !== null && id !== undefined ? String(id) : null, email, name };
}

function maskLabel(label) {
  const s = String(label || "");
  const at = s.indexOf("@");
  if (at > 2) return s.slice(0, 2) + "***" + s.slice(at);
  return s.length > 6 ? s.slice(0, 3) + "***" + s.slice(-2) : s;
}

function loadAccounts() {
  try {
    const raw = $persistentStore.read(STORE_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
  } catch (e) { return {}; }
}

function orderedKeys(accounts) {
  return Object.keys(accounts).sort((a, b) => {
    const oa = Number(accounts[a] && accounts[a].order) || 1e9;
    const ob = Number(accounts[b] && accounts[b].order) || 1e9;
    return oa - ob;
  });
}

function pick(obj, keys) {
  if (!obj || typeof obj !== "object") return null;
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== "") return obj[k];
  }
  return null;
}

// 从登录/刷新响应体里提取 token 对与用户信息
function tokensFromBody(bodyText) {
  try {
    const json = JSON.parse(bodyText);
    const d = json.data || json.Data || json;
    const auth = pick(d, ["access_token", "auth_token", "token", "accessToken"]);
    const refresh = pick(d, ["refresh_token", "refreshToken"]);
    const user = d.user || d.User || null;
    return { auth: auth ? String(auth) : null, refresh: refresh ? String(refresh) : null, user };
  } catch (e) { return { auth: null, refresh: null, user: null }; }
}

(function main() {
  const url = ($request && $request.url) || "";
  const headers = ($request && $request.headers) || {};
  const authHeader = getHeader(headers, "authorization");
  let authToken = authHeader && /^Bearer\s+/i.test(authHeader)
    ? authHeader.replace(/^Bearer\s+/i, "").trim() : null;
  let refreshToken = null;
  let userInfo = null;

  const isResponse = typeof $response !== "undefined" && $response;
  if (isResponse && $response.body) {
    // 登录 / 刷新 / me / profile 响应
    const t = tokensFromBody($response.body);
    if (t.auth) authToken = t.auth;
    if (t.refresh) refreshToken = t.refresh;
    if (t.user) userInfo = t.user;
    if (!userInfo && /\/(auth\/me|user\/profile)/.test(url)) {
      try {
        const json = JSON.parse($response.body);
        userInfo = json.data || json.Data || null;
      } catch (e) {}
    }
  } else if ($request && $request.body && /\/auth\/refresh/.test(url)) {
    // 刷新请求体里带 refresh_token
    try {
      const body = JSON.parse($request.body);
      const rt = pick(body, ["refresh_token", "refreshToken"]);
      if (rt) refreshToken = String(rt);
    } catch (e) {}
  }

  if (!authToken && !refreshToken) { $done({}); return; }

  // 身份：优先用户信息，其次 JWT claims
  let ident = { id: null, email: null, name: null };
  if (userInfo) {
    const id = pick(userInfo, ["id", "user_id", "uid"]);
    ident = {
      id: id !== null ? String(id) : null,
      email: pick(userInfo, ["email"]),
      name: pick(userInfo, ["username", "name", "nickname"]),
    };
  }
  if (!ident.id && authToken) {
    const fromJwt = identityFromClaims(jwtClaims(authToken));
    ident.id = ident.id || fromJwt.id;
    ident.email = ident.email || fromJwt.email;
    ident.name = ident.name || fromJwt.name;
  }

  const accounts = loadAccounts();
  const keys = orderedKeys(accounts);

  // 定位账号：按 id；身份不明时并入唯一账号，否则用 default 槽
  let key = null;
  if (ident.id && accounts[ident.id]) key = ident.id;
  else if (ident.id) key = ident.id;
  else if (keys.length === 1) key = keys[0];
  else key = "default";

  const existing = accounts[key];
  const isNew = !existing;
  const hadRefresh = !!(existing && existing.refreshToken);
  const maxOrder = keys.reduce((m, k) => Math.max(m, Number(accounts[k].order) || 0), 0);

  const acc = existing || { order: maxOrder + 1 };
  acc.id = ident.id || acc.id || key;
  if (ident.email) acc.email = ident.email;
  if (ident.name) acc.name = ident.name;
  if (authToken) acc.authToken = authToken;
  if (refreshToken) acc.refreshToken = refreshToken;
  acc.updatedAt = new Date().toLocaleString("zh-CN", { hour12: false });
  accounts[key] = acc;
  $persistentStore.write(JSON.stringify(accounts), STORE_KEY);

  const total = Object.keys(accounts).length;
  const pos = orderedKeys(accounts).indexOf(key) + 1;
  const label = maskLabel(acc.email || acc.name || ("UID " + acc.id));

  if (isNew) {
    $notification.post("大肥鱼凭证捕获",
      `新增账号成功（当前共 ${total} 个账号）`,
      `账号 #${pos} · ${label}${acc.refreshToken ? " · 已含刷新令牌，可自动续期" : " · 暂无刷新令牌，过期后需重新打开网页"}`);
    console.log(`[ApiKeyCasaCapture] 新增账号 #${pos}，总计 ${total}`);
  } else if (!hadRefresh && acc.refreshToken) {
    $notification.post("大肥鱼凭证捕获",
      `账号 #${pos} 已补上刷新令牌`,
      `${label} · 之后 Token 过期可自动续期`);
    console.log(`[ApiKeyCasaCapture] 账号 #${pos} 补上刷新令牌`);
  }
  $done({});
})();
