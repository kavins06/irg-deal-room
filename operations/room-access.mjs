// Only identities enrolled after independent verification qualify.
export const active = `EXISTS(SELECT FROM investor.active_operators o WHERE o.team=t."teamId" AND o.user_id=u.id AND o.email=u.email)`;
export const assigned = `EXISTS(SELECT FROM investor.room_admins ra WHERE ra.room=r.id AND ra.user_id=u.id AND ra.email=u.email)`;
export const member = ` FROM "User" u JOIN "UserTeam" t ON t."userId"=u.id
 WHERE u.email=$1 AND t.role='ADMIN' AND ${active}`;
export const managed = ` FROM "Dataroom" r JOIN "UserTeam" t ON t."teamId"=r."teamId" JOIN "User" u ON u.id=t."userId"
 WHERE u.email=$1 AND t.role='ADMIN' AND ${active} AND ($2::boolean OR ${assigned})`;

export async function identity(q, user, owner) {
  if (
    !user?.id ||
    typeof user.id !== "string" ||
    typeof user.email !== "string"
  )
    return null;
  const rows = await q(
    "SELECT team,epoch,is_owner FROM investor.active_operators WHERE user_id=$1 AND email=$2 ORDER BY team",
    user.id,
    user.email,
  );
  if (!rows.length || rows.some((r) => r.is_owner !== (user.email === owner)))
    return null;
  return { id: user.id, email: user.email, teams: rows };
}
export async function manage(q, b, actor, current, admins) {
  const { id, teamId } = current;
  const epoch = actor.teams.find((t) => t.team === teamId && t.is_owner)?.epoch;
  if (!epoch) throw new Response(null, { status: 403 });
  const targets = admins.filter((a) => a !== actor.email);
  if (b.action === "adminAccess") {
    const users = await q(
      `SELECT o.email,EXISTS(SELECT FROM investor.active_operators a WHERE a.team=o.team AND a.user_id=o.user_id) enabled,
   EXISTS(SELECT FROM investor.room_admins ra WHERE ra.room=$2 AND ra.user_id=o.user_id AND ra.email=o.email) assigned
   FROM investor.operators o WHERE o.team=$1 AND NOT o.is_owner ORDER BY o.email`,
      teamId,
      id,
    );
    const history = await q(
      "SELECT at,actor,target,operation,room FROM investor.admin_history WHERE team=$1 ORDER BY id DESC LIMIT 100",
      teamId,
    );
    return Response.json({
      admins: users.filter((u) => targets.includes(u.email)),
      history,
    });
  }
  if (
    !targets.includes(b.email) ||
    !["assign", "remove", "suspend", "reinstate"].includes(b.operation)
  )
    throw new Response(null, { status: 400 });
  const [result] = await q(
    "SELECT investor.change_access($1,$2,$3,$4,$5) saved",
    actor.id,
    epoch,
    id,
    b.email,
    b.operation,
  );
  if (!result?.saved)
    throw Response.json(
      { error: "Access changed or unavailable. Refresh and check the team." },
      { status: 409 },
    );
  return Response.json({ saved: true });
}
