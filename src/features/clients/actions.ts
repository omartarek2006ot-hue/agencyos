"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { clientQuickSchema, type ClientQuickInput } from "./schema";

export async function createClientRecord(input: ClientQuickInput): Promise<ActionResult<{ id: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("clients.write");
    const data = clientQuickSchema.parse(input);
    const supabase = await createClient();
    const { data: row, error } = await supabase
      .from("clients")
      .insert({
        organization_id: ctx.organization.id,
        name: data.name,
        industry: data.industry ?? null,
        primary_contact_name: data.primaryContactName ?? null,
        email: data.email ?? null,
        phone: data.phone ?? null,
        status: data.status,
        account_manager_id: data.accountManagerId ?? null,
        start_date: data.startDate ?? null,
      })
      .select("id")
      .single();
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidatePath("/dashboard");
    return { ok: true, data: { id: row.id }, message: `Client “${data.name}” created.` };
  });
}
