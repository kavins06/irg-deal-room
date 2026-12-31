import { createHash } from "node:crypto";

const digest = (value) => createHash("sha256").update(value).digest("hex");
function requireMatch(ok) {
  if (!ok) throw new Response(null, { status: 403 });
}
// Synthetic adapter. Lanes are provisioned explicitly by the fixture owner.
// No connector credentials, account-name matching, or model-provided identity.
export function broker(lanes, provider) {
  async function check(db, identity) {
    const {
      rows: [row],
    } = await db.query("SELECT * FROM investor.authority()");
    requireMatch(
      row &&
        ["site", "subject", "email", "account", "connection"].every(
          (k) => row[k] === identity[k],
        ) &&
        (!identity.generation || identity.generation === row.generation),
    );
    return row;
  }
  async function bind(identity) {
    const pool = lanes.get(identity.subject);
    const proof = provider.get(identity.connection);
    requireMatch(pool && proof && proof.account === identity.account);
    const scope = await check(pool, { ...identity, connection: proof.id });
    async function verify() {
      requireMatch(
        provider.get(identity.connection) === proof &&
          proof.id === scope.connection &&
          proof.account === scope.account,
      );
      await check(pool, scope);
    }
    return {
      scope,
      verify,
      async issue(receipt, review, purpose) {
        await verify();
        const { rowCount } = await pool.query(
          `INSERT INTO investor.receipts(digest,generation,purpose,manifest,expires)
      VALUES ($1,$2,$3,$4,to_timestamp($5/1000.0))`,
          [
            digest(receipt),
            scope.generation,
            purpose,
            JSON.stringify(review),
            review.expires,
          ],
        );
        requireMatch(rowCount === 1);
      },
      async consume(receipt, tool) {
        await verify();
        const cancel = tool === "cancel_private_review";
        const {
          rows: [result],
        } = await pool.query(
          `WITH original AS MATERIALIZED (SELECT digest,manifest FROM investor.receipts
       WHERE digest=$2 AND generation=$3 AND ($4 OR purpose=$5) AND outcome IS NULL
       AND expires>clock_timestamp() AND expires>to_timestamp($6/1000.0)
       FOR UPDATE)
       UPDATE investor.receipts r SET outcome=$1,finished=clock_timestamp()
       FROM original WHERE r.digest=original.digest AND r.outcome IS NULL AND r.expires>clock_timestamp()
       RETURNING original.manifest`,
          [
            cancel ? "cancelled" : "redeemed",
            digest(receipt),
            scope.generation,
            cancel,
            tool,
            Date.now(),
          ],
        );
        requireMatch(result);
        return JSON.parse(result.manifest);
      },
    };
  }
  async function connect(scope, id) {
    const db = await lanes.get(scope.subject).connect();
    try {
      requireMatch(scope.generation);
      await check(db, scope);
      await db.query("SELECT set_config('fixture.job',$1,false)", [id ?? ""]);
      return db;
    } catch (err) {
      db.release(true);
      throw err;
    }
  }
  return { bind, connect, check };
}
export function replica(index, before) {
  return {
    before,
    async putScoped(db, id, room, hash, bytes) {
      await db.query(
        "INSERT INTO investor.objects(job,replica,room,digest,content) VALUES($1,$2,$3,$4,$5)",
        [id, index, room, hash, bytes],
      );
    },
  };
}
