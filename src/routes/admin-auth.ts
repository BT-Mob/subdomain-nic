import { Hono } from "hono";
import type { Env } from "../lib/env";
import { checkAdminPassword, createAdminCookie, clearAdminCookie, isAdminAuthed } from "../lib/admin-session";

export const adminAuthRoutes = new Hono<{ Bindings: Env }>();

const LOGIN_PAGE = `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Admin Login</title>
<style>
body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;display:flex;min-height:100vh;align-items:center;justify-content:center}
form{background:#1e293b;padding:2rem;border-radius:12px;width:320px;box-shadow:0 10px 30px rgba(0,0,0,.4)}
h1{font-size:1.1rem;margin:0 0 1rem}
input{width:100%;padding:.6rem;border-radius:8px;border:1px solid #334155;background:#0f172a;color:#e2e8f0;margin-bottom:1rem}
button{width:100%;padding:.65rem;border:0;border-radius:8px;background:#2563eb;color:#fff;cursor:pointer}
.err{color:#f87171;font-size:.85rem;margin-bottom:.75rem}
</style></head><body>
<form method="post" action="/api/admin/login">
<h1>后台登录</h1>
<div class="err">{{ERROR}}</div>
<input type="password" name="password" placeholder="管理员密码" autofocus required>
<button type="submit">登录</button>
</form></body></html>`;

adminAuthRoutes.get("/login", async (c) => {
  if (await isAdminAuthed(c.env, c.req.header("Cookie"))) return c.redirect("/admin", 302);
  return c.html(LOGIN_PAGE.replace("{{ERROR}}", c.req.query("error") ? "密码错误" : ""));
});

adminAuthRoutes.post("/api/admin/login", async (c) => {
  let password = "";
  const contentType = c.req.header("Content-Type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      const json = await c.req.json<{ password?: string }>();
      password = String(json.password ?? "");
    } catch {
      password = "";
    }
  } else {
    const body = await c.req.formData();
    password = String(body.get("password") ?? "");
  }
  if (!checkAdminPassword(c.env, password)) {
    return c.redirect("/admin/login?error=1", 302);
  }
  const cookie = await createAdminCookie(c.env);
  c.header("Set-Cookie", cookie);
  return c.redirect("/admin", 302);
});

adminAuthRoutes.post("/api/admin/logout", async (c) => {
  c.header("Set-Cookie", clearAdminCookie());
  return c.redirect("/admin/login", 302);
});
