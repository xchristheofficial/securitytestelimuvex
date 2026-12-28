# Deployment

## One server with Docker

You need a server with Docker, a domain name pointing at it, and ports 80 and 443 open.

1. `cp .env.example .env` and fill it in. Make each key with `openssl rand -base64 32` and each database password with `openssl rand -hex 24`.
2. Copy `DATA_ENCRYPTION_KEY` and `BACKUP_KEY` somewhere that is not this server. Without them, encrypted records and backups cannot be read by anyone.
3. `docker compose up -d --build`
4. Open your address and choose **Set up your school**.
5. `ALLOW_SCHOOL_SIGNUP` defaults to `false`. Set it to `true` in `.env` only while creating your first school, then switch it back to `false` and run `docker compose up -d`. Otherwise any visitor can add a school to your server.
6. Set up [backups](BACKUPS.md) before entering real records.

HTTPS certificates are obtained and renewed by the bundled Caddy proxy. The database is not reachable from outside.

**Updating:** make a backup, `git pull`, then `docker compose up -d --build`. Database changes are applied before the new version starts. Migrations only go forward, so going back to an older version means restoring the backup.

## Without Docker

You need PostgreSQL 16 or 17, Node 22 and a proxy that provides HTTPS.

```sh
npm ci && npm run build
node apps/api/dist/migrate.js
node apps/api/dist/server.js
```

Both read the settings in `.env.example`, from the environment or a `.env` file. Give `OWNER_DATABASE_URL` and `ADMIN_DATABASE_URL` to `migrate.js` and the backup tool only, never to the server.

- The first run of `migrate.js` creates the database and its three logins, using the passwords in your connection addresses. Later runs apply new migrations.
- Set `TRUST_PROXY=true` only when the server is reachable solely through your proxy. Otherwise visitors can fake their address in the audit log and avoid rate limits.
- `GET /healthz` says the process is up. `GET /readyz` also checks the database.
- Rate limits are counted per process. Running several copies multiplies them, and they must share `STORAGE_DIR`.

## Email

Without `SMTP_URL`, invitations still work: the person inviting copies the link. Password reset by email does not work, so the school office must reset passwords.

## Settings

`.env.example` lists every setting with a short explanation. The server refuses to start in production when a required one is missing.
