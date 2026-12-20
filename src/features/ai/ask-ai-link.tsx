import Link from "next/link";
import { Sparkles } from "lucide-react";
import type { SessionContext } from "@/lib/auth/context";

/** A link that opens the assistant with a question filled in. Shown only to people who may use it. */
export function AskAiLink({ ctx, question, label = "Ask AI" }: { ctx: SessionContext; question: string; label?: string }) {
  if (!ctx.permissions.has("ai.use")) return null;
  return (
    <Link
      href={`/ai?q=${encodeURIComponent(question)}`}
      className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border px-3 text-[13px] text-foreground/90 transition-colors hover:border-gold/50 hover:text-gold"
    >
      <Sparkles className="size-3.5" aria-hidden /> {label}
    </Link>
  );
}
