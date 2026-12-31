// Preserve the Durable Object registration during a bounded maintenance window.
export { Dealroom } from "./stage-worker.mjs";
export default {
  async fetch() {
    return new Response(
      "IRG Investor Relations is undergoing scheduled maintenance. Please try again shortly.",
      {
        status: 503,
        headers: { "Cache-Control": "no-store", "Retry-After": "120" },
      },
    );
  },
};
