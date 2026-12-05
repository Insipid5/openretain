import { redirect } from "next/navigation";
import { VerifyForm } from "@/components/forms";
import { pendingSecondFactorUser } from "@/lib/auth";
import { themeSlots } from "@/themes/slots";

export const metadata = { title: "Two-factor sign-in" };
export const dynamic = "force-dynamic";

export default async function VerifyPage() {
  if (!(await pendingSecondFactorUser())) redirect("/login");
  const { LoginFrame } = await themeSlots();
  return (
    <main>
      <LoginFrame title="Two-factor sign-in" form="verify">
        <VerifyForm />
      </LoginFrame>
    </main>
  );
}
