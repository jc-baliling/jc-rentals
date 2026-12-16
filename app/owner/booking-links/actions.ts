"use server";

import { createHash, randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { normalizeContactPhone } from "@/lib/contact/schema";

function newToken() {
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  let out = "";
  while (out.length < 32) for (const byte of randomBytes(48)) { if (byte < 248) out += alphabet[byte % 62]; if (out.length === 32) break; }
  return out;
}
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const errorMessage = (error: { message?: string } | null, fallback: string) => {
  const code = error?.message ?? "";
  if (code.includes("DATES_TAKEN")) return "Those dates already have a booking.";
  if (code.includes("DATES_HELD")) return "Another booking link already holds those dates.";
  if (code.includes("INVALID_AGREED_RATE")) return "The agreed price must be between half the list price and the list price.";
  if (code.includes("ACTIVE_LINK_LIMIT")) return "You already have 20 active links. Cancel or wait for one to expire.";
  if (code.includes("HOURLY_LINK_LIMIT")) return "You’ve reached the hourly link limit. Try again later.";
  if (code.includes("REMOVE_CONTACT_DETAILS")) return "Remove phone numbers or links from pickup notes.";
  return fallback;
};

export async function createBookingLink(_previous: { error?: string; token?: string }, form: FormData) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return { error: "Sign in as an active owner to create a link." };
  const phone = normalizeContactPhone(String(form.get("customer_phone") ?? ""));
  if (!phone) return { error: "Enter a valid Philippine mobile number." };
  const token = newToken();
  const mode = String(form.get("mode"));
  const agreed = String(form.get("agreed_rate") ?? "").trim();
  const { error } = await db.rpc("owner_create_booking_link", {
    p_car_id: String(form.get("car_id")), p_mode: mode, p_start: String(form.get("start_date")), p_end: String(form.get("end_date")),
    p_pickup_time: String(form.get("pickup_time") ?? "") || null, p_pickup_location: String(form.get("pickup_location") ?? "") || null,
    p_itinerary: String(form.get("itinerary") ?? "") || null, p_agreed_rate: agreed ? Number(agreed) : null,
    p_customer_name: String(form.get("customer_name") ?? "").trim(), p_customer_phone: phone,
    p_hold_hours: Number(form.get("hold_hours")), p_token_hash: hashToken(token),
  });
  if (error) return { error: errorMessage(error, "Could not create this booking link. Check the vehicle and rental details.") };
  revalidatePath("/owner/booking-links");
  return { token };
}

export async function cancelBookingLink(form: FormData) {
  const db = await createClient();
  const { error } = await db.rpc("owner_cancel_booking_link", { p_link_id: String(form.get("link_id")) });
  if (error) throw new Error("This booking link cannot be cancelled now.");
  revalidatePath("/owner/booking-links");
}

export async function regenerateBookingLink(_previous: { error?: string; token?: string }, form: FormData) {
  const db = await createClient();
  const token = newToken();
  const { error } = await db.rpc("owner_regenerate_booking_link_token", { p_link_id: String(form.get("link_id")), p_token_hash: hashToken(token) });
  if (error) return { error: "This booking link can no longer be shared." };
  return { token };
}

export async function claimBookingLink(token: string, form: FormData): Promise<never> {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/b/${token}?step=reserve`)}`);
  const { data: profile } = await db.from("profiles").select("role,phone").eq("id", user.id).maybeSingle();
  if (profile?.role !== "customer") redirect(`/b/${token}?error=customer-account`);
  const phone = String(form.get("phone") ?? "").trim();
  if (!profile.phone) {
    if (!normalizeContactPhone(phone)) redirect(`/b/${token}?error=phone`);
    const { error } = await db.from("profiles").update({ phone: normalizeContactPhone(phone) }).eq("id", user.id);
    if (error) redirect(`/b/${token}?error=phone`);
  }
  if (String(form.get("accepted_policy")) !== "on") redirect(`/b/${token}?error=policy`);
  const admin = createAdminClient();
  if (!admin) redirect(`/b/${token}?error=unavailable`);
  const { data, error } = await admin.rpc("claim_owner_booking_link", {
    p_token_hash: hashToken(token), p_customer_id: user.id, p_policy_version: "2026-11-21",
  });
  if (error || !data) redirect(`/b/${token}?error=unavailable`);
  redirect(`/account/bookings/${data}/pay`);
}
