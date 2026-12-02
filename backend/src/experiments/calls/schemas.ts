import { z } from "zod";
import { entityId, timestamp } from "../../schemas/common.ts";
import { CALL_AUTO_MUTE_AT } from "./constants.ts";

/** The wire shapes of the call routes (OSO-1655, experiment `calls`). */

const CallMedia = z.enum(["audio", "video"]);
const CallParticipantState = z.enum(["invited", "ringing", "declined", "busy", "joined", "left", "missed"]);

export const CallParticipantSchema = z
  .object({
    userId: entityId("user"),
    /**
     * Where this person is. Somebody else's `invited` reads `ringing`: a
     * callee who blocked the caller or muted the conversation is never rung
     * and stays `invited`, and the caller must not be able to tell (spec §3.1
     * "Blocks stay silent").
     */
    state: CallParticipantState,
  })
  .meta({ id: "CallParticipant" });

export const CallSchema = z
  .object({
    id: entityId("call"),
    conversationId: entityId("conversation"),
    kind: z.enum(["direct", "group"]),
    media: CallMedia,
    /** A group of more than 8 accepted members is told, not rung. */
    ringMode: z.enum(["ring", "notify"]),
    state: z.enum(["ringing", "active", "ended"]),
    endReason: z
      .enum(["completed", "missed", "declined", "busy", "cancelled", "failed", "unanswered"])
      .nullable(),
    createdBy: entityId("user").nullable(),
    createdAt: timestamp(),
    answeredAt: timestamp().nullable(),
    endedAt: timestamp().nullable(),
    /** When the ring stops: a device that learns of the call later does not ring. */
    expiresAt: timestamp(),
    participants: z.array(CallParticipantSchema),
    you: z
      .object({
        /** The viewer's own seat, as it is. */
        state: CallParticipantState,
        /** This device (`?deviceId=`) is the one that answered. */
        answeredHere: z.boolean(),
      })
      .meta({ id: "CallViewer" }),
    /** The mic starts muted when the call already has this many people in it. */
    autoMuteAt: z.literal(CALL_AUTO_MUTE_AT),
  })
  .meta({ id: "Call" });

/** Where to join the call's LiveKit room, and the token that lets this person in. */
export const CallConnectionSchema = z
  .object({ url: z.string(), token: z.string() })
  .meta({ id: "CallConnection" });

/** `connection` is `null` when the call is already over: there is no room to join. */
export const CallJoinSchema = z
  .object({ call: CallSchema, connection: CallConnectionSchema.nullable() })
  .meta({ id: "CallJoin" });

export const CreateCallBodySchema = z
  .strictObject({
    media: CallMedia,
    /** `false` on a group DM: notify instead of ringing, whatever its size. Ignored on a 1:1 call. */
    ring: z.boolean().optional(),
  })
  .meta({ id: "CreateCallBody" });

/** The device's own opaque id: which of the person's devices answered. */
const deviceId = z.string().trim().min(1).max(255);

export const CallDeviceBodySchema = z.strictObject({ deviceId }).meta({ id: "CallDeviceBody" });

export const CallQuerySchema = z.strictObject({
  /** The token from a previous read. A stale or unknown one simply misses. */
  ifChanged: z.string().optional(),
  /** This device's id, for `you.answeredHere`. */
  deviceId: deviceId.optional(),
});

const ms = () => z.number().min(0).max(60_000).nullable();
const pct = () => z.number().min(0).max(100).nullable();

/** What a client reports when it leaves a call (spec §10). */
export const CallStatsSchema = z
  .strictObject({
    rttMsP50: ms(),
    rttMsP95: ms(),
    jitterMsP95: ms(),
    lossInPct: pct(),
    lossOutPct: pct(),
    candidate: z.enum(["udp", "tcp", "relay-tls"]).nullable(),
    platform: z.enum(["ios", "android", "web"]),
    appVersion: z.string().max(64).nullable(),
  })
  .meta({ id: "CallStats" });
