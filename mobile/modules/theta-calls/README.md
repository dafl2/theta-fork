# theta-calls — local Expo module — OSO-1657

CallKit, PushKit and LiveKit for Theta calls. iOS only for now (`platforms: ["apple"]`); Android joins in OSO-1658
with the same JS surface. The experiment, its gate and its screens: `mobile/src/experiments/calls/`.

## JS surface (`index.ts`)

`setSession`, `startCall`, `joinCall`, `callCapabilities`, `currentCall`, `currentVoipToken`, and the events
`callState`, `voipToken`, `openConversation`. The default export is `null` on the web, in Expo Go and on old
binaries: always go through `callsAvailable(me)`.

## Rulings

R1–R15 of `2026-12-02-calls-ios` (session in its own keychain item, ids as numbers, generated native strings,
LiveKit through CocoaPods at exactly 2.20.1, APNs env read at run time, and so on). They are referred to by
number in the code.

## Layout

- `app.plugin.js` — `voip` and `audio` background modes, the LiveKit podspec source in the Podfile; throws when `aps-environment` is missing
- `ios/Core/` — the Swift that needs no iOS; `swift-tests/` runs it on Linux: `node scripts/check-calls-swift.cjs` (Docker, a local gate)
- `ios/Resources/` — becomes the `ThetaCallsResources` bundle

## Touch points

- `mobile/app.json` — the plugin after theta-notify's; mic and camera strings of `expo-image-picker` and `expo-audio` — remove the plugin, restore the strings
- `mobile/src/push.ts` — `pushCapabilities()` adds `callCapabilities()` — remove that spread
- `mobile/scripts/check-calls.cjs`, `mobile/scripts/check-calls-swift.cjs` — the checks — delete
- `.github/workflows/ci-mobile.yml` — the `check-calls.cjs` step — remove
