import "server-only";
import type { ThemeId } from "./registry";
import { currentTheme } from "./server";
import type { Slots } from "./slot-types";
import { harborSlots } from "./harbor/slots";
import { pulseSlots } from "./pulse/slots";
import { stampSlots } from "./stamp/slots";

/**
 * Signature components per theme. To give a theme its own version of a slot, add it to the theme's
 * slots file. Anything left out uses Stamp's.
 */
const REGISTRY: Record<ThemeId, Partial<Slots>> = {
  stamp: stampSlots,
  harbor: harborSlots,
  pulse: pulseSlots,
};

/** Where Overview puts the hero: a sticky column beside the chart ("side") or a band above it ("top"). */
export const HERO_PLACEMENT: Record<ThemeId, "side" | "top"> = { stamp: "side", harbor: "side", pulse: "top" };

export function slotsFor(theme: ThemeId): Slots {
  return { ...stampSlots, ...REGISTRY[theme] };
}

/** The signature components for this request's theme. */
export async function themeSlots(): Promise<Slots> {
  return slotsFor((await currentTheme()).theme);
}
