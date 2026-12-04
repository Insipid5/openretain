import { redirect } from "next/navigation";
import { VerifyForm } from "@/components/forms";
import { pendingSecondFactorUser } from "@/lib/auth";

export const metadata = { title: "Two-factor sign-in" };
export const dynamic = "force-dynamic";

export default async function VerifyPage() {
  if (!(await pendingSecondFactorUser())) redirect("/login");
  return (
    <main style={{ maxWidth: 400, margin: "12vh auto" }}>
      <h1>Two-factor sign-in</h1>
      <VerifyForm />
    </main>
  );
}
