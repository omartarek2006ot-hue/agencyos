"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth/context";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";

const renameSchema = z.object({
  id: z.uuid(),
  title: z.string().trim().min(1, "Give the conversation a name").max(120, "Keep it under 120 characters"),
});

export async function renameConversation(input: z.input<typeof renameSchema>): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("ai.use");
    const parsed = renameSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid name" };
    const supabase = await createClient();
    const { data, error } = await supabase.from("ai_conversations").update({ title: parsed.data.title })
      .eq("id", parsed.data.id).eq("organization_id", ctx.organization.id).eq("user_id", ctx.user.id).select("id");
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!data?.length) return { ok: false, error: "Conversation not found." };
    revalidatePath("/ai");
    return { ok: true, data: undefined, message: "Conversation renamed." };
  });
}

export async function deleteConversation(id: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("ai.use");
    const parsed = z.uuid().safeParse(id);
    if (!parsed.success) return { ok: false, error: "Invalid conversation." };
    const supabase = await createClient();
    const { data, error } = await supabase.from("ai_conversations").delete()
      .eq("id", parsed.data).eq("organization_id", ctx.organization.id).eq("user_id", ctx.user.id).select("id");
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!data?.length) return { ok: false, error: "Conversation not found." };
    revalidatePath("/ai");
    return { ok: true, data: undefined, message: "Conversation deleted." };
  });
}
