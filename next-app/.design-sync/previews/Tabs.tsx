import { useState } from "react";
import { Tabs } from "next-app";

export function Default() {
  const [value, setValue] = useState("feed");
  return (
    <Tabs
      value={value}
      onValueChange={setValue}
      items={[
        { value: "feed", label: "Feed" },
        { value: "events", label: "Begivenheder" },
        { value: "members", label: "Medlemmer" },
      ]}
    />
  );
}

export function TwoOptions() {
  const [value, setValue] = useState("all");
  return (
    <Tabs
      value={value}
      onValueChange={setValue}
      items={[
        { value: "all", label: "Alle" },
        { value: "mine", label: "Mine grupper" },
      ]}
    />
  );
}
