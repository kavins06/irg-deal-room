// Separate private import process. No portal session, OTP or invitation capabilities.
import { execFile } from "node:child_process";
import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { latest } from "../imports.mjs";
import { administrators } from "../portal.mjs";

// Compare the actual sealed revisions against a server-recorded checkpoint.
// Sort by asset ID and use epoch timestamps so pool timezones cannot cause drift.
const currentInventory = `WITH current_assets AS (
 SELECT a.id,a.job,a.source_id,a.folder,a.name,a.sha,a.kind,a.bytes,a.pages,
        a.approved,a.reviewer,extract(epoch from a.reviewed) AS reviewed ${latest}
), manifest AS (
 SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]'::jsonb) AS entries FROM current_assets a
)`;
const sha = (b) => createHash("sha256").update(b).digest("hex");
const clean = (s, n) =>
  typeof s === "string" &&
  s.length <= n &&
  s.trim() &&
  !/[\p{Cc}\p{Cf}]/u.test(s);
const normalized = (s) =>
  s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const cuid = () => "c" + randomUUID().replaceAll("-", "").slice(0, 24);
function check(ok, status = 400) {
  if (!ok) throw new Response(null, { status });
}
function dbhash(buf) {
  const parts = [];
  for (let i = 0; i < buf.length; i += 4194304)
    parts.push(
      createHash("sha256")
        .update(buf.subarray(i, i + 4194304))
        .digest(),
    );
  return sha(Buffer.concat(parts));
}
async function render(file, part) {
  const ext = file.name.split(".").pop().toLowerCase();
  check(
    ["pdf", "jpg", "jpeg", "png", "mp4", "docx", "xlsx"].includes(ext) &&
      file.name.includes("."),
  );
  const bytes = Buffer.from(part.body, "base64");
  check(bytes.length === file.size && dbhash(bytes) === part.hash);
  const hash = sha(bytes),
    dir = await mkdtemp(join(tmpdir(), "irg-native-"));
  try {
    const input = "source." + ext;
    await writeFile(join(dir, input), bytes, { mode: 0o600 });
    const { stdout } = await promisify(execFile)(
      "/usr/bin/python3",
      ["-I", fileURLToPath(new URL("render.py", import.meta.url)), input, hash],
      { cwd: dir, timeout: 35000, env: { PATH: "/usr/bin:/bin" } },
    );
    const packs = JSON.parse(stdout);
    const objects = new Map([[hash, bytes]]);
    let pages = 0;
    for (const p of packs) {
      check(
        /^[a-f0-9]{64}$/.test(p.hash) &&
          p.sizes.every((x) => Number.isInteger(x) && x > 0),
      );
      pages += p.sizes.length;
      const buf = await readFile(join(dir, p.hash + ".pack"));
      check(
        sha(buf) === p.hash &&
          buf.length === p.sizes.reduce((a, b) => a + b, 0),
      );
      objects.set(p.hash, buf);
    }
    check(pages && pages <= 5000);
    return { objects, pages, packs, hash, ext };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
export function bridge({
  key,
  pool,
  vaults,
  admins = administrators,
  bindings = [],
  broker,
  orphan,
}) {
  return async function handle(req, accepted) {
    let db,
      processingId,
      pending,
      committed = false;
    try {
      check(
        req.method === "POST" &&
          key?.length >= 32 &&
          vaults.length === 2 &&
          vaults[0] !== vaults[1],
        403,
      );
      const raw = await req.text(),
        sig = req.headers.get("x-irg-signature");
      check(
        raw.length <= 17000000 &&
          /^[a-f0-9]{64}$/.test(sig) &&
          timingSafeEqual(
            Buffer.from(sig, "hex"),
            createHmac("sha256", key)
              .update("irg-backend-v1:" + raw)
              .digest(),
          ),
        403,
      );
      const {
        at,
        scope,
        subject,
        account,
        email,
        action,
        review: r,
        payload,
        team,
        reviewId,
      } = JSON.parse(raw);
      check(
        Number.isSafeInteger(at) &&
          Math.abs(Date.now() - at) < 60000 &&
          clean(subject, 200) &&
          admins.includes(email) &&
          (broker
            ? scope?.subject === subject &&
              scope.email === email &&
              scope.account === account
            : bindings.some(
                (b) =>
                  b.subject === subject &&
                  b.email === email &&
                  b.account === account,
              )),
        403,
      );
      db = broker
        ? await broker.connect(scope, reviewId ?? r?.reviewId)
        : await pool.connect();
      const q = async (sql, ...args) => (await db.query(sql, args)).rows;
      const teams = () =>
        q(
          'SELECT t.id,t.name FROM "User" u JOIN "UserTeam" m ON m."userId"=u.id JOIN "Team" t ON m."teamId"=t.id WHERE u.email=$1 AND m.role=\'ADMIN\'',
          email,
        );
      const scoped = async (id) =>
        (
          await q(
            `SELECT t.id,t.name,ARRAY(SELECT u2.email FROM "UserTeam" m2 JOIN "User" u2 ON u2.id=m2."userId" WHERE m2."teamId"=t.id AND m2.role='ADMIN' ORDER BY u2.email) admins FROM "User" u JOIN "UserTeam" m ON m."userId"=u.id JOIN "Team" t ON m."teamId"=t.id WHERE u.email=$1 AND m.role='ADMIN' AND t.id=$2`,
            email,
            id,
          )
        )[0];
      const allowed = await teams();
      if (action === "teams") return Response.json({ teams: allowed });
      if (action === "review_team") {
        const selected = await scoped(team);
        check(selected, 403);
        return Response.json(selected);
      }
      check(
        [
          "status",
          "failed",
          "check",
          "claim",
          "commit",
          "inspect",
          "approve",
        ].includes(action),
      );
      const lookup = ["status", "inspect"].includes(action);
      const tid = lookup ? team : r.team.id,
        id = lookup ? reviewId : r.reviewId;
      check(
        allowed.some((t) => t.id === tid),
        403,
      );
      if (!lookup)
        check(
          JSON.stringify(await scoped(tid)) === JSON.stringify(r.team),
          403,
        );
      check(/^[0-9a-f-]{36}$/.test(id));
      // Import job ID doubles as a receipt. Bind it to the operator and Site subject.
      const tag = sha(
        JSON.stringify([
          "irg-native-v1",
          id,
          subject,
          account,
          email,
          tid,
          ...(broker
            ? [scope.site, scope.admin_id, scope.connection, scope.generation]
            : []),
        ]),
      );
      // Keep original import size for the creation receipt. Invitation eligibility
      // uses the portal's current sealed revisions, including later replacements.
      const checkpoint = async (room, stage, fingerprint) => {
        await q(
          `${currentInventory}
         INSERT INTO investor.native_baselines(id,stage,fingerprint,inventory)
         SELECT $2,$3,$4,entries FROM manifest`,
          room,
          id,
          stage,
          fingerprint,
        );
      };
      const status = async () => {
        const [claim] = await q(
          "SELECT destination FROM investor.native_claims WHERE id=$1 AND binding=$2",
          id,
          tag,
        );
        if (!claim) return;
        return (
          await q(
            `${currentInventory}, baseline AS (
             SELECT stage,inventory FROM investor.native_baselines WHERE id=$2
             ORDER BY (stage='approved') DESC LIMIT 1
           )
           SELECT CASE WHEN EXISTS (SELECT 1 FROM investor.grants WHERE room=j.room)
             OR EXISTS (SELECT 1 FROM "Link" WHERE "dataroomId"=j.room)
             THEN 'access_records_present' ELSE 'created_private' END status,
             j.room,c.total AS count,
             (SELECT count(*)::int FROM current_assets) AS "currentCount",
             (SELECT count(*)::int FROM current_assets WHERE approved) AS approved,
             (SELECT stage FROM baseline) AS "comparedWith",
             ((SELECT entries FROM manifest) IS DISTINCT FROM (SELECT inventory FROM baseline)
              OR EXISTS(SELECT 1 FROM current_assets WHERE job<>j.id)
              OR (SELECT count(*) FROM current_assets)<>c.total
              OR EXISTS(SELECT 1 FROM "DataroomDocument" WHERE "dataroomId"=j.room)) AS "inventoryChanged",
             COALESCE((SELECT json_agg(json_build_object('id','src-'||id,'name',name,'folder',folder,'sha',sha)
               ORDER BY folder,name,id) FROM current_assets WHERE approved),'[]'::json) AS eligible
           FROM investor.imports j JOIN "Dataroom" d ON d.id=j.room
           JOIN investor.native_claims c ON c.id=j.id AND c.destination=j.room
           WHERE j.room=$1 AND j.id=$2 AND j.secret=$3 AND j.operator=$4 AND j.sealed IS NOT NULL AND d."teamId"=$5`,
            claim.destination,
            id,
            tag,
            email,
            tid,
          )
        )[0];
      };
      // Only original, unchanged, unshared native imports are eligible for approval.
      async function inventory(room) {
        const [info] = await q(
          `SELECT d.name,to_jsonb(d) details,
          (SELECT to_jsonb(ap) FROM investor.appearance ap WHERE ap.room=d.id) appearance,
          (SELECT jsonb_agg(to_jsonb(f) ORDER BY f.id) FROM "DataroomFolder" f WHERE f."dataroomId"=d.id) folders,
          (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM investor.assets a WHERE a.room=d.id) assets,
          (SELECT jsonb_agg(to_jsonb(j)-'secret' ORDER BY j.id) FROM investor.imports j WHERE j.room=d.id) batches
          FROM "Dataroom" d JOIN investor.native_claims c ON c.destination=d.id
          WHERE d.id=$1 AND d."teamId"=$2 AND c.id=$3 AND c.binding=$4
          AND NOT EXISTS(SELECT 1 FROM investor.grants WHERE room=d.id)
          AND NOT EXISTS(SELECT 1 FROM "Link" WHERE "dataroomId"=d.id)
          AND NOT EXISTS(SELECT 1 FROM "DataroomDocument" WHERE "dataroomId"=d.id)
          AND NOT EXISTS(SELECT 1 FROM investor.imports WHERE room=d.id AND id<>$3)`,
          room,
          tid,
          id,
          tag,
        );
        check(info, 409);
        const files = await q(
          `SELECT id,name,folder,sha,bytes::int size,pages,sources->0->>'path' path,sources->0->>'rev' rev,
          approved, reviewed IS NOT NULL AS touched FROM investor.assets WHERE room=$1 AND job=$2 ORDER BY id`,
          room,
          id,
        );
        check(
          files.length > 0 && files.every((f) => !f.approved && !f.touched),
          409,
        );
        return {
          room,
          name: info.name,
          files,
          metadata: sha(JSON.stringify([info, await scoped(tid)])),
        };
      }
      if (action === "inspect" || action === "approve") {
        await q("BEGIN ISOLATION LEVEL SERIALIZABLE");
        if (broker) await broker.check(db, scope);
        const current = await status();
        check(current, 403);
        const snapshot = await inventory(current.room);
        const fingerprint = sha(JSON.stringify(snapshot));
        check(
          (
            await q(
              "SELECT fingerprint FROM investor.native_baselines WHERE id=$1 AND stage='created'",
              id,
            )
          )[0]?.fingerprint === fingerprint,
          409,
        );
        if (action === "inspect") {
          await q("COMMIT");
          return Response.json(snapshot);
        }
        check(
          r.purpose === "approval" &&
            r.expires > Date.now() &&
            r.expires <= Date.now() + 900000 &&
            r.metadata === snapshot.metadata &&
            r.room === snapshot.room &&
            r.name === snapshot.name &&
            JSON.stringify(r.files) === JSON.stringify(snapshot.files),
          409,
        );
        const rows = await q(
          `UPDATE investor.assets a SET approved=true,reviewer=$3,reviewed=now()
          WHERE room=$1 AND job=$2 AND NOT approved AND reviewed IS NULL AND id=ANY($4::uuid[])
          AND EXISTS (SELECT 1 FROM "UserTeam" m JOIN "User" u ON m."userId"=u.id JOIN "Team" t ON t.id=m."teamId"
           WHERE u.email=$3 AND t.id=$5 AND t.name=$6 AND m.role='ADMIN') RETURNING a.id`,
          current.room,
          id,
          email,
          snapshot.files.map((f) => f.id),
          tid,
          r.team.name,
        );
        check(rows.length === current.count, 409);
        await checkpoint(current.room, "approved", fingerprint);
        await q("COMMIT");
        return Response.json({
          status: "approved_private",
          room: current.room,
          approved: rows.length,
        });
      }
      const prior = await status();
      if (prior) return Response.json(prior);
      const claim = async () =>
        (
          await q(
            "SELECT destination,manifest,phase,completed,total,expires,expires<=now() expired FROM investor.native_claims WHERE id=$1 AND binding=$2",
            id,
            tag,
          )
        )[0];
      if (action === "status") {
        const state = await claim();
        if (!state) return Response.json({ status: "no_confirmed_import" });
        const { phase, completed, total, expires, expired } = state;
        return Response.json({
          status:
            phase === "committed"
              ? "committed_record_unavailable"
              : phase === "failed"
                ? "failed_review_required"
                : expired
                  ? "expired_reconcile_before_retry"
                  : phase,
          completed,
          total,
          expires,
        });
      }
      if (action === "failed") {
        await q(
          "UPDATE investor.native_claims SET phase='failed',updated=now() WHERE binding=$1 AND id=$2 AND phase='transferring'",
          tag,
          id,
        );
        return Response.json({ status: "check_status" });
      }
      check(
        r.expires > Date.now() &&
          r.expires <= Date.now() + 900000 &&
          clean(r.name, 90) &&
          Array.isArray(r.folders) &&
          r.folders.length <= 12 &&
          r.folders.every(
            (f, i) =>
              clean(f, 63) &&
              !/[\\/]/.test(f) &&
              f.startsWith(String(i + 1).padStart(2, "0") + " "),
          ),
      );
      check(
        Array.isArray(r.files) &&
          r.files.length &&
          r.files.length <= 12 &&
          r.files.every(
            (f) =>
              clean(f.name, 200) &&
              !/[\\/]/.test(f.name) &&
              clean(f.path, 500) &&
              f.path.endsWith("/" + f.name) &&
              clean(f.id, 200) &&
              clean(f.rev, 200) &&
              Number.isInteger(f.folder) &&
              r.folders[f.folder - 1] &&
              Number.isSafeInteger(f.size) &&
              f.size > 0,
          ) &&
          r.files.reduce((n, f) => n + f.size, 0) <= 12000000,
      );
      check(
        new Set(r.files.map((f) => normalized(f.name))).size ===
          r.files.length &&
          new Set(r.files.map((f) => f.id)).size === r.files.length,
      );
      const unique = async () =>
        check(
          !(await q('SELECT name FROM "Dataroom" WHERE "teamId"=$1', tid)).some(
            (row) => normalized(row.name) === normalized(r.name),
          ),
          409,
        );
      await unique();
      const manifest = sha(JSON.stringify(r));
      if (action === "check") {
        check(!(await claim()), 409);
        return Response.json({ status: "available" });
      }
      if (action === "claim") {
        await q(
          "INSERT INTO investor.native_claims(id,binding,destination,manifest,expires,total,name_key) VALUES($1,$2,$3,$4,to_timestamp($5/1000.0),$6,$7)",
          id,
          tag,
          cuid(),
          manifest,
          r.expires,
          r.files.length,
          sha(JSON.stringify([tid, normalized(r.name)])),
        );
        return Response.json({ status: "claimed" });
      }
      const reserved = await claim();
      check(reserved?.manifest === manifest, 403);
      check(
        (
          await q(
            "UPDATE investor.native_claims SET phase='processing',updated=now() WHERE id=$1 AND phase='transferring' AND expires>now() RETURNING id",
            id,
          )
        ).length,
        409,
      );
      processingId = id;
      check(
        payload?.length === r.files.length &&
          new Set(payload.map((p) => p.hash)).size === payload.length,
        409,
      );
      accepted?.(
        Response.json(
          {
            status: "processing",
            reviewId: id,
            completed: 0,
            total: r.files.length,
          },
          { status: 202 },
        ),
      );
      const room = reserved.destination,
        records = [],
        written = new Set();
      for (const [i, file] of r.files.entries()) {
        check(payload[i].hash === file.contentHash, 409);
        check(
          (
            await q(
              "UPDATE investor.native_claims SET completed=$2,updated=now() WHERE id=$1 AND phase='processing' AND expires>now() RETURNING id",
              id,
              i,
            )
          ).length,
          409,
        );
        const { objects, hash, packs, pages, ext } = await render(
          file,
          payload[i],
        );
        for (const [digest, bytes] of objects) {
          if (written.has(digest)) continue;
          pending = room;
          for (const vault of vaults) {
            await vault.before?.();
            await q("BEGIN");
            if (broker) await broker.check(db, scope);
            // Claim IDs are never reused. Recovery and each individual write
            // serialize on this row. A recovered worker cannot resume.
            check(
              (
                await q(
                  "SELECT id FROM investor.native_claims WHERE id=$1 AND binding=$2 AND destination=$3 AND phase='processing' AND expires>clock_timestamp() FOR UPDATE",
                  id,
                  tag,
                  room,
                )
              ).length === 1,
              409,
            );
            if (broker) await vault.putScoped(db, id, room, digest, bytes);
            else await vault.putVerified(room + "/" + digest, bytes);
            await q("COMMIT");
          }
          written.add(digest);
        }
        records.push({
          file,
          hash,
          packs,
          pages,
          ext,
          source: [
            {
              id: file.id,
              path: file.path,
              rev: file.rev,
              hash: payload[i].hash,
            },
          ],
        });
      }
      await q("BEGIN ISOLATION LEVEL READ COMMITTED");
      if (broker) await broker.check(db, scope);
      await q(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        JSON.stringify([tid, normalized(r.name)]),
      );
      check(
        JSON.stringify(await scoped(tid)) === JSON.stringify(r.team) &&
          r.expires > Date.now(),
        403,
      );
      await unique();
      await q(
        'INSERT INTO "Dataroom"(id,"pId",name,"teamId","updatedAt") VALUES($1,$2,$3,$4,now())',
        room,
        "dr_" + randomUUID().replaceAll("-", ""),
        r.name,
        tid,
      );
      for (const f of r.folders)
        await q(
          'INSERT INTO "DataroomFolder"(id,name,path,"dataroomId","updatedAt") VALUES($1,$2,$3,$4,now())',
          cuid(),
          f,
          "/" +
            f
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .replace(/-$/, ""),
          room,
        );
      await q(
        "INSERT INTO investor.appearance(room,welcome,cover) VALUES($1,$2,$3)",
        room,
        r.welcome,
        r.cover,
      );
      await q(
        "INSERT INTO investor.imports(id,room,operator,secret,expires,sealed) VALUES($1,$2,$3,$4,now(),now())",
        id,
        room,
        email,
        tag,
      );
      for (const { file, hash, packs, pages, ext, source } of records)
        await q(
          `INSERT INTO investor.assets(job,room,source_id,sha,name,folder,kind,bytes,pages,packs,sources,caution)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,'Private import. Check rights and redactions before approval.')`,
          id,
          room,
          file.id,
          hash,
          file.name,
          r.folders[file.folder - 1],
          ext,
          file.size,
          pages,
          JSON.stringify(packs),
          JSON.stringify(source),
        );
      const baseline = await inventory(room);
      await checkpoint(room, "created", sha(JSON.stringify(baseline)));
      const receipt = await status();
      check(receipt?.count === records.length);
      check(
        (
          await q(
            "UPDATE investor.native_claims SET phase='committed',completed=total,updated=now() WHERE id=$1 AND phase='processing' AND expires>clock_timestamp() RETURNING id",
            id,
          )
        ).length,
        409,
      );
      await q("COMMIT");
      committed = true;
      return Response.json(receipt);
    } catch (err) {
      if (db) await db.query("ROLLBACK").catch(() => {});
      if (processingId && !committed)
        await db
          .query(
            "UPDATE investor.native_claims SET phase='failed',updated=now() WHERE id=$1 AND phase='processing'",
            [processingId],
          )
          .catch(() => {});
      if (pending && !committed) orphan?.(pending);
      return err instanceof Response
        ? err
        : new Response(null, {
            status: err.code === "23505" || err.code === "40001" ? 409 : 503,
          });
    } finally {
      db?.release(Boolean(broker));
    }
  };
}
