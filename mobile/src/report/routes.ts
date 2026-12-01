/**
 * THE TWO WAYS TO REPORT A POST OR A COMMENT (OSO-1594): "rules", to the
 * group's admins (`can.flag`), and "illegal", to Theta (`can.reportIllegal`,
 * anybody who reads it and did not write it). Two reports, one each: what the
 * reader filed in this session closes its own route and leaves the other on
 * offer. The server refuses a second on a route all the same. Plain data, no
 * router: the menus and the Anmeld page both read it. One person's, emptied
 * when they sign out.
 */
export type ReportRoute = "rules" | "illegal";
export type ReportRoutes = { rules: boolean; illegal: boolean };

const filed = new Set<string>();

/** Signed out (`forgetEverything`): the next person on this phone filed none of it. */
export function forgetFiledReports() {
  filed.clear();
}

/** Whether the reader filed a report of this post or comment here, by either route. */
export function wasFiled(id: number): boolean {
  return filed.has(`rules:${id}`) || filed.has(`illegal:${id}`);
}

export function markFiled(route: ReportRoute, id: number) {
  filed.add(`${route}:${id}`);
}

/** The routes still open: what the post or comment offers, less what was filed here. */
export function openRoutes(id: number, can: { flag: boolean; reportIllegal?: boolean }): ReportRoutes {
  return {
    rules: can.flag && !filed.has(`rules:${id}`),
    // `=== true`: a server from before the field (a rolling deploy).
    illegal: can.reportIllegal === true && !filed.has(`illegal:${id}`),
  };
}

/** Whether Anmeld is offered at all. */
export function reportable(id: number, can: { flag: boolean; reportIllegal?: boolean }): boolean {
  const open = openRoutes(id, can);
  return open.rules || open.illegal;
}
