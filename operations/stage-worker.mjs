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
import { createProjectRoom } from "./room-setup.mjs";
import {
  administrators,
  hash,
  owner,
  servePortal,
  trustedGateway,
} from "./portal.mjs";

const host = "dealroom-staging.quoindata.com";
const origin = "https://" + host;
// The current Papermark image binds one operator per running container.
// Named instances provide isolated login exchanges. The shared application
// verifies their NextAuth sessions with the same server-side session secret.
const instanceName = (email) =>
  email === owner ? "admin-otp-v1" : "operator-v1:" + email;
export class Dealroom extends DurableObject {
  async createProject(team, name, cookie) {
    const request = (path, data) =>
      this.fetch(
        new Request(origin + path, {
          method: data ? "POST" : "GET",
          headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" },
          body: data ? JSON.stringify(data) : undefined,
        }),
      );
    return createProjectRoom(this.ctx.storage, request, team, name);
  }
  async adminLogin(body, entry) {
    return authenticate(
      this.ctx.storage,
      this.env,
      body,
      entry,
      async (email) => {
        const ns = this.env.ROOM;
        const issuer =
          email === owner ? this : ns.get(ns.idFromName(instanceName(email)));
        return exchange(issuer, origin, this.env.SESSION_SECRET, email);
      },
    );
  }
  async adminSession(key, revoke) {
    return getSession(this.ctx.storage, key, revoke);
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
  async fetch(req, env) {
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
        ["newsreader-latin.woff2", "font/woff2"],
        ["manrope-latin.woff2", "font/woff2"],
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
    if (url.pathname === "/investor")
      return servePortal(req, env, null, origin, false);
    if (
      url.pathname === "/access" &&
      url.searchParams.get("action") === "ingest"
    ) {
      if (!(await trustedGateway(req, env)))
        return new Response(null, { status: 403 });
      return ingest(req, env, query, hash);
    }
    const room = env.ROOM.get(env.ROOM.idFromName(instanceName(owner)));
    if (url.pathname === "/login") {
      if (req.method === "GET") {
        const page = portalHTML("login");
        page.headers.set(
          "X-IRG-Site",
          (await trustedGateway(req, env)) ? "dealroom" : "staging",
        );
        return page;
      }
      if (!(await trustedGateway(req, env))) {
        const headers = new Headers(req.headers);
        headers.delete("X-IRG-Entry");
        req = new Request(req, { headers });
      }
      return loginRequest(req, room, origin);
    }
    if (req.method === "GET" && url.pathname === "/")
      return Response.redirect(origin + "/access", 302);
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
      if (!["GET", "HEAD", "PUT"].includes(req.method)) return reject(405);
      const session = await room.fetch(
        new Request(origin + "/api/teams", {
          headers: { Cookie: req.headers.get("Cookie") || "" },
        }),
      );
      if (!session.ok || !(await session.json()).some((t) => t.id === parts[0]))
        return reject(403);
      if (req.method === "PUT") {
        if (req.headers.get("Origin") !== origin) return reject(403);
        if (
          !req.body ||
          Number(req.headers.get("Content-Length") || Infinity) > 50000000
        )
          return reject(413);
        if (
          !key.toLowerCase().endsWith(".pdf") ||
          req.headers.get("Content-Type") !== "application/pdf"
        )
          return reject(415);
        const saved = await env.FILES.put(key, req.body, {
          onlyIf: { etagDoesNotMatch: "*" },
          httpMetadata: { contentType: "application/pdf" },
        });
        return reject(saved ? 200 : 409);
      }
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
    const upstream = await room.fetch(req);
    const result = new Response(upstream.body, upstream);
    result.headers.delete("Set-Cookie");
    result.headers.delete("WWW-Authenticate");
    if (
      req.method === "GET" &&
      !url.pathname.startsWith("/api/") &&
      !result.headers.has("Content-Disposition") &&
      result.headers.get("content-type")?.includes("text/html")
    ) {
      // Keep the legacy admin UI dark even when next-themes resets the root class.
      return new HTMLRewriter()
        .on("head", {
          element(el) {
            el.prepend(
              '<meta name="color-scheme" content="dark"><style>html,body{color-scheme:dark!important}html{background:#151517}[role="menuitem"]:has(svg.lucide-palette){display:none!important}</style>',
              { html: true },
            );
          },
        })
        .on("body", {
          element(el) {
            el.setAttribute("class", ((el.getAttribute("class") || "") + " dark").trim());
            if (url.pathname !== "/login" && !url.pathname.startsWith("/datarooms")) return;
            el.append(
              '<a href="/access" style="position:fixed;right:20px;bottom:22px;z-index:99;background:#10574f;color:white;padding:10px 16px;border-radius:8px;font:600 14px system-ui">IRG workspace</a>',
              { html: true },
            );
          },
        })
        .transform(result);
    }
    return result;
  },
};
