"use client";

import { useRouter } from "next/navigation";
import { CancelButton, useOpenRetain } from "@openretain/react";

const url = process.env.NEXT_PUBLIC_OPENRETAIN_URL!; // https://retain.example.com
const workspace = process.env.NEXT_PUBLIC_OPENRETAIN_WORKSPACE!; // ws_… from the Install page

export function CancelPlan(props: { customer: string; subscription: string; hash: string }) {
  const router = useRouter();
  return (
    <>
      {/* The button: opens the cancel flow in a modal, then reloads the plan when the customer decided. */}
      <CancelButton url={url} workspace={workspace} {...props} className="btn btn-ghost" onClose={(outcome) => outcome !== "close" && router.refresh()}>
        Cancel subscription
      </CancelButton>

      {/* Or a link to the hosted cancel page, which needs no JavaScript. */}
      <CancelButton mode="page" url={url} workspace={workspace} {...props}>
        Cancel on a separate page
      </CancelButton>

      {/* Or the hook, for your own menu item or confirm dialog. */}
      <OwnMenuItem {...props} />
    </>
  );
}

function OwnMenuItem({ customer, subscription, hash }: { customer: string; subscription: string; hash: string }) {
  const { open, opening, outcome } = useOpenRetain({ url, workspace });
  return (
    <div role="menu">
      <button role="menuitem" disabled={opening} onClick={() => open({ customer, subscription, hash, locale: "de" })}>
        Plan kündigen
      </button>
      {outcome === "saved" ? <p>Glad you are staying.</p> : null}
    </div>
  );
}
