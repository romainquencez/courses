-- Magasins : une entité minimale réduite à un libellé, sans lien avec le reste.
CREATE TABLE stores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE UNIQUE INDEX stores_name_norm_idx ON stores (lower(trim(name)));
