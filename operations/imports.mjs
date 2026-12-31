import { managed } from "./room-access.mjs";
// Every key is room-scoped, immutable and checksum-validated by R2.
const hex = /^[a-f0-9]{64}$/;
// kml and geojson are only ever sent as attachments. So is html, except as a room's map (mapPolicy).
const allowed = ["pdf", "docx", "xlsx", "jpg", "jpeg", "png", "mp4", "html", "kml", "geojson"];
const check = (ok, status = 400) => {
  if (!ok) throw new Response(null, { status });
};
export const latest = ` FROM investor.assets a JOIN investor.imports j ON j.id=a.job
 WHERE a.room=$1 AND j.sealed IS NOT NULL AND NOT EXISTS (
 SELECT 1 FROM investor.assets z JOIN investor.imports k ON k.id=z.job
 WHERE z.room=a.room AND z.source_id=a.source_id AND k.sealed IS NOT NULL AND k.created>j.created)`;
export const catalog =
  `SELECT 'src-'||a.id id,a.name,a.folder,a.kind,a.pages,a.bytes::int bytes,a.approved,a.caution,a.sources,a.sha,j.sealed created,
 (SELECT json_agg(json_build_object('id','src-'||v.id,'created',b.sealed,'sha',v.sha,'name',v.name,'pages',v.pages) ORDER BY b.created DESC) FROM investor.assets v JOIN investor.imports b ON v.job=b.id WHERE v.room=a.room AND v.source_id=a.source_id AND b.sealed IS NOT NULL) history` +
  latest +
  " ORDER BY a.folder,a.name";
export async function ingest(req, env, query, hash, authorized) {
  try {
    const key = req.headers.get("X-IRG-Import");
    check(hex.test(key), 403);
    const q = (sql, ...args) => query(env, sql, args);
    const [job] = await q(
      "SELECT id,room,operator FROM investor.imports WHERE secret=$1 AND expires>now() AND sealed IS NULL",
      await hash(key),
    );
    check(job && authorized?.includes(job.operator),403);
    check((await q("SELECT r.id"+managed+" AND r.id=$3",job.operator,job.operator===authorized[0],job.room)).length===1,403);
    const len = Number(req.headers.get("Content-Length"));
    check(len > 0 && len <= 90000000, 413);
    const url = new URL(req.url),
      sha = url.searchParams.get("sha");
    check(!env.VAULT_BACKUP && env.REPLICA?.fetch,503);
    const ensure=async(sha,size)=>{
      const result=await env.REPLICA.fetch(new Request("https://replica.invalid/ensure",{
        method:"POST",body:JSON.stringify({room:job.room,sha,size})
      }));
      check(result.status===204,409);
    };
    if (req.method === "PUT") {
      check(hex.test(sha));
      const name = job.room + "/" + sha;
      const existing = await env.VAULT.head(name);
      if (!existing)
        await env.VAULT.put(name, req.body, {
          sha256: sha,
          onlyIf: { etagDoesNotMatch: "*" },
        });
      await ensure(sha,len);
      return Response.json({ sha });
    }
    check(req.method === "POST" && len < 300000);
    const x = await req.json();
    if (x.seal) {
      const rows = await q(
        `UPDATE investor.imports j SET sealed=now() WHERE id=$1 AND sealed IS NULL AND expires>clock_timestamp() AND (SELECT count(*) FROM investor.assets WHERE job=j.id)=$2 AND $2>0 RETURNING id`,
        job.id,
        x.seal,
      );
      check(rows.length, 409);
      return Response.json({ sealed: true });
    }
    const text = (s) =>
      typeof s === "string" &&
      s.length > 0 &&
      s.length <= 1500 &&
      !/[\x00-\x1f]/.test(s);
    check(
      [x.name, x.folder, x.source].every(text) &&
        allowed.includes(x.kind) &&
        x.name.toLowerCase().endsWith("." + x.kind) &&
        !x.name.includes("/"),
    );
    check(
      Array.isArray(x.sources) &&
        x.sources.length &&
        x.sources.every((y) => text(y.path) && text(y.id) && hex.test(y.hash)),
    );
    check(Array.isArray(x.packs) && x.packs.length && x.packs.length <= 40);
    let count = 0;
    const objects = [[x.sha, x.size]];
    for (const p of x.packs) {
      check(
        p.sizes.length && p.sizes.every((n) => Number.isInteger(n) && n > 0),
      );
      count += p.sizes.length;
      objects.push([p.hash, p.sizes.reduce((a, b) => a + b, 0)]);
    }
    check(count <= 5000 && text(x.caution || "-"));
    for (const [digest, size] of objects) {
      check(hex.test(digest) && Number.isInteger(size));
      await ensure(digest,size);
    }
    const [row] = await q(
      `INSERT INTO investor.assets(job,room,source_id,sha,name,folder,kind,bytes,pages,packs,sources,caution)
 SELECT id,room,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11 FROM investor.imports WHERE id=$1 AND sealed IS NULL AND expires>now()
 ON CONFLICT(job,source_id) DO NOTHING RETURNING id`,
      job.id,
      x.source,
      x.sha,
      x.name,
      x.folder,
      x.kind,
      x.size,
      count,
      JSON.stringify(x.packs),
      JSON.stringify(x.sources),
      x.caution || "",
    );
    if (!row)
      check(
        (
          await q(
            "SELECT id FROM investor.assets WHERE job=$1 AND source_id=$2 AND sha=$3",
            job.id,
            x.source,
            x.sha,
          )
        ).length,
        409,
      );
    return Response.json({ stored: true });
  } catch (e) {
    return e instanceof Response ? e : new Response(null, { status: 500 });
  }
}
// A room map runs its own scripts. The sandbox gives it an origin of its own, so it cannot read cookies,
// call the portal or touch the page around it, and it can reach nothing but these map tiles.
const mapPolicy =
  "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
  "img-src data: https://server.arcgisonline.com https://*.tile.openstreetmap.org; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
export async function sourceResponse(req, env, file, mode, n) {
  const name = file.room + "/" + file.sha;
  if (mode === "page") {
    check(Number.isInteger(n) && n >= 1 && n <= file.pages, 404);
    for (const p of file.packs) {
      if (n > p.sizes.length) {
        n -= p.sizes.length;
        continue;
      }
      const length = p.sizes[n - 1],
        offset = p.sizes.slice(0, n - 1).reduce((a, b) => a + b, 0);
      const obj = await env.VAULT.get(file.room + "/" + p.hash, {
        range: { offset, length },
      });
      check(obj?.body, 404);
      return new Response(obj.body, {
        headers: {
          "Content-Type": "image/jpeg",
          "Content-Length": String(length),
        },
      });
    }
    check(false, 404);
  }
  if (mode === "map") {
    check(file.kind === "html", 403);
    const map = await env.VAULT.get(name);
    check(map?.body, 404);
    return new Response(map.body, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": mapPolicy,
        "X-Frame-Options": "SAMEORIGIN",
      },
    });
  }
  const video = mode === "stream" && file.kind === "mp4";
  check(video || mode === "download", 403);
  const obj = await env.VAULT.get(name, video ? { range: req.headers } : {});
  check(obj?.body, 404);
  const h = new Headers({
    "Content-Type": video ? "video/mp4" : "application/octet-stream",
    "Content-Disposition": video
      ? "inline"
      : "attachment; filename*=UTF-8''" +
        encodeURIComponent(file.name).replaceAll("'", "%27"),
    "Content-Length": String(obj.size),
  });
  if (video) h.set("Accept-Ranges", "bytes");
  if (video && obj.range && req.headers.has("Range")) {
    const { offset, length } = obj.range;
    h.set("Content-Length", String(length));
    h.set(
      "Content-Range",
      `bytes ${offset}-${offset + length - 1}/${obj.size}`,
    );
    return new Response(obj.body, { status: 206, headers: h });
  }
  return new Response(obj.body, { headers: h });
}
