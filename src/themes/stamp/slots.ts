import type { Slots } from "@/themes/slot-types";
import { StampKpiGrid } from "./kpi-grid";
import { StampOverviewHero } from "./overview-hero";
import { StampWhyReceipt } from "./why-receipt";
import { StampDigestSlip } from "./digest-slip";
import { StampFlowAccent, StampKeptMark, StampLoginFrame, StampMark } from "./small";

/** Stamp implements every slot; it is the fallback for themes that do not. */
export const stampSlots: Slots = {
  Mark: StampMark,
  OverviewHero: StampOverviewHero,
  WhyReceipt: StampWhyReceipt,
  DigestSlip: StampDigestSlip,
  KpiGrid: StampKpiGrid,
  LoginFrame: StampLoginFrame,
  FlowAccent: StampFlowAccent,
  KeptMark: StampKeptMark,
};
