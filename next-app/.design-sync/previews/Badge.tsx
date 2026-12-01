import { Badge } from "next-app";

export function Soft() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge tone="neutral">Udkast</Badge>
      <Badge tone="primary">Ny</Badge>
      <Badge tone="success">Offentlig</Badge>
      <Badge tone="warning">Afventer</Badge>
      <Badge tone="destructive">Lukket</Badge>
    </div>
  );
}

export function Solid() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge tone="neutral" variant="solid">
        12
      </Badge>
      <Badge tone="primary" variant="solid">
        Fremhævet
      </Badge>
      <Badge tone="success" variant="solid">
        Aktiv
      </Badge>
      <Badge tone="warning" variant="solid">
        3 nye
      </Badge>
      <Badge tone="destructive" variant="solid">
        Slettet
      </Badge>
    </div>
  );
}
