"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MessageSquare, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useRunAction } from "@/components/shared/action-form";
import { ActionError } from "@/lib/call-action";
import { cn } from "@/lib/utils";
import { formatInTz } from "@/lib/tz";
import { deleteConversation, renameConversation } from "./actions";
import type { ConversationSummary } from "./queries";

export function ConversationList({ items, activeId, timezone }: { items: ConversationSummary[]; activeId: string | null; timezone: string }) {
  const router = useRouter();
  const { run, busy } = useRunAction();
  const [renaming, setRenaming] = React.useState<ConversationSummary | null>(null);
  const [deleting, setDeleting] = React.useState<ConversationSummary | null>(null);
  const [title, setTitle] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  async function saveTitle(e: React.FormEvent) {
    e.preventDefault();
    if (!renaming) return;
    const res = await run("rename", () => renameConversation({ id: renaming.id, title }));
    if (res.ok) setRenaming(null); else setError(res.error);
  }

  return (
    <nav aria-label="Conversations" className="flex flex-col gap-2">
      <Button asChild variant="secondary" size="sm" className="justify-start">
        <Link href="/ai"><Plus /> New conversation</Link>
      </Button>
      {items.length === 0 ? (
        <p className="px-1 py-3 text-[12px] text-subtle">Your conversations appear here. Only you can see them.</p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {items.map((c) => (
            <li key={c.id} className={cn("group flex items-center rounded-md", c.id === activeId ? "bg-surface-3" : "hover:bg-surface-2")}>
              <Link href={`/ai?c=${c.id}`} className="flex min-w-0 flex-1 items-start gap-2 px-2 py-2" aria-current={c.id === activeId ? "page" : undefined}>
                <MessageSquare className="mt-0.5 size-3.5 shrink-0 text-subtle" aria-hidden />
                <span className="min-w-0">
                  <span className="block truncate text-[13px] text-foreground">{c.title}</span>
                  <span className="block text-[11px] text-subtle">{formatInTz(c.updated_at, timezone, "datetime")}</span>
                </span>
              </Link>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" className="mr-1 size-7 opacity-60 group-hover:opacity-100" aria-label={`Options for ${c.title}`}>
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => { setTitle(c.title); setError(null); setRenaming(c); }}><Pencil /> Rename</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDeleting(c)} className="text-danger"><Trash2 /> Delete</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={!!renaming} onOpenChange={(o) => !o && setRenaming(null)}>
        <DialogContent className="max-w-md">
          <form onSubmit={saveTitle}>
            <DialogHeader><DialogTitle>Rename conversation</DialogTitle></DialogHeader>
            <DialogBody className="flex flex-col gap-1.5">
              <label htmlFor="conv-title" className="text-[13px] text-muted">Name</label>
              <Input id="conv-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} aria-invalid={!!error} autoFocus />
              {error && <p role="alert" className="text-[12px] text-danger">{error}</p>}
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setRenaming(null)}>Cancel</Button>
              <Button type="submit" loading={busy === "rename"} disabled={!title.trim()}>Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Delete this conversation?"
        description={`"${deleting?.title ?? ""}" and all its messages will be deleted. This can't be undone.`}
        confirmLabel="Delete"
        onConfirm={async () => {
          if (!deleting) return;
          const id = deleting.id;
          const res = await run("delete", () => deleteConversation(id), { refresh: false });
          if (!res.ok) throw new ActionError(res.error);
          setDeleting(null);
          if (id === activeId) router.replace("/ai"); else router.refresh();
        }}
      />
    </nav>
  );
}
