import { redirect } from "next/navigation";
import { LoginForm, SetupForm } from "@/components/forms";
import { brand } from "@/config/brand";
import { authMode, isSignedIn, usersExist } from "@/lib/auth";
import { themeSlots } from "@/themes/slots";

export const metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const mode = await authMode();
  if (mode !== "locked" && (await isSignedIn())) redirect("/");
  const { LoginFrame } = await themeSlots();
  return (
    <main>
      <LoginFrame title={`Sign in to ${brand.name}`}>
        {mode === "locked" ? (
          <SetupForm />
        ) : (
          <LoginForm bootstrap={!(await usersExist())} />
        )}
      </LoginFrame>
    </main>
  );
}
