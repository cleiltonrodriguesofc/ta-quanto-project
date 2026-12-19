# Account pilot setup

This branch builds on the unmerged Android stabilization PR #20, not on main. It adds name, password visibility and validation, automatic login after registration, email verification and recovery, and an in-app preliminary notice with a versioned acceptance record.

## Gmail API: dedicated sending account
Render Free blocks outgoing SMTP on ports 25, 465 and 587. The API uses HTTPS instead. Set up a dedicated Gmail/Google Workspace mailbox for TáQuanto?:
1. Open Google Cloud Console; select/create a project and enable Gmail API.
2. Configure the OAuth consent screen. Create a separate OAuth client for the sender and authorize only the dedicated mailbox with scope `https://www.googleapis.com/auth/gmail.send` and offline access. Use your own OAuth client and obtain its refresh token through the Google OAuth flow. Do not use consumer login credentials for this.
3. Store the following in Render's backend Environment (not GitHub or the mobile app): `GMAIL_SENDER`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`. Never paste the secret or token in a chat.
4. Test delivery from a controlled environment before enabling `AUTH_REQUIRE_EMAIL_VERIFICATION=true`. When enabled, new accounts stay inactive until the user confirms the email code and their registration password. Failed delivery can be retried in the app after the cooldown. Existing accounts remain usable.
5. Review OAuth project publishing/testing restrictions, mailbox sending limits and delivery logs. Verify token refresh works after the initial authorization. The app does not expose or log codes or credentials.
6. Complete and approve the pilot terms/notice (responsible party, contact, retention and rights) before setting `AUTH_REQUIRE_POLICY_ACCEPTANCE=true` and distributing the APK. The new mobile registration requires acknowledgment already; the backend flag maintains compatibility with older clients in the transition.

Official docs:
- https://render.com/docs/outbound-connections
- https://developers.google.com/workspace/gmail/api/guides/sending
- https://developers.google.com/identity/protocols/oauth2/web-server

## Verification and recovery
Codes are HMAC-protected in PostgreSQL, last 15 minutes, have a 60-second resend cooldown and expire after five incorrect attempts. Account recovery uses uniform request responses. Reset invalidates refresh tokens and existing access tokens via a password-change timestamp. Rate limiting is process-local (not shared across replicas); add shared gateway limits before public rollout. The additive account-state and challenge tables are created by the existing startup create_all path; no destructive migration is required. Back up the database and validate permissions/schema in staging before deploy. If verification is disabled with pending accounts, retain Gmail settings for verification/resend.

## Remaining external integration
Google user sign-in is separate from Gmail API email delivery. It requires a Google OAuth user client, Android package/signing SHA fingerprints and a real APK flow; WhatsApp sign-in requires an approved messaging provider. Neither is enabled by the Gmail sender credentials alone.

## Release checklist
- CI + install pilot APK.
- Test pending registration, resend, expiration, wrong code, login, recovery and logout against Render/Gmail.
- Verify secure token storage (from PR #20).
- Verify existing accounts and guest browsing remain unaffected.
- Review privacy and terms before broad distribution.
