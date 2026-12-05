// Server component: signs the customer id with the embed secret, which never reaches the browser.
import { signCustomer } from "@openretain/react/server";
import { CancelPlan } from "./cancel-plan";

async function currentCustomer() {
  // Your own session lookup; the Stripe ids are what OpenRetain needs.
  return { stripeCustomerId: "cus_QxY12abc", stripeSubscriptionId: "sub_1Pq9xyz" };
}

export default async function AccountPage() {
  const me = await currentCustomer();
  const hash = signCustomer(process.env.OPENRETAIN_SECRET!, me.stripeCustomerId);
  return (
    <main>
      <h1>Your plan</h1>
      <CancelPlan customer={me.stripeCustomerId} subscription={me.stripeSubscriptionId} hash={hash} />
    </main>
  );
}
