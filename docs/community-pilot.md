# Community pilot — local testing

Branch: `feat/community-engagement`. No merge or deployment yet.

## Run in isolation

Use a fresh local SQLite DB, **not** the production Supabase URL, to avoid changing real testers' data. In two terminals, from the repository root:

```bash
git fetch origin
git switch feat/community-engagement
cd backend
python -m venv venv
source venv/bin/activate
pip install -r requirements.txt
export DATABASE_URL=sqlite+aiosqlite:///./community-pilot.db
export JWT_SECRET_KEY="$(python -c 'import secrets; print(secrets.token_urlsafe(48))')"
export PRODUCT_CATALOG_SYNC_ENABLED=false
export AUTH_REQUIRE_EMAIL_VERIFICATION=false
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

The test backend creates additive tables on startup. Persist the local secret across restarts if you need sessions. SQLite is only for local testing, not multi-user production concurrency. In PostgreSQL the new tables get RLS enabled; service-side writes require the existing server database role.

```bash
cd mobile
npm ci
EXPO_PUBLIC_API_URL=http://YOUR_LAN_IP:8000 npx expo start
```

Use the PC LAN IP for a physical phone. The local SQLite database begins empty; register two or three test accounts and record test prices. Real shared product lookup may still use free external services; photo OCR needs local Tesseract, product photo uploads need a separate test bucket. Profile photo upload is local DB-backed, does not need a public bucket. For APK installation sharing set `EXPO_PUBLIC_INVITE_URL` to an HTTPS pilot install/landing URL you control before building; without it, the share sheet explains how to request the pilot link. No referral XP for clicks or signup. No fake partner coupons.

## Acceptance checklist

- Home → Desafios, Profile → Missões. XP remains compatible with historical lifetime XP; weekly ledger begins with this release. A new price earns 10, an independent confirmation 5, a new product 25, a new address-bearing store 30. Same report retry/update gives no new XP. Base XP cap 150/day; mission bonuses once per Brasília week. Store identity is name + address, not real-world verification; no repeated normalized entry bonus. Reward values and missions can change after pilot.
- Five price/product reports earn 50 bonus; three independent confirmations earn 30; two discoveries earn 100. XP is server-derived and transactional. Ranking is voluntary, aliases generated, max 20, pilot-wide (not geolocation); no private identity exposed. No public avatars.
- Create private friend challenge, share random code, join from another account, see total 20-contribution weekly goal; leave. Invite sends native share message; no contact access.
- View totals require explicit opt-in and are deduplicated per day/viewer/author/product; latest quotes only, exclude self. Opt-out deletes viewer's rows; older than 30 days purged on opted-in activity, totals only for 30 days. No passive GPS tracking.
- Follow product on details; a lower newest price in past seven days appears on community screen relative to baseline. This is an in-app alert only, not push/SMS; no notification pressure.
- Profile → edit → choose photo; backend re-encodes to JPEG 320px / 70 KB maximum and removes metadata. It is stored privately in user row, only own authenticated profile returns it; not in public product storage or local profile cache. Save a preset to remove it. Test invalid file and account switch.
- Check offline: no fabricated XP or ranking, sync later and refresh. Test Android device and iOS appearance before release.
- Real partner prizes need contracts/verification and moderation controls; not enabled. No endless scroll, random rewards, loss-of-streak penalties or automatic invite spam.

## Automated checks

`cd backend && pytest -q`, `cd mobile && npm run ci:local`.

Before distributing, review the updated privacy notice with pilot participants, collect their voluntary preference for ranking and views, and establish moderation procedures for spam and fabricated prices. Do not deploy to real users until tested.

## Push notification extension

See [push notification setup](push-notifications.md). Delivery is opt-in by device and requires FCM/EAS credentials and a running enabled backend; the default is disabled.
