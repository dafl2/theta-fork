import { ConfirmDialog } from "next-app";

// Same static-preview trick as Dialog: ConfirmDialog renders a `fixed inset-0`
// overlay, so it's bounded in a sized relative box and the overlay is flipped
// `fixed` -> `absolute` via an arbitrary variant, which has higher precedence.
// Without this the panel centres on the full page and clips out of the capture.
const Boxed = ({ children }: { children: React.ReactNode }) => (
  <div className="relative w-[460px] h-[260px] [&>div]:!absolute">{children}</div>
);

export function Destructive() {
  return (
    <Boxed>
      <ConfirmDialog
        open
        title="Slet opslag?"
        description="Opslaget og alle kommentarer til det fjernes permanent."
        confirmLabel="Slet"
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    </Boxed>
  );
}

export function Primary() {
  return (
    <Boxed>
      <ConfirmDialog
        open
        variant="primary"
        title="Forlad gruppen?"
        description="Du kan altid melde dig ind igen senere."
        confirmLabel="Forlad"
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    </Boxed>
  );
}

// Both buttons disable and the confirm label swaps while the action is running.
export function Pending() {
  return (
    <Boxed>
      <ConfirmDialog
        open
        pending
        title="Slet gruppe?"
        description="Gruppen og alle dens opslag slettes permanent."
        confirmLabel="Slet gruppe"
        pendingLabel="Sletter…"
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    </Boxed>
  );
}
