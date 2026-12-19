"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Archive, ArchiveRestore, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { callAction, ActionError } from "@/lib/call-action";
import { ClientFormDialog, type ClientFormOptions } from "./client-form";
import { deleteClient, setClientStatus } from "./actions";
import type { ClientRecord } from "./queries";

export function NewClientButton({ options }: { options: ClientFormOptions }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}><Plus /> Add client</Button>
      <ClientFormDialog open={open} onOpenChange={setOpen} options={options} />
    </>
  );
}

export function ClientActions({
  client,
  options,
  canWrite,
  canDelete,
}: {
  client: ClientRecord;
  options: ClientFormOptions;
  canWrite: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [confirm, setConfirm] = React.useState<"delete" | "archive" | null>(null);
  const archived = client.status === "archived";

  async function archive() {
    const res = await callAction(() => setClientStatus({ id: client.id, status: archived ? "active" : "archived" }));
    if (!res.ok) throw new ActionError(res.error);
    toast.success(archived ? "Client restored." : (res.message ?? "Client archived."));
    router.refresh();
  }
  async function remove() {
    const res = await callAction(() => deleteClient(client.id));
    if (!res.ok) throw new ActionError(res.error);
    toast.success(res.message ?? "Client deleted.");
    router.push("/clients");
  }

  if (!canWrite && !canDelete) return null;
  return (
    <>
      {canWrite && <Button size="sm" variant="secondary" onClick={() => setEditing(true)}><Pencil /> Edit</Button>}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="secondary" aria-label="More client actions"><MoreHorizontal /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {canWrite && (
            <DropdownMenuItem onSelect={() => (archived ? void archive() : setConfirm("archive"))}>
              {archived ? <><ArchiveRestore /> Restore client</> : <><Archive /> Archive client</>}
            </DropdownMenuItem>
          )}
          {canDelete && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-danger" onSelect={() => setConfirm("delete")}>
                <Trash2 className="text-danger!" /> Delete client
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ClientFormDialog open={editing} onOpenChange={setEditing} client={client} options={options} />
      <ConfirmDialog
        open={confirm === "archive"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Archive ${client.name}?`}
        description="Archived clients are hidden from lists and pickers. Their projects, invoices and history are kept, and you can restore them at any time."
        confirmLabel="Archive"
        tone="primary"
        onConfirm={archive}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Delete ${client.name}?`}
        description="This permanently deletes the client, its files and contacts. Clients with projects or invoices cannot be deleted; archive them instead."
        confirmLabel="Delete client"
        onConfirm={remove}
      />
    </>
  );
}
