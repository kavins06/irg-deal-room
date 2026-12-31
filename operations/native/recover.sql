-- Operator-only lease expiry. Check status again after this statement.
-- Completion changes the same row in the room transaction. Old jobs cannot commit.
UPDATE investor.native_claims c SET phase='failed',updated=now()
WHERE phase IN ('transferring','processing') AND expires<now()
 AND NOT EXISTS (SELECT 1 FROM investor.imports j WHERE j.id=c.id OR j.room=c.destination)
 AND NOT EXISTS (SELECT 1 FROM "Dataroom" d WHERE d.id=c.destination)
RETURNING id,destination;
