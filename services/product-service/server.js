const express = require('express');
const mongoose = require('mongoose');
const Redis = require('ioredis');

const app = express();
app.use(express.json());

// Connect to MongoDB & Redis using Docker container names
const MONGO_URI = process.env.MONGO_URI || 'mongodb://flipkart-mongo:27017/flipkart_products';
const REDIS_HOST = process.env.REDIS_HOST || 'flipkart-redis';

mongoose.connect(MONGO_URI)
  .then(() => console.log('Connected to MongoDB'))
  .catch(err => console.error('MongoDB Error:', err));

const redis = new Redis({ host: REDIS_HOST, port: 6379 });
redis.on('connect', () => console.log('Connected to Redis'));

// Flexible Product Schema (Specs can vary per category)
const productSchema = new mongoose.Schema({
  sku: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  category: { type: String, required: true },
  price: { type: Number, required: true },
  specs: { type: mongoose.Schema.Types.Mixed }
}, { timestamps: true });

const Product = mongoose.model('Product', productSchema);

// Health Check (Production standard for Load Balancers / K8s)
app.get('/health', (req, res) => res.json({ status: 'UP', service: 'product-service' }));

// Create Product + Invalidate Cache
app.post('/products', async (req, res) => {
  try {
    const product = await Product.create(req.body);
    await redis.del('all_products'); // Clear stale cache
    res.status(201).json(product);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Get All Products (Cache-Aside Pattern)
app.get('/products', async (req, res) => {
  try {
    const cached = await redis.get('all_products');
    if (cached) {
      return res.json({ source: 'redis-cache', data: JSON.parse(cached) });
    }
    const products = await Product.find();
    await redis.set('all_products', JSON.stringify(products), 'EX', 60);
    res.json({ source: 'mongodb', data: products });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(3001, () => console.log('Product Service running on port 3001'));
