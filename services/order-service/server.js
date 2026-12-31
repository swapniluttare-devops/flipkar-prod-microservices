const express = require('express');
const { Pool } = require('pg');
const Redis = require('ioredis');

const app = express();
app.use(express.json());

// PostgreSQL & Redis connections
const pool = new Pool({
  host: process.env.PG_HOST || 'flipkart-postgres',
  user: process.env.PG_USER || 'admin',
  password: process.env.PG_PASSWORD || 'password123',
  database: process.env.PG_DB || 'flipkart_orders',
  port: 5432,
});

const redis = new Redis({ host: process.env.REDIS_HOST || 'flipkart-redis', port: 6379 });

// Initialize DB Tables & Seed Initial Stock
async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS inventory (
      sku VARCHAR(50) PRIMARY KEY,
      stock INT NOT NULL CHECK (stock >= 0)
    );
    CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY,
      idempotency_key VARCHAR(100) UNIQUE NOT NULL,
      sku VARCHAR(50) NOT NULL,
      quantity INT NOT NULL,
      status VARCHAR(20) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);
  await pool.query(`
    INSERT INTO inventory (sku, stock)
    VALUES ('IPHONE-16-PRO', 2)
    ON CONFLICT (sku) DO NOTHING;
  `);
  console.log('PostgreSQL tables ready & seeded');
}
initDB().catch(err => console.error('DB Init Error:', err));

app.get('/health', (req, res) => res.json({ status: 'UP', service: 'order-service' }));

// Check Stock
app.get('/inventory/:sku', async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM inventory WHERE sku = $1', [req.params.sku]);
  if (!rows.length) return res.status(404).json({ error: 'SKU not found' });
  res.json(rows[0]);
});

// Place Order with Idempotency + Redis Lock + ACID Transaction
app.post('/orders', async (req, res) => {
  const idempotencyKey = req.headers['idempotency-key'];
  const { sku, quantity } = req.body;

  if (!idempotencyKey) {
    return res.status(400).json({ error: 'Missing Idempotency-Key header' });
  }

  // 1. Idempotency Check (Prevent duplicate orders on retry)
  const existing = await pool.query('SELECT * FROM orders WHERE idempotency_key = $1', [idempotencyKey]);
  if (existing.rows.length > 0) {
    return res.status(200).json({ message: 'Duplicate request - returning existing order', order: existing.rows[0] });
  }

  // 2. Acquire Redis Distributed Lock (5 sec TTL)
  const lockKey = `lock:sku:${sku}`;
  const acquired = await redis.set(lockKey, 'locked', 'NX', 'PX', 5000);
  if (!acquired) {
    return res.status(429).json({ error: 'High traffic on this item, please retry in a moment' });
  }

  const client = await pool.connect();
  try {
    // 3. PostgreSQL ACID Transaction
    await client.query('BEGIN');

    const inv = await client.query('SELECT stock FROM inventory WHERE sku = $1 FOR UPDATE', [sku]);
    if (!inv.rows.length || inv.rows[0].stock < quantity) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Out of stock' });
    }

    await client.query('UPDATE inventory SET stock = stock - $1 WHERE sku = $2', [quantity, sku]);
    const orderRes = await client.query(
      'INSERT INTO orders (idempotency_key, sku, quantity, status) VALUES ($1, $2, $3, $4) RETURNING *',
      [idempotencyKey, sku, quantity, 'CONFIRMED']
    );

    await client.query('COMMIT');
    res.status(201).json({ message: 'Order placed successfully', order: orderRes.rows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
    await redis.del(lockKey); // Release Lock
  }
});

app.listen(3002, () => console.log('Order Service running on port 3002'));
