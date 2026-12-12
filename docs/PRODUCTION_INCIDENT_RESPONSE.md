# Production Incident Response Runbook

**Platform:** Aught2 Pickleball Multi-Club Management Platform  
**Production URLs:**
- **Frontend (Vercel):** `https://pickleball-club-management.vercel.app`
- **Backend API & WebSockets (Render Free):** `https://pickleball-club-management.onrender.com`
- **Health Endpoints:** `GET /api/v1/health` (and `GET /health`)

> **Important Safety Rule:** Never print credentials, database URLs, JWT keys, Redis passwords, or webhook secrets in logs, tickets, screenshots, or Git commits. Never run destructive migrations, database resets, or force-pushes without explicit administrator approval.

---

## 1. Quick Reference: Dashboards & Telemetry

| Component | Dashboard Location | Key Signals to Check |
|---|---|---|
| **Backend API** | Render Dashboard -> `pickleball-club-management` Web Service -> **Logs**, **Metrics**, **Events**, **Environment** | HTTP 5xx spikes, memory near 512 MB cap (`0.1 CPU / 512 MB RAM / 1 Uvicorn worker`), Alembic migration errors on boot |
| **PostgreSQL** | Neon Console -> Project -> **Branches** (`production`) -> **Monitoring**, **Roles & Databases**, **Connection Details** | Compute CU (0.25–2 CU), active connections vs `pool_size=5` + `max_overflow=5`, auth failures |
| **Redis / Valkey** | Render Dashboard -> Key Value / Valkey instance (Valkey 8.1.10, 25 MB, 50 conns, `allkeys-lru`, persistence disabled) | Connected clients (<50), memory usage (<25 MB), disconnects |
| **Frontend** | Vercel Dashboard -> `pickleball-club-management` -> **Deployments**, **Logs**, **Settings -> Environment Variables** | Build failures, `EXPO_PUBLIC_API_URL`, active deployment status |
| **App Health JSON** | `curl.exe -sS https://pickleball-club-management.onrender.com/api/v1/health` | `status`, `commit`, `database`, `db_pool`, `alembic_revision`, `outbox`, `redis`, `redis_details`, `realtime_mode` |

---

## 2. Service Outage Response

### 2.1 Render Backend Outage (API Down / 502 / 503 / Memory OOM)

- **When to use:** `/api/v1/health` returns 5xx/timeout, clients report API unreachable beyond Render Free cold-start (~30–60s), or Render **Logs** show `Memory limit exceeded` / Uvicorn worker exit.
- **Steps:**
  1. Probe `GET https://pickleball-club-management.onrender.com/api/v1/health`.
  2. Open Render Dashboard -> **Logs** and check the latest startup lines:
     - Look for `validate_production_settings()` errors (config env validation failure on startup).
     - Look for `_run_db_migrations()` / Alembic errors (`command.upgrade(alembic_cfg, "head")`). Note startup runs migrations in a worker thread on boot; if DB is unreachable or a migration fails, verify `DATABASE_URL` and `alembic_revision`.
     - Look for OOM / SIGKILL near 512 MB RAM (confirm `WEB_CONCURRENCY=1` and start command remains `cd backend && uvicorn app.main:app --host 0.0.0.0 --port $PORT`).
  3. **Safe Rollback (if regression after deploy):** In Render -> **Events** / **Deploys**, select the last known-good commit and click **Rollback to this deploy** (or revert the offending commit in GitHub and push to `main`).
  4. **Manual Restart (if wedged worker without code bug):** Render -> **Manual Deploy** -> **Restart service** (or **Clear build cache & deploy** only if dependencies changed).
- **Expected result:** Service restarts cleanly with `alembic_revision` at `head` and returns HTTP 200 on `/api/v1/health`.
- **Verification:** Confirm `status == "ok"`, `database == "ok"`, and `commit` matches expected SHA.
- **Precautions & Approvals:** Never raise `WEB_CONCURRENCY > 1` on the 512 MB Free plan (extra workers double RAM usage and risk OOM + Neon/Redis connection exhaustion). Database schema rollbacks (`alembic downgrade`) require explicit administrator approval.

### 2.2 Neon PostgreSQL Outage / Connection Pool Exhaustion

- **When to use:** `/api/v1/health` returns `"database": "unavailable"`, API routes return 500/503 with `asyncpg` timeouts, or `db_pool.checkedout` reaches `pool_size + max_overflow` (`10`).
- **Steps:**
  1. Check `/api/v1/health` -> inspect `database`, `db_pool`, and `alembic_revision`.
  2. Open **Neon Console** -> Project -> **Monitoring** & **Branches**:
     - Verify Neon compute endpoint state, suspend/wake latency, storage quota, and active connection count.
  3. Open **Render Dashboard -> Environment**:
     - Verify `DATABASE_URL` points to Neon's `-pooler` hostname with SSL enabled (`config.py` enforces `ssl=require` and `database.py` applies `statement_cache_size=0` for `-pooler`).
     - Verify `DB_POOL_SIZE` (default `5`) and `DB_MAX_OVERFLOW` (default `5`) have not been overridden upward.
  4. If connection exhaustion or credential errors (`InvalidPasswordError`) appear after a credential change, see **Section 4 (Leaked Secret Response)** for `DATABASE_URL` recovery, then restart the Render backend service.
- **Expected result:** `AsyncSessionLocal` reconnects with `pool_pre_ping=True` (`pool_recycle=240`, `command_timeout=30`) and `/api/v1/health` restores `"database": "ok"`.
- **Verification:** `GET /api/v1/health` reports `"database": "ok"` and authenticated read endpoints succeed.
- **Precautions & Approvals:** Never run `alembic downgrade`, `DELETE`, `TRUNCATE`, or Neon branch resets against production without explicit administrator approval.

### 2.3 Render Key Value (Valkey / Redis) Outage & Real-Time Recovery

- **When to use:** `/api/v1/health` reports `"redis": "unavailable"` (`"pubsub_active": false`), or `outbox.pending` / `outbox.failed` grows.
- **Actual Code Behavior Verified:**
  - `RedisEventBridge` (`backend/app/core/redis_pubsub.py`) uses non-blocking reconnect backoff; a Redis outage does **not** crash the FastAPI worker.
  - Local single-worker WebSocket delivery to already-connected sockets on the active worker continues for direct events (`deliver_event_reliable`), while failed `RedisEventBridge.publish()` returns `False`.
  - Transactions using `enqueue_outbox_event()` commit safely to PostgreSQL (`outbox_events` table, `status='pending'`) and `dispatch_event()` falls back to `_persist_failed_dispatch_to_outbox()` in non-test environments (`backend/app/core/events.py`).
  - Once Valkey recovers, `outbox_relay_loop` (`backend/app/services/outbox_relay.py`, polling at `2s..300s` exponential backoff up to `max_attempts=12`, claiming rows via `FOR UPDATE SKIP LOCKED`) publishes queued events and marks rows `delivered`.
  - Connected clients run query invalidation on reconnect (`WebSocketContext.tsx` `onConnect`, `AppState` resume, `pageshow`, `visibilitychange`) and deduplicate incoming `event_id` values (`WebSocketManager` & `WebSocketClient.seenEventIds`).
- **Steps:**
  1. Check `/api/v1/health` -> inspect `redis`, `redis_details.connected`, `redis_details.pubsub_active`, `redis_details.memory`, and `outbox` (`pending`, `failed`, `dead_letter`).
  2. In **Render Dashboard -> Key Value (Valkey)**, inspect status, connection count (max `50`), and memory usage (max `25 MB`, `allkeys-lru` eviction).
  3. Confirm `REDIS_URL` in Render Web Service **Environment** matches the Valkey instance URL.
  4. If Valkey restarted cleanly and `RedisEventBridge` did not restore within ~30–60s, perform a safe **Restart service** on the Render backend to re-open the Pub/Sub listener and flush `outbox_events`.
- **Expected result:** `redis_details.connected == true`, `redis_details.pubsub_active == true`, and `outbox.pending` drains to `0`.
- **Verification:** Check `/api/v1/health` twice 10–30 seconds apart to confirm `outbox.pending == 0` and `"realtime_mode": "redis_pubsub"`.
- **Precautions:** Keep Valkey strictly for lightweight ephemeral Pub/Sub (`REDIS_CHANNEL_PREFIX="aught2:ws"`), not large cached blobs (25 MB cap).

### 2.4 Vercel Frontend Outage

- **When to use:** `https://pickleball-club-management.vercel.app` returns 4xx/5xx/blank bundle, stale PWA service worker, or broken CSP/headers.
- **Steps:**
  1. Inspect **Vercel Dashboard -> Deployments** and runtime/build logs.
  2. Verify active environment variable `EXPO_PUBLIC_API_URL` equals `https://pickleball-club-management.onrender.com`.
  3. Check live headers & service worker:
     ```powershell
     curl.exe -sSI https://pickleball-club-management.vercel.app/
     curl.exe -sSI https://pickleball-club-management.vercel.app/sw.js
     ```
     Confirm `/sw.js` returns `Cache-Control: no-cache, no-store, must-revalidate` and CSP `connect-src` matches Render.
  4. **Instant Rollback:** In **Vercel -> Deployments**, open the previous verified green deployment (`...` -> **Instant Rollback**). No Render backend restart is required unless an API breaking change occurred.
- **Expected result:** Frontend loads cleanly across web and PWA clients with valid security headers.

---

## 3. Compromised Account Response

### 3.1 Player or Club Staff Account Compromise

- **When to use:** Suspected credential theft, unauthorized bookings/club edits, or account takeover report from a Player, Club Owner, Club Manager, or Tournament Director.
- **Steps (Platform Owner Action):**
  1. Identify the user via `GET /api/v1/platform/users?search=<email_or_id>` (or Platform Admin -> **Users**).
  2. Immediately suspend the account and invalidate all active tokens/sessions:
     - Call `PATCH /api/v1/platform/users/{user_id}/status` with:
       ```json
       { "is_active": false, "reason": "Incident response: suspected account compromise" }
       ```
     - **What this executes atomically:** Sets `User.is_active = false`, increments `User.token_version`, revokes all `user_sessions` rows (`revoked_at = now`), deletes unconsumed `websocket_tickets`, records a `user.suspended` entry in `platform_audit_logs` (with actor + client IP), and broadcasts `user.status_updated` to immediately disconnect live WebSockets (`evict_user`).
  3. If the compromised user is club staff and you only want to revoke club access immediately, deactivate their `ClubMembership.is_active = false` in Club Staff Management (checked per request by `get_club_membership` -> `403`).
  4. Require the legitimate owner to reset their password after identity verification before reactivating (`PATCH /api/v1/platform/users/{user_id}/status` with `is_active: true`), or revoke sessions alone via `POST /api/v1/platform/users/{user_id}/revoke-sessions`.
- **Verification:**
  - Verify old `access_token` returns `401` on `GET /api/v1/auth/me`.
  - Verify old `refresh_token` returns `401` on `POST /api/v1/auth/refresh`.
  - Inspect `GET /api/v1/platform/audit-logs?entity_id={user_id}` for `user.suspended` + `actor_email` + `ip_address`.

### 3.2 Compromised Platform Admin Account

- **Critical Security Fact Verified:**
  - `get_current_platform_owner` (`backend/app/api/v1/deps.py`) verifies `current_user.email` against `settings.PLATFORM_OWNER_EMAILS` on every `/api/v1/platform/*` request.
  - However, **removing an email from `PLATFORM_OWNER_EMAILS` on Render alone only blocks `/api/v1/platform/*` (`403`) and `"platform"` WebSocket subscriptions** — pre-existing access/refresh JWTs remain valid on `/api/v1/auth/me`, `/api/v1/auth/refresh`, and general user endpoints unless sessions/`token_version` or `is_active` are explicitly revoked.
- **Steps (Requires remaining Platform Owner / Render Admin approval):**
  1. Using a clean secondary Platform Owner account, immediately suspend or revoke sessions on the compromised admin account:
     - `PATCH /api/v1/platform/users/{admin_user_id}/status` (`is_active: false`, or `POST /api/v1/platform/users/{admin_user_id}/revoke-sessions` to increment `token_version` and kill all `UserSession` / `WebSocketTicket` records + live WebSockets).
  2. In **Render Dashboard -> Environment**, remove the compromised email from `PLATFORM_OWNER_EMAILS` and save (redeploys and refreshes cached settings).
  3. Review **Platform Admin -> Audit Logs** (`GET /api/v1/platform/audit-logs?actor=<compromised_email>`) and Render HTTP logs to identify any unauthorized approvals, club suspensions, setting changes, or `user.*` actions, and reverse them transactionally.
  4. If server/dashboard secrets were accessible to the compromised admin, rotate `JWT_SECRET_KEY`, `DATABASE_URL`, `REDIS_URL`, and `MIGRATION_SECRET` immediately (Section 4).

---

## 4. Leaked Secret Response Matrix

| Secret | Configured In | Consumed By | Where to Rotate | Restart / Redeploy | Session / System Impact | Verification & Old-Credential Retirement |
|---|---|---|---|---|---|---|
| **`DATABASE_URL`** (+ `DIRECT_DATABASE_URL`) | Render Web Service Env | FastAPI SQLAlchemy (`config.py`, `database.py`) & Alembic (`alembic/env.py`) | Neon Console -> Branches -> Roles & Databases (create new role or Reset Password) | Automatic on Render **Save Changes** | Brief connection reset during redeploy (Option B); zero downtime with new role (Option A) | Confirm `GET /api/v1/health` `"database": "ok"`; delete/retire temporary old role only after health passes |
| **`JWT_SECRET_KEY`** | Render Web Service Env | FastAPI (`security.py` HS256 signing & verification) | Generate 64-char hex (`openssl rand -hex 32`) -> Render Env | Required (Render Save Changes) | **ALL users logged out immediately**; all existing access & refresh tokens become invalid (`401`) | Confirm unauthenticated `/auth/me` with pre-rotation JWT returns `401`, and fresh login + refresh succeed |
| **`REDIS_URL`** | Render Web Service Env | FastAPI `RedisEventBridge` (`redis_pubsub.py`) | Render Dashboard -> Key Value -> Reset credentials / rotate password -> update `REDIS_URL` | Required (Render Save Changes) | Real-time events buffer safely in `outbox_events` during brief restart | Confirm `/api/v1/health` `"redis": "ok"`, `"pubsub_active": true`, `outbox.pending == 0` |
| **Razorpay** (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) | Render Web Service Env | Payment gateway client & webhook verifier | Razorpay Dashboard -> Settings -> API Keys & Webhooks -> Regenerate Secret | Required (Render Save Changes) | Active checkout/webhooks fail until updated if rotated abruptly; use overlapping webhook secret window if available | Confirm webhook signature verification succeeds on test payload (never run live charge without approval) |
| **Cashfree** (`CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, `CASHFREE_WEBHOOK_SECRET`) | Render Web Service Env | Payment gateway client & webhook verifier | Cashfree Merchant Dashboard -> Developers -> API Keys / Webhooks | Required (Render Save Changes) | Same as Razorpay: update Render immediately alongside dashboard rotation | Verify health + webhook signature check on QA/sandbox endpoint |
| **Stripe** (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`) | Render Web Service Env (if enabled) | Payment gateway adapter | Stripe Dashboard -> Developers -> API Keys & Webhooks | Required (Render Save Changes) | Stripe supports rolling key expiration windows (e.g., 24h) before retiring old secret | Confirm key swap in logs, then expire old Stripe key immediately |
| **`MIGRATION_SECRET`** | Render Web Service Env (optional; `404` if unset) | `/api/v1/system/run-migrations` (`X-Migration-Secret` header) | Generate random hex (`openssl rand -hex 32`, **must differ** from `JWT_SECRET_KEY`) -> Render Env | Required (Render Save Changes) | Disables compromised remote migration trigger immediately; normal startup migrations unaffected | Confirm old `X-Migration-Secret` receives `403` (or `404` if removed) |

---

## 5. Secret Leak Prevention & Git History Policy

- **Ignore rules:** Root `.gitignore` excludes `.env`, `.env.*` (except `.env.example`), `*.pem`, `*.key`, `secrets/`, and `*.db`.
- **CI Scanning:** `.github/workflows/security-scan.yml` runs on every push to `main` and pull request:
  1. Verifies zero tracked `.env` files exist in `git ls-files`.
  2. Executes `gitleaks/gitleaks-action@v2` with `--redact` so discovered secrets are **never printed** in CI output.
- **Git History Exposure Rule:** Never rewrite Git history (`git filter-repo` / `BFG`) or run `git push --force` unilaterally on shared branches. If a secret was ever committed historically, **rotate the upstream secret first**, then obtain explicit repository owner approval before scheduling a coordinated force-push history scrub.

---

## 6. Post-Incident Recovery Verification Checklist

- [ ] `GET https://pickleball-club-management.onrender.com/api/v1/health` returns `200 OK` with `"status": "ok"`.
- [ ] `"database": "ok"`, `"alembic_revision"` equals latest migration head (`u3b4c5d6e7f8` or newer), `db_pool.checkedout < 10`.
- [ ] `"redis": "ok"`, `"redis_details.pubsub_active": true`, `"outbox": {"pending": 0, "failed": 0, "dead_letter": 0}`.
- [ ] `curl.exe -sSI https://pickleball-club-management.vercel.app/` returns `200 OK` with `Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options: DENY`, and `X-Content-Type-Options: nosniff`.
- [ ] `curl.exe -sSI https://pickleball-club-management.vercel.app/sw.js` returns `Cache-Control: no-cache, no-store, must-revalidate`.
- [ ] Dedicated QA Player, Club, and Platform Admin logins succeed and WebSocket ticket handshake connects cleanly.
- [ ] If incident involved account compromise, confirm compromised tokens return `401` and `platform_audit_logs` contains the remediation record.
