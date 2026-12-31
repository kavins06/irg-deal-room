-- Dedicated Papermark login. Use only behind the scoped Worker routes.
GRANT USAGE ON SCHEMA public TO irg_creator;
GRANT SELECT(id,email,name) ON public."User" TO irg_creator;
GRANT SELECT ON public."UserTeam",public."Team",public."Folder" TO irg_creator;
GRANT SELECT,INSERT ON public."Document",public."DocumentVersion",public."Dataroom",
 public."DataroomDocument",public."DataroomFolder" TO irg_creator;
GRANT UPDATE("folderId","updatedAt") ON public."DataroomDocument" TO irg_creator;
