# Experiment: Opkald (`calls`) — native app — OSO-1657

Voice and video calls in the app (iOS first, Android in OSO-1658), for a person granted `calls` on `/admin`
who switched it on. The API: `backend/src/experiments/calls/`; the web half: `next-app/experiments/calls/`.
The native side is the local Expo module `mobile/modules/theta-calls/` (CallKit, PushKit, LiveKit); its README
lists the JS surface and the rulings (R1–R15 of the iOS plan, referred to by number).

- **Gate:** `callsAvailable(me)` in `available.ts`: the module exists, its `callCapabilities()` includes
  `"calls"`, and `me.enabledExperiments` includes `"calls"`. Otherwise every screen is exactly as before.
- Every RN string is in `src/i18n/messages/calls.ts`, every native one in `callsNative.ts` (R4).

## What is in here

| file | what |
|---|---|
| `available.ts` | `callsOn` and `callsAvailable`, the gate |

## Touch points

- `mobile/app.json` — the `theta-calls` plugin after theta-notify's; the microphone and camera strings of `expo-image-picker` and `expo-audio` now mention calls — remove the plugin line and restore the strings
- `mobile/src/push.ts` — `pushCapabilities()` adds `ThetaCalls?.callCapabilities()` — remove the import and that spread
- `.github/workflows/ci-mobile.yml` — the `check-calls.cjs` step and its name in the header — remove both
