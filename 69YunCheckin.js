// 69云 (69yun69.com) 每日自动签到 for Surge —— 账号密码版
// 邮箱/密码来自模块参数，只存在本机 Surge 配置里；
// 每天先 POST /auth/login 登录，再带 Cookie POST /user/checkin 签到。
// 不需要 MITM，不捕获、不保存 Cookie，日志不打印密码和 Cookie。

const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch (e) { return s; }
}

function readArgs() {
  const out = {};
  try {
    if (typeof $argument === "string") {
      for (const part of $argument.split("&")) {
        const i = part.indexOf("=");
        if (i > 0) out[part.slice(0, i).trim()] = safeDecode(part.slice(i + 1).trim());
      }
    } else if ($argument && typeof $argument === "object") {
      for (const k of Object.keys($argument)) out[k] = String($argument[k]);
    }
  } catch (e) {}
  return out;
}

function maskEmail(email) {
  const s = String(email || "");
  const at = s.indexOf("@");
  if (at > 2) return s.slice(0, 2) + "***" + s.slice(at);
  return s.length > 4 ? s.slice(0, 2) + "***" : s;
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function parseJson(text) { try { return JSON.parse(text); } catch (e) { return null; } }

function http(method, url, headers, body) {
  return new Promise((resolve) => {
    const opts = { url, headers };
    if (body !== undefined) opts.body = body;
    $httpClient[method](opts, (error, response, data) => {
      resolve({
        error: error ? String(error) : null,
        status: response ? response.status : 0,
        headers: (response && response.headers) || {},
        data: data || "",
      });
    });
  });
}

async function httpRetry(method, url, headers, body) {
  let res = await http(method, url, headers, body);
  if (res.error) {
    await sleep(2000);
    res = await http(method, url, headers, body);
  }
  return res;
}

// 从登录响应的 Set-Cookie 里拼出签到要用的 Cookie 头
function cookieFromSetCookie(headers) {
  let raw = null;
  for (const k of Object.keys(headers || {})) {
    if (k.toLowerCase() === "set-cookie") { raw = headers[k]; break; }
  }
  if (!raw) return null;
  const list = Array.isArray(raw) ? raw : [raw];
  const jar = {};
  for (const item of list) {
    for (const seg of String(item).split(/,\s*(?=[A-Za-z0-9_\-]+=)/)) {
      const first = seg.split(";")[0];
      const i = first.indexOf("=");
      if (i > 0) jar[first.slice(0, i).trim()] = first.slice(i + 1).trim();
    }
  }
  const keep = ["uid", "email", "key", "ip", "expire_in"];
  const parts = keep.filter((k) => jar[k]).map((k) => k + "=" + jar[k]);
  return parts.length ? parts.join("; ") : null;
}

async function fetchInfo(base, cookie) {
  try {
    const res = await http("get", base + "/user", {
      "Cookie": cookie, "User-Agent": UA, "Accept": "text/html",
    });
    if (res.error || res.status !== 200) return "";
    const traffic = (res.data.match(/'Unused_Traffic':\s*'(.*?)'/) || [])[1];
    const expire = (res.data.match(/'Class_Expire':\s*'(.*?)'/) || [])[1];
    const parts = [];
    if (traffic) parts.push("剩余 " + traffic);
    if (expire) parts.push("到期 " + expire);
    return parts.length ? " · " + parts.join(" · ") : "";
  } catch (e) { return ""; }
}

async function checkinOne(base, email, passwd) {
  const label = maskEmail(email);

  // 1) 登录
  const login = await httpRetry("post", base + "/auth/login", {
    "Content-Type": "application/json",
    "Accept": "application/json, text/plain, */*",
    "Origin": base,
    "Referer": base + "/auth/login",
    "X-Requested-With": "XMLHttpRequest",
    "User-Agent": UA,
  }, JSON.stringify({ email: email, passwd: passwd, remember_me: "on", code: "" }));

  if (login.error) return "❌ [" + label + "] 登录网络错误: " + login.error;
  const loginJson = parseJson(login.data);
  if (!loginJson || loginJson.ret !== 1) {
    const msg = loginJson ? String(loginJson.msg || "") : "";
    console.log("[69YunCheckin] " + label + " 登录失败 status=" + login.status + " msg=" + msg.slice(0, 60));
    return "❌ [" + label + "] 登录失败" + (msg ? ": " + msg : " (status=" + login.status + ")") +
      "，请检查模块参数里的邮箱/密码";
  }
  const cookie = cookieFromSetCookie(login.headers);
  if (!cookie) return "⚠️ [" + label + "] 登录成功但没拿到 Cookie，站点可能改了登录方式";

  // 2) 签到
  const res = await httpRetry("post", base + "/user/checkin", {
    "Cookie": cookie,
    "Content-Type": "application/json",
    "Accept": "application/json, text/plain, */*",
    "Origin": base,
    "Referer": base + "/user",
    "X-Requested-With": "XMLHttpRequest",
    "User-Agent": UA,
  }, "{}");

  if (res.error) return "❌ [" + label + "] 签到网络错误: " + res.error;
  const json = parseJson(res.data);
  if (!json || json.ret === undefined) {
    return "⚠️ [" + label + "] 签到接口返回异常 (status=" + res.status + ")，站点可能改了接口";
  }
  const msg = String(json.msg || "");
  console.log("[69YunCheckin] " + label + " status=" + res.status + " ret=" + json.ret + " msg=" + msg.slice(0, 60));
  const info = await fetchInfo(base, cookie);
  if (json.ret === 1) return "✅ [" + label + "] " + (msg || "签到成功") + info;
  if (/已经签到|已签到|签到过了/.test(msg)) return "☑️ [" + label + "] " + msg + info;
  return "❌ [" + label + "] " + (msg || ("签到失败 ret=" + json.ret)) + info;
}

(async () => {
  const args = readArgs();
  let host = String(args.host || "69yun69.com").trim()
    .replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!/^[A-Za-z0-9.\-]+$/.test(host)) host = "69yun69.com";
  const base = "https://" + host;

  const accounts = [];
  for (const n of ["1", "2", "3"]) {
    const email = String(args["email" + n] || "").trim();
    const passwd = String(args["passwd" + n] || "");
    if (email && passwd) accounts.push({ email, passwd });
  }
  if (accounts.length === 0 && args.email && args.passwd) {
    accounts.push({ email: String(args.email).trim(), passwd: String(args.passwd) });
  }

  if (accounts.length === 0) {
    $notification.post("69云自动签到", "还没填账号",
      "打开模块参数，填「账号1邮箱」和「账号1密码」后手动运行一次 69Yun Checkin 验证");
    $done();
    return;
  }

  const results = [];
  for (let i = 0; i < accounts.length; i++) {
    try {
      results.push("#" + (i + 1) + " " + await checkinOne(base, accounts[i].email, accounts[i].passwd));
    } catch (e) {
      results.push("#" + (i + 1) + " ❌ 异常: " + e.message);
    }
    if (i < accounts.length - 1) await sleep(1500);
  }
  $notification.post("69云每日签到汇总", "共执行 " + accounts.length + " 个账号", results.join("\n"));
  $done();
})();
