import { Pool } from 'pg';

const globalForPg = global as unknown as { pool: Pool };

export const pool =
  globalForPg.pool ||
  new Pool({
    host: process.env.DB_HOST || 'postgres',
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.POSTGRES_USER || 'admin',
    password: process.env.POSTGRES_PASSWORD || 'secretpassword',
    database: process.env.POSTGRES_DB || 'estres_db',
    max: 60,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 5000,
  });

if (process.env.NODE_ENV !== 'production') globalForPg.pool = pool;

let initialized = false;

export async function ensureSchema() {
  if (initialized) return;
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS stress_items (
        id SERIAL PRIMARY KEY,
        category VARCHAR(50),
        payload TEXT,
        amount NUMERIC(10, 2),
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS stress_logs (
        id SERIAL PRIMARY KEY,
        item_id INT,
        action VARCHAR(50),
        details TEXT,
        logged_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS stress_locks (
        id INT PRIMARY KEY,
        counter INT NOT NULL DEFAULT 0,
        updated_at TIMESTAMP DEFAULT NOW()
      );
      INSERT INTO stress_locks (id, counter)
      VALUES (1, 0), (2, 0), (3, 0), (4, 0), (5, 0)
      ON CONFLICT (id) DO NOTHING;
    `);

    const countRes = await client.query('SELECT COUNT(*)::int AS total FROM stress_items');
    if (countRes.rows[0].total < 2000) {
      await client.query(`
        INSERT INTO stress_items (category, payload, amount)
        SELECT
          'cat_' || (g % 10),
          md5(random()::text) || repeat('X', 200),
          (random() * 1000)::numeric(10,2)
        FROM generate_series(1, 3000) AS g;
      `);
      await client.query(`
        INSERT INTO stress_logs (item_id, action, details)
        SELECT
          (g % 3000) + 1,
          'INIT_SEED',
          md5(random()::text)
        FROM generate_series(1, 3000) AS g;
      `);
    }
    initialized = true;
  } finally {
    client.release();
  }
}
