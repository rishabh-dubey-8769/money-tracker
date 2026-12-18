# PaisaFlow personal money tracker

PaisaFlow tracks earnings, expenditure, money to collect, and money to pay. It works locally in a browser and can sync to a MongoDB-backed account when the tracker API is configured. Account signup and password recovery use email verification codes.

## Run locally

1. If `backend/.env` does not exist, copy `backend/.env.tracker.example` to `backend/.env`. If it already exists, do not overwrite it; add or update only the tracker variables listed below.
2. Set `DB_URI` to the MongoDB database you intend the tracker to use, a random `JWT_SECRET` of at least 32 characters, and `FRONTEND_URL=http://localhost:5173`.
3. Configure `BREVO_API_KEY` and `EMAIL_FROM` in `backend/.env` to send signup and password-reset codes. `EMAIL_FROM` must be a sender address verified in Brevo. OTP delivery fails explicitly until both are configured. `OTP_SECRET` is optional; when set, use a separate random secret.
4. `TRACKER_LOGIN_EMAIL` and `TRACKER_LOGIN_PASSWORD` are optional one-time bootstrap credentials. Bootstrap passwords must be at least 12 characters and are hashed before storage. If the email already exists, startup will not change its password.
5. Start the API with `cd backend` then `npm run dev` (or `npm start` without watch mode).
6. In another terminal, start the UI with `cd frontend` then `npm run dev`. Open `http://localhost:5173`. Create an account from **Account** to sync transactions with MongoDB; without signing in, records are stored in that browser's local storage.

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

The API uses the MongoDB server/account configured by `DB_URI`. Use a dedicated database and a MongoDB user with access limited to that database. Never share a database URI, service key, or password in chat.

## Current boundaries

- Browser contacts and notifications depend on browser support and user permission. The Contact Picker API is not available in every browser.
- Browser-local records are device/browser-specific. Sign in to persist records in MongoDB and access them from other devices.
- GitHub OAuth and background push scheduling while the browser is closed are not configured.
- Data from other applications is not automatically migrated.
