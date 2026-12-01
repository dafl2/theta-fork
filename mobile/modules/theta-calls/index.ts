import { requireOptionalNativeModule } from "expo";

/**
 * Calls (OSO-1657): CallKit, PushKit and LiveKit on iOS, the same surface on
 * Android later (OSO-1658). The native side keeps its own copy of the session
 * (R1) so a VoIP push can answer on a locked phone.
 *
 * Null where there is no native side: the web, Expo Go and a binary from
 * before the module. Ask `callsAvailable()` (src/experiments/calls/available.ts),
 * never this module directly.
 */
export type CallMedia = "audio" | "video";
export type CallsSession = { token: string; apiBase: string; locale: "da" | "en" | "kl"; haptics: boolean };
/** `answeredOutside`: answered on the lock screen or in CallKit's banner; its thread opens under the call. */
export type CallStateEvent = {
  callId: number;
  conversationId: number;
  state: "ringing" | "active" | "ended";
  answeredOutside?: boolean;
};
export type VoipTokenEvent = { token: string; env: "sandbox" | "production" };

type ThetaCallsModule = {
  setSession(session: CallsSession | null): void;
  // startCall and joinCall: native from Task 5 on; nothing calls them before.
  startCall(opts: { conversationId: number; media: CallMedia; isGroup: boolean }): Promise<void>; // group → lobby
  joinCall(opts: { callId: number; conversationId: number }): Promise<void>; // also "Tilbage": un-minimises own call
  callCapabilities(): string[]; // ["calls"]
  currentCall(): CallStateEvent | null; // what is live now (JS reloads, OTA)
  currentVoipToken(): VoipTokenEvent | null; // a token that came before any listener
  addListener(e: "callState", f: (e: CallStateEvent) => void): { remove(): void };
  addListener(e: "voipToken", f: (e: VoipTokenEvent) => void): { remove(): void };
  addListener(e: "openConversation", f: (e: { conversationId: number }) => void): { remove(): void };
};

export default requireOptionalNativeModule<ThetaCallsModule>("ThetaCalls");
