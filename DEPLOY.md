# Cómo desplegar el servidor en Railway (gratis)

## Paso 1 — Subir el backend a GitHub

1. Ve a github.com → New repository
2. Nómbralo: `dental-lab-backend`
3. Sube solo la carpeta `/backend`:
   - Copia el contenido de `C:\Users\hagen\dentallab\backend\` a un nuevo folder
   - git init, git add ., git commit, git push

## Paso 2 — Desplegar en Railway

1. Ve a https://railway.app → New Project → Deploy from GitHub repo
2. Selecciona `dental-lab-backend`
3. Railway detecta Node.js automáticamente
4. El server se despliega y te da una URL como:
   `https://dental-lab-backend-production.up.railway.app`

## Paso 3 — Configurar variables de entorno en Railway

En Railway → tu proyecto → Variables, añade:

| Variable | Valor |
|---|---|
| `LICENSE_SECRET` | (genera uno largo y aleatorio) |
| `SQUARE_WEBHOOK_SIGNATURE_KEY` | (lo obtienes en el paso 4) |
| `ADMIN_KEY` | (clave secreta para el panel admin, ponla tú) |
| `NOTIFY_EMAIL` | hagensonniveloz@gmail.com |
| `SMTP_HOST` | (opcional, para emails automáticos) |

## Paso 4 — Configurar Webhook en Square

1. Ve a Square Dashboard → Developers → Webhooks
2. Crea un nuevo webhook:
   - URL: `https://TU-URL.railway.app/webhook/square`
   - Events: `payment.completed`, `invoice.payment_made`
3. Copia la "Signature key" → ponla como `SQUARE_WEBHOOK_SIGNATURE_KEY` en Railway

## Paso 5 — Actualizar la URL en la app

Abre el archivo:
`src/main/services/license.service.ts`

Busca la línea:
```
const BACKEND_URL = 'https://dental-lab-license.up.railway.app'
```

Reemplaza con tu URL real de Railway y vuelve a correr `npm run build:win`.

## Paso 6 — Configurar Square como Suscripción

Para cobro automático mensual:
1. Ve a Square Dashboard → Items → Services o Subscriptions
2. Crea un plan: "Dental Lab Manager" → $14.99/mes
3. O usa Payment Links con opción "Recurring"

## Panel Admin

Una vez desplegado, puedes ver todos tus clientes en:
`https://TU-URL.railway.app/admin/customers?key=TU_ADMIN_KEY`

Activar manualmente un cliente:
```
POST https://TU-URL.railway.app/admin/activate
Headers: { "x-admin-key": "TU_ADMIN_KEY" }
Body: { "email": "cliente@ejemplo.com", "months": 1 }
```
