import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { createWorkerTick } from '../binance/workerTick.mjs';

const router = express.Router();
const tick = createWorkerTick();
const limiter = rateLimit({
  windowMs: 60_000,
  limit: 6,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'WORKER_RATE_LIMITED' }
});

router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

router.all('/tick', limiter, (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'METHOD_NOT_ALLOWED' });
  }
  if (!req.is('application/json')) {
    return res.status(415).json({ error: 'JSON_REQUIRED' });
  }
  try {
    const result = tick({
      method: req.method,
      authorization: req.get('authorization'),
      body: req.body
    });
    return res.status(result.status).json(result.body);
  } catch {
    return res.status(503).json({ error: 'SERVICE_UNAVAILABLE' });
  }
});

export default router;
