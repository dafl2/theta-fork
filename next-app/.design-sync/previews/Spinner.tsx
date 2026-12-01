import { Spinner, Button } from "next-app";

export function Sizes() {
  return (
    <div className="flex items-center gap-6 text-foreground">
      <Spinner className="h-4 w-4" />
      <Spinner className="h-6 w-6" />
      <Spinner className="h-8 w-8" />
    </div>
  );
}

export function Colors() {
  return (
    <div className="flex items-center gap-6">
      <Spinner className="h-6 w-6 text-primary" />
      <Spinner className="h-6 w-6 text-muted-foreground" />
      <Spinner className="h-6 w-6 text-destructive" />
    </div>
  );
}

export function InButton() {
  return (
    <Button>
      <Spinner className="h-4 w-4" />
      Indlæser…
    </Button>
  );
}
