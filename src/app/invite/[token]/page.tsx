import { and, eq, gt, isNull } from "drizzle-orm";
import { AcceptInviteForm } from "@/components/forms";
import { brand } from "@/config/brand";
import { getDb } from "@/db";
import { invites, workspaces } from "@/db/schema";
import { hashToken } from "@/lib/auth";
import { themeSlots } from "@/themes/slots";

export const metadata = { title: "Invitation" };
export const dynamic = "force-dynamic";

/** Public by design: shows only the workspace name and role of a valid, unused invitation. */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = await getDb();
  const [row] = await db
    .select({ email: invites.email, role: invites.role, workspace: workspaces.name })
    .from(invites)
    .innerJoin(workspaces, eq(workspaces.id, invites.workspaceId))
    .where(and(eq(invites.tokenHash, hashToken(token.slice(0, 100))), isNull(invites.usedAt), isNull(invites.revokedAt), gt(invites.expiresAt, new Date())));
  const { LoginFrame } = await themeSlots();
  return (
    <main>
      <LoginFrame title={`Join ${brand.name}`} form="join">
        {row ? (
          <>
            <p className="mb-4 text-fg-2">
              You are invited to {row.workspace} as {row.role}.
            </p>
            <AcceptInviteForm token={token} email={row.email} />
          </>
        ) : (
          <p className="text-fg-2">This invitation link has expired or was already used. Ask the owner for a new one.</p>
        )}
      </LoginFrame>
    </main>
  );
}
