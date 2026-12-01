import { Input } from "next-app";

export function WithLabel() {
  return (
    <div className="w-72 space-y-1.5">
      <label htmlFor="preview-input" className="text-sm font-medium text-foreground">Gruppenavn</label>
      <Input id="preview-input" placeholder="fx Klimagruppen" defaultValue="Klimagruppen" />
    </div>
  );
}

export function Placeholder() {
  return (
    <div className="w-72">
      <Input placeholder="Søg efter grupper…" />
    </div>
  );
}

export function Disabled() {
  return (
    <div className="w-72">
      <Input disabled defaultValue="Kan ikke redigeres" />
    </div>
  );
}
