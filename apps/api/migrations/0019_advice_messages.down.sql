ALTER TABLE agro_advice_rules DROP CONSTRAINT IF EXISTS agro_advice_rules_text_chk;
UPDATE agro_advice_rules SET i18n_key = 'advice.' || code WHERE i18n_key IS NULL;
ALTER TABLE agro_advice_rules ALTER COLUMN i18n_key SET NOT NULL;
ALTER TABLE agro_advice_rules DROP COLUMN IF EXISTS message;
