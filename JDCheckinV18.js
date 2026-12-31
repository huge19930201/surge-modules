// 京东每日签到领京豆 for Surge —— 精简版（签到 + 京豆余额）
// MITM 抓取 pt_key/pt_pin 存本地（多账号按 pt_pin 去重），
// 每天定时调 signBeanAct 签到，再查京豆余额汇总通知。
// 只做低频每日签到，不做任务刷豆；日志不打印 Cookie。

const STORE_KEY = "JD_SIGN_ACCOUNTS_V1";
const TITLE = "京东每日签到";
const DEFAULT_UA = "jdapp;iPhone;13.0.0;17.0;network/wifi;Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148;supportJDSHWK/1";

function safeParse(s) { try { return JSON.parse(s); } catch (e) { return null; } }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function randMs(min, max) { return min + Math.floor(Math.random() * (max - min)); }

function loadAccounts() {
  try {
    const arr = safeParse($persistentStore.read(STORE_KEY) || "[]");
    return Array.isArray(arr) ? arr.filter((a) => a && a.pin && a.cookie) : [];
  } catch (e) { return []; }
}
function saveAccounts(list) {
  try { return $persistentStore.write(JSON.stringify(list), STORE_KEY); }
  catch (e) { return false; }
}

function headerCI(headers, name) {
  if (!headers) return "";
  if (Array.isArray(headers)) {
    for (const item of headers) {
      const k = item && (item.field || item.name || item.key);
      if (k && String(k).toLowerCase() === name.toLowerCase()) return String(item.value || "");
    }
    return "";
  }
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === name.toLowerCase()) {
      const v = headers[k];
      return Array.isArray(v) ? v.join("; ") : String(v || "");
    }
  }
  return "";
}

function cookieMap(cookieStr) {
  const map = {};
  String(cookieStr || "").split(";").forEach((part) => {
    const i = part.indexOf("=");
    if (i > 0) map[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  });
  return map;
}

function maskPin(pin) {
  const s = String(pin || "");
  try { const d = decodeURIComponent(s); if (d) return maskPin(d); } catch (e) {}
  if (s.length <= 4) return s.slice(0, 1) + "***";
  return s.slice(0, 2) + "***" + s.slice(-2);
}

// ---------- 抓取模式 ----------
function handleCapture() {
  const headers = ($request && $request.headers) || {};
  let cookie = headerCI(headers, "Cookie");
  if (typeof $response !== "undefined" && $response && $response.headers) {
    const sc = headerCI($response.headers, "Set-Cookie");
    if (sc) cookie = cookie + "; " + sc.replace(/;\s*(expires|path|domain|max-age|samesite|secure|httponly)[^;,]*/gi, "");
  }
  const ck = cookieMap(cookie);
  // App 原生请求 Cookie 里可能没有 pt_key，检查请求体里是否带凭证字段
  try {
    const bodyStr = ($request && typeof $request.body === "string") ? $request.body : "";
    if (bodyStr && (!ck.pt_key || !ck.pt_pin)) {
      const dec = (() => { try { return decodeURIComponent(bodyStr); } catch (e) { return bodyStr; } })();
      const grab = (name) => {
        const m = dec.match(new RegExp(name + "[=\\\":]+([A-Za-z0-9_\-%.]+)"));
        return m ? m[1] : "";
      };
      if (!ck.pt_key) ck.pt_key = grab("pt_key");
      if (!ck.pt_pin) ck.pt_pin = grab("pt_pin");
      if (!ck.wskey) ck.wskey = grab("wskey");
    }
  } catch (e) {}
  // 响应体里找 pin（newUserInfo 等接口会返回账号 pin）
  let respPin = "";
  try {
    const rb = (typeof $response !== "undefined" && $response && typeof $response.body === "string") ? $response.body : "";
    if (rb) {
      const m = rb.match(/"(?:curPin|pt_pin|pin)"\s*:\s*"([^"]{2,60})"/);
      if (m) respPin = m[1];
    }
  } catch (e) {}
  if (!ck.pt_pin && respPin) ck.pt_pin = respPin;
  if (!ck.pt_key) {
    if (ck.pt_pin) {
      const accounts0 = loadAccounts();
      const acc0 = accounts0.find((a) => !String(a.pin).startsWith("jd_") ? a.pin === ck.pt_pin : true);
      if (acc0 && String(acc0.pin).startsWith("jd_")) {
        acc0.pin = ck.pt_pin;
        const cm = cookieMap(acc0.cookie);
        cm.pt_pin = ck.pt_pin;
        acc0.cookie = Object.keys(cm).map((k) => k + "=" + cm[k]).join("; ");
        saveAccounts(accounts0);
        $notification.post(TITLE, "账号凭证已补全", "pt_pin 已获取（" + maskPin(ck.pt_pin) + "），可手动运行 JD Checkin 验证");
      }
    }
    return $done({});
  }
  const ua = headerCI(headers, "User-Agent");

  const keep = ["pt_key", "pt_pin", "wskey", "pin", "pwdt_id", "sid"];
  const cookieStr = keep.filter((k) => ck[k]).map((k) => k + "=" + ck[k]).join("; ");

  const accounts = loadAccounts();
  if (!ck.pt_pin) {
    const byKey = accounts.find((a) => cookieMap(a.cookie).pt_key === ck.pt_key);
    ck.pt_pin = byKey ? byKey.pin : "jd_" + Math.abs([...ck.pt_key].reduce((h,c)=>((h<<5)-h+c.charCodeAt(0))|0,7)).toString(36);
  }
  const idx = accounts.findIndex((a) => a.pin === ck.pt_pin);
  const isNew = idx === -1;
  const oldCk = isNew ? {} : cookieMap(accounts[idx].cookie);
  const changed = isNew || oldCk.pt_key !== ck.pt_key ||
    (ck.wskey && oldCk.wskey !== ck.wskey);
  const acc = isNew ? { pin: ck.pt_pin } : accounts[idx];
  acc.cookie = cookieStr;
  if (ua && /jdapp|JD4iPhone/i.test(ua)) acc.ua = ua;
  acc.updatedAt = Date.now();
  if (isNew) accounts.push(acc);
  if (changed) {
    saveAccounts(accounts);
    $notification.post(TITLE, "账号 " + (accounts.indexOf(acc) + 1) + " 凭证" + (isNew ? "已保存" : "已刷新"),
      "共 " + accounts.length + " 个账号（" + maskPin(acc.pin) + "）");
  }
  return $done({});
}

// ---------- 签到模式 ----------
function http(method, opts) {
  return new Promise((resolve) => {
    $httpClient[method](Object.assign({ timeout: 20, "auto-cookie": false }, opts),
      (err, resp, body) => resolve({
        err: err ? String(err) : null,
        status: (resp && resp.status) || 0,
        body: body || "",
      }));
  });
}

function parseMaybeJsonp(text) {
  const t = String(text || "").trim();
  const direct = safeParse(t);
  if (direct) return direct;
  const m = t.match(/^[A-Za-z0-9_$.]+\(([\s\S]*)\)\s*;?$/);
  return m ? safeParse(m[1]) : null;
}

function stableUuid(pin) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  const s = String(pin);
  let out = "";
  for (let round = 0; round < 5; round++) {
    for (let i = 0; i < s.length; i++) {
      h1 = Math.imul(h1 ^ s.charCodeAt(i), 0x01000193) >>> 0;
      h2 = Math.imul(h2 + s.charCodeAt(i) + round, 0x85ebca6b) >>> 0;
    }
    out += (h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0")).slice(0, 8);
  }
  return out.slice(0, 40);
}

async function fetchBalance(acc) {
  const res = await http("get", {
    url: "https://me-api.jd.com/user_new/info/GetJDUserInfoUnion?orgFlag=JD_PinGou_New&callSource=mainorder&channel=4&isHomewhite=0&sceneval=2",
    headers: {
      "Cookie": acc.cookie,
      "User-Agent": acc.ua || DEFAULT_UA,
      "Referer": "https://home.m.jd.com/myJd/home.action",
      "Accept": "*/*",
    },
  });
  if (res.err) return { err: res.err };
  const json = parseMaybeJsonp(res.body);
  if (!json) return { err: "余额接口返回异常" };
  if (String(json.retcode) === "1001") return { expired: true };
  const data = json.data || {};
  const bean = data.assetInfo && data.assetInfo.beanNum;
  const nick = data.userInfo && data.userInfo.baseInfo &&
    (data.userInfo.baseInfo.nickname || data.userInfo.baseInfo.curPin);
  return { bean: bean, nick: nick || "" };
}

async function signOne(acc, index) {
  const label = "账号 " + (index + 1) + "（" + maskPin(acc.pin) + "）";
  const uuid = stableUuid(acc.pin);
  const signBody = {
    fp: "-1", shshshfp: "-1", shshshfpa: "-1", referUrl: "-1",
    userAgent: "-1", jda: "-1", rnVersion: "3.9",
  };
  const form = [
    "functionId=signBeanAct",
    "body=" + encodeURIComponent(JSON.stringify(signBody)),
    "appid=ld", "client=apple", "clientVersion=10.2.0",
    "networkType=wifi", "osVersion=17.0",
    "uuid=" + uuid, "openudid=" + uuid,
  ].join("&");

  const res = await http("post", {
    url: "https://api.m.jd.com/client.action",
    headers: {
      "Cookie": acc.cookie,
      "User-Agent": acc.ua || DEFAULT_UA,
      "Content-Type": "application/x-www-form-urlencoded",
      "Referer": "https://bean.m.jd.com/bean/signIndex.action",
      "Accept": "application/json, text/plain, */*",
    },
    body: form,
  });
  if (res.err) return "❌ " + label + "：签到网络错误 " + res.err;

  const json = parseMaybeJsonp(res.body);
  if (!json) return "⚠️ " + label + "：签到接口返回异常（HTTP " + res.status + "），接口可能已改版";
  const data = json.data || {};
  const msg = String(json.errorMessage || json.message || data.errorMessage || "");
  console.log("[JDCheckin] " + label + " code=" + json.code + " status=" + (data.status || "") + " msg=" + msg.slice(0, 60));

  let line;
  if (String(json.code) !== "0") {
    if (/未登录|登录|失效|过期/.test(msg) || String(json.code) === "1001") {
      line = "⚠️ " + label + "：登录态已失效，打开一次京东 App 刷新凭证";
    } else {
      line = "❌ " + label + "：签到失败" + (msg ? "（" + msg + "）" : "（code=" + json.code + "）");
    }
  } else if (String(data.status) === "1") {
    let beans = 0;
    const titles = [];
    for (const key of ["dailyAward", "continuityAward", "newUserAward"]) {
      const award = data[key];
      if (award) {
        if (award.beanAward && award.beanAward.beanCount) beans += Number(award.beanAward.beanCount) || 0;
        if (award.title) titles.push(award.title);
      }
    }
    line = "✅ " + label + "：签到成功" +
      (beans ? " +" + beans + " 京豆" : "") +
      (titles.length ? "（" + titles.join("；") + "）" : "");
  } else if (String(data.status) === "2" || /已签|签到过/.test(msg)) {
    line = "☑️ " + label + "：今日已签到";
  } else {
    line = "⚠️ " + label + "：签到状态未知（status=" + (data.status || "?") +
      (msg ? "，" + msg : "") + "），把这行发我排查";
  }

  const bal = await fetchBalance(acc);
  if (bal.expired) line += "｜登录态已失效，打开一次京东 App 刷新";
  else if (bal.bean !== undefined && bal.bean !== null) line += "｜京豆余额 " + bal.bean;
  return line;
}

function readArg(name) {
  try {
    if (typeof $argument === "string") {
      for (const part of $argument.split("&")) {
        const i = part.indexOf("=");
        if (i > 0 && part.slice(0, i).trim() === name) {
          const v = part.slice(i + 1).trim();
          try { return decodeURIComponent(v); } catch (e) { return v; }
        }
      }
    }
  } catch (e) {}
  return "";
}
function readClearArg() { return readArg("clear"); }

(async function main() {
  const url = (typeof $request !== "undefined" && $request && $request.url) || "";
  if (/^https:\/\/([a-z0-9-]+\.)+jd\.com\//i.test(url)) {
    return handleCapture();
  }

  const clear = readClearArg();
  let accounts = loadAccounts();
  const pinArg = readArg("pin");
  if (pinArg && accounts.length && String(accounts[0].pin).startsWith("jd_")) {
    accounts[0].pin = pinArg;
    const cm = cookieMap(accounts[0].cookie);
    cm.pt_pin = pinArg;
    accounts[0].cookie = Object.keys(cm).map((k) => k + "=" + cm[k]).join("; ");
    saveAccounts(accounts);
  }
  if (clear !== "") {
    const n = parseInt(clear, 10);
    if (n === 0) accounts = [];
    else if (n >= 1 && n <= accounts.length) accounts.splice(n - 1, 1);
    saveAccounts(accounts);
    $notification.post(TITLE, "已清空账号", "剩余 " + accounts.length + " 个账号，记得把「清空账号」参数改回留空");
    return $done();
  }

  if (accounts.length === 0) {
    $notification.post(TITLE, "尚未获取账号凭证",
      "确认抓取开关开启后，打开京东 App 进入「我的」或「领京豆」页面一次");
    return $done();
  }

  await sleep(randMs(1000, 5000)); // 随机延迟，避免每天同一秒请求
  const lines = [];
  for (let i = 0; i < accounts.length; i++) {
    try { lines.push(await signOne(accounts[i], i)); }
    catch (e) { lines.push("❌ 账号 " + (i + 1) + "：异常 " + (e && e.message)); }
    if (i < accounts.length - 1) await sleep(randMs(5000, 10000));
  }
  $notification.post(TITLE, "共执行 " + accounts.length + " 个账号", lines.join("\n"));
  return $done();
})();
