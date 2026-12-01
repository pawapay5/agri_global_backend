-- Weather advice text written by admins. A rule shows its own message (per language, with {{mm}}, {{days}},
-- {{temp}} placeholders) when it has one; otherwise the built-in text for its i18n_key, as before. Rules created
-- in the admin console needn't have a built-in key, so it becomes optional, but every rule must have one or the other.
ALTER TABLE agro_advice_rules ADD COLUMN message jsonb NOT NULL DEFAULT '{}';
ALTER TABLE agro_advice_rules ALTER COLUMN i18n_key DROP NOT NULL;
ALTER TABLE agro_advice_rules ADD CONSTRAINT agro_advice_rules_text_chk CHECK (i18n_key IS NOT NULL OR message ? 'en');
