const DEFAULT_TRANSACTIONS = [
  { id: "seed-1", type: "expense", category: "餐饮", icon: "🍜", amount: 28, account: "招行储蓄卡", note: "便利店午餐", date: todayText() },
  { id: "seed-2", type: "expense", category: "交通", icon: "🚇", amount: 5, account: "支付宝", note: "地铁通勤", date: todayText() },
  { id: "seed-3", type: "expense", category: "购物", icon: "🛒", amount: 89.5, account: "微信支付", note: "超市日用品", date: "2026-06-24" },
  { id: "seed-4", type: "expense", category: "娱乐", icon: "🎮", amount: 76, account: "支付宝", note: "电影票", date: "2026-06-23" },
  { id: "seed-5", type: "income", category: "工资", icon: "💼", amount: 12000, account: "招行储蓄卡", note: "6月工资", date: "2026-06-20" },
  { id: "seed-6", type: "expense", category: "餐饮", icon: "🍜", amount: 168, account: "微信支付", note: "朋友聚餐", date: "2026-06-19" },
  { id: "seed-7", type: "expense", category: "居住", icon: "🏠", amount: 2800, account: "招行储蓄卡", note: "房租", date: "2026-06-18" },
  { id: "seed-8", type: "income", category: "兼职", icon: "🎯", amount: 1200, account: "支付宝", note: "周末项目", date: "2026-06-16" }
];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith("/api/")) {
        return await handleApi(request, env, url.pathname);
      }
      return env.ASSETS.fetch(request);
    } catch (error) {
      return json({ error: error.message || "服务器错误" }, 500);
    }
  }
};

async function handleApi(request, env, pathname) {
  if (!env.DB) return json({ error: "D1 数据库未绑定，请检查 wrangler.toml" }, 500);

  if (request.method === "POST" && pathname === "/api/auth/register") {
    const body = await readJson(request);
    const name = String(body.name || "").trim();
    const account = String(body.account || "").trim();
    const password = String(body.password || "");
    if (!name || !account || password.length < 6) {
      return json({ error: "昵称、账号和至少 6 位密码为必填项" }, 400);
    }

    const exists = await env.DB.prepare("SELECT id FROM users WHERE lower(account) = lower(?)").bind(account).first();
    if (exists) return json({ error: "该账号已注册，请直接登录" }, 409);

    const passwordData = await hashPassword(password);
    const user = {
      id: crypto.randomUUID(),
      name,
      account,
      created_at: new Date().toISOString()
    };

    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO users (id, name, account, password_salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)"
      ).bind(user.id, user.name, user.account, passwordData.salt, passwordData.hash, user.created_at),
      ...DEFAULT_TRANSACTIONS.map((item) => env.DB.prepare(
        "INSERT INTO transactions (id, user_id, type, category, icon, amount, account, note, date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(`${user.id}-${item.id}`, user.id, item.type, item.category, item.icon, item.amount, item.account, item.note, item.date, new Date().toISOString()))
    ]);

    const token = await createSession(env, user.id);
    return withSession(json({ user: safeUser(user) }, 201), token);
  }

  if (request.method === "POST" && pathname === "/api/auth/login") {
    const body = await readJson(request);
    const account = String(body.account || "").trim();
    const password = String(body.password || "");
    const user = await env.DB.prepare("SELECT * FROM users WHERE lower(account) = lower(?)").bind(account).first();
    if (!user) return json({ error: "账号或密码不正确" }, 401);

    const valid = await verifyPassword(password, user.password_salt, user.password_hash);
    if (!valid) return json({ error: "账号或密码不正确" }, 401);

    const token = await createSession(env, user.id);
    return withSession(json({ user: safeUser(user) }), token);
  }

  if (request.method === "POST" && pathname === "/api/auth/logout") {
    const token = getCookie(request, "gx_session");
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
    const response = json({ ok: true });
    response.headers.append("Set-Cookie", "gx_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0");
    return response;
  }

  if (request.method === "GET" && pathname === "/api/me") {
    const user = await currentUser(request, env);
    if (!user) return json({ error: "请先登录" }, 401);
    return json({ user: safeUser(user) });
  }

  const user = await currentUser(request, env);
  if (!user) return json({ error: "请先登录" }, 401);

  if (request.method === "POST" && pathname === "/api/me/avatar") {
    const body = await readJson(request);
    const avatar = String(body.avatar || "");
    if (!avatar.startsWith("data:image/")) {
      return json({ error: "请上传有效图片" }, 400);
    }
    if (avatar.length > 180000) {
      return json({ error: "头像图片过大，请选择更小的图片" }, 400);
    }
    await env.DB.prepare("UPDATE users SET avatar = ? WHERE id = ?").bind(avatar, user.id).run();
    return json({ user: safeUser({ ...user, avatar }) });
  }

  if (request.method === "GET" && pathname === "/api/transactions") {
    const { results } = await env.DB.prepare(
      "SELECT id, type, category, icon, amount, account, note, date, created_at AS createdAt FROM transactions WHERE user_id = ? ORDER BY date DESC, created_at DESC"
    ).bind(user.id).all();
    return json({ transactions: results });
  }

  if (request.method === "POST" && pathname === "/api/transactions") {
    const body = await readJson(request);
    const amount = Number(body.amount);
    const type = body.type === "income" ? "income" : "expense";
    const category = String(body.category || "").trim();
    if (!amount || amount <= 0 || !category) {
      return json({ error: "金额和分类为必填项" }, 400);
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

    await env.DB.prepare(
      "INSERT INTO transactions (id, user_id, type, category, icon, amount, account, note, date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).bind(transaction.id, user.id, transaction.type, transaction.category, transaction.icon, transaction.amount, transaction.account, transaction.note, transaction.date, transaction.createdAt).run();

    return json({ transaction }, 201);
  }

  const deleteMatch = pathname.match(/^\/api\/transactions\/([^/]+)$/);
  if (request.method === "DELETE" && deleteMatch) {
    const result = await env.DB.prepare("DELETE FROM transactions WHERE id = ? AND user_id = ?").bind(decodeURIComponent(deleteMatch[1]), user.id).run();
    if (!result.meta.changes) return json({ error: "账单不存在" }, 404);
    return json({ ok: true });
  }

  if (request.method === "GET" && pathname === "/api/stats") {
    const summary = await env.DB.prepare(
      "SELECT type, COALESCE(SUM(amount), 0) AS amount FROM transactions WHERE user_id = ? GROUP BY type"
    ).bind(user.id).all();
    const income = summary.results.find((item) => item.type === "income")?.amount || 0;
    const expense = summary.results.find((item) => item.type === "expense")?.amount || 0;
    const byCategory = await env.DB.prepare(
      "SELECT category, COALESCE(SUM(amount), 0) AS amount FROM transactions WHERE user_id = ? AND type = 'expense' GROUP BY category ORDER BY amount DESC"
    ).bind(user.id).all();
    return json({ income, expense, balance: income - expense, byCategory: byCategory.results });
  }

  return json({ error: "接口不存在" }, 404);
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

function json(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function safeUser(user) {
  return {
    id: user.id,
    name: user.name,
    account: user.account,
    avatar: user.avatar || "",
    createdAt: user.created_at || user.createdAt
  };
}

async function createSession(env, userId) {
  const token = crypto.randomUUID() + crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"
  ).bind(token, userId, new Date().toISOString(), new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()).run();
  return token;
}

async function currentUser(request, env) {
  const token = getCookie(request, "gx_session");
  if (!token) return null;
  const row = await env.DB.prepare(
    "SELECT users.* FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token = ? AND sessions.expires_at > ?"
  ).bind(token, new Date().toISOString()).first();
  return row || null;
}

function withSession(response, token) {
  response.headers.append("Set-Cookie", `gx_session=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800`);
  return response;
}

function getCookie(request, name) {
  const cookies = request.headers.get("Cookie") || "";
  const item = cookies.split(";").map((cookie) => cookie.trim()).find((cookie) => cookie.startsWith(`${name}=`));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : "";
}

async function hashPassword(password, salt = randomHex(16)) {
  const encoded = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return { salt, hash: bufferToHex(digest) };
}

async function verifyPassword(password, salt, expectedHash) {
  const data = await hashPassword(password, salt);
  return data.hash === expectedHash;
}

function randomHex(length) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
}

function bufferToHex(buffer) {
  return [...new Uint8Array(buffer)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

function todayText() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}
