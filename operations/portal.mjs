import { active, assigned, member, managed, identity, manage } from "./room-access.mjs";
import { dealRoomEmail } from "./email.mjs";
import { catalog, latest, sourceResponse } from "./imports.mjs";
import { seal, signatureImage, signedFile, signer, termsProblem, today } from "./nda.mjs";
import { portalHTML } from "./portal-ui.mjs";

const owner = "kavin@irgdata.com";
export const administrators = Object.freeze([
  owner,
  "brian@irgdata.com",
  "scotty@irgdata.com",
  "darya@irgdata.com",
  "kevin@irgdata.com",
]);
const hex = (b) =>
  Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join(
    "",
  );
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const hash = async (s) =>
  hex(
    await crypto.subtle.digest(
      "SHA-256",
      typeof s === "string" ? new TextEncoder().encode(s) : s,
    ),
  );
const guard = (
  ok,
  status = 403,
  msg = "Access unavailable. Check your invitation or sign in again.",
) => {
  if (!ok) throw Response.json({ error: msg }, { status });
};
const json = Response.json.bind(Response);
function roomName(name) {
  guard(
    typeof name === "string" && name.trim() && name.length <= 90 &&
      !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name),
    400, "Enter a valid room name of up to 90 characters.",
  );
  return name.trim();
}
// A room's own cover photo. The browser sends a freshly drawn JPEG. Drop every block that can carry
// a location, camera or comment anyway, so nothing depends on the browser. Null when it is not a usable photo.
export function coverPhoto(bytes) {
  if (bytes[0] !== 255 || bytes[1] !== 216) return null;
  const keep = [bytes.subarray(0, 2)];
  let sized = false;
  for (let at = 2; at + 4 <= bytes.length; ) {
    const marker = bytes[at + 1], end = at + 2 + bytes[at + 2] * 256 + bytes[at + 3];
    if (bytes[at] !== 255 || marker < 0xc0 || end < at + 4 || end > bytes.length) return null;
    if (marker === 0xda) return sized ? new Blob([...keep, bytes.subarray(at)]).arrayBuffer() : null;
    if (marker >= 0xc0 && marker <= 0xc2) {
      const height = bytes[at + 5] * 256 + bytes[at + 6], width = bytes[at + 7] * 256 + bytes[at + 8];
      sized = width >= 640 && width <= 2560 && height >= 360 && height <= 2560;
      if (!sized) return null;
    }
    // JFIF, color profile and Adobe color transform are needed to draw it. Other APP blocks and comments are not.
    if (!(marker >= 0xe0 && marker <= 0xef) && marker !== 0xfe || [0xe0, 0xe2, 0xee].includes(marker)) keep.push(bytes.subarray(at, end));
    at = end;
  }
  return null;
}
const coverKey = (room, cover) => "portal-covers/" + room + "/" + cover + ".jpg";
async function coverFile(env, room, cover) {
  const obj = /^[0-9a-f]{64}$/.test(cover) && (await env.FILES.get(coverKey(room, cover)));
  guard(obj, 404);
  return new Response(obj.body, { headers: { "Content-Type": "image/jpeg" } });
}
export async function query(env, sql, params) {
  const endpoint = new URL(env.PORTAL_DB).hostname;
  const res = await fetch("https://" + endpoint + "/sql", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Neon-Connection-String": env.PORTAL_DB,
    },
    body: JSON.stringify({ query: sql, params }),
  });
  if (!res.ok) {
    console.error(
      "Portal database request failed",
      res.status,
      (await res.json().catch(() => ({}))).code,
    );
    throw Error();
  }
  return (await res.json()).rows;
}
const publicSite = "https://dealroom.irgdata.com";
export async function trustedGateway(req, env) {
  const key = req.headers.get("X-IRG-Gateway");
  return Boolean(
    key &&
      req.headers.get("X-IRG-Entry") === publicSite &&
      env.IRG_GATEWAY_HASH &&
      (await hash(key)) === env.IRG_GATEWAY_HASH,
  );
}
function investorEmail(value) {
  if (typeof value !== "string" || value.length > 254 || /[\r\n]/.test(value))
    return "";
  const email = value.trim().toLowerCase();
  const parts = email.split("@");
  if (parts.length !== 2) return "";
  const [local, domain] = parts;
  const labels = domain.split(".");
  if (
    !local ||
    local.length > 64 ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..") ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)
  )
    return "";
  if (
    labels.length < 2 ||
    labels.some((l) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l)) ||
    /^\d+$/.test(labels.at(-1))
  )
    return "";
  return email;
}
async function mail(env, to, details) {
  guard(
    details.admin
      ? administrators.includes(to)
      : Boolean(investorEmail(to)) &&
          (to === env.ALLOWED_RECIPIENT || details.external === true),
    403,
    "Recipient is not permitted.",
  );
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + env.MAIL_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: "IRG Deal Room <dealroom@updates.irgdata.com>",
      to: [to],
      ...dealRoomEmail(details),
    }),
  });
  guard(r.ok, 502, "Email delivery request failed. Retry later.");
  return (await r.json()).id;
}
const docs = ` FROM "Dataroom" r JOIN "DataroomDocument" dd ON dd."dataroomId"=r.id
 JOIN "Document" d ON d.id=dd."documentId" AND d."teamId"=r."teamId"
 LEFT JOIN "DataroomFolder" folder ON folder.id=dd."folderId" AND folder."dataroomId"=r.id
 LEFT JOIN "DocumentVersion" v ON v."documentId"=d.id AND v."isPrimary"
 LEFT JOIN investor.previews p ON p.room=r.id AND p.file=coalesce(v.file,d.file)
 WHERE r.id=$1 AND starts_with(coalesce(v.file,d.file),r."teamId"||'/')
 AND lower(coalesce(v.file,d.file)) LIKE '%.pdf'`;
const selectFile =
  "SELECT d.id,d.name,coalesce(v.file,d.file) as file,p.pages,p.revision,folder.path as folder " +
  docs;
const fileReport =
  `SELECT d.id,d.name,coalesce(v.file,d.file) as file,p.pages,p.revision,folder.path as folder,
 d."createdAt" AT TIME ZONE 'UTC' as created,d."updatedAt" AT TIME ZONE 'UTC' as updated,
 coalesce((select json_agg(json_build_object('number',dv."versionNumber",'file',dv.file,
 'created',dv."createdAt" AT TIME ZONE 'UTC','primary',dv."isPrimary",'pages',dv."numPages") order by dv."versionNumber" desc)
 from "DocumentVersion" dv where dv."documentId"=d.id AND starts_with(dv.file,r."teamId"||'/') AND lower(dv.file) LIKE '%.pdf'),'[]'::json) versions ` +
  docs +
  ' ORDER BY d."updatedAt" DESC';
const docList = (ids) => {
  guard(Array.isArray(ids) && ids.length && ids.every((x) => typeof x === "string"), 400, "Select at least one file.");
  return JSON.stringify(ids);
};
const valid = "revoked IS NULL AND sent IS NOT NULL AND expires>now()";
async function portal(req, env, room, origin, admin, ctx) {
  const url = new URL(req.url);
  const external = await trustedGateway(req, env);
  const q = (sql, ...params) => query(env, sql, params);
  const one = async (...args) => (await q(...args))[0];
  const get = req.method === "GET";
  if (!get)
    guard(req.method === "POST" && req.headers.get("Origin") === origin, 403);
  let operator,actor;
  if (admin) {
    const a = await room.fetch(
      new Request(origin + "/api/auth/session", {
        headers: { Cookie: req.headers.get("Cookie") || "" },
      }),
    );
    const user=a.ok && (await a.json()).user;
    operator=user?.email;
    actor=administrators.includes(operator)&&await identity(q,user,owner);
    const signedIn =
      actor && (external || operator === owner);
    if (!signedIn && get && !url.search)
      return new Response(null, {
        status: 303,
        headers: { Location: origin + "/login" },
      });
    guard(signedIn, 401, "Sign in to Papermark first.");
  }
  if (get && !url.search) return portalHTML(admin);
  if (admin && get && url.searchParams.has("asset")) {
    const name = url.searchParams.get("asset");
    const expected = new Map([
      [
        "pdf.min.mjs",
        "3a88402882cfa3e7e72c2c9b5149f52f0f88baf1c5b62aa11a41abdbc2072440",
      ],
      [
        "pdf.worker.min.mjs",
        "1e64c8240e54735ec5913b37acd5134747799cb8c6bb3777c70adbc01232d2aa",
      ],
    ]).get(name);
    guard(expected);
    const key = "portal-assets/" + expected;
    let bytes = await (await env.FILES.get(key))?.arrayBuffer();
    if (!bytes) {
      const asset = await fetch(
        "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/" + name,
      );
      guard(asset.ok, 502);
      bytes = await asset.arrayBuffer();
      guard((await hash(bytes)) === expected, 502);
      await env.FILES.put(key, bytes);
    }
    guard((await hash(bytes)) === expected, 502);
    return new Response(bytes, {
      headers: { "Content-Type": "application/javascript" },
    });
  }
  const image = req.headers.get("Content-Type") === "image/jpeg";
  if (!get && !image)
    guard(
      req.headers.get("Content-Type") === "application/json" &&
        Number(req.headers.get("Content-Length") || 0) <
          (admin ? 260000 : 200000),
      400,
    );
  const b =
    get || image ? Object.fromEntries(url.searchParams) : await req.json();
  const action = b.action;
  const pageKey = (rev, page) => "portal-pages/" + rev + "/" + page + ".jpg";
  if (admin) {
    if (action === "setupTeams" || action === "setupRoom") {
      guard(external && !get && !image);
      const allowed = await q('SELECT t."teamId" AS id' + member, operator);
      const cookie = req.headers.get("Cookie") || "";
      const authorized = (team) => allowed.some((t) => t.id === team);
      if (action === "setupTeams") {
        if (!allowed.length) return json({ teams: [] });
        const result = await room.fetch(
          new Request(origin + "/api/teams", { headers: { Cookie: cookie } }),
        );
        guard(result.ok, 502, "Could not load your workspaces.");
        const teams = (await result.json())
          .filter((team) => authorized(team.id))
          .map(({ id, name }) => ({ id, name }));
        return json({ teams });
      }
      guard(authorized(b.team));
      const result=await room.createProject(b.team,roomName(b.name),cookie);
      if(result.created||result.existing){
        const id=result.created||result.existing;
        guard(await one("SELECT r.id"+managed+' AND r.id=$3 AND r."teamId"=$4',operator,operator===owner,id,b.team),409,
          result.created?"Assignment uncertain. Ask the super admin to reconcile before retrying.":"Room name unavailable.");
      }
      return json(result);
    }
    const rooms = await q(
      `SELECT r.id,r.name,r."teamId",a.welcome,coalesce(a.cover,'hero') cover,coalesce(a.color,'green') color,
 r."createdAt" AT TIME ZONE 'UTC' as created,
 (select count(distinct email)::int from investor.grants where room=r.id and sent is not null and revoked is null and expires>now()) as recipients,
 (select max(e.at) from investor.events e join investor.grants g on e.grant_id=g.id where g.room=r.id) as activity,
 (select count(*)::int from "DataroomDocument" dd where dd."dataroomId"=r.id) + (select count(distinct a.source_id)::int from investor.assets a join investor.imports j on j.id=a.job where a.room=r.id and j.sealed is not null) as files,
 (select max(sent) from investor.grants where room=r.id) as latest
 FROM "Dataroom" r LEFT JOIN investor.appearance a ON a.room=r.id JOIN "UserTeam" t ON t."teamId"=r."teamId" JOIN "User" u ON t."userId"=u.id WHERE t.role='ADMIN' AND u.email=$1 AND ${active} AND ($2::boolean OR ${assigned}) ORDER BY latest DESC NULLS LAST,r.name`,
      operator,operator===owner,
    );
    if (action === "rooms")
      return json({ rooms, recipient: operator, external, superAdmin: operator===owner });
    const current = rooms.find((r) => r.id === b.room);
    guard(current);
    const rid = current.id;
    const epoch = actor.teams.find(t=>t.team===current.teamId)?.epoch;
    guard(epoch);
    const authority = [actor.id,epoch];
    if(action==="adminAccess"||action==="changeAdmin"){
      guard(external && operator===owner && !get && !image);
      guard(env.ACCESS_DB && env.ACCESS_DB!==env.PORTAL_DB,503);
      return manage((sql,...params)=>query({PORTAL_DB:env.ACCESS_DB},sql,params),b,actor,current,administrators);
    }
    if (action === "source" && get) {
      guard(external);
      const item = await one(
        "SELECT a.* FROM investor.assets a JOIN investor.imports j ON a.job=j.id WHERE j.sealed IS NOT NULL AND a.room=$1 AND 'src-'||a.id=$2",
        rid,
        b.doc,
      );
      guard(item, 404);
      return sourceResponse(req, env, item, b.mode, Number(b.page));
    }
    if (action === "importKey" && !get) {
      guard(external);
      const key = random();
      guard(await one(
        "INSERT INTO investor.imports(room,operator,secret) SELECT $1,$2,$3 WHERE investor.check_room($1,$4,$5) RETURNING id",
        rid,
        operator,
        await hash(key),...authority,
      ));
      return json({ key });
    }
    if (action === "review" && !get) {
      guard(external && typeof b.approved === "boolean");
      const changed = await q(
        `WITH changed AS (UPDATE investor.assets SET approved=$3,reviewer=$4,reviewed=now()
 WHERE room=$1 AND 'src-'||id IN (SELECT jsonb_array_elements_text($2::jsonb)) AND investor.check_room($1,$5,$6) RETURNING id),
 withdrawn AS (UPDATE investor.grants SET asset_ids=ARRAY(SELECT x FROM unnest(asset_ids) x WHERE x NOT IN (SELECT id FROM changed))
 WHERE room=$1 AND NOT $3 AND asset_ids && ARRAY(SELECT id FROM changed))
 SELECT id FROM changed`,
        rid,
        docList(b.docs),
        b.approved,
        operator,...authority,
      );
      guard(changed.length, 404);
      return json({ changed: changed.length });
    }
    if (action === "unpublish" && !get) {
      const gone = await q(
        `DELETE FROM investor.previews WHERE room=$1 AND investor.check_room($1,$3,$4) AND file IN (
 SELECT coalesce(v.file,d.file)${docs} AND d.id IN (SELECT jsonb_array_elements_text($2::jsonb))) RETURNING file`,
        rid,
        docList(b.docs),...authority,
      );
      guard(gone.length, 404);
      return json({ changed: gone.length });
    }
    if (action === "cover" && get) return coverFile(env, rid, current.cover);
    if (action === "cover" && image) {
      const large = "Use a photo of up to 3 MB.";
      guard(Number(req.headers.get("Content-Length") || Infinity) <= 3000000, 400, large);
      const bytes = new Uint8Array(await req.arrayBuffer());
      guard(bytes.length <= 3000000, 400, large);
      const clean = await coverPhoto(bytes);
      guard(clean, 400, "This file is not a usable photo. Try a JPEG, PNG or WebP photo.");
      guard((await one("SELECT investor.check_room($1,$2,$3) ok", rid, ...authority)).ok);
      const cover = await hash(clean);
      await env.FILES.put(coverKey(rid, cover), clean);
      return json({ cover });
    }
    if (action === "thumbnail" && get) {
      const doc = await one(
        selectFile + " AND d.id=$2 AND p.pages IS NOT NULL",
        rid,
        b.doc,
      );
      guard(doc, 404);
      const obj = await env.FILES.get(pageKey(doc.revision, 1));
      guard(obj, 404);
      return new Response(obj.body, {
        headers: { "Content-Type": "image/jpeg" },
      });
    }
    if (action === "publishNda" && !get) {
      guard(operator===owner && external && b.confirmed === true, 403);
      guard(
        typeof b.terms === "string" &&
          b.terms.trim().length > 0 &&
          b.terms.length <= 60000 &&
          Number.isSafeInteger(b.previous) &&
          b.previous >= 0,
        400,
        "Check the agreement and version.",
      );
      const terms = b.terms.trim().replace(/\r\n?/g, "\n");
      const problem = termsProblem(terms);
      guard(!problem, 400, problem);
      const [signatory, position] = [b.signatory, b.signatoryTitle].map((v) =>
        typeof v === "string" && v.length <= 120 ? v.trim() : "");
      guard(signatory && position, 400, "Enter the name and title of the person signing for IRG.");
      const picture = b.signatoryImage ?? null;
      guard(picture === null || signatureImage(picture), 400, "Use a smaller signature image.");
      const digest = await hash(terms);
      guard(env.ACCESS_DB&&env.ACCESS_DB!==env.PORTAL_DB,503);
      const [published] = await query({PORTAL_DB:env.ACCESS_DB},
        `INSERT INTO investor.nda_versions(team_id,revision,terms,digest,publisher,signatory,signatory_title,signatory_image)
      SELECT $1,$2::int+1,$3,$4,$5,$8,$9,coalesce($10,(SELECT signatory_image FROM investor.nda_versions WHERE team_id=$1 AND revision=$2 AND signatory=$8)) WHERE $2=(SELECT coalesce(max(revision),0) FROM investor.nda_versions WHERE team_id=$1)
      AND NOT EXISTS(SELECT FROM investor.nda_versions WHERE team_id=$1 AND revision=$2 AND digest=$4 AND signatory=$8 AND signatory_title=$9 AND $10::text IS NULL)
      AND EXISTS(SELECT FROM investor.active_operators WHERE team=$1 AND user_id=$6 AND epoch=$7 AND is_owner)
      ON CONFLICT DO NOTHING RETURNING revision`,
        [current.teamId,
        b.previous,
        terms,
        digest,
        operator,...authority,signatory,position,picture],
      );
      guard(
        published,
        409,
        "The agreement is unchanged or has been updated. Refresh before publishing.",
      );
      return json(published);
    }
    if (action === "ndaReceipt" && !get) {
      const receipt = await one(
        `SELECT a.signer,a.organization,a.email,a.accepted,v.revision,v.digest,v.terms,g.room
      FROM investor.nda_acceptances a JOIN investor.nda_versions v ON a.version_id=v.id JOIN investor.grants g ON g.id=a.grant_id
      WHERE g.room=$1 AND g.id=$2 AND a.verification=$3 AND a.version_id=$4`,
        rid,
        b.grant,
        b.verification,
        b.version,
      );
      guard(receipt, 404);
      return json(receipt);
    }
    if (action === "signedNda" && get) {
      const file = await signedFile(env, await one(
        "SELECT room,deal,file,certificate,signer,organization FROM investor.nda_signatures WHERE room=$1 AND id::text=$2",
        rid, b.id), b.part);
      guard(file, 404);
      return file;
    }
    // Use the full database timestamp and ID, even when JS rounds timestamps to ms.
    const activity = (before = null) => q(
      `SELECT e.id::text AS cursor,g.email,e.kind,e.at,e.title,e.seconds,e.grant_id
       FROM investor.events e JOIN investor.grants g ON e.grant_id=g.id
       WHERE g.room=$1 AND ($2::bigint IS NULL OR (e.at,e.id) < (
         SELECT prev.at,prev.id FROM investor.events prev
         JOIN investor.grants pg ON pg.id=prev.grant_id WHERE prev.id=$2 AND pg.room=$1))
       ORDER BY e.at DESC,e.id DESC LIMIT 251`, rid, before);
    const batch = rows => ({
      events: rows.slice(0, 250),
      older: rows.length > 250 ? rows[249].cursor : null,
    });
    if (action === "activity" && !get) {
      guard(typeof b.before === "string" && /^\d{1,18}$/.test(b.before), 400);
      return json(batch(await activity(b.before)));
    }
    if (action === "report") {
      const [files, people, events, days, documents, pages] = await Promise.all(
        [
          q(fileReport, rid),
          q(
            `SELECT g.id,g.email,g.created,ARRAY(SELECT DISTINCT folder FROM investor.assets WHERE id=ANY(g.asset_ids)) as folders,g.all_files,g.expires,g.revoked,g.downloads,g.verified,g.sent,
 count(e.id) FILTER(WHERE e.kind='View')::int views,count(e.id) FILTER(WHERE e.kind='Download')::int downloads_count,
 coalesce(sum(e.seconds),0)::int seconds,max(e.at) FILTER(WHERE e.kind IN ('View','Room visit','Download','Verified')) as last,
 count(e.id) FILTER(WHERE e.kind='Room visit')::int visits,
 count(distinct e.document) FILTER(WHERE e.kind='View')::int unique_docs
 FROM investor.grants g LEFT JOIN investor.events e ON e.grant_id=g.id WHERE g.room=$1 AND g.sent IS NOT NULL GROUP BY g.id ORDER BY g.created DESC`,
            rid,
          ),
          activity(),
          q(
            `WITH activity AS (
 SELECT e.at,e.kind,e.seconds,lower(g.email) AS email,e.last_ping
 FROM investor.events e JOIN investor.grants g ON g.id=e.grant_id
 WHERE g.room=$1 AND greatest(e.at,e.last_ping)>=date_trunc('day',now(),'UTC')-interval '89 days'
 ), daily AS (
 SELECT at,kind,seconds,email FROM activity
 UNION ALL
 SELECT last_ping,'Continued view',0,email FROM activity
 WHERE kind='View' AND seconds>0 AND last_ping>=date_trunc('day',at,'UTC')+interval '1 day'
 )
 SELECT to_char(at AT TIME ZONE 'UTC','YYYY-MM-DD') AS day,
 count(*) FILTER(WHERE kind='View')::int views,
 count(distinct email) FILTER(WHERE kind IN ('Room visit','View','Download','Continued view'))::int visitors,
 count(*) FILTER(WHERE kind='Download')::int downloads,
 count(*) FILTER(WHERE kind='Room visit')::int visits,
 sum(seconds)::int seconds
 FROM daily WHERE at>=date_trunc('day',now(),'UTC')-interval '89 days' GROUP BY 1 ORDER BY 1`,
            rid,
          ),
          q(
            `SELECT e.document as id,(array_agg(e.title ORDER BY e.at DESC))[1] as title,
 count(*) FILTER(WHERE e.kind='View')::int views,
 count(distinct g.email)::int visitors,
 count(*) FILTER(WHERE e.kind='Download')::int downloads,sum(e.seconds)::int seconds
 FROM investor.events e JOIN investor.grants g ON g.id=e.grant_id
 WHERE g.room=$1 AND e.document IS NOT NULL GROUP BY e.document ORDER BY views DESC`,
            rid,
          ),
          q(
            `SELECT e.document AS id,pt.page,sum(pt.seconds)::int seconds,count(distinct g.email)::int visitors,count(*)::int views
 FROM investor.page_time pt JOIN investor.events e ON e.id=pt.event_id JOIN investor.grants g ON g.id=e.grant_id
 WHERE g.room=$1 GROUP BY e.document,pt.page ORDER BY e.document,pt.page`,
            rid,
          ),
        ],
      );
      return json({
        files,
        nda:
          (await one(
            "SELECT revision,terms,published,digest,signatory,signatory_title,signatory_image FROM investor.nda_versions WHERE team_id=$1 ORDER BY revision DESC LIMIT 1",
            current.teamId,
          )) ?? null,
        signatures: await q(
          `SELECT a.grant_id,a.signer,a.organization,a.accepted,a.version_id,a.verification,v.revision
 FROM investor.nda_acceptances a JOIN investor.nda_versions v ON v.id=a.version_id JOIN investor.grants g ON g.id=a.grant_id
 WHERE g.room=$1 ORDER BY a.accepted DESC`,
          rid,
        ),
        signed: await q(
          `SELECT n.id,n.email,n.signer,n.title,n.organization,n.signed,v.revision
 FROM investor.nda_signatures n JOIN investor.nda_versions v ON v.id=n.version_id WHERE n.room=$1 ORDER BY n.signed DESC`,
          rid,
        ),
        imports: external ? await q(catalog, rid) : [],
        people,
        ...batch(events),
        days,
        documents,
        pages,
      });
    }
    guard(!get);
    if (action === "welcome") {
      guard(typeof b.welcome === "string" && b.welcome.length <= 220, 400);
      const cover = b.cover ?? current.cover;
      guard(
        ["hero", "campus", "plant", "hall", "substation", "frame6b"].includes(cover) ||
          (/^[0-9a-f]{64}$/.test(cover) && (await env.FILES.head(coverKey(rid, cover)))),
        400,
        "Choose a cover photo.",
      );
      const color = b.color ?? current.color;
      guard(["green", "navy", "teal", "plum", "rust", "charcoal"].includes(color), 400, "Choose a cover color.");
      // Sent only when it was edited, so an old tab cannot undo someone else's rename.
      if (b.name !== undefined) {
        const name = roomName(b.name).replace(/\s+/g, " ");
        const { result } = await one("SELECT investor.rename_room($1,$2,$3,$4) result", rid, ...authority, name);
        guard(result !== "taken", 409, "Another room already has this name. Choose a different one.");
        guard(result === "saved");
      }
      await q(
        "INSERT INTO investor.appearance(room,welcome,cover,color) VALUES($1,$2,$3,$4) ON CONFLICT(room) DO UPDATE SET welcome=$2,cover=$3,color=$4",
        rid,
        b.welcome.trim(),
        cover,
        color,
      );
      return json({});
    }
    if (action === "invite") {
      const email = investorEmail(b.email);
      guard(email, 400, "Enter one valid investor email address.");
      guard(
        external || email === env.ALLOWED_RECIPIENT,
        403,
        "Use dealroom.irgdata.com to invite external investors.",
      );
      const end = new Date(b.expires).getTime();
      guard(
        typeof b.expires === "string" &&
          typeof b.downloads === "boolean" &&
          end > Date.now() + 60000 &&
          end <= Date.now() + 90 * 86400000,
        400,
        "Choose a permission and an expiry between one minute and 90 days from now.",
      );
      // all: every file shared in this room, now and later. Otherwise only the exact files picked here.
      const all = b.all === true;
      guard(!all || !(b.folders?.length || b.pdfs?.length || b.imports?.length), 400);
      const choices = b.folders ?? [];
      guard(
        Array.isArray(choices) && choices.every((v) => typeof v === "string"),
        400,
      );
      const available = await q(
        "SELECT 'src-'||a.id id,a.folder,a.approved" + latest,
        rid,
      );
      const chosen = available.filter(
        (a) => a.approved && choices.includes(a.folder),
      );
      guard(
        choices.every((path) => chosen.some((a) => a.folder === path)),
        400,
        "Choose approved folders only.",
      );
      const reviewed=b.imports??[];
      guard(Array.isArray(reviewed)&&reviewed.length===chosen.length&&
        chosen.every(a=>reviewed.includes(a.id)),409,"Approved folder contents changed. Refresh and review again.");
      const selection=b.pdfs??[];
      guard(Array.isArray(selection)&&selection.every(x=>typeof x==="string")&&new Set(selection).size===selection.length,400);
      const published=await q(selectFile+" AND p.pages IS NOT NULL",rid);
      const pdfs=published.filter(f=>selection.includes(f.id+"@"+f.revision)).map(f=>[f.id,f.revision,f.file]);
      guard(pdfs.length===selection.length,409,"Document revisions changed. Review the selection again.");
      guard(!chosen.length||external);
      guard(all||pdfs.length||chosen.length,400,"Select at least one shared file or folder.");
      const token = random();
      const row = await one(
        `INSERT INTO investor.grants(room,email,downloads,expires,ticket,asset_ids,pdf_scope,all_files)
 SELECT $1,$2,$3,$4,$5,ARRAY(SELECT jsonb_array_elements_text($6::jsonb)::uuid),$7::jsonb,$10::boolean WHERE investor.check_room($1,$8,$9) AND NOT EXISTS (SELECT 1 FROM investor.grants WHERE room=$1 AND email=$2 AND created>now()-interval '1 minute' AND (sent IS NOT NULL OR revoked IS NULL))
 AND (SELECT count(*) FROM investor.grants WHERE room=$1 AND email=$2 AND created>now()-interval '1 minute') < 3 RETURNING id`,
        rid,
        email,
        b.downloads,
        new Date(end).toISOString(),
        await hash(token),
        JSON.stringify(chosen.map((a) => a.id.slice(4))),JSON.stringify(pdfs),...authority,all,
      );
      guard(row, 429, "Wait one minute before inviting again.");
      guard((await one("SELECT investor.check_room($1,$2,$3) ok",rid,...authority)).ok);
      const invitationOrigin = external ? publicSite : origin;
      const message = await mail(env, email, {
        external,
        name: current.name,
        link: invitationOrigin + "/investor#" + token,
        end,
        downloads: b.downloads,
      }).catch(async () => {
        // Preserve the previous working invitation. Failed attempts still count
        // towards the retry budget, but do not occupy the normal send cooldown.
        await q("UPDATE investor.grants SET revoked=now() WHERE id=$1 AND sent IS NULL", row.id);
        guard(false, 502, "Invitation failed. Retry up to three attempts per minute.");
      });
      guard(await one(
        `WITH issued AS (UPDATE investor.grants SET sent=now() WHERE id=$1 AND room=$2 AND sent IS NULL AND revoked IS NULL
           AND investor.check_room($2,$4,$5) RETURNING id),
         replaced AS (UPDATE investor.grants SET revoked=now(),session_hash=NULL WHERE room=$2 AND email=$3 AND revoked IS NULL AND id<>$1 AND sent IS NOT NULL AND EXISTS(SELECT FROM issued) RETURNING id),
 logged AS (INSERT INTO investor.events(grant_id,kind) SELECT id,'Replaced' FROM replaced)
 INSERT INTO investor.events(grant_id,kind) SELECT id,'Invited' FROM issued RETURNING id`,
        row.id,rid,email,...authority,
      ),409,'Delivery attempted but access could not be confirmed. Review before retrying.');
      return json({ message });
    }
    if (action === "revoke") {
      guard(
        await one(
          `WITH gone AS (UPDATE investor.grants SET revoked=now(),session_hash=NULL,challenge=NULL WHERE id=$1 AND room=$2 AND revoked IS NULL AND investor.check_room($2,$3,$4) RETURNING id)
 INSERT INTO investor.events(grant_id,kind) SELECT id,'Revoked' FROM gone RETURNING id`,
          b.id,
          rid,...authority,
        ),
      );
      return json({});
    }
    const file = await one(selectFile + " AND d.id=$2", rid, b.doc);
    guard(file);
    if(action==="beginPreview" && !image && !get){
      guard(Number.isInteger(b.pages)&&b.pages>0&&b.pages<=200&&file.file===b.file,409);
      const job=await one(`INSERT INTO investor.preview_jobs(room,doc,file,subject,epoch,previous,pages)
       SELECT $1,$2,$3,$4,$5,$6,$7 WHERE investor.check_room($1,$4,$5) RETURNING revision`,
       rid,file.id,file.file,...authority,file.revision,b.pages);
      guard(job);
      return json(job);
    }
    guard(typeof b.rev==="string" && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(b.rev));
    const binding=[b.rev,rid,file.id,file.file,...authority];
    const match=`revision=$1 AND room=$2 AND doc=$3 AND file=$4 AND subject=$5 AND epoch=$6
       AND NOT consumed AND expires>clock_timestamp() AND investor.check_room($2,$5,$6)`;
    const job=await one("SELECT pages FROM investor.preview_jobs WHERE "+match,...binding);
    guard(job,409);
    const page = Number(b.page);
    guard(
      Number.isInteger(page) && page > 0 && page <= job.pages,
      400,
      "Preview limit is 200 pages.",
    );
    if (image && action === "page") {
      guard(Number(req.headers.get("Content-Length") || Infinity) < 5000000);
      const bytes = await req.arrayBuffer();
      guard(new Uint8Array(bytes)[0] === 255);
      guard(
        await env.FILES.put(pageKey(b.rev, page), bytes, {
          onlyIf: { etagDoesNotMatch: "*" },
        }),
        409,
      );
      return json({});
    }
    guard(action === "publish" && !image && !get && page===job.pages);
    const prefix = "portal-pages/" + b.rev + "/";
    const keys = new Set(
      (await env.FILES.list({ prefix, limit: 201 })).objects.map((o) => o.key),
    );
    for (let i = 1; i <= page; i++) guard(keys.has(pageKey(b.rev, i)), 409);
    guard(await one(`WITH claimed AS (
     UPDATE investor.preview_jobs SET consumed=true WHERE ${match}
     RETURNING room,file,revision,pages,previous)
     INSERT INTO investor.previews(file,revision,pages,room)
     SELECT file,revision,pages,room FROM claimed
     ON CONFLICT(room,file) DO UPDATE SET revision=excluded.revision,pages=excluded.pages
      WHERE investor.previews.revision=(SELECT previous FROM claimed)
     RETURNING room`,...binding),409);
    return json({});
  }

  guard(!image);
  if (action === "code" || action === "verify") {
    guard(!get);
    // An invitation link stands in for typing the address. Either way the code goes to the mailbox.
    let email = investorEmail(b.email);
    if (b.ticket) {
      guard(/^[a-f0-9]{64}$/.test(b.ticket));
      email = (await one("SELECT email FROM investor.grants WHERE ticket=$1", await hash(b.ticket)))?.email;
      guard(email);
    }
    guard(email, 400, "Enter a valid email address.");
    guard(external || email === env.ALLOWED_RECIPIENT);
    const proof = (code) => hash(env.PORTAL_PASS + ":" + email + ":" + code);
    if (action === "code") {
      const code = String(
        crypto.getRandomValues(new Uint32Array(1))[0] % 100000000,
      ).padStart(8, "0");
      const issued = await one(
        `INSERT INTO investor.signins AS s(email,challenge) SELECT $1,$2
 WHERE EXISTS(SELECT FROM investor.grants WHERE email=$1 AND ${valid})
 ON CONFLICT(email) DO UPDATE SET challenge=$2,challenged=now(),attempts=0,
 requests=CASE WHEN s.challenged<now()-interval '1 day' THEN 1 ELSE s.requests+1 END
 WHERE s.challenged<now()-interval '60 seconds' AND (s.requests<30 OR s.challenged<now()-interval '1 day') RETURNING email`,
        email,
        await proof(code),
      );
      // Same answer and timing for every address, so nobody can test who was invited.
      if (issued) {
        const sent = mail(env, email, { code, external }).catch(() =>
          console.error("Sign-in code not delivered"));
        ctx?.waitUntil ? ctx.waitUntil(sent) : await sent;
      }
      return json({});
    }
    guard(/^\d{8}$/.test(b.code), 400, "Enter the eight-digit code.");
    const token = random();
    const entered = await one(
      `WITH attempt AS (UPDATE investor.signins SET attempts=attempts+1,
 challenge=CASE WHEN challenge=$2 THEN NULL ELSE challenge END
 WHERE email=$1 AND challenge IS NOT NULL AND attempts<5 AND challenged>now()-interval '10 minutes' RETURNING email,challenge),
 entered AS (INSERT INTO investor.sessions(hash,email,expires) SELECT $3,email,now()+interval '2 hours' FROM attempt WHERE challenge IS NULL RETURNING email),
 seen AS (UPDATE investor.grants SET verified=now() WHERE email IN (SELECT email FROM entered) AND ${valid} RETURNING id),
 logged AS (INSERT INTO investor.events(grant_id,kind) SELECT id,'Verified' FROM seen)
 SELECT email FROM entered`,
      email,
      await proof(b.code),
      await hash(token),
    );
    guard(entered, 403, "Invalid or expired code. Request another code if needed.");
    return json(
      {},
      {
        headers: {
          "Set-Cookie":
            "__Host-investor=" +
            token +
            "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=7200",
        },
      },
    );
  }
  const cookie = req.headers
    .get("Cookie")
    ?.match(/(?:^|; *)__Host-investor=([a-f0-9]{64})(?:;|$)/)?.[1];
  guard(cookie);
  const sid = await hash(cookie);
  const session = await one("SELECT email,expires FROM investor.sessions WHERE hash=$1 AND expires>now()", sid);
  guard(session && (external || session.email === env.ALLOWED_RECIPIENT));
  if (action === "logout" && !get) {
    await q("UPDATE investor.sessions SET expires=now() WHERE hash=$1", sid);
    return json(
      {},
      {
        headers: {
          "Set-Cookie":
            "__Host-investor=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0",
        },
      },
    );
  }
  // One row per live invitation of this mailbox, with the current agreement and this deal's signature.
  const access = `SELECT g.id,g.room,g.email,g.downloads,g.pdf_scope,g.all_files,g.expires,r.name,p.welcome,coalesce(p.cover,'hero') cover,coalesce(p.color,'green') color,
    v.id as version,v.revision,v.digest,v.terms,v.signatory,v.signatory_title,v.signatory_image,n.id as signature,n.signed
    FROM (SELECT DISTINCT ON (room) * FROM investor.grants WHERE email=$1 AND ${valid} ORDER BY room,sent DESC) g
    JOIN "Dataroom" r ON g.room=r.id
    LEFT JOIN investor.appearance p ON p.room=g.room
    LEFT JOIN LATERAL (SELECT * FROM investor.nda_versions WHERE team_id=r."teamId" ORDER BY revision DESC LIMIT 1) v ON true
    LEFT JOIN investor.nda_signatures n ON n.room=g.room AND n.email=g.email AND n.version_id=v.id`;
  if (action === "rooms" && !get)
    return json({
      email: session.email,
      expires: session.expires,
      rooms: (await q(access + " ORDER BY g.sent DESC", session.email)).map((r) => ({
        id: r.room, name: r.name, welcome: r.welcome, cover: r.cover,
        downloads: r.downloads === true, expires: r.expires, signed: Boolean(r.signature),
      })),
    });
  guard(typeof b.room === "string");
  const g = await one(access + " WHERE g.room=$2", session.email, b.room);
  guard(g);
  // The room list shows the cover, so it opens before the NDA.
  if (action === "cover" && get) return coverFile(env, g.room, g.cover);
  // What the investor reviewed: this text for the deal under this name. A rename asks unsigned investors to look again.
  const reviewed = await hash(JSON.stringify([g.digest, g.name]));
  const record = (kind, f) =>
    one(
      "INSERT INTO investor.events(grant_id,kind,document,title) SELECT id,$2,$3,$4 FROM investor.grants WHERE id=$1 AND " +
        valid +
        " RETURNING id",
      g.id,
      kind,
      f?.id || null,
      f?.name || null,
    );
  // Before this deal's NDA is signed, a verified mailbox can only read and sign it.
  if (action === "agreement" && !get) {
    // Start the signing service while the investor reads.
    if (!g.signature && g.version && env.SIGN)
      ctx?.waitUntil?.(env.SIGN.fetch("https://sign.invalid/ready").catch(() => {}));
    return json({
      email: g.email,
      expires: session.expires,
      name: g.name,
      version: g.version,
      digest: reviewed,
      terms: g.terms,
      signatory: g.signatory,
      signatoryTitle: g.signatory_title,
      date: today(),
      viewed: new Date().toISOString(),
      signed: g.signed,
    });
  }
  if (action === "sign" && !get) {
    if (g.signature) return json({ signed: true });
    guard(
      g.version && b.version === g.version && b.digest === reviewed && b.date === today(),
      409,
      "The agreement or the deal name changed. Review it again.",
    );
    const person = signer(b, g.terms);
    guard(!person.problem, 400, person.problem);
    guard(env.SIGN && env.REPLICA, 503, "Signing is unavailable right now. Please try again shortly.");
    const viewed = new Date(b.viewed);
    const ip = req.headers.get("X-IRG-Client") || "not recorded";
    const sealed = await seal(env, hash, {
      room: g.room, deal: g.name, email: g.email, version: g, person, image: b.signature, date: b.date, ip,
      viewed: (viewed > Date.now() - 7200000 && viewed < Date.now() ? viewed : new Date()).toISOString(),
    }).catch((e) => {
      console.error(e.message);
      guard(false, 503, "Your signature was not saved. Please try again in a moment.");
    });
    // Recheck the invitation, the version and the name: each may have changed while the PDF was sealed.
    const saved = await one(
      `WITH signed AS (INSERT INTO investor.nda_signatures(id,room,deal,email,version_id,grant_id,signer,title,organization,address,terms,ip,agent,document,file,certificate)
 SELECT gen_random_uuid(),g.room,g.name,g.email,g.version,g.id,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12 FROM (${access}) g WHERE g.room=$2 AND g.version=$13::uuid AND g.name=$15
 ON CONFLICT DO NOTHING RETURNING grant_id)
 INSERT INTO investor.events(grant_id,kind,title) SELECT grant_id,'NDA signed',$14 FROM signed RETURNING id`,
      session.email, g.room, person.signer, person.title, person.organization, person.address, sealed.terms,
      ip.slice(0, 64), (req.headers.get("User-Agent") || "").slice(0, 300), sealed.document, sealed.file, sealed.certificate,
      g.version, "Version " + g.revision, g.name,
    );
    // A second tab may have signed first. That signature stands.
    guard(saved || (await one(access + " WHERE g.room=$2 AND n.id IS NOT NULL", session.email, g.room)),
      409, "The agreement or the deal name changed. Review it again.");
    return json({ signed: true });
  }
  guard(g.version && g.signature, 428, "Sign this deal's nondisclosure agreement to open its documents.");
  if (action === "nda" && get) {
    const file = await signedFile(env, await one(
      "SELECT room,deal,file,certificate,signer,organization FROM investor.nda_signatures WHERE id=$1", g.signature), b.part);
    guard(file, 404);
    return file;
  }
  const pdfAccess = " AND ($2::jsonb='true'::jsonb OR $2::jsonb @> jsonb_build_array(jsonb_build_array(d.id,p.revision,p.file)))";
  const scope=JSON.stringify(g.all_files===true||(g.pdf_scope??[]));
  const assetAccess = (n) => ` AND a.approved AND EXISTS(SELECT FROM investor.grants own WHERE own.id=$${n} AND own.room=a.room AND (own.all_files OR a.id=ANY(own.asset_ids)))`;
  if (action === "list" && !get) {
    const files = await q(
      "SELECT d.id,d.name,p.pages,folder.path as folder " +
        docs + pdfAccess +
        " AND p.pages IS NOT NULL ORDER BY d.name",
      g.room,scope,
    );
    if (external)
      files.push(
        ...(await q(
          "SELECT 'src-'||a.id id,a.name,a.kind,a.folder,a.pages" +
            latest +
            assetAccess(2),
          g.room,
          g.id,
        )),
      );
    guard(await record("Room visit"));
    return json({
      files,
      email: g.email,
      downloads: g.downloads === true,
      name: g.name,
      welcome: g.welcome,
      cover: g.cover,
      color: g.color,
      expires: g.expires,
      session: session.expires,
      signed: g.signed,
    });
  }
  const imported = String(b.doc).startsWith("src-");
  const f = imported
    ? external &&
      (await one(
        "SELECT 'src-'||a.id id,a.name,a.room,a.sha,a.pages,a.kind,a.packs" +
          latest +
          " AND 'src-'||a.id=$2" + assetAccess(3),
        g.room,
        b.doc,
        g.id,
      ))
    : await one(
        selectFile + pdfAccess+" AND d.id=$3 AND p.pages IS NOT NULL",
        g.room,scope,
        b.doc,
      );
  guard(f);
  if (action === "view" && !get) {
    const event = await record("View", f);
    guard(event);
    return json({ event: String(event.id), pages: f.pages });
  }
  if (action === "ping" && !get) {
    guard(/^\d+$/.test(b.event));
    const page = b.page ?? null;
    guard(
      page === null || (Number.isInteger(page) && page > 0 && page <= f.pages),
      400,
    );
    if (f.kind === "mp4" && b.playedMs !== undefined) {
      guard(Number.isSafeInteger(b.playedMs) && b.playedMs >= 0 && b.playedMs <= 86400000 && page === null, 400);
      // Cumulative playback makes duplicate and out-of-order final updates safe.
      guard(await one(
        `UPDATE investor.events SET seconds=greatest(seconds,
          least(round($4::numeric / 1000)::int, greatest(0,round(extract(epoch FROM clock_timestamp()-at))::int))),
          last_ping=clock_timestamp()
         WHERE id=$1 AND grant_id=$2 AND document=$3 AND kind='View' RETURNING id`,
        b.event, g.id, f.id, b.playedMs,
      ));
      return json({});
    }
    // Lock first so simultaneous pings cannot count the same reading interval twice.
    const event = await one(
      `WITH locked AS MATERIALIZED (
 SELECT id,last_ping FROM investor.events WHERE id=$1 AND grant_id=$2 AND document=$3 AND kind='View' FOR UPDATE
 ), elapsed AS MATERIALIZED (SELECT id,least(10,greatest(0,floor(extract(epoch FROM clock_timestamp()-last_ping))::int)) AS delta FROM locked),
 tick AS (UPDATE investor.events e SET seconds=e.seconds+t.delta,last_ping=clock_timestamp()
 FROM elapsed t WHERE e.id=t.id RETURNING e.id,t.delta),
 pages AS (INSERT INTO investor.page_time(event_id,page,seconds)
 SELECT id,$4::int,delta FROM tick WHERE $4::int IS NOT NULL AND delta>0
 ON CONFLICT(event_id,page) DO UPDATE SET seconds=investor.page_time.seconds+excluded.seconds)
 SELECT id FROM tick`,
      b.event,
      g.id,
      f.id,
      page,
    );
    guard(event);
    return json({});
  }
  // Same checks as any document above: signed NDA, live invitation, file shared with this investor.
  if (imported && action === "map" && get) return sourceResponse(req, env, f, "map");
  if (imported && action === "stream" && get) {
    guard(
      f.kind === "mp4" &&
        /^\d+$/.test(b.event) &&
        (await one(
          "SELECT 1 FROM investor.events WHERE grant_id=$1 AND id=$2 AND document=$3 AND kind='View'",
          g.id,
          b.event,
          f.id,
        )),
    );
    return sourceResponse(req, env, f, "stream");
  }
  if (action === "download" && get) {
    guard(g.downloads === true);
    if (imported) {
      const response = await sourceResponse(req, env, f, "download");
      guard(await record("Download", f));
      return response;
    }
    const obj = await env.FILES.get(f.file);
    guard(obj, 404);
    guard(await record("Download", f));
    return new Response(obj.body, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition":
          "attachment; filename*=UTF-8''" +
          encodeURIComponent(f.name).replaceAll("'", "%27"),
      },
    });
  }
  guard(
    action === "page" &&
      get &&
      /^\d+$/.test(b.event) &&
      Number.isInteger(+b.page) &&
      +b.page > 0 &&
      +b.page <= f.pages,
  );
  guard(
    await one(
      "SELECT 1 FROM investor.events WHERE grant_id=$1 AND id=$2 AND document=$3 AND kind='View'",
      g.id,
      b.event,
      f.id,
    ),
  );
  if (imported) return sourceResponse(req, env, f, "page", +b.page);
  const obj = await env.FILES.get(pageKey(f.revision, +b.page));
  guard(obj, 404);
  return new Response(obj.body, { headers: { "Content-Type": "image/jpeg" } });
}
export async function servePortal(req, env, room, origin, admin, ctx) {
  let res;
  try {
    res = await portal(req, env, room, origin, admin, ctx);
  } catch (e) {
    res =
      e instanceof Response
        ? e
        : Response.json(
            { error: "Request failed. Please try again." },
            { status: 500 },
          );
  }
  res.headers.set("Cache-Control", "private, no-store");
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "no-referrer");
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  // Only a room map may be framed, and only by this portal.
  if (!res.headers.has("X-Frame-Options")) res.headers.set("X-Frame-Options", "DENY");
  return res;
}

export { owner, mail, hash, random };
