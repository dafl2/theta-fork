import { Tooltip, Button } from "next-app";

// The bubble is hover/focus-only by design. The wrapper's arbitrary variant
// forces every [role=tooltip] visible so the card shows the bubble statically
// (higher specificity than the component's own opacity-0). Real usage just
// reveals it on hover — see States for the plain trigger.
export function Revealed() {
  return (
    <div className="[&_[role=tooltip]]:opacity-100 flex items-center justify-center gap-10 py-10">
      <Tooltip label="Tilmeld gruppen" side="top">
        <Button size="sm">Tilmeld</Button>
      </Tooltip>
      <Tooltip label="Del via link" side="bottom">
        <Button size="sm" variant="secondary">
          Del
        </Button>
      </Tooltip>
    </div>
  );
}

export function Triggers() {
  return (
    <div className="flex items-center gap-6 py-6">
      <Tooltip label="Redigér">
        <Button size="sm" variant="outline">
          Redigér
        </Button>
      </Tooltip>
      <Tooltip label="Flere valg">
        <Button size="sm" variant="ghost">
          ⋯
        </Button>
      </Tooltip>
    </div>
  );
}
