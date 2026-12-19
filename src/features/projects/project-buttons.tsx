"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useRunAction } from "@/components/shared/action-form";
import { callAction, ActionError } from "@/lib/call-action";
import { humanize } from "@/lib/utils";
import { ProjectForm, type EditableProject, type ProjectFormOptions } from "./project-form";
import { deleteProject, setProjectStatus } from "./actions";
import { PROJECT_STATUSES } from "./schema";

export function NewProjectButton({
  options,
  defaults,
  label = "New project",
  variant = "primary",
}: {
  options: ProjectFormOptions;
  defaults?: { clientId?: string; kind?: "project" | "campaign" };
  label?: string;
  variant?: "primary" | "secondary";
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" variant={variant} onClick={() => setOpen(true)}><Plus /> {label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && <ProjectForm options={options} defaults={defaults} onDone={() => setOpen(false)} />}
      </Dialog>
    </>
  );
}

export function ProjectStatusSelect({ id, status }: { id: string; status: string }) {
  const { run, busy } = useRunAction();
  return (
    <NativeSelect
      aria-label="Project status"
      className="h-8 w-40 text-[13px]"
      value={status}
      disabled={busy !== null}
      onChange={(e) => void run("status", () => setProjectStatus(id, e.target.value))}
    >
      {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
    </NativeSelect>
  );
}

export function ProjectActions({
  project,
  options,
  canWrite,
  canDelete,
}: {
  project: EditableProject;
  options: ProjectFormOptions;
  canWrite: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const noun = project.kind === "campaign" ? "campaign" : "project";

  async function remove() {
    const res = await callAction(() => deleteProject(project.id));
    if (!res.ok) throw new ActionError(res.error);
    toast.success(res.message ?? "Deleted");
    router.push(`/clients/${project.client_id}?tab=${noun}s`);
  }

  return (
    <>
      {canWrite && <ProjectStatusSelect id={project.id} status={project.status} />}
      {canWrite && <Button size="sm" variant="secondary" onClick={() => setEditing(true)}><Pencil /> Edit</Button>}
      {canDelete && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="secondary" aria-label={`More ${noun} actions`}><MoreHorizontal /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem className="text-danger" onSelect={() => setConfirmDelete(true)}>
              <Trash2 className="text-danger!" /> Delete {noun}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Dialog open={editing} onOpenChange={setEditing}>
        {editing && <ProjectForm project={project} options={options} onDone={() => setEditing(false)} />}
      </Dialog>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${project.name}?`}
        description={`This permanently deletes the ${noun} with its tasks, milestones, deliverables, comments and files. Projects with invoices cannot be deleted.`}
        confirmLabel={`Delete ${noun}`}
        onConfirm={remove}
      />
    </>
  );
}
