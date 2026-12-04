import { and, eq, gt, isNull } from "drizzle-orm";
import { AcceptInviteForm } from "@/components/forms";
import { brand } from "@/config/brand";
import { getDb } from "@/db";
import { invites, workspaces } from "@/db/schema";
import { hashToken } from "@/lib/auth";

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
  return (
    <main style={{ maxWidth: 420, margin: "10vh auto" }}>
      <h1>Join {brand.name}</h1>
      {row ? (
        <>
          <p className="muted">
            You are invited to {row.workspace} as {row.role}.
          </p>
          <AcceptInviteForm token={token} email={row.email} />
        </>
      ) : (
        <p className="muted">This invitation link has expired or was already used. Ask the owner for a new one.</p>
      )}
    </main>
  );
}
