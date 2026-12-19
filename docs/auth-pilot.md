# Account pilot setup

This integration builds on Android stabilization PR #20, already merged into development (not main). It adds name, password visibility and validation, automatic login after registration, optional email verification and password recovery, and an in-app preliminary notice with a versioned acceptance record.

## Pilot decision: no registration email verification
Keep `AUTH_REQUIRE_EMAIL_VERIFICATION=false` in Render. Registration creates an active account and signs the user in immediately, even with Gmail credentials configured. The email service is used only when the user requests password recovery. The optional registration-verification implementation remains dormant for a future phase.

## Gmail API: dedicated sending account
Render Free blocks outgoing SMTP on ports 25, 465 and 587. The API uses HTTPS instead. Set up a dedicated Gmail/Google Workspace mailbox for TáQuanto?:
1. Open Google Cloud Console; select/create a project and enable Gmail API.
2. Configure the OAuth consent screen. Create a separate OAuth client for the sender and authorize only the dedicated mailbox with scope `https://www.googleapis.com/auth/gmail.send` and offline access. Use your own OAuth client and obtain its refresh token through the Google OAuth flow. Do not use consumer login credentials for this.
3. Store the following in Render's backend Environment (not GitHub or the mobile app): `GMAIL_SENDER`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`. Never paste the secret or token in a chat.
4. Keep `AUTH_REQUIRE_EMAIL_VERIFICATION=false` and validate real password recovery from a controlled environment. Registration must not send an email or wait for a code; the recovery screen sends an eight-digit code on request.
5. Review OAuth project publishing/testing restrictions, mailbox sending limits and delivery logs. Verify token refresh works after the initial authorization. The app does not expose or log codes or credentials.
6. Complete and approve the pilot terms/notice (responsible party, contact, retention and rights) before setting `AUTH_REQUIRE_POLICY_ACCEPTANCE=true` and distributing the APK. The new mobile registration requires acknowledgment already; the backend flag maintains compatibility with older clients in the transition.

Official docs:
- https://render.com/docs/outbound-connections
- https://developers.google.com/workspace/gmail/api/guides/sending
- https://developers.google.com/identity/protocols/oauth2/web-server

## Password recovery and optional future verification
Codes are HMAC-protected in PostgreSQL, last 15 minutes, have a 60-second resend cooldown and expire after five incorrect attempts. Account recovery uses uniform request responses. Reset invalidates refresh tokens and existing access tokens via a password-change timestamp. Rate limiting is process-local (not shared across replicas); add shared gateway limits before public rollout. The additive account-state and challenge tables are created by the existing startup create_all path; no destructive migration is required. Back up the database and validate permissions/schema in staging before deploy. If verification is disabled with pending accounts, retain Gmail settings for verification/resend.

## Separate Google user-sign-in configuration
The mobile and backend code implement an authorization-code flow using Google OIDC, PKCE, a nonce, a verified ID token and a one-time exchange requiring the initiating app's random proof. Google tokens never reach the mobile app. Google user credentials are distinct from the Gmail sender credentials.

1. In Google Cloud, configure a separate OAuth Web application client for consumer sign-in (scope openid email profile).
2. Authorize the exact HTTPS redirect URI `https://taquanto-jv0e.onrender.com/api/v1/auth/google/callback` (adjust if the Render service changes).
3. Set `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`, then `GOOGLE_SIGN_IN_ENABLED=true` in Render.
4. Set `EXPO_PUBLIC_GOOGLE_SIGN_IN_ENABLED=true` in the Android build environment (this is a non-secret feature flag). Rebuild the Android APK. The app uses its existing taquanto custom scheme to receive a one-time exchange code.
5. Test account creation, returning sign-in, cancellation, wrong proof, replay, and existing email collision on a physical device. Existing password accounts are not automatically linked by email to prevent account takeover; sign in with password or recover it. Explicit account linking is future work.

Reference: https://developers.google.com/identity/openid-connect/openid-connect

WhatsApp sign-in requires a separate approved messaging provider and remains deferred until one is selected.

## Release checklist
- CI + install pilot APK.
- Test immediate registration without email delivery, password recovery (resend, expiration, wrong code), login and logout against Render/Gmail.
- Verify secure token storage (from PR #20).
- Verify existing accounts and guest browsing remain unaffected.
- Review privacy and terms before broad distribution.
