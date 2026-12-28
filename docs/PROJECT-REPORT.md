# ELIMUVEX — Project Report

**Date:** 2026-12-28  
**Repository:** `xchristheofficial/securitytestelimuvex`

This report consolidates and replaces the earlier `DELIVERY-REPORT.md` and `DEMO-ENVIRONMENT-REPORT.md`.

## Architecture Summary

- **API:** Fastify + Zod validation (`apps/api`)
- **Database:** PostgreSQL 17 with `FORCE ROW LEVEL SECURITY` per tenant (`apps/api/migrations/0001`–`0021`)
- **Web / PWA:** React + encrypted IndexedDB offline store (`apps/web/src/lib/offline.ts`, 72 h TTL, strict URL allowlist)
- **Mobile / Desktop:** Capacitor (Android/iOS) and Tauri shells
- **Platform Control Centre:** Separate `platform` schema guarded by `platform.is_owner()` and `SECURITY DEFINER` helpers

## Security Review Remediation (8 Findings → 0)

Following an independent AI-assisted static security review on 2026-12-28, all 8 findings were remediated:

| # | Finding | Resolution |
| --- | --- | --- |
| 1 | `platform.ts` used bcrypt (`crypt/gen_salt`) instead of Argon2id | Replaced with `createUser()` (Argon2id) and `must_change_password: true` |
| 2 | `provisionAdmin` role enum (`owner`/`admin`/`staff`) mismatched `ROLE_TEMPLATES` | Updated to real role keys, defaulting to `'administrator'` |
| 3 | Raw SQL queries against `FORCE RLS` tables in `platform.ts` | Added `0021_platform_owner_helpers.sql` (`schools_update`, `school_admins_list`, `school_admin_provision`, `device_revoke`) with `platform.is_owner()` checks |
| 4 | Revoked sync device heartbeat overwrote `user_id`/`name` | `POST /sync/devices` now rejects revoked devices and foreign `user_id`s, and never overwrites `user_id`/`name` |
| 5 | `ALLOW_SCHOOL_SIGNUP` defaulted to `true` | Changed default to `false` in `config.ts`, `docker-compose.yml`, `.env.example`, and `docs/DEPLOYMENT.md` |
| 6 | `COOKIE_SAMESITE=none` allowed in production | Refused at startup when `NODE_ENV=production` unless `ALLOW_INSECURE_SAMESITE_NONE=true` |
| 7 | `TRUST_PROXY=true` lacked exposure warning | Added startup warning in `app.ts` and updated `docs/DEPLOYMENT.md` |
| 8 | Leftover test comments in `platform.ts` | Removed |

## Verification

Regression tests covering the config defaults, platform provisioning contract, and sync device heartbeat hardening were added in `apps/api/test/security-fixes.test.ts`.

*Note: Full dynamic test runs (`npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e`) require installing `node_modules` and PostgreSQL 17 in the target environment.*
