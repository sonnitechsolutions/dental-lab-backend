/**
 * Database layer — SQLite
 * Stores: customers, subscriptions, payments
 */
const Database = require('better-sqlite3')
const path     = require('path')
const fs       = require('fs')

const DATA_DIR = path.join(__dirname, '..', 'data')
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })

const db = new Database(path.join(DATA_DIR, 'licenses.db'))

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- Clientes registrados
CREATE TABLE IF NOT EXISTS customers (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT    UNIQUE NOT NULL COLLATE NOCASE,
  name          TEXT,
  square_customer_id TEXT,
  trial_started DATETIME DEFAULT CURRENT_TIMESTAMP,
  status        TEXT    NOT NULL DEFAULT 'trial',
  -- trial | active | cancelled | expired
  expires_at    DATETIME,
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Historial de pagos recibidos
CREATE TABLE IF NOT EXISTS payments (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  square_payment_id TEXT UNIQUE,
  customer_email  TEXT NOT NULL,
  amount_cents    INTEGER,
  currency        TEXT DEFAULT 'USD',
  status          TEXT,
  period_start    DATE,
  period_end      DATE,
  received_at     DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Sesiones activas (máquinas con licencia abierta)
CREATE TABLE IF NOT EXISTS sessions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  email       TEXT NOT NULL,
  machine_id  TEXT NOT NULL,
  last_seen   DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(email, machine_id)
);

CREATE INDEX IF NOT EXISTS idx_customers_email ON customers(email);
CREATE INDEX IF NOT EXISTS idx_payments_email  ON payments(customer_email);
`)

// ── Helpers ──────────────────────────────────────────────────────────────────

const TRIAL_DAYS = 15

function getOrCreateCustomer(email) {
  let c = db.prepare(`SELECT * FROM customers WHERE email = ?`).get(email)
  if (!c) {
    db.prepare(`INSERT INTO customers (email, status) VALUES (?, 'trial')`).run(email)
    c = db.prepare(`SELECT * FROM customers WHERE email = ?`).get(email)
  }
  return c
}

function getLicenseStatus(email) {
  const c = getOrCreateCustomer(email)
  const now = new Date()

  if (c.status === 'active' && c.expires_at) {
    const exp = new Date(c.expires_at)
    if (exp > now) {
      const daysLeft = Math.ceil((exp - now) / 86400000)
      return { status: 'active', expires_at: c.expires_at, days_remaining: daysLeft }
    }
    // Expired — downgrade
    db.prepare(`UPDATE customers SET status='expired', updated_at=CURRENT_TIMESTAMP WHERE email=?`).run(email)
    return { status: 'expired', days_remaining: 0 }
  }

  if (c.status === 'trial') {
    const trialStart = new Date(c.trial_started)
    const trialEnd   = new Date(trialStart)
    trialEnd.setDate(trialEnd.getDate() + TRIAL_DAYS)
    if (now <= trialEnd) {
      const daysLeft = Math.max(0, Math.ceil((trialEnd - now) / 86400000))
      return { status: 'trial', days_remaining: daysLeft, trial_ends: trialEnd.toISOString() }
    }
    // Trial expired
    db.prepare(`UPDATE customers SET status='expired', updated_at=CURRENT_TIMESTAMP WHERE email=?`).run(email)
    return { status: 'expired', days_remaining: 0 }
  }

  return { status: c.status, days_remaining: 0 }
}

function activateSubscription(email, squarePaymentId, amountCents) {
  const c = getOrCreateCustomer(email)
  const now = new Date()

  // Calculate new expiry: extend from current expiry if still active, else from now
  let baseDate = now
  if (c.expires_at) {
    const currentExpiry = new Date(c.expires_at)
    if (currentExpiry > now) baseDate = currentExpiry
  }
  const newExpiry = new Date(baseDate)
  newExpiry.setDate(newExpiry.getDate() + 31) // 31 days (a bit generous)

  // Update customer
  db.prepare(`
    UPDATE customers SET
      status = 'active',
      expires_at = ?,
      updated_at = CURRENT_TIMESTAMP
    WHERE email = ?
  `).run(newExpiry.toISOString(), email)

  // Record payment (idempotent — IGNORE if duplicate)
  db.prepare(`
    INSERT OR IGNORE INTO payments (square_payment_id, customer_email, amount_cents, status, period_end)
    VALUES (?, ?, ?, 'completed', ?)
  `).run(squarePaymentId, email, amountCents, newExpiry.toISOString().split('T')[0])

  return { email, expires_at: newExpiry.toISOString(), extended: true }
}

function recordSession(email, machineId) {
  db.prepare(`
    INSERT INTO sessions (email, machine_id, last_seen)
    VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(email, machine_id) DO UPDATE SET last_seen = CURRENT_TIMESTAMP
  `).run(email, machineId)
}

function getAllCustomers() {
  return db.prepare(`
    SELECT email, name, status, expires_at, trial_started, created_at
    FROM customers ORDER BY created_at DESC
  `).all()
}

function getPaymentHistory(email) {
  return db.prepare(`
    SELECT * FROM payments WHERE customer_email = ? ORDER BY received_at DESC
  `).all(email)
}

module.exports = {
  getOrCreateCustomer,
  getLicenseStatus,
  activateSubscription,
  recordSession,
  getAllCustomers,
  getPaymentHistory,
  db,
}
