# iPhone walk-reminder recovery

The December 2026 investigation found the existing reminder cron paused and zero saved Web Push devices. The public production bundle already included the VAPID public key and served its service worker/push handler. The sender was restored separately, without restarting project audit automations.

## Enrollment changes

Settings now counts a device as enrolled only when its browser subscription also has a server row visible to the signed-in user. An orphaned browser subscription can be saved by tapping Turn on daily reminders again. Failed reads no longer imply success, failed preference saves restore the last value, and service-worker initialization has a bounded timeout. Check notification status lets users retry after returning from iPhone Settings.

Send test notification invokes the existing authenticated push-subscriptions function. It resolves the endpoint and user together, uses stored keys and fixed notification text, limits outbound targets to known push providers, and applies a 30-second burst guard per user within a warm function instance (not a distributed quota). It leaves reminder times/opt-in settings unchanged. Expired subscriptions are removed server-side and unsubscribed in the browser so enrollment can recover. Success means provider acceptance, not confirmed iPhone display.

No migration, new scheduler, native/App Store change, or paid service is required. Deploy push-subscriptions before the frontend; preserve verify_jwt=true. Existing upsert/disable callers remain supported. Roll back by deploying the prior function source and reverting the frontend commit.

## Device check

On iOS 16.4 or later, add https://pawstreakapp.com/app to the Home Screen, open that icon, sign in, then Pack → Settings → Notifications. Tap Turn on daily reminders and Allow. Choose the schedule. Tap Send test notification and check Notification Center; also test a scheduled reminder with the app closed. If provider acceptance is shown without a notification, check iPhone Settings → Notifications → PawStreak and Focus. Permission and receipt need the actual device owner; they cannot be inferred from a server response.

## Verification

`npm run qa:push` exercises enrollment truth, orphan recovery, server errors, paused preferences, expired subscriptions, authentication, owner scoping, recipient allowlisting and burst throttling using simulated APIs. `node qa/push-settings-mobile.mjs` uses the actual Settings component at iPhone size with simulated device/backend state; start Vite on port 4311 with VITE_WEB_PUSH_PUBLIC_KEY=BHRlc3Q (test-only key). It verifies failed-save recovery, explicit test action and Home Screen guidance. Temporary fixtures are removed afterward and never included in deployment.

Real iPhone permission, closed-app receipt and authenticated live enrollment remain device verification requirements. The cloud environment could not directly reach pawstreakapp.com (proxy CONNECT 403), so local emulation is not evidence of live on-device delivery.
