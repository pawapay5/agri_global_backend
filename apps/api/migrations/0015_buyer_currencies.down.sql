-- Rates may reference these currencies; only remove ones nothing uses.
DELETE FROM currencies c WHERE c.code IN ('CNY', 'INR', 'JPY', 'KRW', 'CAD', 'AUD', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'TRY', 'SAR', 'QAR', 'EGP', 'MAD', 'XAF', 'SGD', 'MYR', 'BRL', 'MXN', 'ILS')
  AND NOT EXISTS (SELECT 1 FROM fx_rates f WHERE f.base = c.code OR f.quote = c.code);
