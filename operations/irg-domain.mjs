// The IRG zone owns TLS. The protected app and its data remain in Quoin.
const site = "https://dealroom.irgdata.com";
const upstream = "https://dealroom-staging.quoindata.com";
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname !== "dealroom.irgdata.com")
      return new Response(null, { status: 404 });
    if (url.protocol !== "https:")
      return Response.redirect(site + url.pathname + url.search, 308);
    if (url.pathname === "/" && request.method === "GET")
      return Response.redirect(
        // The team keeps landing in the workspace. Everyone else signs in as an investor.
        site + (/(?:^|;\s*)__Host-irg-admin=/.test(request.headers.get("Cookie")) ? "/access" : "/investor"),
        302,
      );
    const headers = new Headers(request.headers);
    const origin = headers.get("Origin");
    if (origin && origin !== site && !["GET", "HEAD"].includes(request.method))
      return new Response(null, { status: 403 });
    if (origin === site) headers.set("Origin", upstream);
    headers.delete("Host");
    headers.delete("X-Forwarded-Host");
    headers.set("X-IRG-Entry", site);
    headers.delete("X-IRG-Gateway");
    // Recorded with a signature. Always overwritten, so a visitor cannot choose it.
    headers.set("X-IRG-Client", request.headers.get("CF-Connecting-IP") || "");
    if (
      env.IRG_GATEWAY_KEY &&
      (["/access", "/investor", "/login"].includes(url.pathname) ||
        /^\/api\/teams\/[\w-]+\/datarooms\/[\w-]+\/(?:folders|documents(?:\/[\w-]+)?|upload-pdf)$/.test(
          url.pathname,
        ) ||
        /^\/irg-dealroom-staging-files\/[\w-]+\/[\w-]+\/[^/]+\.pdf$/i.test(
          url.pathname,
        ))
    )
      headers.set("X-IRG-Gateway", env.IRG_GATEWAY_KEY);
    headers.set("Referer", upstream + "/");
    const r = await fetch(upstream + url.pathname + url.search, {
      method: request.method,
      headers,
      body: request.body,
      redirect: "manual",
      cache: "no-store",
    });
    const out = new Headers(r.headers);
    const location = out.get("Location");
    if (location && location.startsWith(upstream + "/"))
      out.set("Location", site + location.slice(upstream.length));
    out.set("Strict-Transport-Security", "max-age=86400");
    out.set("X-Robots-Tag", "noindex, nofollow");
    if (!url.pathname.startsWith("/brand/"))
      out.set("Cache-Control", "private, no-store");
    let body = r.body;
    if (
      body &&
      (url.pathname.startsWith("/api/file/s3/") ||
        url.pathname.startsWith("/api/auth/")) &&
      out.get("Content-Type")?.includes("application/json")
    ) {
      body = (await r.text()).replaceAll(upstream + "/", site + "/");
      for (const h of ["Content-Length", "Content-Encoding", "ETag"])
        out.delete(h);
    }
    return new Response(body, { status: r.status, headers: out });
  },
};
