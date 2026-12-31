"""Fail closed on changes to the reviewed archive. Only patch an extracted build tree."""
from pathlib import Path
import sys

root = Path(sys.argv[1]).resolve()
if root == (Path(__file__).resolve().parent.parent / "opensource").resolve():
    raise SystemExit("Never patch the running preview")
routes = root / "pages/api/teams/[teamId]"
def edit(path, changes):
    s = path.read_text()
    for before, after in changes:
        if s.count(before) != 1:
            raise SystemExit(f"Review changed source: {path}")
        s = s.replace(before, after)
    path.write_text(s)

edit(routes / "datarooms/index.ts", [
('''      const dataroom = await prisma.dataroom.create({
        data: {
          name: name,
          teamId: teamId,
          pId: pId,
          links: {
            create: { linkType: "DATAROOM_LINK" },
          },
        },
      });''','''      const dataroom = await prisma.$transaction(async (tx) => {
        const room = await tx.dataroom.create({ data: { name, teamId, pId } });
        await tx.$queryRaw\x60SELECT investor.bind_creator(${room.id}::text, ${userId}::text)\x60;
        return room;
      });''')])
edit(routes / "documents/index.ts", [('''          links: {
            create: {},
          },
''','')])
edit(root / "pages/api/auth/[...nextauth].ts", [('''return prisma.user.upsert({
          where: { email },
          create: { email, name: "Equipment" },
          update: {},''','''return prisma.user.findUnique({
          where: { email },''')])
# Do not read full legacy Link records during a scoped upload.
edit(routes / "documents/index.ts", [('''        include: {
          links: true,
          versions: true,
''','''        include: {
          versions: true,
''')])

# Prisma's join strategy expands even an ID-only relation to SELECT link.*.
edit(routes / "datarooms/[id]/documents/index.ts", [('''        include: {
          dataroom: {
            select: {
              links: {
                select: { id: true },
                orderBy: { createdAt: "desc" },
                take: 1,
              },
            },
          },
        },
''','')])
