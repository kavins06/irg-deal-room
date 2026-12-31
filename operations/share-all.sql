-- Whole-room invitations. Run after the permissions release, before the Worker that uses it.
-- Existing invitations keep exactly the files they were given (default false).
ALTER TABLE investor.grants ADD COLUMN IF NOT EXISTS all_files boolean NOT NULL DEFAULT false;
GRANT INSERT(all_files) ON investor.grants TO irg_portal;
-- Making a PDF private removes its investor preview. The original file is untouched.
GRANT DELETE ON investor.previews TO irg_portal;
