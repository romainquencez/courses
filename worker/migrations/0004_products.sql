-- Normalisation : les articles deviennent des références vers une table products.
-- Le nom, le rayon et le prix vivent sur le produit ; la quantité, l'état coché
-- et la position restent propres à chaque article de liste.

CREATE TABLE products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL,
  price_cents INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE UNIQUE INDEX products_name_norm_idx ON products (lower(trim(name)));

-- Backfill : un produit par nom normalisé. Orthographe la plus récente,
-- rayon non nul le plus fréquent, prix non nul le plus récent.
INSERT INTO products (name, section_id, price_cents)
SELECT
  (SELECT i2.name FROM items i2
     WHERE lower(trim(i2.name)) = g.norm
     ORDER BY i2.id DESC LIMIT 1),
  (SELECT i3.section_id FROM items i3
     WHERE lower(trim(i3.name)) = g.norm AND i3.section_id IS NOT NULL
     GROUP BY i3.section_id ORDER BY count(*) DESC LIMIT 1),
  (SELECT i4.price_cents FROM items i4
     WHERE lower(trim(i4.name)) = g.norm AND i4.price_cents IS NOT NULL
     ORDER BY i4.id DESC LIMIT 1)
FROM (SELECT DISTINCT lower(trim(name)) AS norm FROM items) g;

-- Reconstruction d'items : product_id NOT NULL, suppression de name/section_id/price_cents.
CREATE TABLE items_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  quantity TEXT NOT NULL DEFAULT '',
  checked INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

INSERT INTO items_new (id, list_id, product_id, quantity, checked, position, created_at)
SELECT i.id, i.list_id, p.id, i.quantity, i.checked, i.position, i.created_at
FROM items i
JOIN products p ON lower(trim(p.name)) = lower(trim(i.name));

DROP TABLE items;
ALTER TABLE items_new RENAME TO items;

CREATE INDEX items_list_id_idx ON items(list_id);
CREATE INDEX items_product_id_idx ON items(product_id);
