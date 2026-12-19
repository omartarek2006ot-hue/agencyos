"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { requirePermission, AuthorizationError } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, runAction, type ActionResult } from "@/lib/actions";
import { brandAssetPathFromUrl, publicAssetUrl, removeStorageObjects, BRAND_BUCKET } from "@/lib/storage";
import { availabilitySchema, memberProfileSchema, type AvailabilityInput, type MemberProfileInput } from "./schema";

function revalidateTeam(userId: string) {
  revalidatePath("/team");
  revalidatePath(`/team/${userId}`);
  revalidatePath("/dashboard");
}

/** Availability: a person may set their own; team.manage may set anyone's. RLS and triggers enforce the same. */
export async function setAvailability(userId: string, input: AvailabilityInput): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("team.read");
    const target = z.uuid().parse(userId);
    if (target !== ctx.user.id && !ctx.permissions.has("team.manage")) {
      throw new AuthorizationError("You can only change your own availability.");
    }
    const data = availabilitySchema.parse(input);
    const supabase = await createClient();
    const { data: rows, error } = await supabase
      .from("organization_members")
      .update({
        availability: data.availability,
        availability_note: data.availabilityNote ?? null,
        available_from: data.availability === "available" ? null : data.availableFrom ?? null,
      })
      .eq("organization_id", ctx.organization.id)
      .eq("user_id", target)
      .neq("role", "client")
      .select("id");
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!rows?.length) return { ok: false, error: "Team member not found." };
    revalidateTeam(target);
    return { ok: true, data: undefined, message: "Availability updated." };
  });
}

/** Job details and capacity (team.manage). Role and access stay in Users & Permissions. */
export async function updateMemberProfile(userId: string, input: MemberProfileInput): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("team.manage");
    const target = z.uuid().parse(userId);
    const data = memberProfileSchema.parse(input);
    const supabase = await createClient();
    const { data: rows, error } = await supabase
      .from("organization_members")
      .update({
        job_title: data.jobTitle ?? null,
        department: data.department ?? null,
        employment_type: data.employmentType,
        weekly_capacity_hours: data.weeklyCapacityHours,
      })
      .eq("organization_id", ctx.organization.id)
      .eq("user_id", target)
      .neq("role", "client")
      .select("id");
    if (error) return { ok: false, error: dbErrorMessage(error) };
    if (!rows?.length) return { ok: false, error: "Team member not found." };
    revalidateTeam(target);
    return { ok: true, data: undefined, message: "Profile updated." };
  });
}

/** Profile image: yourself, or anyone with team.manage (checked again by set_member_avatar and Storage RLS). */
export async function setMemberAvatar(userId: string, path: string | null): Promise<ActionResult> {
  return runAction(async () => {
    const ctx = await requirePermission("team.read");
    const target = z.uuid().parse(userId);
    if (target !== ctx.user.id && !ctx.permissions.has("team.manage")) {
      throw new AuthorizationError("You can only change your own profile image.");
    }
    const prefix = `${ctx.organization.id}/avatars/${target}/`;
    if (path !== null && (!path.startsWith(prefix) || path.includes("..") || path.split("/").length !== 4 || path.length > 300)) {
      return { ok: false, error: "Invalid upload." };
    }
    const supabase = await createClient();
    const { data: current } = await supabase.from("profiles").select("avatar_url").eq("id", target).maybeSingle();
    if (!current) return { ok: false, error: "Team member not found." };
    const { error } = await supabase.rpc("set_member_avatar", {
      p_org: ctx.organization.id,
      p_user: target,
      p_url: path ? publicAssetUrl(path) : null,
    });
    if (error) {
      if (path) await removeStorageObjects(supabase, BRAND_BUCKET, [path]);
      return { ok: false, error: error.code === "P0002" ? "Team member not found." : dbErrorMessage(error) };
    }
    const oldPath = brandAssetPathFromUrl(current.avatar_url);
    // Only remove the previous image if it lives in this organization's folder (we may not delete elsewhere).
    if (oldPath && oldPath !== path && oldPath.startsWith(prefix)) await removeStorageObjects(supabase, BRAND_BUCKET, [oldPath]);
    revalidatePath("/", "layout");
    return { ok: true, data: undefined, message: path ? "Profile image updated." : "Profile image removed." };
  });
}
