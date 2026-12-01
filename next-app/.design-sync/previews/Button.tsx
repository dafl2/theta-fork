import { Button, Spinner } from "next-app";

export function Variants() {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="primary">Gem ændringer</Button>
      <Button variant="secondary">Annullér</Button>
      <Button variant="outline">Se mere</Button>
      <Button variant="ghost">Spring over</Button>
      <Button variant="destructive">Slet gruppe</Button>
    </div>
  );
}

export function Sizes() {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button size="sm">Lille</Button>
      <Button size="md">Mellem</Button>
      <Button size="lg">Stor</Button>
    </div>
  );
}

export function States() {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button disabled>Deaktiveret</Button>
      <Button variant="secondary" disabled>
        Deaktiveret
      </Button>
      <Button>
        <Spinner className="h-4 w-4" />
        Gemmer…
      </Button>
    </div>
  );
}
