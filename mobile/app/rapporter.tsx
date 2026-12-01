import { useLocalSearchParams } from "expo-router";

import { ReportScreen } from "../src/report/ReportScreen";
import { subjectOf, type ReportParams } from "../src/report/openReport";

/** Anmeld, a modal over everything (app/_layout.tsx); opened by `openReport`. */
export default function Rapporter() {
  return <ReportScreen subject={subjectOf(useLocalSearchParams<ReportParams>())} />;
}
