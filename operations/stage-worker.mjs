import { DurableObject } from "cloudflare:workers";

import {
  authenticate,
  bridgeSecret,
  exchange,
  getSession,
  loginRequest,
  protectedRequest,
} from "./admin-auth.mjs";
import { ingest } from "./imports.mjs";
import { portalHTML } from "./portal-ui.mjs";
import { query } from "./portal.mjs";
import {
  administrators,
  hash,
  owner,
  servePortal,
  trustedGateway,
} from "./portal.mjs";
import { restrictedRoute } from "./restricted-routes.mjs";
import { identity } from "./room-access.mjs";
import { createProjectRoom } from "./room-setup.mjs";

const host = "dealroom-staging.quoindata.com";
const origin = "https://" + host;
// The current Papermark image binds one operator per running container.
// Named instances provide isolated login exchanges. The shared application
// verifies their NextAuth sessions with the same server-side session secret.
// Fresh names prevent reuse of a running container with the pre-cutover image and login.
const instanceName = (email) =>
  email === owner ? "admin-otp-permissions-v2" : "operator-permissions-v2:" + email;
export class Dealroom extends DurableObject {
  async createProject(team, name, cookie) {
    const request = (path, data) =>
      this.fetch(
        new Request(origin + path, {
          method: data ? "POST" : "GET",
          headers: {
            Cookie: cookie,
            Origin: origin,
            "Content-Type": "application/json",
          },
          body: data ? JSON.stringify(data) : undefined,
        }),
      );
    return createProjectRoom(this.ctx.storage, request, team, name);
  }
  async enrollment(email) {
    const rows = await query(
      this.env,
      "SELECT user_id,team,epoch,is_owner FROM investor.active_operators WHERE email=$1 ORDER BY team",
      [email],
    );
    if (
      !rows.length ||
      rows.some(
        (r) =>
          r.user_id !== rows[0].user_id || r.is_owner !== (email === owner),
      )
    )
      return null;
    return JSON.stringify(rows.map((r) => [r.user_id, r.team, r.epoch]));
  }
  async adminLogin(body, entry) {
    return authenticate(
      this.ctx.storage,
      this.env,
      body,
      entry,
      async (email, stamp) => {
        const ns = this.env.ROOM;
        const issuer =
          email === owner ? this : ns.get(ns.idFromName(instanceName(email)));
        const cookie = await exchange(
          issuer,
          origin,
          this.env.SESSION_SECRET,
          email,
        );
        const actor = await this.resolveActor(cookie);
        if (
          !actor ||
          actor.email !== email ||
          JSON.stringify(
            actor.teams.map((t) => [actor.id, t.team, t.epoch]),
          ) !== stamp
        )
          throw Error("Unenrolled operator");
        return { cookie, actor };
      },
      (email) => this.enrollment(email),
    );
  }
  async resolveActor(cookie) {
    const response = await this.fetch(
      new Request(origin + "/api/auth/session", {
        headers: { Cookie: cookie },
      }),
    );
    if (!response.ok) return null;
    const { user } = await response.json();
    if (!administrators.includes(user?.email)) return null;
    return identity(
      (sql, ...params) => query(this.env, sql, params),
      user,
      owner,
    );
  }
  async adminSession(key, revoke) {
    const stored = await getSession(this.ctx.storage, key, revoke);
    if (!stored?.cookie || !stored.actor) return null;
    const actor = await this.resolveActor(stored.cookie);
    if (!actor || JSON.stringify(actor) !== JSON.stringify(stored.actor))
      return null;
    return stored.cookie;
  }
  async fetch(request) {
    const c = this.ctx.container;
    const gate = await hash(await bridgeSecret(this.env.SESSION_SECRET));
    if (!c.running) {
      const operator = administrators.find(
        (email) =>
          this.env.ROOM.idFromName(instanceName(email)).toString() ===
          this.ctx.id.toString(),
      );
      if (!operator) throw Error("Unknown operator instance");
      c.start({
        image: c.images.staging,
        instance: "basic",
        enableInternet: true,
        env: {
          NEXTAUTH_URL: origin,
          NEXTAUTH_URL_INTERNAL: "http://127.0.0.1:8080",
          NEXT_PUBLIC_APP_BASE_HOST: host,
          NEXT_PUBLIC_BASE_URL: origin,
          NEXTAUTH_SECRET: this.env.SESSION_SECRET,
          INBOX_AUTH_HASH: gate,
          OPERATOR_EMAIL: operator,
          POSTGRES_PRISMA_URL: this.env.DATABASE,
          POSTGRES_PRISMA_URL_NON_POOLING: this.env.DATABASE,
          HANKO_API_KEY: "disabled",
          NEXT_PUBLIC_HANKO_TENANT_ID: "disabled",
          OPENAI_API_KEY: "disabled",
          STRIPE_SECRET_KEY: "disabled",
          NEXT_PRIVATE_DOCUMENT_PASSWORD_KEY: this.env.DOCUMENT_SECRET,
          NEXT_PUBLIC_UPLOAD_TRANSPORT: "s3",
          NEXT_PRIVATE_UPLOAD_REGION: "auto",
          NEXT_PRIVATE_UPLOAD_BUCKET: "irg-dealroom-staging-files",
          NEXT_PRIVATE_UPLOAD_ENDPOINT: origin,
          NEXT_PRIVATE_UPLOAD_ACCESS_KEY_ID: "local-adapter",
          NEXT_PRIVATE_UPLOAD_SECRET_ACCESS_KEY: this.env.ADAPTER_SECRET,
        },
      });
    }
    await c.setInactivityTimeout(180000);
    const port = c.getTcpPort(8080);
    let ready = false;
    for (let i = 0; i < 50; i++) {
      try {
        const test = await port.fetch("http://localhost:8080/login", {
          method: "HEAD",
          headers: { Host: host },
        });
        if (test.status < 500) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 400));
    }
    if (!ready)
      return new Response("Staging is starting. Reload shortly.", {
        status: 503,
      });
    const url = new URL(request.url);
    const headers = new Headers(request.headers);
    headers.delete("X-IRG-Gateway");
    headers.delete("X-IRG-Entry");
    headers.delete("X-IRG-Client");
    if (url.pathname !== "/api/auth/callback/credentials")
      headers.delete("Authorization");
    if (headers.has("Cookie"))
      headers.set(
        "Cookie",
        headers
          .get("Cookie")
          .split(";")
          .filter((v) => !v.trim().startsWith("__Host-investor="))
          .join(";"),
      );
    headers.set("Host", host);
    headers.set("X-Forwarded-Host", host);
    headers.set("X-Forwarded-Proto", "https");
    const upstream = await port.fetch(
      "http://localhost:8080" + url.pathname + url.search,
      {
        method: request.method,
        headers,
        body: request.body,
        redirect: "manual",
      },
    );
    const response = new Response(upstream.body, upstream);
    const location = response.headers.get("Location");
    if (location)
      response.headers.set(
        "Location",
        location.replace(
          /^https?:\/\/(localhost|container|127\.0\.0\.1)(:8080)?\//,
          origin + "/",
        ),
      );
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return response;
  }
}
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.hostname !== host || url.protocol !== "https:")
      return new Response(null, { status: 404 });
    if (url.pathname.startsWith("/brand/")) {
      const name = url.pathname.slice(7);
      const type = new Map([
        ["logo.svg", "image/svg+xml"],
        ["favicon.svg", "image/svg+xml"],
        ["hero.webp", "image/webp"],
        ["plant.webp", "image/webp"],
        ["campus.webp", "image/webp"],
        ["hall.webp", "image/webp"],
        ["substation.webp", "image/webp"],
        ["frame6b.webp", "image/webp"],
        ["inter-tight-latin.woff2", "font/woff2"],
      ]).get(name);
      if (!type || req.method !== "GET")
        return new Response(null, { status: 404 });
      const asset = await env.FILES.get("portal-brand/" + name);
      if (!asset) return new Response(null, { status: 404 });
      return new Response(asset.body, {
        headers: {
          "Content-Type": type,
          "Cache-Control": "public,max-age=86400",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'",
        },
      });
    }
    // Public brand assets above contain no customer data. Never expose a
    // second login, Papermark routes or investor APIs on the direct origin.
    if (!(await trustedGateway(req, env)))
      return new Response(null, { status: 403 });
    if (url.pathname === "/investor")
      return servePortal(req, env, null, origin, false, ctx);
    if (
      url.pathname === "/access" &&
      url.searchParams.get("action") === "ingest"
    ) {
      return ingest(req, env, query, hash, administrators);
    }
    const room = env.ROOM.get(env.ROOM.idFromName(instanceName(owner)));
    if (url.pathname === "/login") {
      if (req.method === "GET") {
        const page = portalHTML("login");
        page.headers.set("X-IRG-Site", "dealroom");
        return page;
      }
      return loginRequest(req, room, origin);
    }
    if (req.method === "GET" && url.pathname === "/")
      return Response.redirect(origin + "/investor", 302);
    if (
      !["GET", "HEAD"].includes(req.method) &&
      req.headers.get("Origin") !== origin
    )
      return new Response(null, { status: 403 });
    if (url.pathname.startsWith("/api/auth/callback/"))
      return new Response(null, { status: 403 });
    const isPage =
      req.method === "GET" &&
      ((url.pathname === "/access" && !url.search) ||
        (!url.pathname.startsWith("/api/") &&
          req.headers.get("Accept")?.includes("text/html")));
    req = await protectedRequest(req, room);
    if (!req) {
      if (isPage)
        return new Response(null, {
          status: 303,
          headers: { Location: origin + "/login", "Cache-Control": "no-store" },
        });
      return Response.json(
        { error: "Sign in first." },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      );
    }
    if (url.pathname === "/access")
      return servePortal(req, env, room, origin, true);
    const session = await room.fetch(
      new Request(origin + "/api/auth/session", {
        headers: { Cookie: req.headers.get("Cookie") || "" },
      }),
    );
    const email = session.ok && (await session.json()).user?.email;
    if (!administrators.includes(email))
      return new Response(null, { status: 403 });
    {
      const response = await restrictedRoute(
        req,
        email,
        (sql, ...args) => query(env, sql, args),
        room,
        env.FILES,
        origin,
        email === owner,
      );
      if (response) {
        response.headers.set("Cache-Control", "private, no-store");
        return response;
      }
    }
    // The S3 adapter supplies paths only. Reauthorize
    // every object request against the live session and current team membership.
    const prefix = "/irg-dealroom-staging-files/";
    if (url.pathname.startsWith(prefix)) {
      const key = decodeURIComponent(url.pathname.slice(prefix.length));
      const parts = key.split("/");
      const reject = (status) => new Response(null, { status });
      if (
        parts.length !== 3 ||
        parts.some((p) => !p || p === "." || p === "..") ||
        !/^[a-z0-9_-]+$/i.test(parts[1])
      )
        return reject(400);
      if (!["GET", "HEAD"].includes(req.method)) return reject(405);
      const session = await room.fetch(
        new Request(origin + "/api/teams", {
          headers: { Cookie: req.headers.get("Cookie") || "" },
        }),
      );
      if (!session.ok || !(await session.json()).some((t) => t.id === parts[0]))
        return reject(403);
      const obj = await env.FILES.get(key, { range: req.headers });
      if (!obj) return reject(404);
      const h = new Headers({
        "Content-Type": "application/pdf",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": "sandbox",
        "Accept-Ranges": "bytes",
        ETag: obj.httpEtag,
      });
      if (req.headers.has("Range") && obj.range) {
        const { offset, length } = obj.range;
        h.set(
          "Content-Range",
          "bytes " + offset + "-" + (offset + length - 1) + "/" + obj.size,
        );
        h.set("Content-Length", String(length));
      } else h.set("Content-Length", String(obj.size));
      return new Response(req.method === "HEAD" ? null : obj.body, {
        headers: h,
        status: req.headers.has("Range") && obj.range ? 206 : 200,
      });
    }
    return new Response(null, { status: 403 });
  },
};
