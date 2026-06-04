const nodemailer = require('nodemailer')

function getTransporter() {
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER) return null
  return nodemailer.createTransport({
    host:   process.env.SMTP_HOST,
    port:   parseInt(process.env.SMTP_PORT || '587'),
    secure: process.env.SMTP_PORT === '465',
    auth:   { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  })
}

async function sendActivationEmail(email, expiresAt) {
  const t = getTransporter()
  if (!t) return
  const expStr = new Date(expiresAt).toLocaleDateString('es', { day:'2-digit', month:'long', year:'numeric' })
  await t.sendMail({
    from:    `"SonniTech Solutions LLC" <${process.env.SMTP_FROM || process.env.SMTP_USER}>`,
    to:      email,
    subject: '✅ Dental Lab Manager — Suscripción activada',
    text: `Su suscripción al Dental Lab Workflow Manager ha sido activada y es válida hasta el ${expStr}.\n\nSu app se actualizará automáticamente al abrir. No necesita ingresar ningún código.\n\nGracias por confiar en SonniTech Solutions LLC.`,
  })
}

async function sendWelcomeEmail(email) {
  const t = getTransporter()
  if (!t) return
  await t.sendMail({
    from:    `"SonniTech Solutions LLC" <${process.env.SMTP_FROM || process.env.SMTP_USER}>`,
    to:      email,
    subject: 'Bienvenido — Dental Lab Workflow Manager',
    text: `Bienvenido al Dental Lab Workflow Manager.\n\nSu período de prueba gratuita de 15 días ha comenzado.\n\nCuando esté listo para suscribirse, abra la app y haga clic en "Suscribirse".\n\nGracias, SonniTech Solutions LLC.`,
  })
}

module.exports = { sendActivationEmail, sendWelcomeEmail }
