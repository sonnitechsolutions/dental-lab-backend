/**
 * Dental Lab License Server
 * Deploy on Railway.app — 1 click from GitHub
 *
 * Endpoints:
 *   POST /webhook/square          → Recibe pagos de Square
 *   POST /api/register            → Registra nuevo email (inicio de prueba)
 *   GET  /api/check?email=xxx     → Verifica estado de licencia
 *   GET  /admin/customers         → Lista clientes (protegido con API key)
 */

require('dotenv').config()
const express  = require('express')
const cors     = require('cors')
const crypto   = require('crypto')
const {
  getLicenseStatus,
  activateSubscription,
  getOrCreateCustomer,
  recordSession,
  getAllCustomers,
  getPaymentHistory,
} = require('./db')
const { sendActivationEmail, sendWelcomeEmail } = require('./email')

const app  = express()
const PORT = process.env.PORT || 3000

// Membership pricing — served to the desktop so it can show the price and the
// subscribe link WITHOUT a rebuild. Change these via Railway env vars anytime.
const PRICING = {
  price:         Number(process.env.MEMBERSHIP_PRICE || 149.99),
  currency:      process.env.MEMBERSHIP_CURRENCY || 'USD',
  period:        process.env.MEMBERSHIP_PERIOD || 'month',
  subscribe_url: process.env.SUBSCRIBE_URL || 'https://square.link/u/8LLEHTEK',
}

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(cors())

// Square webhooks need raw body for signature verification
app.use('/webhook', express.raw({ type: 'application/json' }))
app.use(express.json())

// ── Health check ──────────────────────────────────────────────────────────────
app.get('/', (_req, res) => {
  res.json({
    service: 'Dental Lab License Server',
    by: 'SonniTech Solutions LLC',
    status: 'running',
    time: new Date().toISOString(),
  })
})

// ── Square Webhook ────────────────────────────────────────────────────────────
app.post('/webhook/square', async (req, res) => {
  try {
    const bodyStr = req.body.toString()

    // Verify Square webhook signature — MANDATORY (fail closed).
    // Without this, anyone could POST a fake "payment completed" and activate a
    // license for free. Square signs HMAC-SHA256 over (notificationUrl + rawBody).
    if (!verifySquareSignature(req, bodyStr)) {
      return res.status(401).json({ error: 'Invalid signature' })
    }

    const event = JSON.parse(bodyStr)
    console.log(`[Webhook] Event: ${event.type}`)

    // ── payment.updated (status === COMPLETED) ───────────────────────────────
    if (event.type === 'payment.updated' || event.type === 'payment.created') {
      const payment = event.data?.object?.payment
      if (!payment) return res.sendStatus(200)

      // Only process completed payments
      if (payment.status !== 'COMPLETED') {
        console.log(`[Webhook] Payment ${payment.id} status: ${payment.status} — skipped`)
        return res.sendStatus(200)
      }

      const amountCents = payment.amount_money?.amount || 0
      const paymentId   = payment.id
      const email       = extractEmailFromPayment(payment)

      if (!email) {
        console.warn('[Webhook] No email in payment:', paymentId, JSON.stringify(payment).slice(0,200))
        return res.sendStatus(200)
      }

      console.log(`[Webhook] Payment COMPLETED from ${email} — $${amountCents/100} — ${paymentId}`)

      const result = activateSubscription(email, paymentId, amountCents)
      sendActivationEmail(email, result.expires_at).catch(console.error)

      if (process.env.NOTIFY_EMAIL) {
        sendActivationEmail(process.env.NOTIFY_EMAIL,
          result.expires_at
        ).catch(() => {})
      }
    }

    // ── invoice.payment_made ─────────────────────────────────────────────────
    if (event.type === 'invoice.payment_made') {
      const invoice     = event.data?.object?.invoice
      const amountCents = invoice?.payment_requests?.[0]?.computed_amount_money?.amount || 1499
      const paymentId   = invoice?.id || `inv_${Date.now()}`
      const email       = invoice?.primary_recipient?.email_address

      if (email) {
        console.log(`[Webhook] Invoice payment from ${email}`)
        const result = activateSubscription(email, paymentId, amountCents)
        sendActivationEmail(email, result.expires_at).catch(console.error)
      }
    }

    res.sendStatus(200)
  } catch (err) {
    console.error('[Webhook] Error:', err)
    res.sendStatus(200) // Always 200 to avoid Square retries on our logic errors
  }
})

// ── Register / Start Trial ────────────────────────────────────────────────────
app.post('/api/register', async (req, res) => {
  const { email, machine_id } = req.body
  if (!email || !email.includes('@')) {
    return res.status(400).json({ error: 'Email inválido' })
  }

  try {
    const customer = getOrCreateCustomer(email.toLowerCase().trim())
    const status   = getLicenseStatus(email)

    if (machine_id) recordSession(email, machine_id)

    // Send welcome email only on first registration
    if (customer.status === 'trial') {
      const isNew = !customer.name // crude "is new" check
      if (isNew) sendWelcomeEmail(email).catch(console.error)
    }

    res.json({
      success: true,
      email,
      ...status,
      pricing: PRICING,
    })
  } catch (err) {
    console.error('[Register]', err)
    res.status(500).json({ error: 'Error interno' })
  }
})

// ── Check License Status ──────────────────────────────────────────────────────
app.get('/api/check', (req, res) => {
  const email      = req.query.email?.toString().toLowerCase().trim()
  const machine_id = req.query.machine_id?.toString()

  if (!email) return res.status(400).json({ error: 'Email requerido' })

  try {
    const status = getLicenseStatus(email)
    if (machine_id) recordSession(email, machine_id)

    res.json({ email, ...status, pricing: PRICING })
  } catch (err) {
    console.error('[Check]', err)
    res.status(500).json({ error: 'Error interno' })
  }
})

// ── Admin Panel ───────────────────────────────────────────────────────────────
app.get('/admin/customers', requireAdmin, (_req, res) => {
  const customers = getAllCustomers()
  res.json({ total: customers.length, customers })
})

app.get('/admin/payments/:email', requireAdmin, (req, res) => {
  const payments = getPaymentHistory(req.params.email)
  res.json({ email: req.params.email, payments })
})

// ── Manual activate (for cases Square webhook misses) ────────────────────────
app.post('/admin/activate', requireAdmin, (req, res) => {
  const { email, months = 1 } = req.body
  if (!email) return res.status(400).json({ error: 'Email requerido' })

  const fakePaymentId = `manual_${Date.now()}`
  const result = activateSubscription(email, fakePaymentId, 1499 * months)
  sendActivationEmail(email, result.expires_at).catch(console.error)
  res.json({ success: true, ...result })
})

// ── Helpers ───────────────────────────────────────────────────────────────────

// Constant-time string comparison (avoids timing attacks and length-mismatch throws).
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

// Verify Square's webhook HMAC. Fails closed: no signing key configured, no header,
// or a mismatch → rejected. Square signs (notificationUrl + rawBody).
function verifySquareSignature(req, bodyStr) {
  const sigKey = process.env.SQUARE_WEBHOOK_SIGNATURE_KEY
  const sig    = req.headers['x-square-hmacsha256-signature']
  if (!sigKey) {
    console.error('[Webhook] SQUARE_WEBHOOK_SIGNATURE_KEY not set — rejecting (fail closed)')
    return false
  }
  if (!sig) {
    console.warn('[Webhook] Missing signature header — rejected')
    return false
  }
  // The notification URL must match exactly what is registered in Square.
  // Prefer an explicit env var; otherwise reconstruct from the (proxied) request.
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim()
  const notificationUrl = process.env.SQUARE_WEBHOOK_URL
    || `${proto}://${req.get('host')}${req.originalUrl}`
  const expected = crypto
    .createHmac('sha256', sigKey)
    .update(notificationUrl + bodyStr)
    .digest('base64')
  if (!safeEqual(expected, sig)) {
    console.warn('[Webhook] Invalid signature')
    return false
  }
  return true
}

// Admin auth middleware (header or body key, constant-time compare). No query-string
// key: it would leak into proxy/access logs and browser history.
function requireAdmin(req, res, next) {
  const key = req.headers['x-admin-key'] || req.body?.key
  if (!process.env.ADMIN_KEY || !safeEqual(String(key || ''), process.env.ADMIN_KEY)) {
    return res.status(403).json({ error: 'Unauthorized' })
  }
  next()
}

function extractEmailFromPayment(payment) {
  // Square stores buyer email in different places depending on payment type.
  return payment.buyer_email_address
    || payment.receipt_email
    || null
}

// ── Start ─────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🦷 Dental Lab License Server`)
  console.log(`   by SonniTech Solutions LLC`)
  console.log(`   Running on port ${PORT}`)
  console.log(`   ENV: ${process.env.NODE_ENV || 'development'}\n`)
})
