import { z } from "zod";
import { groupsRepo } from "../../../data/index.ts";
import { RESULT_LIMIT, type BotTool } from "./types.ts";

const ArgsSchema = z.object({ query: z.string().min(1).max(200) });

const PRIVACY_LABEL: Record<groupsRepo.Privacy, string> = {
  public_group: "offentlig",
  private_group: "privat",
  secret_group: "skjult",
};

export const discoverGroupsTool: BotTool = {
  label: "Find grupper på tværs af platformen",
  schema: {
    name: "discover_groups",
    description:
      "Search the platform's directory of OTHER groups by name or description — discovery only, this cannot read another group's posts or members.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: 'Keyword(s) to search for, e.g. "løb" or "havelaug".',
        },
      },
      required: ["query"],
    },
  },
  async execute(ctx, _groupId, rawArgs) {
    const parsed = ArgsSchema.safeParse(rawArgs);
    if (!parsed.success) return "Ugyldige argumenter til discover_groups.";

    const hits = await groupsRepo.searchGroupsDirectory(ctx, {
      q: parsed.data.query,
      limit: RESULT_LIMIT,
    });
    if (hits.length === 0) return "Ingen grupper matcher søgningen.";

    return hits
      .map(
        (g, i) =>
          `${i + 1}. ${g.name} (${PRIVACY_LABEL[g.privacyLevel]}): ${g.description ?? "(ingen beskrivelse)"}`,
      )
      .join("\n");
  },
};
