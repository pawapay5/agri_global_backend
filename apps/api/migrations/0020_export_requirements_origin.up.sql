-- Export requirements come from the global pack, and admins can now add their own. Reloading the pack used to delete
-- every row (they have no natural key); it now replaces only the pack's own rows, so admin-added ones survive.
ALTER TABLE export_requirements ADD COLUMN from_pack boolean NOT NULL DEFAULT false;
UPDATE export_requirements SET from_pack = true; -- every existing row was loaded from the pack
