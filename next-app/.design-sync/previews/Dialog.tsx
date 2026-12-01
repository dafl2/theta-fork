import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogFooter,
  Button,
} from "next-app";

// In real use, Dialog is a full-screen fixed overlay. For a static preview we
// bound it to a sized relative box and switch its overlay from `fixed` to
// `absolute` (arbitrary variant, higher precedence) so the whole panel —
// header included — renders inside the card instead of centering off-screen.
export function Confirm() {
  return (
    <div className="relative w-[460px] h-[300px] [&>div]:!absolute">
      <Dialog open onClose={() => {}}>
        <DialogHeader>
          <DialogTitle>Slet gruppe?</DialogTitle>
          <DialogDescription>
            Denne handling kan ikke fortrydes. Gruppen og alle dens opslag
            slettes permanent.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="text-sm text-muted-foreground">
          Du er ved at slette{" "}
          <span className="font-medium text-foreground">Klimagruppen</span> med
          342 medlemmer.
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost">Annullér</Button>
          <Button variant="destructive">Slet gruppe</Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}
