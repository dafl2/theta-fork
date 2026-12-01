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
| `bridge.ts` | `sessionFor` (the native session copy, R1; null unless signed in with `calls` on), `voipBody` and `callRefusal` (a `startCall`/`joinCall` rejection's `alreadyInCall`), pure |
| `useCallsBridge.ts` | the shell's hook: `setSession`, the VoIP token's registration while `calls` is on (R7), `openConversation` → the thread, `useCurrentCall()` |
| `headerState.ts`, `HeaderCallButtons.tsx` | what a thread's header shows (pure) and the buttons: voice + video in a 1:1, one video button or a green "Deltag"/"Tilbage" pill in a group |
| `callItemText.ts`, `CallItem.tsx` | the web's table of a call's thread line (pure; `callPreview` is the inbox's) and the line with its "Ring tilbage"/"Deltag" button; the text shows without the module, the buttons only with it |
| `CallsSwitch.tsx`, `useCallActions.ts` | the Opkald switch under Eksperimentelt; the start/join taps with their refusal notices |
| `api.ts` | `callsCalls`, spread into `createApi`: `callDetail` (`GET /calls/:id`), whose `joined` seats name a live group call's item |
| `voip.ts` | the saved VoIP row (`theta.voip-subscription`) and `forgetVoipSubscription` for sign-out |

## Touch points

- `mobile/app.json` — the `theta-calls` plugin after theta-notify's; the microphone and camera strings of `expo-image-picker` and `expo-audio` now mention calls — remove the plugin line and restore the strings
- `mobile/src/push.ts` — `pushCapabilities()` adds `ThetaCalls?.callCapabilities()` — remove the import and that spread
- `.github/workflows/ci-mobile.yml` — the `check-calls.cjs` step and its name in the header — remove both
- `mobile/src/shell/Shell.tsx` — `useCallsBridge({ me, openPath })` in `ShellProvider` — remove the import and the call
- `mobile/src/auth/AuthProvider.tsx` — `AuthState` exported; `signOutLocally` clears the native session and the VoIP row, `logout` deletes the VoIP row before the revoke; a session the keychain refuses at launch (a VoIP push on a locked phone) stays `loading` and is read again when the app comes to the front — remove those lines and the imports (keep the locked-launch read: it is right without calls too)
- `mobile/src/auth/storedSession.ts` — `readStoredSession`: none, unreadable or found — keep (see above), or inline it back
