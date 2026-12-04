import type { Slots } from "@/themes/slot-types";
import { StampKpiGrid } from "./kpi-grid";
import { StampOverviewHero } from "./overview-hero";
import { StampFlowAccent, StampKeptMark, StampLoginFrame, StampMark } from "./small";

/** Stamp implements every slot; it is the fallback for themes that do not. */
export const stampSlots: Slots = {
  Mark: StampMark,
  OverviewHero: StampOverviewHero,
  KpiGrid: StampKpiGrid,
  LoginFrame: StampLoginFrame,
  FlowAccent: StampFlowAccent,
  KeptMark: StampKeptMark,
};
