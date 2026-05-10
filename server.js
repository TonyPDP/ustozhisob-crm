'use strict';

// ═══════════════════════════════════════════════════════════════════════════
//  УстозХисоб — production backend
//  Supports two storage backends:
//    1. PostgreSQL  (set DATABASE_URL env var — Railway, Supabase, etc.)
//    2. JSON file   (local dev / Railway Volume mounted at DATA_DIR)
// ═══════════════════════════════════════════════════════════════════════════

const express = require('express');
const path    = require('path');
const fs      = require('fs');

const app  = express();
const PORT = process.env.PORT || 3000;

// ─── Body parser — allow up to 20 MB (full DB blob) ──────────────────────────
app.use(express.json({ limit: '20mb' }));

// ─── Request logger ───────────────────────────────────────────────────────────
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - start;
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path} → ${res.statusCode} (${ms}ms)`);
  });
  next();
});

// ─── Storage backend selection ────────────────────────────────────────────────
const USE_PG = !!process.env.DATABASE_URL;
let   pgPool = null;

if (USE_PG) {
  // ── PostgreSQL (Railway plugin or external) ────────────────────────────────
  const { Pool } = require('pg');
  pgPool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false }
  });

  // Create table if it doesn't exist yet
  pgPool.connect()
    .then(client => {
      console.log('[DB] ✅ Connected to PostgreSQL');
      return client
        .query(`
          CREATE TABLE IF NOT EXISTS app_store (
            key        VARCHAR(100) PRIMARY KEY,
            value      JSONB        NOT NULL,
            updated_at TIMESTAMPTZ  DEFAULT NOW()
          )
        `)
        .then(() => {
          console.log('[DB] Table "app_store" ready');
          client.release();
        })
        .catch(err => { client.release(); throw err; });
    })
    .catch(err => {
      console.error('[DB] ❌ PostgreSQL connection error:', err.message);
      // Don't exit — fall back gracefully on each request
    });

} else {
  // ── JSON file fallback ─────────────────────────────────────────────────────
  const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    console.log('[DB] Created data directory:', DATA_DIR);
  }
  console.log('[DB] Using JSON file storage:', path.join(DATA_DIR, 'db.json'));
}

// ─── Helpers to read DATA_DIR / DATA_FILE ─────────────────────────────────────
function getDataFile() {
  const dir = process.env.DATA_DIR || path.join(__dirname, 'data');
  return path.join(dir, 'db.json');
}

// ─── Default seed data ────────────────────────────────────────────────────────
// Mirrors the DEFAULT_DB constant in index.html exactly.
const DEFAULT_DB = {
  teachers: [
    {
      id: 1, last: 'Karimov', first: 'Alisher', subject: 'Matematika',
      phone: '+998901234567', login: 'karimov_a', password: '123456',
      active: true, baseSalary: 5500000, role: 'teacher'
    },
    {
      id: 999, last: 'Admin', first: '', subject: 'Direktor',
      phone: '', login: 'admin', password: 'admin',
      active: true, baseSalary: 0, role: 'admin'
    }
  ],
  students: [
    {
      id: 1, last: 'Ahmedov', first: 'Otabek',
      phone: '+998901112233', parentPhone: '+998943332211',
      teacherId: 1, group: 'A-guruh', monthlyFee: 500000,
      telegramId: '', parentTelegramId: ''
    }
  ],
  attendance:      {},
  payments:        [],
  paymentComments: {},
  expenses:        [],
  tasks:           [],
  logs:            [],
  testResults:     {},
  tgBotToken:      '',
  tgLogs:          [],
  nextId:          { student: 2, payment: 1, teacher: 1000, task: 1 }
};

// ─── DB helpers ───────────────────────────────────────────────────────────────
async function dbLoad() {
  if (USE_PG && pgPool) {
    try {
      const res = await pgPool.query(
        `SELECT value FROM app_store WHERE key = 'main_db'`
      );
      if (res.rowCount === 0) {
        console.log('[dbLoad] No data in PG yet — returning DEFAULT_DB');
        return JSON.parse(JSON.stringify(DEFAULT_DB));
      }
      const data = res.rows[0].value;
      console.log(`[dbLoad] PG — students=${data.students?.length ?? 0}  teachers=${data.teachers?.length ?? 0}`);
      return data;
    } catch (err) {
      console.error('[dbLoad] PG error:', err.message, '— falling back to DEFAULT_DB');
      return JSON.parse(JSON.stringify(DEFAULT_DB));
    }
  } else {
    // JSON file
    const file = getDataFile();
    if (!fs.existsSync(file)) {
      console.log('[dbLoad] File not found — returning DEFAULT_DB');
      return JSON.parse(JSON.stringify(DEFAULT_DB));
    }
    try {
      const raw  = fs.readFileSync(file, 'utf8');
      const data = JSON.parse(raw);
      console.log(`[dbLoad] File — students=${data.students?.length ?? 0}  teachers=${data.teachers?.length ?? 0}`);
      return data;
    } catch (err) {
      console.error('[dbLoad] File parse error:', err.message, '— returning DEFAULT_DB');
      return JSON.parse(JSON.stringify(DEFAULT_DB));
    }
  }
}

async function dbSave(data) {
  if (USE_PG && pgPool) {
    await pgPool.query(
      `INSERT INTO app_store (key, value)
       VALUES ('main_db', $1::jsonb)
       ON CONFLICT (key) DO UPDATE
         SET value      = $1::jsonb,
             updated_at = NOW()`,
      [JSON.stringify(data)]
    );
    console.log(`[dbSave] PG — students=${data.students?.length ?? 0}  teachers=${data.teachers?.length ?? 0}`);
  } else {
    const file = getDataFile();
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
    console.log(`[dbSave] File — students=${data.students?.length ?? 0}  teachers=${data.teachers?.length ?? 0}`);
  }
}

// ─── API: health check ────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({
    ok:      true,
    storage: USE_PG ? 'postgresql' : 'file',
    ts:      new Date().toISOString()
  });
});

// ─── API: load full database ──────────────────────────────────────────────────
app.get('/api/db', async (req, res) => {
  try {
    const data = await dbLoad();
    res.json(data);
  } catch (err) {
    console.error('[GET /api/db] Unexpected error:', err.message);
    res.status(500).json({ error: 'Failed to load database', detail: err.message });
  }
});

// ─── API: save full database ──────────────────────────────────────────────────
app.post('/api/db', async (req, res) => {
  try {
    const data = req.body;

    // Basic validation
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return res.status(400).json({ error: 'Payload must be a JSON object' });
    }
    if (!Array.isArray(data.teachers) || !Array.isArray(data.students)) {
      return res.status(400).json({ error: 'Payload missing required arrays (teachers, students)' });
    }

    await dbSave(data);
    res.json({ ok: true });
  } catch (err) {
    console.error('[POST /api/db] Error:', err.message);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ─── Serve the single-page app ────────────────────────────────────────────────
app.get('/', (req, res) => {
  const htmlPath = path.join(__dirname, 'index.html');
  if (!fs.existsSync(htmlPath)) {
    return res.status(404).send('index.html not found. Place it next to server.js.');
  }
  res.sendFile(htmlPath);
});

// Catch-all: redirect unknown routes to root
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    res.status(404).json({ error: 'Unknown API endpoint' });
  } else {
    res.redirect('/');
  }
});

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, '0.0.0.0', () => {
  console.log('\n========================================');
  console.log('  УстозХисоб CRM — Production Server');
  console.log('========================================');
  console.log(`  Port    : ${PORT}`);
  console.log(`  Storage : ${USE_PG ? 'PostgreSQL (DATABASE_URL is set)' : 'JSON file → data/db.json'}`);
  console.log(`  URL     : http://localhost:${PORT}`);
  console.log('========================================\n');
});
