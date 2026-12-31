-- TEST ONLY, disposable database. Do not apply as a production grant script.
CREATE ROLE native_fixture NOLOGIN;
GRANT USAGE ON SCHEMA investor TO native_fixture;
GRANT SELECT(id,email) ON "User" TO native_fixture;
GRANT SELECT(id,name) ON "Team" TO native_fixture;
GRANT SELECT("userId","teamId",role) ON "UserTeam" TO native_fixture;
GRANT SELECT("dataroomId") ON "Link","DataroomDocument" TO native_fixture;
GRANT SELECT(room) ON investor.grants TO native_fixture;
GRANT SELECT, INSERT ON "Dataroom","DataroomFolder",investor.appearance,investor.imports,investor.native_baselines,investor.native_claims TO native_fixture;
GRANT SELECT ON investor.assets TO native_fixture;
GRANT INSERT(job,room,source_id,sha,name,folder,kind,bytes,pages,packs,sources,caution) ON investor.assets TO native_fixture;
GRANT UPDATE(approved,reviewer,reviewed) ON investor.assets TO native_fixture;
GRANT UPDATE(phase,completed,updated) ON investor.native_claims TO native_fixture;
