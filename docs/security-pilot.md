# Pilot security checklist

The Android APK is configured for the HTTPS Render API. No secrets belong in EXPO_PUBLIC_* or Git.
Registration email verification remains disabled (AUTH_REQUIRE_EMAIL_VERIFICATION=false).
Gmail credentials are needed only to enable password recovery; Google Sign-In is separate.
Native Android clients do not need CORS; set CORS_ALLOWED_ORIGINS only for explicitly trusted web apps.
API_DOCS_ENABLED=false hides /docs, /redoc and /openapi.json; this is not an authorization mechanism.
The backend creates an additive auth_sessions table. Old access tokens must refresh once or log in again; old refresh tokens are upgraded to SHA-256 digests. Logout revokes the device session.
Product image URL input is ignored on contribution writes. The backend trusts only approved HTTPS image hosts or its product-photo bucket; add a provider host only after verifying it.

## Required operator checks before real participants
- Revoke the previously exposed Cosmos API token at the provider, even if no longer used, and set the new token only in Render (or disable the integration).
- In Supabase, check whether the Data API is exposed. The mobile app uses FastAPI; if no other client needs REST/GraphQL, disable the Data API. Otherwise ensure RLS and least-privilege grants deny anonymous/authenticated direct access to private application tables, including users, refresh_tokens, auth_sessions, email challenges and baskets. Confirm Storage remains usable, and that the bucket is public read only; writes must go through the backend.
- Verify Render JWT_SECRET_KEY is strong, unique and server-only. Verify database and service keys are private. Keep API_DOCS_ENABLED=false, AUTH_REQUIRE_EMAIL_VERIFICATION=false and GOOGLE_SIGN_IN_ENABLED=false until configured.
- Test new account, login, logout, price photo upload, cross-account isolation and HTTPS on the real APK. Verify privacy notice and contact.
- Rate limiting currently uses local process memory. Before public launch use a durable distributed limiter and run a dependency/secret review.
