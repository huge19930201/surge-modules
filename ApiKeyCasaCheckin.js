// ApiKeyCasa (大肥鱼 apikey.casa) 每日自动签到 for Surge
// POST /api/v1/redeem/checkin，401 时用 refresh_token 调
// /api/v1/auth/refresh 续期一次再重试。Token 不打日志、不外传。

const STORE_KEY = "apikey_casa_accounts";
const BASE = "https://apikey.casa";
const CHECKIN_URL = BASE + "/api/v1/redeem/checkin";
const REFRESH_URL = BASE + "/api/v1/auth/refresh";
const ME_URL = BASE + "/api/v1/auth/me";

function loadAccounts() {
  try {
    const raw = $persistentStore.read(STORE_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
  } catch (e) { return {}; }
}

function saveAccounts(accounts) {
  $persistentStore.write(JSON.stringify(accounts), STORE_KEY);
}

function orderedKeys(accounts) {
  return Object.keys(accounts).sort((a, b) => {
    const oa = Number(accounts[a] && accounts[a].order) || 1e9;
    const ob = Number(accounts[b] && accounts[b].order) || 1e9;
    return oa - ob;
  });
}

function readArgs() {
  const out = {};
  try {
    if (typeof $argument === "string") {
      for (const part of $argument.split("&")) {
        const i = part.indexOf("=");
        if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
      }
    } else if ($argument && typeof $argument === "object") {
      for (const k of Object.keys($argument)) out[k] = String($argument[k]);
    }
  } catch (e) {}
  return out;
}

function maskLabel(label) {
  const s = String(label || "");
  const at = s.indexOf("@");
  if (at > 2) return s.slice(0, 2) + "***" + s.slice(at);
  return s.length > 6 ? s.slice(0, 3) + "***" + s.slice(-2) : s;
}

function pick(obj, keys) {
  if (!obj || typeof obj !== "object") return null;
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && obj[k] !== "") return obj[k];
  }
  return null;
}

function pickNumber(obj, keys) {
  const v = pick(obj, keys);
  if (v === null || Number.isNaN(Number(v))) return null;
  return Number(v);
}

function fmtNum(n) {
  if (n === null || n === undefined) return null;
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, "");
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function httpPost(url, token, bodyObj) {
  return new Promise((resolve) => {
    $httpClient.post({
      url,
      headers: {
        "Authorization": "Bearer " + token,
        "Content-Type": "application/json",
        "Accept": "application/json",
        "Origin": BASE,
        "Referer": BASE + "/redeem",
      },
      body: JSON.stringify(bodyObj || {}),
    }, (error, response, data) => {
      resolve({ error: error ? String(error) : null, status: response ? response.status : 0, data: data || "" });
    });
  });
}

function httpGet(url, token) {
  return new Promise((resolve) => {
    $httpClient.get({
      url,
      headers: { "Authorization": "Bearer " + token, "Accept": "application/json" },
    }, (error, response, data) => {
      resolve({ error: error ? String(error) : null, status: response ? response.status : 0, data: data || "" });
    });
  });
}

function parseJson(text) {
  try { return JSON.parse(text); } catch (e) { return null; }
}

// 用 refresh_token 续期，成功则更新 acc 并返回 true
async function refreshAccount(acc) {
  if (!acc.refreshToken) return false;
  const res = await httpPost(REFRESH_URL, acc.authToken || "", { refresh_token: acc.refreshToken });
  if (res.error || res.status < 200 || res.status >= 300) {
    console.log(`[ApiKeyCasaCheckin] 续期失败 status=${res.status} ${res.error || ""}`);
    return false;
  }
  const json = parseJson(res.data);
  const d = (json && (json.data || json.Data || json)) || {};
  const auth = pick(d, ["access_token", "auth_token", "token", "accessToken"]);
  const refresh = pick(d, ["refresh_token", "refreshToken"]);
  if (!auth) { console.log("[ApiKeyCasaCheckin] 续期响应里没有新 Token"); return false; }
  acc.authToken = String(auth);
  if (refresh) acc.refreshToken = String(refresh);
  acc.updatedAt = new Date().toLocaleString("zh-CN", { hour12: false });
  return true;
}

async function fetchBalance(acc) {
  const res = await httpGet(ME_URL, acc.authToken);
  if (res.error || res.status !== 200) return null;
  const json = parseJson(res.data);
  const d = (json && (json.data || json.Data || json)) || {};
  const user = d.user || d;
  return pickNumber(user, ["balance", "quota", "credits", "amount"]);
}

async function checkinOne(acc, accounts) {
  const label = maskLabel(acc.email || acc.name || ("UID " + (acc.id || "?")));
  if (!acc.authToken && !acc.refreshToken) return `⚠️ [${label}] 没有可用凭证，请打开网页重新捕获`;

  let res = acc.authToken ? await httpPost(CHECKIN_URL, acc.authToken, {}) : { status: 401, error: null, data: "" };
  if (res.error) { // 网络错误重试一次
    await sleep(2000);
    res = await httpPost(CHECKIN_URL, acc.authToken, {});
  }
  if (res.status === 401 || res.status === 403) {
    const ok = await refreshAccount(acc);
    if (ok) {
      saveAccounts(accounts);
      res = await httpPost(CHECKIN_URL, acc.authToken, {});
    } else {
      return `⚠️ [${label}] 凭证已过期且续期失败，请打开 apikey.casa 重新登录捕获`;
    }
  }
  if (res.error) return `❌ [${label}] 网络错误: ${res.error}`;

  const json = parseJson(res.data) || {};
  const d = json.data || json.Data || {};
  const code = json.code !== undefined ? json.code : json.Code;
  const msg = String(json.message || json.msg || d.message || d.msg || "");
  console.log(`[ApiKeyCasaCheckin] ${label} status=${res.status} code=${code} msg=${msg.slice(0, 60)}`);

  const isAlready = /已签到|已经签到|重复签到|already/i.test(msg);
  const isSuccess = res.status >= 200 && res.status < 300 &&
    (code === 0 || code === "0" || json.success === true || isAlready);

  const reward = pickNumber(d, ["amount", "reward", "reward_amount", "today_amount", "credits", "bonus", "added", "balance_added"]);
  const streak = pickNumber(d, ["consecutive_days", "continuous_days", "streak", "streak_days", "days"]);
  let balance = pickNumber(d, ["balance", "current_balance", "total_balance"]);
  if (balance === null && isSuccess) balance = await fetchBalance(acc);

  const parts = [];
  if (reward !== null && !isAlready) parts.push(`+$${fmtNum(reward)}`);
  if (streak !== null) parts.push(`连签${streak}天`);
  if (balance !== null) parts.push(`余额 $${fmtNum(balance)}`);
  const detail = parts.length ? " · " + parts.join(" · ") : "";

  if (isAlready) return `☑️ [${label}] 今日已签${detail}`;
  if (isSuccess) return `✅ [${label}] 签到成功${detail}`;
  return `❌ [${label}] 失败(${res.status}): ${(msg || res.data.slice(0, 80))}${detail}`;
}

(async () => {
  const accounts = loadAccounts();
  const keys = orderedKeys(accounts);
  const args = readArgs();
  const clearRaw = String(args.clear === undefined ? "" : args.clear).trim();

  if (clearRaw !== "") {
    if (!/^\d+$/.test(clearRaw)) {
      $notification.post("⚠️ 大肥鱼：清空账号参数无效", `当前值：${clearRaw}`,
        "填 0 清空全部、1 清除账号 1、2 清除账号 2……；正常签到请把「清空账号」留空。");
      $done(); return;
    }
    const clearVal = Number(clearRaw);
    if (clearVal === 0) {
      saveAccounts({});
      $notification.post("🧹 大肥鱼：已清空全部账号",
        keys.length ? `共移除 ${keys.length} 个账号` : "当前没有已保存账号",
        "把「清空账号」改回留空后，打开 apikey.casa 登录即可重新捕获。");
      $done(); return;
    }
    const targetKey = keys[clearVal - 1];
    if (!targetKey) {
      $notification.post(`⚠️ 大肥鱼：没有第 ${clearVal} 个账号`, `当前共 ${keys.length} 个账号`,
        keys.length ? `可填 1～${keys.length}，填 0 清空全部；正常签到请留空。` : "当前没有已保存账号；正常签到请留空。");
      $done(); return;
    }
    const removed = accounts[targetKey] || {};
    delete accounts[targetKey];
    saveAccounts(accounts);
    $notification.post(`🧹 大肥鱼：已清除账号 ${clearVal}`,
      `${maskLabel(removed.email || removed.name || ("UID " + removed.id))} · 剩余 ${keys.length - 1} 个`,
      "把「清空账号」改回留空后，其他账号继续每日签到。");
    $done(); return;
  }

  if (keys.length === 0) {
    $notification.post("大肥鱼自动签到", "未检测到已捕获的账号",
      "请先在 Safari 打开 apikey.casa 登录并进入签到页触发一次凭证捕获");
    $done(); return;
  }

  const results = [];
  for (let i = 0; i < keys.length; i++) {
    const acc = accounts[keys[i]];
    try {
      results.push(`#${i + 1} ${await checkinOne(acc, accounts)}`);
    } catch (e) {
      results.push(`#${i + 1} ❌ 异常: ${e.message}`);
    }
    saveAccounts(accounts);
    if (i < keys.length - 1) await sleep(1500);
  }

  $notification.post("大肥鱼每日签到汇总", `共执行 ${keys.length} 个账号`, results.join("\n"));
  $done();
})();
