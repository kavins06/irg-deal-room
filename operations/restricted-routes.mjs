import { managed } from "./room-access.mjs";

const reject = () => new Response(null, { status: 403 });
const storage = "/irg-dealroom-staging-files/";

// Called only with the identity obtained from the internal session endpoint.
// Do not forward arbitrary team APIs, query parameters or caller-supplied object keys.
export async function restrictedRoute(
  req,
  email,
  q,
  room,
  files,
  origin,
  owner = false,
) {
  const url = new URL(req.url),
    path = url.pathname;
  const matches =
    /^\/api\/teams\/([\w-]+)\/datarooms\/([\w-]+)\/(documents|folders|upload-pdf)(?:\/([\w-]+))?$/.exec(
      path,
    );
  const access = (team, id) =>
    q(
      "SELECT r.id" + managed + ' AND r."teamId"=$3 AND r.id=$4',
      email,
      owner,
      team,
      id,
    );
  if (path.startsWith(storage)) {
    if (!["GET", "HEAD"].includes(req.method) || url.search) return reject();
    const key = decodeURIComponent(path.slice(storage.length));
    if (!/^[\w-]+\/[\w-]+\/[^/]+\.pdf$/i.test(key)) return reject();
    const permitted = await q(
      `SELECT r.id${managed} AND r."teamId"=$3 AND EXISTS(
    SELECT FROM "DataroomDocument" dd JOIN "Document" d ON d.id=dd."documentId"
    WHERE dd."dataroomId"=r.id AND d."teamId"=r."teamId" AND (d.file=$4 OR EXISTS(
    SELECT FROM "DocumentVersion" v WHERE v."documentId"=d.id AND v.file=$4))) LIMIT 1`,
      email,
      owner,
      key.split("/")[0],
      key,
    );
    // The existing file handler still checks team membership and HTTP method.
    return permitted.length ? null : reject();
  }
  if (!matches) return reject();
  const [, team, id, kind, link] = matches;
  if (!(await access(team, id)).length) return reject();
  const base = "/api/teams/" + team,
    endpoint = base + "/datarooms/" + id;
  const send = async (path, body, method = "POST") =>
    room.fetch(
      new Request(origin + path, {
        method,
        headers: {
          Cookie: req.headers.get("Cookie") || "",
          Origin: origin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      }),
    );
  if (req.method === "GET" && !link) {
    if (kind === "folders" && (!url.search || url.search === "?root=true")) {
      const folders = await q(
        'SELECT id,name,path,"parentId","dataroomId" FROM "DataroomFolder" WHERE "dataroomId"=$1 ORDER BY name',
        id,
      );
      return Response.json(
        folders
          .filter((f) => !url.search || !f.parentId)
          .map((f) => ({ ...f, documents: [] })),
      );
    }
    if (kind === "documents" && !url.search) {
      const docs = await q(
        'SELECT id,"folderId","dataroomId","documentId" FROM "DataroomDocument" WHERE "dataroomId"=$1',
        id,
      );
      return Response.json(
        docs.map((d) => ({ ...d, document: { id: d.documentId } })),
      );
    }
    return reject();
  }
  if (req.headers.get("Origin") !== origin) return reject();
  if (kind === "upload-pdf" && !link && req.method === "POST") {
    const name = url.searchParams.get("name"),
      numPages = Number(url.searchParams.get("pages")),
      folder = url.searchParams.get("folder");
    if (
      !name ||
      name.length > 255 ||
      /[\/\\\x00-\x1f]/.test(name) ||
      !name.toLowerCase().endsWith(".pdf") ||
      !Number.isInteger(numPages) ||
      numPages < 1 ||
      numPages > 200 ||
      req.headers.get("Content-Type") !== "application/pdf" ||
      !(
        Number(req.headers.get("Content-Length")) > 0 &&
        Number(req.headers.get("Content-Length")) <= 50000000
      )
    )
      return reject();
    const [dest] = folder
      ? await q(
          'SELECT path FROM "DataroomFolder" WHERE id=$1 AND "dataroomId"=$2',
          folder,
          id,
        )
      : [];
    if (folder && !dest) return reject();
    const key = team + "/" + crypto.randomUUID() + "/document.pdf";
    if (
      !(await files.put(key, req.body, {
        onlyIf: { etagDoesNotMatch: "*" },
        httpMetadata: { contentType: "application/pdf" },
      }))
    )
      return reject();
    const doc = await send(base + "/documents", {
      name,
      numPages,
      url: key,
      storageType: "S3_PATH",
      type: "pdf",
      createLink: false,
    });
    if (!doc.ok) return reject();
    const documentId = (await doc.json()).id;
    if (!documentId || !(await access(team, id)).length) return reject();
    const added = await send(endpoint + "/documents", {
      documentId,
      folderPathName: dest?.path.slice(1),
    });
    return added.ok ? Response.json({ saved: true, id: documentId, file: key }) : reject();
  }
  if (
    url.search ||
    req.headers.get("Content-Type") !== "application/json" ||
    Number(req.headers.get("Content-Length") || Infinity) > 4096
  )
    return reject();
  const b = await req.json();
  if (
    kind === "folders" &&
    !link &&
    req.method === "POST" &&
    typeof b.name === "string" &&
    b.name.trim() &&
    !/[\/\\]/.test(b.name)
  ) {
    if (
      b.path &&
      !(
        await q(
          'SELECT id FROM "DataroomFolder" WHERE "dataroomId"=$1 AND path=$2',
          id,
          "/" + b.path,
        )
      ).length
    )
      return reject();
    const saved = await send(endpoint + "/folders", {
      name: b.name,
      path: b.path || undefined,
    });
    return saved.ok ? Response.json(await saved.json()) : reject();
  }
  if (kind === "documents" && link && req.method === "PUT") {
    if (
      !(
        await q(
          'SELECT id FROM "DataroomDocument" WHERE id=$1 AND "dataroomId"=$2',
          link,
          id,
        )
      ).length
    )
      return reject();
    if (
      b.folderId !== null &&
      !(
        await q(
          'SELECT id FROM "DataroomFolder" WHERE id=$1 AND "dataroomId"=$2',
          b.folderId,
          id,
        )
      ).length
    )
      return reject();
    const moved = await send(
      endpoint + "/documents/" + link,
      { folderId: b.folderId },
      "PUT",
    );
    return moved.ok ? Response.json({ saved: true }) : reject();
  }
  return reject();
}
