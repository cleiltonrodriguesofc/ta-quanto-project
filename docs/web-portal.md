# Web portal — pilot

This branch adds a public landing page at /site, privacy notice at /site/privacidade and a administrative dashboard at /admin. The API root and /health are unchanged. On the current Render service they will be available **only after this PR is merged/deployed**.

## Local preview
From backend, install requirements and run the API normally. To preview the dashboard locally use HTTPS (the administrator session intentionally refuses insecure cookies). For a local visual review, render the Jinja templates using sample data; do not weaken production cookies.

## Enable admin on Render, only after review
Create a separate strong password in a password manager. With the backend Python environment (bcrypt installed):
```bash
python -c "import bcrypt,getpass; p=getpass.getpass('Admin password: ').encode(); print(bcrypt.hashpw(p,bcrypt.gensalt()).decode())"
```
Set ADMIN_WEB_USERNAME to a private operator username and ADMIN_WEB_PASSWORD_HASH to the resulting bcrypt hash in Render. Set ADMIN_WEB_ORIGIN to the HTTPS origin that will serve the portal. Never paste raw credentials in Git or the chat. The admin portal is disabled until configured; normal mobile credentials cannot open it. Sessions use opaque digests, secure HttpOnly cookies, CSRF tokens and server-side expiration/revocation. The process-local login limiter is for the controlled pilot; before public release move to shared rate limiting and add MFA.

## What the metrics mean
- Registered users, price records, products and saved lists are existing database counts.
- Active accounts in 24h means distinct accounts with a recent presence, session, account creation, price record or saved/updated list.
- Recent presence means a signed-in account sent a signal in the last ten minutes; the new APK sends one in foreground every five minutes. It is not precise concurrent user count; old APKs, offline users and guests are not represented.
- The activity feed is derived from current records, not an immutable log of every action. Names and counts only, no emails, GPS, password or list contents. Max 50 accounts/40 activities shown in the pilot.
- The new two tables have RLS enabled on PostgreSQL at startup. Data API should remain disabled.
- Update privacy notice and participant information before inviting testers to the presence-enabled APK. Public history text is based on the README and known academic scope; developer must validate it. No suggestion box in this PR.

The supermarkets section permits deletion by UUID, with independent admin session, CSRF and typed exact name confirmation. The server refuses deletion if any legacy price or saved list refers to that name, or a linked price references the UUID. Never delete a store with contributions; merge after review instead.

Pilot-only; public deployment requires review of the privacy notice and shared login rate limiting.
