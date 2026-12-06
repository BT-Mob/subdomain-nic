import { Hono } from "hono";
import type { Env } from "./lib/env";
import { authRoutes } from "./routes/auth";
import { adminAuthRoutes } from "./routes/admin-auth";
import { pointsRoutes } from "./routes/points";
import { domainRoutes } from "./routes/domains";
import { adminRoutes } from "./routes/admin";
import { scanDomains } from "./lib/scheduler";
import { isAdminAuthed } from "./lib/admin-session";

const app = new Hono<{ Bindings: Env }>();

// Health check.
app.get("/api/health", (c) => c.json({ ok: true, site: c.env.SITE_NAME }));

// Placeholder front page (replace with the real UI later).
app.get("/", (c) =>
  c.html(`<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${c.env.SITE_NAME}</title>
<style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;margin:0}.wrap{max-width:720px;margin:0 auto;padding:2rem}a{color:#93c5fd}.card{background:#1e293b;border-radius:12px;padding:1.25rem;margin-top:1rem}button{background:#2563eb;color:#fff;border:0;border-radius:8px;padding:.6rem 1rem;cursor:pointer}</style>
</head><body><div class="wrap"><h1>${c.env.SITE_NAME}</h1>
<div class="card"><p>使用 OIDC 账号登录后即可申请子域名、管理解析、签到获取积分。</p>
<a href="/auth/login"><button>登录 / 注册</button></a></div>
<div class="card"><p>登录后接口：</p><ul>
<li><code>GET /api/points/me</code> 积分与邀请码</li>
<li><code>POST /api/points/checkin</code> 每日签到</li>
<li><code>GET /api/domains</code> 我的域名</li>
<li><code>POST /api/domains</code> 申请子域名（record / delegated）</li>
</ul></div></div></body></html>`)
);

// Auth (OIDC) and admin password auth.
app.route("/auth", authRoutes);
app.route("/", adminAuthRoutes);

// Front-end user APIs.
app.route("/api/points", pointsRoutes);
app.route("/api/domains", domainRoutes);

// Admin APIs.
app.route("/api/admin", adminRoutes);

// Simple admin dashboard HTML shell (data loaded from /api/admin/*).
app.get("/admin", async (c) => {
  const ok = await isAdminAuthed(c.env, c.req.header("Cookie"));
  if (!ok) return c.redirect("/admin/login", 302);
  return c.html(DASHBOARD_PAGE);
});

app.notFound((c) => c.json({ error: "not found" }, 404));

const DASHBOARD_PAGE = `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Admin</title>
<style>
body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;margin:0}
header{padding:1rem 1.5rem;background:#1e293b;display:flex;justify-content:space-between;align-items:center}
main{padding:1.5rem;display:grid;gap:1rem}
section{background:#1e293b;border-radius:12px;padding:1rem}
table{width:100%;border-collapse:collapse;font-size:.85rem}
th,td{padding:.5rem;text-align:left;border-bottom:1px solid #334155}
button{background:#2563eb;color:#fff;border:0;border-radius:8px;padding:.4rem .8rem;cursor:pointer}
a{color:#93c5fd}
</style></head><body>
<header><strong>后台管理</strong>
<form method="post" action="/api/admin/logout"><button>退出</button></form></header>
<main>
<section><h3>用户</h3><table id="users"><thead><tr><th>ID</th><th>昵称</th><th>邮箱</th><th>积分</th><th>域名数</th><th>状态</th></tr></thead><tbody></tbody></table></section>
<section><h3>域名</h3><table id="domains"><thead><tr><th>域名</th><th>模式</th><th>状态</th><th>到期</th><th>归属</th></tr></thead><tbody></tbody></table></section>
</main>
<script>
async function load(){
  const u = await fetch('/api/admin/users').then(r=>r.json());
  const ub = document.querySelector('#users tbody');
  ub.innerHTML = u.users.map(function(x){
    return '<tr><td>'+x.id+'</td><td>'+(x.nickname||'')+'</td><td>'+(x.email||'')+'</td><td>'+x.points+'</td><td>'+x.domain_count+'</td><td>'+x.status+'</td></tr>';
  }).join('');
  const d = await fetch('/api/admin/domains').then(r=>r.json());
  const db = document.querySelector('#domains tbody');
  db.innerHTML = d.domains.map(function(x){
    return '<tr><td>'+x.fqdn+'</td><td>'+x.mode+'</td><td>'+x.status+'</td><td>'+x.expires_at+'</td><td>'+(x.owner_name||x.owner_email||'')+'</td></tr>';
  }).join('');
}
load();
</script></body></html>`;

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return app.fetch(request, env, ctx);
  },
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(scanDomains(env));
  },
};
