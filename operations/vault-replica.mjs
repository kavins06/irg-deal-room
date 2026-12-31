// Private service binding only. No public route, preview or workers.dev.
// Copy by content address from primary. No caller-supplied bytes, reads,
// overwrite, deletion, bucket listing or object metadata in the response.
export default {
  async fetch(req, env) {
    const deny = (status = 409) => new Response(null, { status });
    if (req.url !== "https://replica.invalid/ensure" || req.method !== "POST")
      return deny(403);
    if (!env.PRIMARY || !env.RECOVERY || env.PRIMARY === env.RECOVERY)
      return deny(503);
    try {
      const { room, sha, size } = await req.json();
      if (
        typeof room !== "string" ||
        !/^[-_a-zA-Z0-9]{1,128}$/.test(room) ||
        typeof sha !== "string" ||
        !/^([a-f0-9]{64})$/.test(sha) ||
        !Number.isSafeInteger(size) ||
        size < 1 ||
        size > 90000000
      )
        return deny(400);
      const key = room + "/" + sha;
      const matches = (obj) =>
        obj?.size === size && obj.checksums.toJSON().sha256 === sha;
      const source = await env.PRIMARY.head(key);
      if (!matches(source)) return deny();
      let copy = await env.RECOVERY.head(key);
      if (!copy) {
        const current = await env.PRIMARY.get(key);
        if (!matches(current) || !current.body) return deny();
        await env.RECOVERY.put(key, current.body, {
          sha256: sha,
          onlyIf: { etagDoesNotMatch: "*" },
        });
        copy = await env.RECOVERY.head(key);
      }
      return matches(copy) ? deny(204) : deny();
    } catch {
      return deny(503);
    }
  },
};
