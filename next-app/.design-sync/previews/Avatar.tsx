import { Avatar } from "next-app";

export function Sizes() {
  return (
    <div className="flex items-end gap-4">
      <Avatar name="Mette Nielsen" size="sm" />
      <Avatar name="Mette Nielsen" size="md" />
      <Avatar name="Mette Nielsen" size="lg" />
    </div>
  );
}

export function InitialsFallback() {
  return (
    <div className="flex items-center gap-3">
      <Avatar name="Anders Berg" size="md" />
      <Avatar name="Sofie Holm" size="md" />
      <Avatar name="Jonas Krag" size="md" />
      <Avatar name="Ida Lund" size="md" />
      <Avatar name="Peter Vinter" size="md" />
    </div>
  );
}

export function AvatarStack() {
  return (
    <div className="flex -space-x-2">
      {["Mette Nielsen", "Anders Berg", "Sofie Holm", "Jonas Krag"].map((n) => (
        <div key={n} className="rounded-full ring-2 ring-surface">
          <Avatar name={n} size="md" />
        </div>
      ))}
    </div>
  );
}
