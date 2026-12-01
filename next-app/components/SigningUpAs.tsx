"use client";

import { Avatar } from "@/components/ui/Avatar";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { useLogout } from "@/lib/hooks/useLogout";
import { useT } from "@/lib/i18n/client";
import common from "@/lib/i18n/messages/common";

/**
 * "<label> (face) Navn (Log ud)" over a button on a page anybody can open:
 * whose action this is. An event's sign-up page ("Du er ved at tilmelde dig
 * som", OSO-785) and the launch page ("Opretter som", OSO-1500). Signing out
 * keeps the page, so the signed-out form takes the button's place.
 */
export function SigningUpAs({ label }: { label: string }) {
  const tco = useT(common);
  const { data: me } = useCurrentUser();
  const logout = useLogout(null);
  if (!me) return null;
  const name = me.name || me.username;
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
      <span>{label}</span>
      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
        <Avatar url={me.avatar_template.replace("{size}", "48")} name={name} alt="" size="xs" />
        {name}
      </span>
      <button type="button" onClick={() => void logout()} className="text-primary hover:underline">
        ({tco.signOut})
      </button>
    </p>
  );
}
