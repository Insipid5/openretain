// Server component: signs a link token with the embed secret, which never reaches the browser.
import { signLinkToken } from "@openretain/react/server";
import { CancelPlan } from "./cancel-plan";

async function currentCustomer() {
  // Your own session lookup; the Stripe ids are what OpenRetain needs.
  return { stripeCustomerId: "cus_QxY12abc", stripeSubscriptionId: "sub_1Pq9xyz" };
}

export default async function AccountPage() {
  const me = await currentCustomer();
  // Scoped to this customer and subscription, valid for an hour and one cancel session.
  const hash = signLinkToken(process.env.OPENRETAIN_SECRET!, me.stripeCustomerId, { subscription: me.stripeSubscriptionId });
  return (
    <main>
      <h1>Your plan</h1>
      <CancelPlan customer={me.stripeCustomerId} subscription={me.stripeSubscriptionId} hash={hash} />
    </main>
  );
}
