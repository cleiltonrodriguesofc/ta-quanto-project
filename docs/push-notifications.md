# Opt-in mobile push notifications

Branch `feat/community-engagement`, PR #27. No merge/deployment. Remote delivery needs actual credentials and a new native build. Expo Go on Android cannot receive remote pushes.

## Configure Android (once)

1. Open [Firebase Console](https://console.firebase.google.com/) and create/select the TáQuanto? project.
2. Register an Android app using package `com.taquanto.app`. Download its client configuration `google-services.json`. For a local native build, place the client file in `mobile/google-services.json` (ignored by Git). For a cloud EAS build, create an EAS **file** environment variable named `GOOGLE_SERVICES_JSON` in the preview environment with that client file; the dynamic app config automatically uses it. Do not commit service-account private keys. The app config does not reference a missing file.
3. In Firebase Project Settings → Service accounts, generate an FCM v1 service-account key with the required sending permission. In `mobile/`, run `eas credentials --platform android` and use the FCM v1 push-notification service-account option to upload that key to EAS. Keep the private JSON outside Git and delete the local copy after secure upload.
4. Run `eas project:info` and ensure the project is the existing `ta-quanto` project, not a new duplicate. EAS must provide projectId to the app config.
5. Generate a new APK: `eas build --platform android --profile preview`. For local API testing on the phone, use a development/debug native build with an accessible backend URL; preview release requires HTTPS and points to Render by default.

## Backend configuration

Only when credentials and the intended backend are ready, set:

```dotenv
PUSH_NOTIFICATIONS_ENABLED=true
PUSH_POLL_SECONDS=300
EXPO_PUSH_ACCESS_TOKEN=
```

The last value is the server-only Expo access token if enhanced push security is enabled (recommended); never put it in EXPO_PUBLIC_* or commit it. Enable only on the test backend until the user approves integration/deployment. No changes to Render have been made. A local SQLite backend is supported by the community branch. Render Free may sleep, so the polling task only runs while the process is awake. Reliable scheduled or time-critical delivery needs always-on infrastructure.

## Validate on a real phone

- Profile or Community → Configure notifications → choose categories → Activate. The permission prompt happens only on explicit action. The app registers the device token with its authenticated FastAPI session.
- Press "Enviar notificação de teste"; check foreground, background, locked device and tap navigation. Expo ticket acceptance is not delivery confirmation. Android permission/FCM and EAS project settings must be verified.
- Watch a product, submit a lower price from a second user. Complete a mission. Within the polling window while backend is active and between 08:00–21:00 Brasília, expect at most one digest per category per day. Lower prices must be recent, relative to watch baseline and last notified minimum.
- Disable categories or all; verify server rejection of test, and no future automated messages. Test logout and device account change. OS permission revocation reconciles on next app activation. Delivery already accepted by Expo may still arrive; generic lock-screen text contains no personal details. Logout revokes session server-side when connected.
- Reinstall/rotate token; registration transfers ownership to the new session, previous token for that session removed. Expo invalid-token receipts are processed and stale subscriptions purged.
- iOS native push requires APNs credentials via Apple Developer Program; not enabled for real testing until an Apple account is available.

The automatic worker persists its claims before dispatch, avoiding duplicate alerts after restart, at the cost of possibly missing an alert if the process dies or an ambiguous HTTP failure occurs. No retry of uncertain sends, no promotional blasts. Only the fixed community screen can be opened by a notification; no arbitrary links. Automatic delivery is capped, quiet hours enforced Brasília time. Test-button cooldown: 5 minutes.

Official documentation: [Expo setup](https://docs.expo.dev/push-notifications/push-notifications-setup/), [FCM credentials](https://docs.expo.dev/push-notifications/fcm-credentials/), [sending/receipts](https://docs.expo.dev/push-notifications/sending-notifications/).
