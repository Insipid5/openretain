import { redirect } from "next/navigation";
import { LoginForm } from "@/components/forms";
import { brand } from "@/config/brand";
import { authMode, isSignedIn, usersExist } from "@/lib/auth";

export const metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const mode = await authMode();
  if (mode !== "locked" && (await isSignedIn())) redirect("/");
  return (
    <main style={{ maxWidth: 400, margin: "12vh auto" }}>
      <h1>Sign in to {brand.name}</h1>
      {mode === "locked" ? <p className="muted">This server has no accounts yet. Set ADMIN_PASSWORD and restart, then sign in to create the owner.</p> : <LoginForm bootstrap={!(await usersExist())} />}
    </main>
  );
}
