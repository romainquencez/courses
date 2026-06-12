import pg from 'pg'

const DEFAULT_SECTIONS = [
  '🍎 Fruits & Légumes',
  '🥖 Boulangerie',
  '🥩 Boucherie',
  '🐟 Poissonnerie',
  '🧀 Crèmerie',
  '🥫 Épicerie salée',
  '🍫 Épicerie sucrée',
  '🧃 Boissons',
  '🧊 Surgelés',
  '🧴 Hygiène & Beauté',
  '🧹 Entretien',
  '📦 Autres'
]

export function createPool() {
  return new pg.Pool({
    connectionString: process.env.DATABASE_URL
  })
}

export async function migrate(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sections (
      id serial PRIMARY KEY,
      name text NOT NULL UNIQUE,
      position integer NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS lists (
      id serial PRIMARY KEY,
      name text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS items (
      id serial PRIMARY KEY,
      list_id integer NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
      section_id integer REFERENCES sections(id) ON DELETE SET NULL,
      name text NOT NULL,
      quantity text NOT NULL DEFAULT '',
      checked boolean NOT NULL DEFAULT false,
      position integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE INDEX IF NOT EXISTS items_list_id_idx ON items(list_id);
  `)

  const { rows } = await pool.query('SELECT count(*)::int AS n FROM sections')
  if (rows[0].n === 0) {
    for (const [i, name] of DEFAULT_SECTIONS.entries()) {
      await pool.query(
        'INSERT INTO sections (name, position) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [name, i]
      )
    }
  }
}

export async function migrateWithRetry(pool, { attempts = 15, delayMs = 2000, log = console } = {}) {
  for (let i = 1; i <= attempts; i++) {
    try {
      await migrate(pool)
      return
    } catch (err) {
      if (i === attempts) throw err
      log.warn(`Base de données indisponible (tentative ${i}/${attempts}) : ${err.message}`)
      await new Promise((r) => setTimeout(r, delayMs))
    }
  }
}
