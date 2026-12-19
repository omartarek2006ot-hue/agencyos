"use server";

import { randomBytes } from "node:crypto";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { requirePermission, getAuthState, AuthorizationError } from "@/lib/auth/context";
import { assignableRoles } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient, hasServiceRole } from "@/lib/supabase/admin";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import {
  addMemberSchema, orgSettingsSchema, profileSchema, updateMemberSchema,
  type AddMemberInput, type OrgSettingsInput, type ProfileInput,
} from "./schema";

function temporaryPassword() {
  // 18 chars, URL-safe; always contains a letter and a digit.
  return `${randomBytes(12).toString("base64url")}7a`;
}

/**
 * Adds a person to the organization. Creating auth users requires the service
 * role, so permission is checked first with the caller's own session.
 */
export async function addMember(input: AddMemberInput): Promise<ActionResult<{ temporaryPassword: string | null; email: string }>> {
  return runAction(async () => {
    const ctx = await requirePermission("users.manage");
    const data = addMemberSchema.parse(input);
    if (!assignableRoles(ctx.role).includes(data.role)) throw new AuthorizationError("Only an owner can grant the owner role.");
    if (!hasServiceRole()) {
      return { ok: false, error: "SUPABASE_SERVICE_ROLE_KEY is not configured on the server, so new users cannot be created." };
    }
    const admin = createAdminClient();

    let userId: string | null = null;
    let password: string | null = null;
    const { data: existing } = await admin.from("profiles").select("id").eq("email", data.email).maybeSingle();
    if (existing) {
      userId = existing.id;
    } else {
      password = temporaryPassword();
      const { data: created, error } = await admin.auth.admin.createUser({
        email: data.email,
        password,
        email_confirm: true,
        user_metadata: { full_name: data.fullName },
      });
      if (error || !created.user) return { ok: false, error: error?.message ?? "Could not create the user." };
      userId = created.user.id;
    }

    // Insert the membership with the caller's session so RLS applies.
    const supabase = await createClient();
    const { error } = await supabase.from("organization_members").insert({
      organization_id: ctx.organization.id,
      user_id: userId,
      role: data.role,
      job_title: data.jobTitle ?? null,
      department: data.department ?? null,
      employment_type: data.employmentType,
      client_id: data.role === "client" ? data.clientId : null,
    });
    if (error) {
      return { ok: false, error: error.code === "23505" ? "This person is already a member of the organization." : dbErrorMessage(error) };
    }
    revalidatePath("/settings/users");
    return { ok: true, data: { temporaryPassword: password, email: data.email }, message: `${data.fullName} was added.` };
  });
}

export async function updateMember(input: { memberId: string; role?: string; status?: string }): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("users.manage");
    const data = updateMemberSchema.parse(input);
    if (data.role && !assignableRoles(ctx.role).includes(data.role)) throw new AuthorizationError("Only an owner can grant the owner role.");
    const supabase = await createClient();
    const { data: target } = await supabase.from("organization_members").select("user_id, role").eq("id", data.memberId).eq("organization_id", ctx.organization.id).maybeSingle();
    if (!target) return { ok: false, error: "Member not found." };
    if (target.user_id === ctx.user.id) return { ok: false, error: "You cannot change your own role or access. Ask another owner." };
    if (target.role === "owner" && ctx.role !== "owner") throw new AuthorizationError("Only an owner can change another owner.");
    if (data.role === "client" || target.role === "client") {
      return { ok: false, error: "Client portal users are managed separately. Remove and re-add them to change their role." };
    }
    const patch: Record<string, string> = {};
    if (data.role) patch.role = data.role;
    if (data.status) patch.status = data.status;
    const { data: rows, error } = await supabase
      .from("organization_members")
      .update(patch)
      .eq("id", data.memberId)
      .eq("organization_id", ctx.organization.id)
      .select("id");
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!rows?.length) return { ok: false, error: "Member not found." };
    revalidatePath("/settings/users");
    return { ok: true, data: undefined, message: "Member updated." };
  });
}

export async function removeMember(memberId: string): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("users.manage");
    const supabase = await createClient();
    if (!z.uuid().safeParse(memberId).success) return { ok: false, error: "Member not found." };
    const { data: target } = await supabase.from("organization_members").select("user_id, role").eq("id", memberId).eq("organization_id", ctx.organization.id).maybeSingle();
    if (!target) return { ok: false, error: "Member not found." };
    if (target.user_id === ctx.user.id) return { ok: false, error: "You cannot remove yourself." };
    if (target.role === "owner" && ctx.role !== "owner") throw new AuthorizationError("Only an owner can remove an owner.");
    const { error } = await supabase.from("organization_members").delete().eq("id", memberId).eq("organization_id", ctx.organization.id);
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidatePath("/settings/users");
    return { ok: true, data: undefined, message: "Member removed. Their past records and audit history are kept." };
  });
}

export async function updateOrganization(input: OrgSettingsInput): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("settings.manage");
    const data = orgSettingsSchema.parse(input);
    const supabase = await createClient();
    const { error } = await supabase
      .from("organizations")
      .update({ name: data.name, tagline: data.tagline ?? null, base_currency: data.baseCurrency, timezone: data.timezone })
      .eq("id", ctx.organization.id);
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidatePath("/", "layout");
    return { ok: true, data: undefined, message: "Organization settings saved." };
  });
}

export async function updateProfile(input: ProfileInput): Promise<ActionResult> {
  return runAction(async () => {
    const state = await getAuthState();
    if (state.status === "anonymous") throw new AuthorizationError("Please sign in again.");
    const userId = state.status === "ready" ? state.context.user.id : state.user.id;
    const data = profileSchema.parse(input);
    const supabase = await createClient();
    const { error } = await supabase.from("profiles").update({ full_name: data.fullName, phone: data.phone ?? null }).eq("id", userId);
    if (error) return { ok: false, error: dbErrorMessage(error) };
    revalidatePath("/", "layout");
    return { ok: true, data: undefined, message: "Profile saved." };
  });
}
