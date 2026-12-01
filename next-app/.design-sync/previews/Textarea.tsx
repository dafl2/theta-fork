import { Textarea } from "next-app";

export function WithLabel() {
  return (
    <div className="w-80 space-y-1.5">
      <label htmlFor="preview-textarea" className="text-sm font-medium text-foreground">Beskrivelse</label>
      <Textarea id="preview-textarea" defaultValue="Lokal handling for en grønnere by. Vi mødes hver anden tirsdag og planlægger fælles aktiviteter — alle er velkomne." />
    </div>
  );
}

export function Placeholder() {
  return (
    <div className="w-80">
      <Textarea placeholder="Skriv en kommentar…" />
    </div>
  );
}
