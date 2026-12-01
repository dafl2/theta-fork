import { Checkbox } from "next-app";

export function Checked() {
  return <Checkbox label="Billeder" defaultChecked />;
}

export function WithDescription() {
  return (
    <div className="w-80">
      <Checkbox
        label="Originale videoer i fuld kvalitet"
        description="Kan fylde flere GB og tage lang tid at hente."
      />
    </div>
  );
}

export function Disabled() {
  return <Checkbox label="Kan ikke vælges" disabled />;
}
