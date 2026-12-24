# OEV Ops: Android app

Same app as iOS: same React bundle, same backend, same screens. Package
`com.trellis.oev`, Capacitor 8. The shell is copied from Discipline Rift's
Android app. The iOS copy sheet is [APP-STORE-CONNECT.md](APP-STORE-CONNECT.md).

## What differs from iOS

| Topic | Android |
|---|---|
| Launch | System splash (OEV blue, white mark) held until the first route renders, 6 s at most (`MainActivity.java`) |
| Bars | Capacitor pads the web view; the page reports its background and the shell paints the bands (`native-shell.ts`, `NativeAndroid.tsx`) |
| Viewport | The Android build has no `viewport-fit=cover`; the iOS build does (`vite.config.ts`) |
| Back | Closes an open dialog or menu; login code step returns to the email; a home screen minimizes the app; otherwise goes back (`back-button.ts`) |
| Unsaved report | Back asks before leaving a cleaning report (`data-confirm-leave`) |
| Photos | Report photo fields have an extra "Take photo" button that opens the camera app (`TakePhotoButton.tsx`). No CAMERA permission |
| CSV exports | Not available; the app says to use a browser |
| Session | SharedPreferences, excluded from backup and device transfer |
| Push | Firebase Cloud Messaging, notification channel `bookings` |

## Build

```sh
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME=~/Library/Android/sdk
bun run mobile:sync:android               # Android web bundle + cap sync
cd android
./gradlew assembleDebug                   # app/build/outputs/apk/debug/app-debug.apk
./gradlew bundleRelease                   # app/build/outputs/bundle/release/app-release.aab
```

`dist-mobile` is shared with iOS. Before an iOS archive run `bun run mobile:sync`
again, or the iPhone gets the Android bundle.

Raise `versionCode` in `android/app/build.gradle` on every upload to Play.

## Upload key

`android/oev-upload.jks` and `android/keystore.properties`, both gitignored.
Copies: `~/Documents/OEV-secrets-backup` and the macOS Keychain on Cristian's
Mac. Without them `bundleRelease` produces an unsigned file. If they are lost:
Play Console, App signing, "Request upload key reset".

## Push setup

1. Firebase project `oev-ops`, Android app `com.trellis.oev`, Analytics off.
2. `android/app/google-services.json` from that project. It is client
   configuration, not a server secret. A build without it works, but push stays
   off and the app never asks for the notification permission.
3. Secret `FCM_SERVICE_ACCOUNT` in Lovable Cloud: the JSON from Firebase,
   Project settings, Service accounts, "Generate new private key". Never commit
   it or paste it anywhere else.
4. Order: migration `20261224180000_ops_push_android.sql`, then redeploy
   `send-push`, then hand out the app. An Android phone that registers before
   the redeploy gets nothing.

Check a delivery in `push_outbox` (`status`, `last_error`). iPhone and Android
are independent: when one provider fails, the row is retried only for the phones
that still miss it (`delivered_device_ids`).

## Play Console

Trellis organization account. Store assets: `~/Documents/OEV-Play-Store`.

- App access: the two App Review demo accounts, same fixed code as Apple.
- Data safety: collected for app functionality, not shared, encrypted in
  transit: name, email, user ID, photos and videos, device ID (push token),
  diagnostics. Same list as `ios/App/App/PrivacyInfo.xcprivacy`; change both.
- No ads and no advertising ID.
