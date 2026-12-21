"use server";

import { revalidatePath } from "next/cache";
import { getLocale } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/server-admin";

async function requireAdmin() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthenticated");

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("is_admin")
    .eq("id", user.id)
    .single();
  if (error || !profile?.is_admin) throw new Error("Forbidden");
  return user;
}

function assertUuid(value: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error("Identifiant invalide");
  }
}

async function recordAction(actorId: string, action: string, subjectId: string, details: Record<string, unknown>) {
  const { error } = await getAdminClient().from("admin_actions").insert({
    actor_id: actorId,
    action,
    subject_id: subjectId,
    details,
  });
  if (error) throw new Error(`Action effectuée mais journalisation impossible : ${error.message}`);
}

async function refreshUserPages(userId: string) {
  const locale = await getLocale();
  revalidatePath(`/${locale}/admin`);
  revalidatePath(`/${locale}/admin/users`);
  revalidatePath(`/${locale}/admin/users/${userId}`);
}

export async function suspendUser(userId: string, reason: string) {
  const actor = await requireAdmin();
  assertUuid(userId);
  if (actor.id === userId) throw new Error("Vous ne pouvez pas suspendre votre propre compte.");
  const admin = getAdminClient();
  const cleanReason = reason.trim().slice(0, 500) || "Suspension par un administrateur";
  const { data, error } = await admin.from("profiles")
    .update({ suspended: true, suspended_reason: cleanReason }).eq("id", userId).select("id").maybeSingle();
  if (error || !data) throw new Error(error?.message ?? "Utilisateur introuvable");
  await recordAction(actor.id, "suspend_user", userId, { reason: cleanReason });
  await refreshUserPages(userId);
}

export async function unsuspendUser(userId: string) {
  const actor = await requireAdmin();
  assertUuid(userId);
  const admin = getAdminClient();
  const { data, error } = await admin.from("profiles")
    .update({ suspended: false, suspended_reason: null }).eq("id", userId).select("id").maybeSingle();
  if (error || !data) throw new Error(error?.message ?? "Utilisateur introuvable");
  await recordAction(actor.id, "unsuspend_user", userId, {});
  await refreshUserPages(userId);
}

export async function promoteToAdmin(userId: string) {
  const actor = await requireAdmin();
  assertUuid(userId);
  if (actor.id === userId) throw new Error("Ce compte est déjà administrateur.");
  const admin = getAdminClient();
  const { data, error } = await admin.from("profiles")
    .update({ is_admin: true }).eq("id", userId).select("id").maybeSingle();
  if (error || !data) throw new Error(error?.message ?? "Utilisateur introuvable");
  await recordAction(actor.id, "promote_admin", userId, {});
  await refreshUserPages(userId);
}

export async function revokeAdmin(userId: string) {
  const actor = await requireAdmin();
  assertUuid(userId);
  if (actor.id === userId) throw new Error("Vous ne pouvez pas révoquer vos propres droits administrateur.");
  const admin = getAdminClient();
  const { data, error } = await admin.from("profiles")
    .update({ is_admin: false }).eq("id", userId).select("id").maybeSingle();
  if (error || !data) throw new Error(error?.message ?? "Utilisateur introuvable");
  await recordAction(actor.id, "revoke_admin", userId, {});
  await refreshUserPages(userId);
}

export async function cancelSubscription(subId: string, userId: string) {
  const actor = await requireAdmin();
  assertUuid(subId);
  assertUuid(userId);
  const admin = getAdminClient();
  const { data: subscription, error: lookupError } = await admin.from("subscriptions")
    .select("id,user_id,status").eq("id", subId).maybeSingle();
  if (lookupError || !subscription || subscription.user_id !== userId) {
    throw new Error(lookupError?.message ?? "Abonnement introuvable pour cet utilisateur");
  }
  if (["cancelled", "expired"].includes(subscription.status)) return;
  const { error } = await admin.from("subscriptions")
    .update({ status: "cancelled", cancelled_at: new Date().toISOString() }).eq("id", subId);
  if (error) throw new Error(error.message);
  await recordAction(actor.id, "cancel_subscription", userId, { subscription_id: subId });
  const locale = await getLocale();
  revalidatePath(`/${locale}/admin/users/${userId}`);
  revalidatePath(`/${locale}/admin/subscriptions`);
  revalidatePath(`/${locale}/admin`);
}
