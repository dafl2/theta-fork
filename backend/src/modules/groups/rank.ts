import { areaCentre, areasAt, areaTier, type Point } from "../places/areas.ts";

/**
 * "ANBEFALET" — THE DISCOVERY RANKING OF /grupper (OSO-1430).
 *
 * Spec: theta-internal/plans/superpowers/specs/2026-11-05-group-ranking.md. Every number the
 * ranking uses is here, once, and `GET /meta` publishes this object as
 * `policy.groupRank` so the explainer page ("Sådan virker Anbefalet") renders
 * the values the server is actually using. Change a weight here and the page
 * follows; there is no second copy to forget.
 *
 * TWO HALVES. The GLOBAL score is stored per group and recomputed hourly
 * (`group_ranks`, the `theta.group-rank` job); the PERSONAL terms are added
 * per request in `listGroupsPage`.
 */
export const GROUP_RANK = {
  /**
   * Size on a log curve: 1-2 members sit low on their own, and a 2,000-member
   * group does not crush a lively 40-member one. Smooth, so there is no cliff
   * at some "too small" member count.
   */
  sizeWeight: 1,
  /**
   * Traction is PEOPLE, not posts: distinct posters/commenters in the window,
   * so one person posting a lot does not climb.
   */
  activePeopleWeight: 1.5,
  /** New active memberships in the window. No separate boost for new groups: they earn it here. */
  joinsWeight: 1,
  /** The window both traction terms count over. */
  windowDays: 30,
  /** Nobody posted for this long (or ever): the global score is multiplied by `dormantMultiplier`. */
  dormantDays: 90,
  dormantMultiplier: 0.5,
  /** A subgroup, unless the viewer is an active member of its parent. */
  subgroupMultiplier: 0.5,
  /** Nearness: the SMALLEST area the group and the viewer's profile area share. */
  nearPostnummer: 2,
  nearKommune: 1.5,
  nearRegion: 0.5,
  /**
   * People you know, public groups only: a private group rising for somebody
   * who knows one of its members would hint at that membership.
   */
  peopleYouKnowWeight: 1.5,
  /**
   * "Knowing" somebody is sharing a group with FEWER than this many active
   * members. Sharing a 1,200-member umbrella group is not knowing someone.
   */
  knownGroupMaxMembers: 50,
} as const;

export type GroupRankWeights = typeof GROUP_RANK;

/** The formula in words and symbols, for the explainer's "Se formlen". Pinned by a test. */
export const GROUP_RANK_FORMULA =
  "global = sizeWeight × log2(1 + members) + activePeopleWeight × log2(1 + activePeople) " +
  "+ joinsWeight × log2(1 + joins), counted over the last windowDays days " +
  "(activePeople: distinct people who posted or commented; joins: new active memberships), " +
  "× dormantMultiplier when nobody has posted in dormantDays days; recomputed hourly. " +
  "Hidden and deleted posts, comments in a thread whose first post is hidden or deleted, " +
  "and a parent group's broadcast into its subgroups do not count as activity. " +
  "score = global × subgroupMultiplier for a subgroup unless you are a member of its parent, " +
  "+ nearPostnummer / nearKommune / nearRegion for the smallest area the group shares with your profile area, " +
  "+ peopleYouKnowWeight × log2(1 + knownMembers) for a public group, where knownMembers are its members " +
  "who share a group of fewer than knownGroupMaxMembers members with you. " +
  "Order: your own groups come after all others; within each part, with a search, " +
  "a name that starts with the term comes first, then a name with a word that starts with it " +
  "or that contains it, then a match in the description or place only; the score orders within each.";

/**
 * An area token and the larger areas around it, smallest first: what a token
 * "is in". `kommune:0751` → itself, its region, `land:dk`. The same rule
 * `GET /groups/near` applies to the viewer's profile area without coordinates:
 * the areas containing the token's centre, at least as large as the token.
 * Unknown tokens (and `land:dk`, which has no shape) are just themselves.
 */
export function areasAround(token: string): readonly string[] {
  const cached = AROUND.get(token);
  if (cached) return cached;
  const centre = areaCentre(token);
  if (!centre) return [token];
  const tier = areaTier(token);
  const around = [token, ...areasAt(centre).filter((t) => areaTier(t) >= tier && t !== token)];
  // Only tokens with a shape, so bounded by the area vocabulary (~1,200): the
  // hourly job asks once per group.
  AROUND.set(token, around);
  return around;
}
const AROUND = new Map<string, readonly string[]>();

/**
 * The areas a group is in, for the nearness term: its own area and the larger
 * ones around it, plus — for a pinned group — every area its point lies in.
 *
 * The larger areas around an area-only group are not in the spec's sentence
 * ("its base_location token plus, for a pinned group, every area its point lies
 * in"), but without them a group placed on `postnummer:8000` shares nothing
 * with a viewer whose profile says `kommune:0751`, the kommune it lies in.
 */
export function groupAreas(baseLocation: string | null, point: Point | null): string[] {
  const out = new Set<string>();
  if (baseLocation) for (const t of areasAround(baseLocation)) out.add(t);
  if (point) for (const t of areasAt(point)) out.add(t);
  return [...out];
}

/** The viewer's areas for the nearness term, by tier; empty without a profile area. */
export interface ViewerAreas {
  postnummer: string[];
  kommune: string[];
  region: string[];
}

export function viewerAreasOf(profileArea: string | null): ViewerAreas {
  const tokens = profileArea ? areasAround(profileArea) : [];
  return {
    postnummer: tokens.filter((t) => areaTier(t) === 0),
    kommune: tokens.filter((t) => areaTier(t) === 1),
    region: tokens.filter((t) => areaTier(t) === 2),
  };
}
