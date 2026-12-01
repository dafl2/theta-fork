import { z } from "zod";
import { discoveryRepo } from "../../../data/index.ts";
import { excerptFromHtml } from "../../content/excerpt.ts";
import { toPrefixTsQuery } from "../../discovery/tsquery.ts";
import { RESULT_LIMIT, type BotTool } from "./types.ts";

const ArgsSchema = z.object({ query: z.string().min(1).max(200) });

export const searchGroupTool: BotTool = {
  label: "Søg i gruppens opslag",
  schema: {
    name: "search_group_feed",
    description:
      "Search this group's own feed (top-level posts, not replies) for a keyword or short phrase. Use this to check whether a topic has already been discussed before answering from memory.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: 'Keyword(s) to search for, e.g. "loppemarked".',
        },
      },
      required: ["query"],
    },
  },
  async execute(ctx, groupId, rawArgs) {
    const parsed = ArgsSchema.safeParse(rawArgs);
    if (!parsed.success) return "Ugyldige argumenter til search_group_feed.";

    const tsQuery = toPrefixTsQuery(parsed.data.query);
    if (!tsQuery) return "Søgeordet indeholdt ingen søgbare ord.";

    const hits = await discoveryRepo.searchGroupPosts(ctx, {
      groupId,
      tsQuery,
      limit: RESULT_LIMIT,
    });
    if (hits.length === 0) return "Ingen opslag matcher søgningen.";

    return hits
      .map((hit, i) => {
        const excerpt = excerptFromHtml(hit.bodyHtml) ?? "(intet indhold)";
        const title = hit.title ? `${hit.title}: ` : "";
        return `${i + 1}. ${title}${excerpt} (${hit.createdAt})`;
      })
      .join("\n");
  },
};
