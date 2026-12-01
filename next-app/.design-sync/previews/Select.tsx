import { Select } from "next-app";

export function WithLabel() {
  return (
    <div className="w-72 space-y-1.5">
      <label htmlFor="preview-select" className="text-sm font-medium text-foreground">Synlighed</label>
      <Select id="preview-select" defaultValue="public">
        <option value="public">Offentlig</option>
        <option value="private">Privat</option>
        <option value="secret">Hemmelig</option>
      </Select>
    </div>
  );
}

export function Disabled() {
  return (
    <div className="w-72">
      <Select disabled defaultValue="public">
        <option value="public">Offentlig</option>
      </Select>
    </div>
  );
}
