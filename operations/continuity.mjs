// Recovery entry point for the migrated schema. Existing investor grants remain
// authoritative. All admin routes and every legacy link are closed.
import portal from "./stage-worker.mjs";

export { Dealroom } from "./stage-worker.mjs";

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname === "/investor" || pathname.startsWith("/brand/"))
      return portal.fetch(request, env, ctx);
    return new Response("Administration temporarily unavailable.", {
      status: 503,
      headers: { "Cache-Control": "no-store", "Retry-After": "120" },
    });
  },
};
