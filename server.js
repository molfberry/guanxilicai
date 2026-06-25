const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = __dirname;
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml; charset=utf-8",
  ".ico": "image/x-icon",
  ".md": "text/markdown; charset=utf-8"
};

const defaultTransactions = [
  { id: "seed-1", type: "expense", category: "餐饮", icon: "🍜", amount: 28, account: "招行储蓄卡", note: "便利店午餐", date: todayText() },
  { id: "seed-2", type: "expense", category: "交通", icon: "🚇", amount: 5, account: "支付宝", note: "地铁通勤", date: todayText() },
  { id: "seed-3", type: "expense", category: "购物", icon: "🛒", amount: 89.5, account: "微信支付", note: "超市日用品", date: "2026-06-24" },
  { id: "seed-4", type: "expense", category: "娱乐", icon: "🎮", amount: 76, account: "支付宝", note: "电影票", date: "2026-06-23" },
  { id: "seed-5", type: "income", category: "工资", icon: "💼", amount: 12000, account: "招行储蓄卡", note: "6月工资", date: "2026-06-20" },
  { id: "seed-6", type: "expense", category: "餐饮", icon: "🍜", amount: 168, account: "微信支付", note: "朋友聚餐", date: "2026-06-19" },
  { id: "seed-7", type: "expense", category: "居住", icon: "🏠", amount: 2800, account: "招行储蓄卡", note: "房租", date: "2026-06-18" },
  { id: "seed-8", type: "income", category: "兼职", icon: "🎯", amount: 1200, account: "支付宝", note: "周末项目", date: "2026-06-16" }
];

function todayText() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function ensureDb() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    writeDb({ users: [], sessions: {}, transactions: {} });
  }
}

function readDb() {
  ensureDb();
  return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
}

function writeDb(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), "utf8");
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(payload));
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

function parseCookies(req) {
  return Object.fromEntries((req.headers.cookie || "").split(";").filter(Boolean).map((item) => {
    const [key, ...value] = item.trim().split("=");
    return [decodeURIComponent(key), decodeURIComponent(value.join("="))];
  }));
}

function setSessionCookie(res, token) {
  res.setHeader("Set-Cookie", `gx_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`);
}

function clearSessionCookie(res) {
  res.setHeader("Set-Cookie", "gx_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

function safeUser(user) {
  return {
    id: user.id,
    name: user.name,
    account: user.account,
    createdAt: user.createdAt
  };
}

function getCurrentUser(req, db) {
  const token = parseCookies(req).gx_session;
  if (!token) return null;
  const session = db.sessions[token];
  if (!session || new Date(session.expiresAt).getTime() < Date.now()) return null;
  return db.users.find((user) => user.id === session.userId) || null;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        req.destroy();
        reject(new Error("请求内容过大"));
      }
    });
    req.on("end", () => {
      if (!body) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("JSON 格式不正确"));
      }
    });
    req.on("error", reject);
  });
}

function normalizeAccount(account) {
  return String(account || "").trim().toLowerCase();
}

function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  db.sessions[token] = {
    userId,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
  };
  return token;
}

function getUserTransactions(db, userId) {
  if (!db.transactions[userId]) {
    db.transactions[userId] = defaultTransactions.map((item) => ({ ...item }));
  }
  return db.transactions[userId].sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

function calculateStats(transactions) {
  const income = transactions.filter((item) => item.type === "income").reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const expense = transactions.filter((item) => item.type === "expense").reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const byCategory = {};
  transactions.filter((item) => item.type === "expense").forEach((item) => {
    byCategory[item.category] = (byCategory[item.category] || 0) + Number(item.amount || 0);
  });
  return {
    income,
    expense,
    balance: income - expense,
    byCategory: Object.entries(byCategory)
      .map(([category, amount]) => ({ category, amount }))
      .sort((a, b) => b.amount - a.amount)
  };
}

async function handleApi(req, res, pathname) {
  const db = readDb();

  if (req.method === "POST" && pathname === "/api/auth/register") {
    const body = await readBody(req);
    const name = String(body.name || "").trim();
    const account = String(body.account || "").trim();
    const password = String(body.password || "");
    if (!name || !account || password.length < 6) {
      sendError(res, 400, "昵称、账号和至少 6 位密码为必填项");
      return;
    }
    if (db.users.some((user) => normalizeAccount(user.account) === normalizeAccount(account))) {
      sendError(res, 409, "该账号已注册，请直接登录");
      return;
    }
    const passwordData = hashPassword(password);
    const user = {
      id: crypto.randomUUID(),
      name,
      account,
      passwordSalt: passwordData.salt,
      passwordHash: passwordData.hash,
      createdAt: new Date().toISOString()
    };
    db.users.push(user);
    db.transactions[user.id] = defaultTransactions.map((item) => ({ ...item }));
    const token = createSession(db, user.id);
    writeDb(db);
    setSessionCookie(res, token);
    sendJson(res, 201, { user: safeUser(user) });
    return;
  }

  if (req.method === "POST" && pathname === "/api/auth/login") {
    const body = await readBody(req);
    const account = String(body.account || "").trim();
    const password = String(body.password || "");
    const user = db.users.find((item) => normalizeAccount(item.account) === normalizeAccount(account));
    if (!user) {
      sendError(res, 401, "账号或密码不正确");
      return;
    }
    const passwordData = hashPassword(password, user.passwordSalt);
    if (passwordData.hash !== user.passwordHash) {
      sendError(res, 401, "账号或密码不正确");
      return;
    }
    const token = createSession(db, user.id);
    writeDb(db);
    setSessionCookie(res, token);
    sendJson(res, 200, { user: safeUser(user) });
    return;
  }

  if (req.method === "POST" && pathname === "/api/auth/logout") {
    const token = parseCookies(req).gx_session;
    if (token) delete db.sessions[token];
    writeDb(db);
    clearSessionCookie(res);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === "GET" && pathname === "/api/me") {
    const user = getCurrentUser(req, db);
    if (!user) {
      sendError(res, 401, "请先登录");
      return;
    }
    sendJson(res, 200, { user: safeUser(user) });
    return;
  }

  const user = getCurrentUser(req, db);
  if (!user) {
    sendError(res, 401, "请先登录");
    return;
  }

  if (req.method === "GET" && pathname === "/api/transactions") {
    sendJson(res, 200, { transactions: getUserTransactions(db, user.id) });
    return;
  }

  if (req.method === "POST" && pathname === "/api/transactions") {
    const body = await readBody(req);
    const amount = Number(body.amount);
    const type = body.type === "income" ? "income" : "expense";
    const category = String(body.category || "").trim();
    if (!amount || amount <= 0 || !category) {
      sendError(res, 400, "金额和分类为必填项");
      return;
    }
    const transaction = {
      id: crypto.randomUUID(),
      type,
      category,
      icon: String(body.icon || "📌"),
      amount: Math.round(amount * 100) / 100,
      account: String(body.account || "默认账户"),
      note: String(body.note || ""),
      date: String(body.date || todayText()),
      createdAt: new Date().toISOString()
    };
    getUserTransactions(db, user.id);
    db.transactions[user.id].unshift(transaction);
    writeDb(db);
    sendJson(res, 201, { transaction });
    return;
  }

  const deleteMatch = pathname.match(/^\/api\/transactions\/([^/]+)$/);
  if (req.method === "DELETE" && deleteMatch) {
    getUserTransactions(db, user.id);
    const id = decodeURIComponent(deleteMatch[1]);
    const before = db.transactions[user.id].length;
    db.transactions[user.id] = db.transactions[user.id].filter((item) => item.id !== id);
    if (db.transactions[user.id].length === before) {
      sendError(res, 404, "账单不存在");
      return;
    }
    writeDb(db);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === "GET" && pathname === "/api/stats") {
    sendJson(res, 200, calculateStats(getUserTransactions(db, user.id)));
    return;
  }

  sendError(res, 404, "接口不存在");
}

function serveStatic(req, res, pathname) {
  const cleanPath = pathname === "/" ? "/index.html" : pathname;
  const decodedPath = decodeURIComponent(cleanPath);
  if (decodedPath.startsWith("/data/") || decodedPath === "/data") {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }
  const requested = path.normalize(path.join(PUBLIC_DIR, decodedPath));
  if (!requested.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.readFile(requested, (error, content) => {
    if (error) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("页面不存在");
      return;
    }
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[path.extname(requested)] || "application/octet-stream",
      "Cache-Control": "no-cache"
    });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url.pathname);
      return;
    }
    serveStatic(req, res, url.pathname);
  } catch (error) {
    sendError(res, 500, error.message || "服务器错误");
  }
});

ensureDb();
server.listen(PORT, () => {
  console.log(`冠希理财后端已启动：http://localhost:${PORT}`);
});
