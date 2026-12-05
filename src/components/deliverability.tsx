"use client";

import { useActionState } from "react";
import type { ActionState } from "@/app/actions";
import { unsuppressAction } from "@/app/mail-actions";
import { FormMessage } from "@/components/forms";
import { Button } from "@/components/ui/button";

/** "Email again" for one suppressed address. */
export function UnsuppressButton({ email }: { email: string }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(unsuppressAction, {});
  return (
    <form action={action} className="flex flex-wrap items-center justify-end gap-2">
      <input type="hidden" name="email" value={email} />
      <Button type="submit" variant="quiet" size="sm" disabled={pending} aria-label={`Email ${email} again`}>
        Email again
      </Button>
      <FormMessage state={state} />
    </form>
  );
}
