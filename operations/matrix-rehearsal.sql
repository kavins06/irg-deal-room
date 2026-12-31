CREATE TEMP TABLE verified_admins(team text,user_id text PRIMARY KEY,email text UNIQUE,is_owner boolean) ON COMMIT DROP;
INSERT INTO verified_admins SELECT 't','operator','admin@example.org',false
 UNION ALL SELECT 't','test-'||n,'admin-'||n||'@example.org',n=1 FROM generate_series(1,4)n;
INSERT INTO "User"(id,email) SELECT user_id,email FROM verified_admins WHERE user_id<>'operator';
INSERT INTO "UserTeam"("teamId","userId",role) SELECT team,user_id,'ADMIN' FROM verified_admins WHERE user_id<>'operator';
INSERT INTO "Dataroom"(id,"pId",name,"teamId","updatedAt") SELECT 'r'||n,'pr'||n,'Fixture '||n,'t',now() FROM generate_series(1,3)n;
CREATE TEMP TABLE approved_rooms(room text PRIMARY KEY,name text) ON COMMIT DROP;
INSERT INTO approved_rooms SELECT id,name FROM "Dataroom";
