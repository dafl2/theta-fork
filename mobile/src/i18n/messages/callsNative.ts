import { defineMessages } from "../core";

/**
 * The strings the native call UI shows (OSO-1657, R4): CallKit's, the lobby's,
 * the controls'. Plain strings, with `%@` / `%d` placeholders for Swift's
 * `String(format:)`. `scripts/gen-call-strings.cjs` turns this into
 * `modules/theta-calls/ios/Resources/CallStrings.json`, which Swift (and later
 * Android) read; `check-calls.cjs` fails when that file drifts.
 *
 * The Danish of a key the web shares is the web's (next-app/experiments/calls/messages.ts).
 * Greenlandic is not reviewed: every key is on `klPending`, `kl` is the English
 * text (check-i18n forbids æøå in `kl`) and shows as Danish.
 */
const da = {
  // Status
  connecting: "Forbinder…",
  ringing: "Ringer…",
  busy: "Optaget",
  noAnswer: "Intet svar",
  ended: "Opkald afsluttet",
  failed: "Opkaldet mislykkedes",
  reconnecting: "Genopretter forbindelse…",
  answeredElsewhere: "Besvaret på en anden enhed",
  declinedElsewhere: "Afvist på en anden enhed",
  voiceCallIncoming: "Taleopkald…",
  videoCallIncoming: "Videoopkald…",
  // Actions
  answer: "Besvar",
  decline: "Afvis",
  answerWithoutVideo: "Besvar uden video",
  hangUp: "Læg på",
  minimise: "Minimer",
  // Toggles and permissions
  micOff: "Mikrofon fra",
  micOn: "Mikrofon til",
  cameraOff: "Kamera fra",
  cameraOn: "Kamera til",
  flipCamera: "Skift kamera",
  micDeniedTitle: "Theta har ikke adgang til mikrofonen",
  cameraDeniedTitle: "Theta har ikke adgang til kameraet",
  // Lobby and group
  startCall: "Start opkald",
  callFull: "Opkaldet er fuldt",
  ringOn: "Ringer til alle",
  ringOff: "Ringer ikke",
  groupTooBig: "Gruppen er for stor til at ringe til alle",
  cameraIsOff: "Dit kamera er slukket",
  participants: "Deltagere",
  done: "Færdig",
  swipeHint: "Stryg op for at skifte visning",
  connectionLost: "Forbindelsen til opkaldet blev afbrudt. Tjek din forbindelse og prøv igen.",
  // Formats (the web's functions)
  callFullToast: "Der kan højst være %d i opkaldet. Prøv igen senere.",
  noMedia: "Kan ikke modtage lyd og video fra %@",
  inCallCount: "I opkaldet (%d)",
  groupCalling: "%@ ringer til gruppen",
  ringingAll: "Theta ringer til %@",
  notified: "%@ får besked",
  inCall: "%@ er i opkaldet",
  ringingGroup: "Ringer til %@…",
  joinedBanner: "%@ deltager nu",
  leftBanner: "%@ har forladt opkaldet",
  someoneStarted: "%@ startede et opkald",
  unknown: "Ukendt",
  // Name lists (`names` in CallStrings.swift)
  and: "og",
  andOthers: "%d andre",
  // iOS only
  deniedBodyIos: "Du kan give Theta adgang i Indstillinger på din iPhone.",
  stepOpenSettings: "Tryk på Åbn Indstillinger.",
  stepMicOn: "Slå Mikrofon til.",
  stepCameraOn: "Slå Kamera til.",
  stepRetry: "Kom tilbage, og tryk på Prøv igen.",
  openSettings: "Åbn Indstillinger",
  retry: "Prøv igen",
  close: "Luk",
  noMicrophone: "Ingen mikrofon",
  noMicNotice: "Theta kan ikke finde en mikrofon. Du kan lytte med, men ikke tale.",
  speakerOn: "Højttaler til",
  speakerOff: "Højttaler fra",
  audioRoute: "Lyd",
  flipMoved: "Vend kamera er flyttet hertil. Tryk på din video for at prøve",
  returnToCall: "Tilbage til opkald",
  join: "Deltag",
  back: "Tilbage",
};

const en: typeof da = {
  connecting: "Connecting…",
  ringing: "Ringing…",
  busy: "Busy",
  noAnswer: "No answer",
  ended: "Call ended",
  failed: "The call failed",
  reconnecting: "Reconnecting…",
  answeredElsewhere: "Answered on another device",
  declinedElsewhere: "Declined on another device",
  voiceCallIncoming: "Voice call…",
  videoCallIncoming: "Video call…",
  answer: "Answer",
  decline: "Decline",
  answerWithoutVideo: "Answer without video",
  hangUp: "Hang up",
  minimise: "Minimise",
  micOff: "Microphone off",
  micOn: "Microphone on",
  cameraOff: "Camera off",
  cameraOn: "Camera on",
  flipCamera: "Flip camera",
  micDeniedTitle: "Theta cannot access the microphone",
  cameraDeniedTitle: "Theta cannot access the camera",
  startCall: "Start call",
  callFull: "The call is full",
  ringOn: "Ringing everyone",
  ringOff: "Not ringing",
  groupTooBig: "The group is too big to ring everyone",
  cameraIsOff: "Your camera is off",
  participants: "Participants",
  done: "Done",
  swipeHint: "Swipe up to switch view",
  connectionLost: "The connection to the call was lost. Check your connection and try again.",
  callFullToast: "At most %d can be in the call. Try again later.",
  noMedia: "Cannot receive audio and video from %@",
  inCallCount: "In the call (%d)",
  groupCalling: "%@ is calling the group",
  ringingAll: "Theta is calling %@",
  notified: "%@ will be notified",
  inCall: "%@ in the call",
  ringingGroup: "Calling %@…",
  joinedBanner: "%@ joined",
  leftBanner: "%@ left the call",
  someoneStarted: "%@ started a call",
  unknown: "Unknown",
  and: "and",
  andOthers: "%d others",
  deniedBodyIos: "You can give Theta access in Settings on your iPhone.",
  stepOpenSettings: "Tap Open Settings.",
  stepMicOn: "Turn on Microphone.",
  stepCameraOn: "Turn on Camera.",
  stepRetry: "Come back and tap Try again.",
  openSettings: "Open Settings",
  retry: "Try again",
  close: "Close",
  noMicrophone: "No microphone",
  noMicNotice: "Theta cannot find a microphone. You can listen, but not speak.",
  speakerOn: "Speaker on",
  speakerOff: "Speaker off",
  audioRoute: "Audio",
  flipMoved: "Flip camera has moved here. Tap your video to try it",
  returnToCall: "Back to call",
  join: "Join",
  back: "Back",
};

/** Every `da` key: Greenlandic is unreviewed, so all are pending. Add new keys here. */
export const CALLS_NATIVE_KL_PENDING = Object.keys(da) as (keyof typeof da)[];

export default defineMessages({
  da,
  // The blocks are written out so check-i18n.cjs reads them: English, and Greenlandic as English.
  en: {
    ...en,
  },
  kl: {
    ...en,
  },
  klPending: CALLS_NATIVE_KL_PENDING,
});
