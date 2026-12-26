# Store release readiness — TáQuanto?

This is a release gate, not a statement of approval by either store. Keep `main` unchanged until the pilot is validated.

## Implemented in this branch
- Authenticated account deletion with explicit confirmation; separate HTTPS web form with credentials, CSRF protection and rate limiting.
- Delete user account, email challenges, sessions, refresh tokens, private baskets, prices, presence, progress and notification records. Public product catalog facts and existing shared photos have separate lifecycles.
- Profile link to the privacy notice, with deletion instructions in the app and public website.
- Production EAS profile: store distribution, Android AAB, remote build number/version code auto-increment, explicit HTTPS origin; Google sign-in disabled for this profile. iOS camera/photo/location explanations, no Android audio recording, iPhone-only declared until tablet testing.
- No email verification added.

## Must complete before public submission
- [ ] Configure `TAQUANTO_SUPPORT_EMAIL` with a monitored address; test real password recovery (Gmail credentials exclusively on server).
- [ ] Finalize public privacy/terms, identify data controller/contact, document retention of backups and legal rights, and validate LGPD compliance. Align the website and app. Require policy acceptance in the public deployment.
- [ ] Inventory shared product-photo provenance; implement removal of personal/abusive content and safe deletion of unreferenced storage objects, including abandoned uploads and backup-retention policy. Do not remove shared images arbitrarily.
- [ ] Complete report/block/moderation workflows for user-generated prices, photos, aliases and supermarket entries; admin moderation queue, access controls and response SLA. Remove/disable unfinished social post screens. Do not claim public launch readiness until these checks pass.
- [ ] Verify authenticated web deletion for any future Google-only accounts (email/password is sufficient for the current release profile). If Google sign-in is enabled on iOS, review Apple's equivalent-login requirements.
- [ ] Shared rate limiting for multiple instances, security audits of Python dependencies, operational monitoring, tested backup/restore and database integration test on PostgreSQL. Review storage/RLS and all secrets in Render/Supabase.
- [ ] Decide release API environment, verify cold starts, test HTTPS, production permissions, real device builds, 64-bit and 16 KB compatibility, native privacy manifests/required-reason API data and dependency notices.
- [ ] Configure developer accounts, Play App Signing and Apple signing; run EAS builds and test on physical Android/iPhone. Keep production signing credentials private.
- [ ] Prepare listing assets (real screenshots), contact and support links, privacy and deletion URLs, data safety/App Privacy declarations, age rating, export compliance, review account/instructions. Verify policies again at submission.
- [ ] Closed Play test requirements (if applicable to the developer account), TestFlight beta and review. Pilot APK installations do not replace Play closed testing.

## Build commands (when ready)
```sh
cd mobile
npm ci
npm run lint
npx tsc --noEmit
npm test -- --runInBand
eas build --platform android --profile production
eas build --platform ios --profile production
```

Public URL paths: `/site/privacidade`, `/site/excluir-conta`. Do not submit or publish automatically.

Official references:
- https://support.google.com/googleplay/android-developer/answer/13327111
- https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion/
- https://developer.apple.com/app-store/review/guidelines/
- https://docs.expo.dev/tutorial/eas/manage-app-versions/

### CI finding during this change
The dependency audit reported 16 high-severity and 22 moderate findings on the existing lockfile (including plist and parse5 dependency chains). Do not use `npm audit fix --force` to downgrade Expo/Jest. Pinned patched transitive dependencies `plist` 5.0.1 and `parse5` 8.1.1 without downgrading Expo. Local `npm ci`, high-severity audit, plist roundtrip and Expo config introspection passed; 23 moderate findings remain for separate review. The audit remains a mandatory CI gate; real signed native builds remain mandatory before release.
