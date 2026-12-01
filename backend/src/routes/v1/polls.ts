import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { DataContext } from "../../data/context.ts";
import { groupsRepo, reactionsRepo } from "../../data/index.ts";
import type { PollRow } from "../../data/reactions.ts";
import { AUTHENTICATED, defineRoute } from "../../http/define-route.ts";
import { ok } from "../../http/envelope.ts";
import { Problem } from "../../http/problems.ts";
import { viewerForGroup } from "../../modules/content/assemble.ts";
import { serializePoll } from "../../modules/content/serialize.ts";
import { MAX_OPTIONS } from "../../modules/reactions/polls.ts";
import { PollSchema, PollVoteBodySchema } from "../../schemas/posts.ts";
import { requireMembership, requireReactablePost } from "./posts.ts";
import { pollIsClosed } from "../../modules/reactions/polls.ts";
import { t } from "../../lib/i18n.ts";
import postMessages from "../../messages/posts.ts";

/**
 * VOTING — spec §2.6 #56/#57, off `/polls/vote` entirely (QR2)
 *
 * `PUT /posts/{id}/polls/{pollId}/vote` and `DELETE …`. Three things change
 * from the legacy pair, and each is a decision rather than a tidy-up.
 *
 * 1. THE POLL IS ADDRESSED BY ID, NOT BY `(post_id, poll_name)`.
 *    `PUT /polls/vote {post_id, poll_name, options[]}` identified a poll by
 *    its QUESTION, so editing the question moved the poll's address — and
 *    `poll_name` is user text in a request body, which is a lookup key nothing
 *    can index safely. The id is in the path, and `findPollById` still scopes
 *    on the post id so the URL's two segments have to agree: a bare id lookup
 *    would let a caller vote in a poll hanging off a DIFFERENT post than the
 *    one whose visibility was just checked.
 *
 * 2. VOTING REQUIRES MEMBERSHIP. The legacy handler asked only for a session
 *    and a visible post, so any signed-in stranger could vote in any PUBLIC
 *    group's poll. §2.6 gives voting the `member` rule and ruling 4 makes the
 *    same call for comments and reactions: reading a public group's feed is
 *    not the same permission as taking part in it. It is enforced by the SAME
 *    two functions `PUT /posts/{id}/reaction` calls — imported from
 *    ./posts.ts, not copied — so `can.vote` on the wire and the route's own
 *    refusal cannot drift (D11).
 *
 * 3. BOTH VERBS ANSWER WITH THE FULL `Poll`, not with `{poll, vote}` and not
 *    with a 204. §2.6 writes `→ Poll` for both, and the reasoning is the one
 *    `PUT /posts/{id}/reaction` already carries: the response is
 *    AUTHORITATIVE, so the client splices the new tallies in rather than
 *    recomputing them or refetching the whole card. The poll it splices is
 *    built by the SAME serializer the feed card uses, from the same repository
 *    shape (`reactionsRepo.pollDetail`), so a tally cannot jump on the next
 *    poll of the feed.
 *
 * NO `Idempotency-Key`, AND THAT IS D10b RATHER THAN AN OMISSION. A PUT that
 * REPLACES the whole ballot is idempotent by construction — a phone retrying a
 * request it never saw the answer to sends the same selection and gets the
 * same state — and D13's required-key list names creating POSTs, which this is
 * not.
 *
 * THE VALIDATIONS ARE THE PLUGIN'S, WITH THE DANISH VERBATIM, because they
 * reach the user. All of them are `validationFailed` (422): the closed problem
 * vocabulary has no poll-specific code, and inventing one for four messages
 * that already say what is wrong would widen a closed set for nothing.
 */

const VoteParams = z.object({
  id: z.coerce.number().int().positive(),
  pollId: z.coerce.number().int().positive(),
});

export async function pollRoutes(app: FastifyInstance): Promise<void> {
  defineRoute(app, {
    method: "PUT",
    url: "/posts/:id/polls/:pollId/vote",
    visibility: AUTHENTICATED,
    summary: "Afgiv eller skift din stemme.",
    description:
      "The ballot REPLACES whatever was there — `PollDisplay` sends the whole " +
      "selection every time, including through \"Skift svar\", so an additive " +
      "write would double-count. Idempotent by construction, so no " +
      "`Idempotency-Key` (D10b). The response is the complete, authoritative " +
      "poll: splice it, do not recompute it.",
    schema: { params: VoteParams, body: PollVoteBodySchema },
    response: { data: PollSchema },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");
      const { id: postId, pollId } = request.params;

      return ok(
        await request.data(async (ctx) => {
          const post = await requireReactablePost(ctx, postId);
          await requireMembership(ctx, post, t(postMessages).memberToVote);
          const poll = await requirePoll(ctx, postId, pollId);

          /**
           * DEDUPED FIRST. A client that sends the same digest twice means one
           * vote for it; counting it as two would fail the `max` check for a
           * selection the user did make. `Set` before the count, exactly as
           * the legacy handler did.
           */
          const digests = [...new Set(request.body.optionDigests)];
          const matched = await reactionsRepo.pollOptionIdsForDigests(
            ctx,
            poll.id,
            digests,
          );
          if (matched.length !== digests.length) {
            throw new Problem("validationFailed", {
              message: t(postMessages).unknownOption,
            });
          }

          if (poll.type !== "multiple" && digests.length !== 1) {
            throw new Problem("validationFailed", {
              message: t(postMessages).chooseOneOption,
            });
          }
          if (poll.type === "multiple") {
            const min = poll.min ?? 1;
            const max = poll.max ?? MAX_OPTIONS;
            if (digests.length < min) {
              throw new Problem("validationFailed", {
                message: t(postMessages).chooseAtLeast(min),
              });
            }
            if (digests.length > max) {
              throw new Problem("validationFailed", {
                message: t(postMessages).chooseAtMost(max),
              });
            }
          }

          await reactionsRepo.replacePollVotes(ctx, {
            pollId: poll.id,
            userId: user.id,
            optionIds: matched.map((m) => m.id),
          });

          return readPoll(ctx, post.groupId, poll, user.id);
        }),
      );
    },
  });

  defineRoute(app, {
    method: "DELETE",
    url: "/posts/:id/polls/:pollId/vote",
    unverified: "allowed",
    visibility: AUTHENTICATED,
    summary: "Fjern din stemme.",
    description:
      "200 with the updated poll, not 204: the client needs the new tallies " +
      "to splice, exactly as `DELETE /posts/{id}/reaction` answers with the " +
      "authoritative summary. Retracting a vote that is not there is also a " +
      "200 — same reasoning as QR8, a no-op is not an error.",
    schema: { params: VoteParams },
    response: { data: PollSchema },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");
      const { id: postId, pollId } = request.params;

      return ok(
        await request.data(async (ctx) => {
          const post = await requireReactablePost(ctx, postId);
          await requireMembership(ctx, post, t(postMessages).memberToVote, false);
          /**
           * A CLOSED POLL REFUSES A RETRACTION TOO, and that is the legacy
           * behaviour kept rather than an oversight: once a poll is closed its
           * tallies are the result, and letting somebody withdraw from a
           * finished vote would silently change a published number.
           */
          const poll = await requirePoll(ctx, postId, pollId);

          await reactionsRepo.replacePollVotes(ctx, {
            pollId: poll.id,
            userId: user.id,
            optionIds: [],
          });

          return readPoll(ctx, post.groupId, poll, user.id);
        }),
      );
    },
  });
}

/**
 * The poll, or the 404 a missing one gets (QR1/QR2).
 *
 * `findPollById` carries `visiblePost`, so a poll on a post the viewer cannot
 * read is ABSENT rather than forbidden — and "wrong kind of thing at this
 * address" must not be distinguishable from "no such thing at this address".
 * The closed check is 422 and not 404 because the caller can see the poll: it
 * is on the card in front of them, and telling them it does not exist would be
 * a lie they can disprove by scrolling.
 */
async function requirePoll(
  ctx: DataContext,
  postId: number,
  pollId: number,
): Promise<PollRow> {
  const poll = await reactionsRepo.findPollById(ctx, postId, pollId);
  if (!poll) throw new Problem("notFound");
  // `pollIsClosed`, not `status !== "open"` — the SAME derivation
  // `pollCapabilities.vote` promises the client (OSO-462). A poll whose
  // `close_at` passed used to keep accepting ballots forever, because nothing
  // ever writes `status = 'closed'`.
  if (pollIsClosed(poll)) {
    throw new Problem("validationFailed", { message: t(postMessages).pollClosed });
  }
  return poll;
}

/**
 * Read the poll back through the SAME assembly a feed card uses.
 *
 * `pollDetail` builds `contentRepo.PollRow` and `serializePoll` turns it into
 * the wire shape — the identical pair `assembleCards` runs. Building the
 * response from what was just written would be a second serializer, and the
 * symptom of two is a tally that changes when the feed next polls.
 */
async function readPoll(
  ctx: DataContext,
  groupId: number,
  poll: PollRow,
  viewerId: number,
) {
  const access = await groupsRepo.loadGroupAccess(ctx, groupId);
  if (!access) throw new Problem("notFound");
  const viewer = viewerForGroup(access, viewerId);
  return serializePoll(
    await reactionsRepo.pollDetail(ctx, poll, viewer.isActiveMember),
    viewer,
    /**
     * `false`, and it is a fact rather than a default: every verb that reaches
     * this function has already gone through
     * `routes/v1/posts.ts#requireReactablePost`, which answers 404 for a post
     * whose `hidden_at` is set — for every principal, including its author.
     * A held post has no ballot at this address to serialize.
     */
    { postIsHidden: false },
  );
}
