"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { toDbAmount } from "@/lib/money";
import { projectQuickSchema, type ProjectQuickInput } from "./schema";

export async function createProject(input: ProjectQuickInput): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("projects.write");
    const data = projectQuickSchema.parse(input);
    const supabase = await createClient();
    const { data: row, error } = await supabase
      .from("projects")
      .insert({
        organization_id: ctx.organization.id,
        client_id: data.clientId,
        name: data.name,
        kind: data.kind,
        type: data.type,
        custom_type: data.type === "other" ? data.customType : null,
        status: data.status,
        priority: data.priority,
        start_date: data.startDate ?? null,
        end_date: data.endDate ?? null,
        budget: data.budget ? toDbAmount(data.budget) : null, // sent as an exact string
        currency: data.currency,
        owner_id: data.ownerId ?? null,
        description: data.description ?? null,
      })
      .select("id")
      .single();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidatePath("/dashboard");
    return { ok: true, data: { id: row.id }, message: `${data.kind === "campaign" ? "Campaign" : "Project"} “${data.name}” created.` };
  });
}
