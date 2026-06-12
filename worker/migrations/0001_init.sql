CREATE TABLE sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE lists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  list_id INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  quantity TEXT NOT NULL DEFAULT '',
  checked INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX items_list_id_idx ON items(list_id);

INSERT INTO sections (name, position) VALUES
  ('🍎 Fruits & Légumes', 0),
  ('🥖 Boulangerie', 1),
  ('🥩 Boucherie', 2),
  ('🐟 Poissonnerie', 3),
  ('🧀 Crèmerie', 4),
  ('🥫 Épicerie salée', 5),
  ('🍫 Épicerie sucrée', 6),
  ('🧃 Boissons', 7),
  ('🧊 Surgelés', 8),
  ('🧴 Hygiène & Beauté', 9),
  ('🧹 Entretien', 10),
  ('📦 Autres', 11);
