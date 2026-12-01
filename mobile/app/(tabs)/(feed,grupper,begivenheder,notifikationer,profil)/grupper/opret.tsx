import { CreateGroupScreen } from "../../../../src/groups/CreateGroupScreen";

/**
 * The web's `/grupper/opret` (OSO-1034). A static route beside `[slug]`, which
 * it wins over; a sub-group's form (`?parent_group_id=`) stays web (src/shell/routes.ts).
 */
export default function Screen() {
  return <CreateGroupScreen />;
}
