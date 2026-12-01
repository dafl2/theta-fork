# Test users (OSO-781)

The app reaches test users through **TestFlight internal testing** (iOS) and
**Google Play internal testing** (Android). Both builds come from the
`production` profile in `eas.json` and point at app.theta.dk, so testers use
their real accounts. Internal tracks need no store review; the public release
waits for account deletion in the app (OSO-782, App Store rule 5.1.1(v)).

## One-time setup

**iOS**
1. The first store build and submit, run interactively (Apple login, and EAS
   makes the distribution certificate, the profile and the App Store Connect
   app record):
   `npx eas-cli build -p ios --profile production --auto-submit`
2. In App Store Connect → TestFlight: fill in "Test Information" (beta
   description, feedback e-mail), then create an internal group and add the
   testers. Internal testers need a user in the team (role "Customer
   Support" is enough); up to 100.

**Android**
1. Play Console → create the app (`dk.theta.app`, free, app).
2. `npx eas-cli build -p android --profile production` (interactive the first
   time: let EAS generate the upload keystore).
3. Upload that first `.aab` **by hand** under Testing → Internal testing →
   Create release. Google's API refuses uploads until the app has one.
4. For `eas submit` from then on: a Google Cloud service account with the
   "Release manager" role in Play Console → Users and permissions. Upload its
   JSON key with `npx eas-cli credentials -p android` (Google Service Account
   → Play Store submissions). **Never put the key in the repo.**
5. Internal testing → Testers: an e-mail list, then share the opt-in link.

`eas.json` carries the App Store Connect app id (`ascAppId`), so from then on
iOS submits without anyone logged in.

## Every release after that

```sh
npx eas-cli build --platform all --profile production --auto-submit
```

Build numbers count up by themselves (`appVersionSource: remote`,
`autoIncrement`). `version` in app.json is what testers see: 0.x while we
test (0.1.0, 0.2.0, … for a release testers should notice as one), 1.0.0 for
the public store release. EAS builds from the commit (`requireCommit`), so commit first,
and only from a clean checkout.

## A branch on a dev box, on your own phone (Android)

The `dev` profile is an internal APK that talks to a dev box instead of the
real Theta — the one `THETA_DEV_URL` names (set in EAS's `preview` environment
for cloud builds; export it yourself for `eas update` or a local build), on its own update channel — nothing reaches the Play
tracks or other testers. Uninstall the Play Theta first: the APK is signed with
EAS's key, not Google's, and Android will not install one over the other.

```sh
cd mobile
npx eas-cli build -p android --profile dev    # a link to install from, ~20 min
# later, a JS-only change to the same phone (the env must match the build's —
# APP_VARIANT is what gives it the green "Theta dev" icon, and is part of its
# fingerprint; leave it out for a build made before app.config.js existed):
APP_VARIANT=dev THETA_DEV_URL=https://<your dev box> npx eas-cli update --channel dev --message "what changed"
```

## A fix without a new build (EAS Update)

Most changes are JavaScript and assets: screens, texts, the DM logic. Those
go out over the air, with no TestFlight processing and no Play review. The app
checks on launch, downloads in the background and runs the update on the
next launch.

```sh
# from the clean build worktree, at the commit you want out
cd .worktrees/mobile-build/mobile
npx eas-cli update --channel production --message "what changed"
```

- Builds pick up their channel from `eas.json` (production, preview,
  development; the Maestro build is on `e2e`, where nothing is published).
- `runtimeVersion` is the **fingerprint** of the native side. An update
  reaches only builds with the same fingerprint, so an update that needs a
  native change can't reach an app that lacks it: that app just keeps
  running what it has. **New native modules, permissions, fonts or icons,
  or an SDK bump still need a new build.**
- Publish from the clean worktree, not a working checkout: untracked files
  can change the fingerprint (then the update reaches no one), and
  `EXPO_PUBLIC_*` values from a local `.env` would get baked in (e.g.
  pointing prod testers at stage).
- `eas.json` is outside the fingerprint (`fingerprint.config.js`): channels
  and submit settings are not native. Builds made before that file existed
  (0.1.0 (4) and (5)) still count it: an update for them has to be published
  from a commit whose `eas.json` matches theirs (287604e0). Check with
  `npx expo-updates runtimeversion:resolve --platform ios` against the
  build's "Runtime Version" (`eas build:view`).
- A bad update can be reverted: `npx eas-cli update:republish` an earlier
  group, or `npx eas-cli update:rollback`.

## Before sending a build out

- [ ] Log in with e-mail and password; the feed loads **without** a second login.
- [ ] Beskeder: open a thread, send, attach a picture.
- [ ] A push notification arrives, and tapping it opens the right place (on both platforms).
- [ ] "Log ud" (Profil → ⚙ Indstillinger, at the bottom) lands on the native login, and no more pushes arrive.
- [ ] MitID (Indstillinger → Verificering → "Verificér med MitID") still returns to the app and shows "Verificeret".

---

## Guide til testere (sendes ud)

**Tak fordi du vil teste Theta-appen!** Den er en tidlig udgave. Noget vil
mangle, og noget vil gå i stykker. Det er netop det, vi gerne vil vide.

**iPhone:** Hent *TestFlight* i App Store. Du får en mail med en invitation.
Tryk på linket i mailen, og installér Theta fra TestFlight.

**Android:** Tryk på linket, som vi sender dig, og vælg "Bliv tester". Derefter
kan du hente Theta i Google Play som enhver anden app. Det kan tage op til en
time, før den dukker op.

Log ind med den samme e-mail og adgangskode, som du bruger på app.theta.dk.
Sig ja til notifikationer, hvis du vil have besked om nye beskeder.

**Fortæl os, hvad du oplever.** Brug feedback-knappen i appen (du kan også
indtale din feedback). På iPhone kan du tage et skærmbillede og trykke "Del
beta-feedback". Skriv gerne, hvad du gjorde, og hvad du havde forventet.
