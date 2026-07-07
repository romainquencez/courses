-- Prix optionnel par article, stocké en centimes (INTEGER) pour éviter les flottants.
ALTER TABLE items ADD COLUMN price_cents INTEGER;
