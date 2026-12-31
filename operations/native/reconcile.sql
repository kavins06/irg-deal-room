-- Read only. A candidate is never authorization to delete.
SELECT c.id, c.destination AS private_prefix, c.expires,
 CASE WHEN j.id IS NOT NULL AND j.room=c.destination AND j.sealed IS NOT NULL THEN 'committed'
      WHEN d.id IS NOT NULL OR j.id IS NOT NULL THEN 'conflict_keep'
      WHEN c.phase='failed' AND c.expires < now()-interval '24 hours' THEN 'inspect_both_vaults'
      ELSE 'pending_keep' END AS disposition
FROM investor.native_claims c
LEFT JOIN investor.imports j ON j.id=c.id
LEFT JOIN "Dataroom" d ON d.id=c.destination
ORDER BY c.expires;
