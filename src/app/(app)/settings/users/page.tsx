import type { Metadata } from "next";
import { requireContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { hasServiceRole } from "@/lib/supabase/admin";
import { assignableRoles, ROLE_LABELS, ROLES, type AppRole } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shared/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Check, Minus } from "lucide-react";
import { MembersPanel, type MemberRow } from "./members-panel";

export const metadata: Metadata = { title: "Users & Permissions" };

export default async function UsersPage() {
  const ctx = await requireContext("users.manage");
  const supabase = await createClient();
  const [members, clients, perms, matrix] = await Promise.all([
    supabase
      .from("organization_members")
      .select("id, user_id, role, status, job_title, department, employment_type, joined_at, client:clients(name), profile:profiles(full_name, email, avatar_url)")
      .eq("organization_id", ctx.organization.id)
      .order("joined_at"),
    supabase.from("clients").select("id, name").eq("organization_id", ctx.organization.id).neq("status", "archived").order("name"),
    supabase.from("permissions").select("key, module, description").order("module").order("key"),
    supabase.from("role_permissions").select("role, permission"),
  ]);
  if (members.error) throw new Error(members.error.message);

  const granted = new Set((matrix.data ?? []).map((r) => `${r.role}:${r.permission}`));
  const rows = (members.data ?? []) as unknown as MemberRow[];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Settings"
        title="Users & Permissions"
        description="Add team members and external clients, assign roles, and review what each role can do. Every change is recorded in the audit log."
      />
      <MembersPanel
        members={rows}
        currentUserId={ctx.user.id}
        assignable={assignableRoles(ctx.role)}
        actorIsOwner={ctx.role === "owner"}
        clients={clients.data ?? []}
        canCreateUsers={hasServiceRole()}
        timeZone={ctx.organization.timezone}
      />
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Role permissions</CardTitle>
            <CardDescription>Enforced in the database by Row Level Security — hiding a button is never the only protection.</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="px-0">
          <Table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH className="sticky left-0 min-w-56 bg-surface">Permission</TH>
                {ROLES.map((r) => (
                  <TH key={r} className="text-center normal-case">{ROLE_LABELS[r as AppRole].split(" /")[0]}</TH>
                ))}
              </TR>
            </THead>
            <TBody>
              {(perms.data ?? []).map((p) => (
                <TR key={p.key}>
                  <TD className="sticky left-0 bg-surface">
                    <p className="text-[13px]">{p.description}</p>
                    <p className="font-mono text-[11px] text-subtle">{p.key}</p>
                  </TD>
                  {ROLES.map((r) => (
                    <TD key={r} className="text-center">
                      {granted.has(`${r}:${p.key}`) ? (
                        <Check className="mx-auto size-4 text-gold" aria-label="Granted" />
                      ) : (
                        <Minus className="mx-auto size-3.5 text-border-strong" aria-label="Not granted" />
                      )}
                    </TD>
                  ))}
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
