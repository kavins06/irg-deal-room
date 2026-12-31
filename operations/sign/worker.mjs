// Private signing service. Reached only through the deal room's service binding: no public route, preview or workers.dev.
import { DurableObject } from "cloudflare:workers";

export class Signer extends DurableObject {
  async fetch(req) {
    const c = this.ctx.container;
    if (!c.running)
      c.start({
        enableInternet: false,
        env: { PFX_BASE64: this.env.PFX_BASE64, PASS_PHRASE: this.env.PASS_PHRASE },
      });
    await c.setInactivityTimeout(600000);
    const port = c.getTcpPort(8081);
    for (const end = Date.now() + 60000; ; ) {
      const up = await port.fetch("http://sign/").then((r) => r.ok, () => false);
      if (up) break;
      if (Date.now() > end) return new Response(null, { status: 503 });
      await new Promise((r) => setTimeout(r, 400));
    }
    if (req.method === "GET") return new Response(null, { status: 204 });
    return port.fetch("http://sign/seal", { method: "POST", body: await req.text() });
  }
}
export default {
  fetch: (req, env) => env.SIGNER.get(env.SIGNER.idFromName("signer")).fetch(req),
};
