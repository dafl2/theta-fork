import { defineMessages, klCase } from "../core";

/** `AffiliationChip`: the admin-of-group chip beside an author's name. */
export default defineMessages({
  da: {
    adminOfParent: (group: string) => `Administrator i overgruppen ${group}`,
    adminOf: (group: string) => `Administrator i ${group}`,
  },
  en: {
    adminOfParent: (group) => `Admin in the parent group ${group}`,
    adminOf: (group) => `Admin in ${group}`,
  },
  kl: {
    adminOfParent: (group) => `Eqimattat pingaarnerit ${klCase(group, "-mi", "-imi")} aqutsisuat`,
    adminOf: (group) => `${klCase(group, "-mi", "-imi")} aqutsisoq`,
  },
});
