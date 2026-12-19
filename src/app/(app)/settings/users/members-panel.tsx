"use client";

import * as React from "react";
import { callAction } from "@/lib/call-action";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { formatInTz } from "@/lib/tz";
import { Copy, MoreHorizontal, UserPlus, UserX, UserCheck, Trash2, KeyRound } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/misc";
import { Input, NativeSelect } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ROLE_LABELS, type AppRole } from "@/lib/auth/permissions";
import { humanize } from "@/lib/utils";
import { addMember, removeMember, updateMember } from "@/features/settings/actions";
import { addMemberSchema, EMPLOYMENT_TYPES, type AddMemberInput } from "@/features/settings/schema";

export type MemberRow = {
  id: string;
  user_id: string;
  role: AppRole;
  status: "active" | "invited" | "suspended";
  job_title: string | null;
  department: string | null;
  employment_type: string;
  joined_at: string;
  client: { name: string } | null;
  profile: { full_name: string; email: string; avatar_url: string | null } | null;
};

type PendingChange = { member: MemberRow; patch: { role?: AppRole; status?: "active" | "suspended" } };

export function MembersPanel({
  members, currentUserId, assignable, actorIsOwner, clients, canCreateUsers, timeZone,
}: {
  timeZone: string;
  members: MemberRow[];
  currentUserId: string;
  assignable: AppRole[];
  actorIsOwner: boolean;
  clients: { id: string; name: string }[];
  canCreateUsers: boolean;
}) {
  const router = useRouter();
  const [adding, setAdding] = React.useState(false);
  const [credentials, setCredentials] = React.useState<{ email: string; password: string } | null>(null);
  const [removing, setRemoving] = React.useState<MemberRow | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<PendingChange | null>(null);

  async function change({ member, patch }: PendingChange) {
    setBusy(member.id);
    const res = await callAction(() => updateMember({ memberId: member.id, ...patch }));
    setBusy(null);
    if (res.ok) {
      toast.success(res.message);
      router.refresh();
    } else toast.error(res.error);
  }

  const pendingName = pending?.member.profile?.full_name || pending?.member.profile?.email || "this member";

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Members</CardTitle>
          <CardDescription>{members.length} people in this organization</CardDescription>
        </div>
        <Button size="sm" onClick={() => setAdding(true)} disabled={!canCreateUsers} title={canCreateUsers ? undefined : "Requires SUPABASE_SERVICE_ROLE_KEY on the server"}>
          <UserPlus /> Add member
        </Button>
      </CardHeader>
      <CardContent className="px-0 pb-2">
        <Table>
          <THead>
            <TR className="hover:bg-transparent">
              <TH className="pl-5">Name</TH>
              <TH>Role</TH>
              <TH className="hidden md:table-cell">Title</TH>
              <TH>Status</TH>
              <TH className="hidden lg:table-cell">Joined</TH>
              <TH className="w-10 pr-5"><span className="sr-only">Actions</span></TH>
            </TR>
          </THead>
          <TBody>
            {members.map((m) => {
              const isSelf = m.user_id === currentUserId;
              const locked = m.role === "client" || (m.role === "owner" && !actorIsOwner);
              return (
                <TR key={m.id}>
                  <TD className="pl-5">
                    <div className="flex items-center gap-2.5">
                      <Avatar name={m.profile?.full_name || m.profile?.email} src={m.profile?.avatar_url} size={28} />
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium">
                          {m.profile?.full_name || "—"} {isSelf && <span className="text-xs font-normal text-subtle">(you)</span>}
                        </p>
                        <p className="truncate text-xs text-muted">{m.profile?.email}</p>
                      </div>
                    </div>
                  </TD>
                  <TD>
                    {locked || isSelf ? (
                      <span className="text-[13px]">
                        {ROLE_LABELS[m.role]}
                        {m.client && <span className="text-muted"> · {m.client.name}</span>}
                      </span>
                    ) : (
                      <NativeSelect
                        aria-label={`Role for ${m.profile?.full_name}`}
                        className="h-8 w-36 text-[13px] sm:w-52"
                        value={m.role}
                        disabled={busy === m.id}
                        onChange={(e) => setPending({ member: m, patch: { role: e.target.value as AppRole } })}
                      >
                        {assignable.filter((r) => r !== "client").map((r) => (
                          <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                        ))}
                      </NativeSelect>
                    )}
                  </TD>
                  <TD className="hidden text-[13px] text-muted md:table-cell">
                    {[m.job_title, m.department].filter(Boolean).join(" · ") || "—"}
                    {m.employment_type !== "employee" && <Badge className="ml-2">{humanize(m.employment_type)}</Badge>}
                  </TD>
                  <TD>
                    <Badge tone={m.status === "active" ? "success" : m.status === "suspended" ? "danger" : "warning"} dot>
                      {humanize(m.status)}
                    </Badge>
                  </TD>
                  <TD className="tabular hidden text-[13px] text-muted lg:table-cell">{formatInTz(m.joined_at, timeZone, "date")}</TD>
                  <TD className="pr-5">
                    {!isSelf && !(m.role === "owner" && !actorIsOwner) && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${m.profile?.full_name}`}>
                            <MoreHorizontal />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {m.role !== "client" &&
                            (m.status === "active" ? (
                              <DropdownMenuItem onSelect={() => setPending({ member: m, patch: { status: "suspended" } })}>
                                <UserX /> Suspend access
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem onSelect={() => setPending({ member: m, patch: { status: "active" } })}>
                                <UserCheck /> Reactivate
                              </DropdownMenuItem>
                            ))}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem className="text-danger" onSelect={() => setRemoving(m)}>
                            <Trash2 className="text-danger!" /> Remove from organization
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      </CardContent>

      <ConfirmDialog
        open={!!pending}
        onOpenChange={(o) => !o && setPending(null)}
        tone={pending?.patch.status === "suspended" || pending?.patch.role === "owner" ? "danger" : "primary"}
        title={
          pending?.patch.role
            ? `Change ${pendingName}'s role to ${ROLE_LABELS[pending.patch.role]}?`
            : pending?.patch.status === "suspended"
              ? `Suspend ${pendingName}?`
              : `Reactivate ${pendingName}?`
        }
        description={
          pending?.patch.role === "owner"
            ? "Owners have full control of the organization, including billing, users and settings."
            : pending?.patch.role
              ? "Their access changes immediately to match the new role's permissions."
              : pending?.patch.status === "suspended"
                ? "They will immediately lose access to all organization data. You can reactivate them later."
                : "They will regain access with their current role."
        }
        confirmLabel={pending?.patch.role ? "Change role" : pending?.patch.status === "suspended" ? "Suspend" : "Reactivate"}
        onConfirm={async () => {
          if (pending) await change(pending);
        }}
      />

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Remove ${removing?.profile?.full_name || "member"}?`}
        description="They will lose access to this organization immediately. Records they created and the audit history are preserved."
        confirmLabel="Remove member"
        onConfirm={async () => {
          if (!removing) return;
          const res = await callAction(() => removeMember(removing.id));
          if (res.ok) {
            toast.success(res.message);
            router.refresh();
          } else toast.error(res.error);
        }}
      />

      <Dialog open={adding} onOpenChange={setAdding}>
        {adding && (
          <AddMemberDialog
            assignable={assignable}
            clients={clients}
            onDone={(creds) => {
              setAdding(false);
              if (creds) setCredentials(creds);
              router.refresh();
            }}
          />
        )}
      </Dialog>

      <Dialog open={!!credentials} onOpenChange={(o) => !o && setCredentials(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Share these sign-in details</DialogTitle>
            <DialogDescription>
              The temporary password is shown only once. Share it securely; the person should change it after signing in.
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-3">
            {credentials && (
              <>
                <div className="rounded-md border border-border bg-surface-2 p-3 font-mono text-[13px]">
                  <p><span className="text-muted">Email:</span> {credentials.email}</p>
                  <p className="mt-1 flex items-center gap-2">
                    <KeyRound className="size-3.5 text-gold" /> <span className="text-muted">Password:</span> {credentials.password}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  className="self-start"
                  onClick={async () => {
                    await navigator.clipboard.writeText(`${credentials.email}\n${credentials.password}`);
                    toast.success("Copied to clipboard");
                  }}
                >
                  <Copy /> Copy
                </Button>
              </>
            )}
          </DialogBody>
          <DialogFooter>
            <Button onClick={() => setCredentials(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function AddMemberDialog({
  assignable, clients, onDone,
}: {
  assignable: AppRole[];
  clients: { id: string; name: string }[];
  onDone: (creds: { email: string; password: string } | null) => void;
}) {
  const [serverError, setServerError] = React.useState<string | null>(null);
  const form = useForm<AddMemberInput>({
    resolver: zodResolver(addMemberSchema) as never,
    defaultValues: { fullName: "", email: "", role: "designer", jobTitle: "", department: "", employmentType: "employee", clientId: "" },
  });
  const e = form.formState.errors;
  const role = useWatch({ control: form.control, name: "role" });

  const submit = form.handleSubmit(async () => {
    setServerError(null);
    const res = await callAction(() => addMember(form.getValues()));
    if (!res.ok) {
      setServerError(res.error);
      return;
    }
    toast.success(res.message);
    onDone(res.data.temporaryPassword ? { email: res.data.email, password: res.data.temporaryPassword } : null);
  });

  return (
    <DialogContent className="max-w-xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>Add member</DialogTitle>
          <DialogDescription>New people get an account with a temporary password. Existing AgencyOS users are simply added.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="m-name" label="Full name" error={e.fullName?.message} required>
            <Input autoFocus {...form.register("fullName")} />
          </FormField>
          <FormField id="m-email" label="Email" error={e.email?.message} required>
            <Input type="email" {...form.register("email")} />
          </FormField>
          <FormField id="m-role" label="Role" error={e.role?.message} required>
            <NativeSelect {...form.register("role")}>
              {assignable.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </NativeSelect>
          </FormField>
          {role === "client" ? (
            <FormField id="m-client" label="Client company" error={e.clientId?.message} required>
              <NativeSelect {...form.register("clientId")}>
                <option value="">Select…</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </NativeSelect>
            </FormField>
          ) : (
            <FormField id="m-type" label="Engagement" error={e.employmentType?.message}>
              <NativeSelect {...form.register("employmentType")}>
                {EMPLOYMENT_TYPES.map((t) => <option key={t} value={t}>{humanize(t)}</option>)}
              </NativeSelect>
            </FormField>
          )}
          <FormField id="m-title" label="Job title" error={e.jobTitle?.message}>
            <Input {...form.register("jobTitle")} />
          </FormField>
          <FormField id="m-dept" label="Department" error={e.department?.message}>
            <Input {...form.register("department")} />
          </FormField>
          {serverError && (
            <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger sm:col-span-2">
              {serverError}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onDone(null)}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><UserPlus /> Add member</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
