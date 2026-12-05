"use server";

import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { requireAdmin } from "@/lib/auth";
import { unsuppress } from "@/lib/suppressions";
import type { ActionState } from "./actions";

/** Takes an address off the suppression list (it was fixed, or the complaint was a mistake). Written to the audit log. */
export async function unsuppressAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const v = await requireAdmin();
    const email = String(form.get("email") ?? "").trim().toLowerCase();
    if (!email) return { error: "No address given." };
    const n = await unsuppress(email);
    await audit(v, "email.unsuppressed", email);
    revalidatePath("/emails");
    return n ? { ok: true, message: `${email} gets emails again.` } : { error: "That address is not on the list." };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Something went wrong." };
  }
}
