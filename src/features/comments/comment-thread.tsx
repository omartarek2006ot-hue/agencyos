"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { MessageSquare, Pencil, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Avatar } from "@/components/ui/misc";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { callAction, ActionError } from "@/lib/call-action";
import { formatInTz } from "@/lib/tz";
import { addComment, deleteComment, editComment } from "./actions";

export type CommentItem = {
  id: string;
  body: string;
  created_at: string;
  edited_at: string | null;
  author_id: string | null;
  author: { full_name: string; email: string; avatar_url: string | null } | null;
};

export function CommentThread({
  target,
  targetId,
  comments,
  currentUserId,
  canModerate,
  timeZone,
}: {
  target: "project" | "task";
  targetId: string;
  comments: CommentItem[];
  currentUserId: string;
  canModerate: boolean;
  timeZone: string;
}) {
  const router = useRouter();
  const [text, setText] = React.useState("");
  const [posting, setPosting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState<{ id: string; text: string } | null>(null);
  const [saving, setSaving] = React.useState(false);

  async function post(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return setError("Write a comment first.");
    setError(null);
    setPosting(true);
    const res = await callAction(() => addComment({ target, targetId, body: text }));
    setPosting(false);
    if (!res.ok) return setError(res.error);
    setText("");
    router.refresh();
  }

  async function saveEdit() {
    if (!editing) return;
    setSaving(true);
    const res = await callAction(() => editComment(editing.id, editing.text));
    setSaving(false);
    if (!res.ok) return toast.error(res.error);
    setEditing(null);
    toast.success("Comment updated.");
    router.refresh();
  }

  async function remove(id: string) {
    const res = await callAction(() => deleteComment(id));
    if (!res.ok) throw new ActionError(res.error);
    toast.success("Comment deleted.");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      {comments.length === 0 ? (
        <EmptyState compact icon={MessageSquare} title="No comments yet" description="Decisions, feedback and updates for the team." />
      ) : (
        <ol className="flex flex-col gap-4">
          {comments.map((c) => {
            const mine = c.author_id === currentUserId;
            const name = c.author?.full_name || c.author?.email || "Former member";
            return (
              <li key={c.id} className="flex gap-3">
                <Avatar name={name} src={c.author?.avatar_url} size={28} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-[13px] font-medium">{name}</span>
                    <time className="text-xs text-subtle" dateTime={c.created_at}>{formatInTz(c.created_at, timeZone, "datetime")}</time>
                    {c.edited_at && <span className="text-xs text-subtle">(edited)</span>}
                  </div>
                  {editing?.id === c.id ? (
                    <div className="mt-1.5 flex flex-col gap-2">
                      <Textarea
                        aria-label="Edit comment"
                        value={editing.text}
                        maxLength={5000}
                        onChange={(e) => setEditing({ id: c.id, text: e.target.value })}
                        rows={3}
                      />
                      <div className="flex gap-2">
                        <Button size="sm" onClick={saveEdit} loading={saving} disabled={!editing.text.trim()}>Save</Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-0.5 text-[13px] leading-relaxed break-words whitespace-pre-wrap text-foreground/90">{c.body}</p>
                  )}
                  {editing?.id !== c.id && (mine || canModerate) && (
                    <div className="mt-1 flex gap-1">
                      {mine && (
                        <Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs" onClick={() => setEditing({ id: c.id, text: c.body })}>
                          <Pencil className="size-3!" /> Edit
                        </Button>
                      )}
                      <ConfirmDialog
                        trigger={<Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs"><Trash2 className="size-3!" /> Delete</Button>}
                        title="Delete this comment?"
                        description="The comment is removed for everyone. It stays in the audit log."
                        confirmLabel="Delete comment"
                        onConfirm={() => remove(c.id)}
                      />
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <form onSubmit={post} className="flex flex-col gap-2 border-t border-border pt-4">
        <Textarea
          aria-label="Write a comment"
          placeholder="Write a comment…"
          value={text}
          maxLength={5000}
          rows={3}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) post(e);
          }}
        />
        {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-subtle">Ctrl/⌘ + Enter to post</span>
          <Button type="submit" size="sm" loading={posting}><Send /> Post comment</Button>
        </div>
      </form>
    </div>
  );
}
