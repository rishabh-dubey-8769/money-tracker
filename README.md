# PaisaFlow personal money tracker

PaisaFlow tracks earnings, expenditure, money to collect, and money to pay. It runs locally in a browser and syncs personal data to a MongoDB-backed account. Sign in is required to view or manage personal records. Account signup and password recovery use email verification codes.

Account creation and password reset support standard alphanumeric passwords (8–128 characters) or exactly six numeric digits. Numeric sign-in and the signup, reset, and email-change OTP flows use accessible digit wheels with keypad and paste support. The app remembers password mode locally only after successful authentication; it does not expose a public account-mode lookup.

## Run locally

1. If `backend/.env` does not exist, copy `backend/.env.tracker.example` to `backend/.env`. If it already exists, do not overwrite it; add or update only the tracker variables listed below.
2. Set `DB_URI` to the MongoDB database you intend the tracker to use, a random `JWT_SECRET` of at least 32 characters, and `FRONTEND_URL=http://localhost:5173`.
3. Configure `BREVO_API_KEY` and `EMAIL_FROM` in `backend/.env` to send signup and password-reset codes. `EMAIL_FROM` must be a sender address verified in Brevo. OTP delivery fails explicitly until both are configured. `OTP_SECRET` is optional; when set, use a separate random secret.
4. `TRACKER_LOGIN_EMAIL` and `TRACKER_LOGIN_PASSWORD` are optional one-time bootstrap credentials. Bootstrap passwords must be at least 12 characters and are hashed before storage. If the email already exists, startup will not change its password.
5. Start the API with `cd backend` then `npm run dev` (or `npm start` without watch mode).
6. In another terminal, start the UI with `cd frontend` then `npm run dev`. Open `http://localhost:5173` and create an account from **Account**. Sign in to view or manage records; signed-out sessions never display browser-stored ledger data. Leave `VITE_API_BASE_URL` unset in local development so Vite proxies `/api` to the backend and keeps auth cookies first-party. The development proxy validates same-origin requests and supports forwarded HTTPS tunnel URLs. If you configure a direct API URL instead, add the exact frontend origin to the API's `FRONTEND_URL`.

## Render deployment

Deploy two services from the same GitHub repository.

### API web service

- Root directory: `backend`
- Build command: `npm install`
- Start command: `npm start`
- Set `NODE_ENV=production`, `DB_URI`, `JWT_SECRET`, `FRONTEND_URL`, `BREVO_API_KEY`, and `EMAIL_FROM`. `OTP_SECRET` is optional. `TRACKER_LOGIN_EMAIL` and `TRACKER_LOGIN_PASSWORD` are only needed for an additional bootstrap account.
- `FRONTEND_URL` must be the exact deployed frontend origin. Keep database credentials and signing secrets in the API service's environment settings only.

### Frontend static site

- Root directory: `frontend`
- Build command: `npm install && npm run build`
- Publish directory: `dist`
- Set `VITE_API_BASE_URL` to the API service's HTTPS origin, without a trailing slash.
- Add the static-site origin to the API's `FRONTEND_URL`.

To manage both URLs in one place, create a Render Environment Group and add only these two variables:

```env
FRONTEND_URL=https://your-frontend-name.onrender.com
VITE_API_BASE_URL=https://your-backend-name.onrender.com
```

Link that group to both the API web service and the frontend static site. The API reads `FRONTEND_URL` for CORS, while the frontend reads `VITE_API_BASE_URL` during its build. Redeploy both services after changing the group. Keep secrets such as `DB_URI` and `JWT_SECRET` in the API service's own environment settings, not in this shared group.

The API uses the MongoDB server/account configured by `DB_URI`. Use a dedicated database and a MongoDB user with access limited to that database. Never share a database URI, service key, or password in chat.

Signed-in clients keep an authenticated Server-Sent Events connection to the API. Transaction and profile changes are relayed through a short-lived MongoDB event journal, so all API instances can notify other devices; visible clients also reconcile on tab focus and every 20 seconds. The API therefore needs the same MongoDB read/write and index permissions already required for transaction storage. Mutation deadlines are shared between the browser and API in `shared/mutationPolicy.json`; change that value and redeploy both services together.

Authentication uses persistent `HttpOnly`, `Secure`-when-deployed access and refresh cookies rather than exposing JWTs to JavaScript/local storage. The browser refreshes an expired access session when the refresh cookie is still valid. A versioned ledger snapshot is cached per authenticated user ID for immediate first paint and reconciled with the API/SSE stream.

## Current boundaries

- Browser contacts and notifications depend on browser support and user permission. The Contact Picker API is not available in every browser.
- Browser-local records are device/browser-specific. Sign in to persist records in MongoDB and access them from other devices.
- Real-time cross-device sync requires the devices to use the same authenticated PaisaFlow API and MongoDB database.
- GitHub OAuth and background push scheduling while the browser is closed are not configured.
- Data from other applications is not automatically migrated.
