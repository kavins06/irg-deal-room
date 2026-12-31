CREATE TEMP TABLE after_inventory ON COMMIT DROP AS
 SELECT a.id,a.room,a.job,a.source_id,a.sha,a.approved,a.folder,j.sealed
 FROM investor.assets a JOIN investor.imports j ON j.id=a.job;
CREATE TEMP TABLE after_pdfs ON COMMIT DROP AS
 SELECT g.id grant_id,entry->>0 document,(entry->>1)::uuid revision,entry->>2 file
 FROM investor.grants g CROSS JOIN LATERAL jsonb_array_elements(g.pdf_scope) entry;
DO $$
BEGIN
 IF EXISTS(SELECT FROM investor.grants g FULL JOIN before_grants b USING(id)
          WHERE b.id IS NULL OR g.id IS NULL OR (to_jsonb(g)-'pdf_scope') IS DISTINCT FROM b.original)
 OR EXISTS(TABLE before_receipts EXCEPT ALL TABLE investor.nda_acceptances)
 OR EXISTS(TABLE investor.nda_acceptances EXCEPT ALL TABLE before_receipts)
 OR EXISTS(TABLE before_inventory EXCEPT ALL TABLE after_inventory)
 OR EXISTS(TABLE after_inventory EXCEPT ALL TABLE before_inventory)
 OR EXISTS(TABLE before_terms EXCEPT ALL TABLE investor.nda_versions)
 OR EXISTS(TABLE investor.nda_versions EXCEPT ALL TABLE before_terms)
 OR EXISTS(TABLE before_links EXCEPT ALL TABLE public."Link")
 OR EXISTS(TABLE public."Link" EXCEPT ALL TABLE before_links)
 OR EXISTS(TABLE before_pdfs EXCEPT ALL TABLE after_pdfs)
 OR EXISTS(TABLE after_pdfs EXCEPT ALL TABLE before_pdfs)
 THEN RAISE EXCEPTION 'Investor continuity check failed'; END IF;
END $$;
