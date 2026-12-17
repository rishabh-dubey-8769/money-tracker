# PaisaFlow personal money tracker

PaisaFlow replaces the salon-booking frontend with a personal tracker for earnings, expenditure, money to collect, and money to pay. It supports browser-local use immediately and a MongoDB-backed account when the tracker API is configured. Sign up with your name, email, password, and email verification code; sign in with email and password. Password reset uses an email verification code. MongoDB creates the `transactions` collection and its indexes when the tracker API starts; no manual collection setup is needed.

## Run locally

1. If `backend/.env` does not exist, copy `backend/.env.tracker.example` to `backend/.env`. If it already exists, **do not overwrite it**; add or update only the tracker variables listed below. Keep MongoDB connection details there only; do not put database credentials in frontend environment variables or commit `.env`.
2. Set `DB_URI` to the MongoDB database you intend the tracker to use (prefer a dedicated database such as `paisaflow` on your existing MongoDB cluster), a random `JWT_SECRET` of at least 32 characters, and `FRONTEND_URL=http://localhost:5173`.
3. Configure `BREVO_API_KEY` and `EMAIL_FROM` in `backend/.env` to send sign-up and password-reset codes. `EMAIL_FROM` must be a sender address verified in Brevo. OTP delivery will fail explicitly until both are configured. `OTP_SECRET` is optional; when set, use a separate random secret.
4. `TRACKER_LOGIN_EMAIL` and `TRACKER_LOGIN_PASSWORD` are optional one-time bootstrap credentials; normal account creation is through email OTP sign-up. Bootstrap passwords must be at least 12 characters and are hashed before storage. If that email already exists, startup will not change its password.
5. Start the API with `cd backend` then `npm run dev` (or `npm start` to run without watch mode).
6. In another terminal, start the UI with `cd frontend` then `npm run dev`. Open `http://localhost:5173` and create an account from **Account** to sync transactions with MongoDB. Without signing in, records are stored in that browser's local storage.

The backend's default `npm run dev` and `npm start` commands launch PaisaFlow (`trackerServer.js`). The legacy salon API remains available only through the explicit `npm run dev:salon` and `npm run start:salon` commands, and is not started by PaisaFlow.

## Render deployment

Deploy two services from the same GitHub repository:

### API web service

- Root directory: `backend`
- Build command: `npm install`
- Start command: `npm start` (or `npm run start:tracker`)
- Set `NODE_ENV=production`, `DB_URI`, `JWT_SECRET`, `FRONTEND_URL`, `BREVO_API_KEY`, and `EMAIL_FROM`. `OTP_SECRET` is optional. `TRACKER_LOGIN_EMAIL` and `TRACKER_LOGIN_PASSWORD` are only needed if you want an additional bootstrap account.
- `FRONTEND_URL` must be the exact deployed frontend origin. Keep `DB_URI`, `JWT_SECRET`, `OTP_SECRET`, and `BREVO_API_KEY` in Render's backend environment settings only.

### Frontend static site

- Root directory: `frontend`
- Build command: `npm install && npm run build`
- Publish directory: `dist`
- Set `VITE_API_BASE_URL` to the API service's HTTPS origin, without a trailing slash.
- Add the static-site origin to the API's `FRONTEND_URL`.

The API uses the existing MongoDB server/account configured by `DB_URI`; it cannot create a MongoDB Atlas account or make provider credentials on your behalf. If the database name in the URI does not exist yet, MongoDB creates it when a collection is first written. Use a dedicated database and MongoDB user with access limited to that database. Never share a database URI, service key, or password in chat.

## Current boundaries

- Device contacts and notifications depend on browser support and user permission. The Contact Picker API is not available on every desktop/browser. Custom reminders and due-date notifications are checked while the app is open.
- Browser-local records are device/browser-specific. Sign in to persist records in MongoDB and access them from other devices.
- GitHub OAuth, background push scheduling while the browser is closed, and automated migration of old salon documents are not configured.
- The legacy salon backend source is still present for reference and has not been used by the PaisaFlow tracker API.
