/**
 * Database layer — Pure JSON (no native dependencies, works on any Node version)
 * Data persists in /data/db.json
 * Railway: configure a Volume mount at /app/data for persistence between deploys
 */
const fs   = require('fs')
const path = require('path')

const DATA_DIR = path.join(__dirname, '..', 'data')
const DB_FILE  = path.join(DATA_DIR, 'db.json')

const TRIAL_DAYS = 15

// ── Core read/write ───────────────────────────────────────────────────────────

function readDB() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })
  if (!fs.existsSync(DB_FILE)) {
    writeDB({ customers: [], payments: [], sessions: [] })
  }
  try {
    return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))
  } catch {
    return { customers: [], payments: [], sessions: [] }
  }
}

function writeDB(data) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2))
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function getOrCreateCustomer(email) {
  const db  = readDB()
  let c = db.customers.find(x => x.email.toLowerCase() === email.toLowerCase())
  if (!c) {
    c = {
      id:            Date.now(),
      email:         email.toLowerCase(),
      status:        'trial',
      trial_started: new Date().toISOString(),
      expires_at:    null,
      created_at:    new Date().toISOString(),
      updated_at:    new Date().toISOString(),
    }
    db.customers.push(c)
    writeDB(db)
  }
  return c
}

// ── Eternal free accounts (developer / owner) ────────────────────────────────
const ETERNAL_EMAILS = ['hagensonniveloz@gmail.com', 'innerfacedentallab@gmail.com', 'innerfacedental@gmail.com']

function getLicenseStatus(email) {
  // Developer/owner account — always active, never expires
  if (ETERNAL_EMAILS.includes(email.toLowerCase().trim())) {
    return { status: 'active', days_remaining: 36500, expires_at: '2099-12-31', eternal: true }
  }

  const c   = getOrCreateCustomer(email)
  const now = new Date()

  // Active subscription
  if (c.status === 'active' && c.expires_at) {
    const exp      = new Date(c.expires_at)
    const daysLeft = Math.ceil((exp - now) / 86400000)
    if (exp > now) {
      return { status: 'active', expires_at: c.expires_at, days_remaining: Math.max(0, daysLeft) }
    }
    // Expired — downgrade
    _updateCustomer(email, { status: 'expired' })
    return { status: 'expired', days_remaining: 0 }
  }

  // Trial period
  if (c.status === 'trial') {
    const trialStart = new Date(c.trial_started)
    const trialEnd   = new Date(trialStart)
    trialEnd.setDate(trialEnd.getDate() + TRIAL_DAYS)
    if (now <= trialEnd) {
      const daysLeft = Math.max(0, Math.ceil((trialEnd - now) / 86400000))
      return { status: 'trial', days_remaining: daysLeft, trial_ends: trialEnd.toISOString() }
    }
    _updateCustomer(email, { status: 'expired' })
    return { status: 'expired', days_remaining: 0 }
  }

  return { status: c.status || 'expired', days_remaining: 0 }
}

function _updateCustomer(email, fields) {
  const db = readDB()
  const idx = db.customers.findIndex(x => x.email.toLowerCase() === email.toLowerCase())
  if (idx >= 0) {
    db.customers[idx] = { ...db.customers[idx], ...fields, updated_at: new Date().toISOString() }
    writeDB(db)
    return db.customers[idx]
  }
  return null
}

function activateSubscription(email, squarePaymentId, amountCents) {
  const db  = readDB()
  const now = new Date()

  // Check for duplicate payment (idempotency)
  if (squarePaymentId && db.payments.find(p => p.square_payment_id === squarePaymentId)) {
    console.log(`[DB] Duplicate payment ignored: ${squarePaymentId}`)
    const c = db.customers.find(x => x.email.toLowerCase() === email.toLowerCase())
    return { email, expires_at: c?.expires_at, extended: false }
  }

  // Calculate new expiry
  const c       = getOrCreateCustomer(email)
  let baseDate  = now
  if (c.expires_at) {
    const cur = new Date(c.expires_at)
    if (cur > now) baseDate = cur
  }
  const newExpiry = new Date(baseDate)
  newExpiry.setDate(newExpiry.getDate() + 31)

  // Update customer
  _updateCustomer(email, { status: 'active', expires_at: newExpiry.toISOString() })

  // Record payment
  const dbFresh = readDB()
  dbFresh.payments.push({
    id:               Date.now(),
    square_payment_id: squarePaymentId,
    customer_email:   email.toLowerCase(),
    amount_cents:     amountCents,
    status:           'completed',
    period_end:       newExpiry.toISOString().split('T')[0],
    received_at:      now.toISOString(),
  })
  writeDB(dbFresh)

  console.log(`[DB] Activated ${email} → expires ${newExpiry.toISOString().split('T')[0]}`)
  return { email, expires_at: newExpiry.toISOString(), extended: true }
}

function recordSession(email, machineId) {
  const db  = readDB()
  const idx = db.sessions.findIndex(s => s.email === email && s.machine_id === machineId)
  if (idx >= 0) {
    db.sessions[idx].last_seen = new Date().toISOString()
  } else {
    db.sessions.push({ email, machine_id: machineId, last_seen: new Date().toISOString() })
  }
  writeDB(db)
}

function getAllCustomers() {
  return readDB().customers.sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
}

function getPaymentHistory(email) {
  return readDB().payments
    .filter(p => p.customer_email === email.toLowerCase())
    .sort((a, b) => new Date(b.received_at) - new Date(a.received_at))
}

module.exports = {
  getOrCreateCustomer,
  getLicenseStatus,
  activateSubscription,
  recordSession,
  getAllCustomers,
  getPaymentHistory,
}
