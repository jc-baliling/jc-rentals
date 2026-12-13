"use server";

import { revalidatePath } from "next/cache";
import { normalizeContactPhone } from "@/lib/contact/schema";
import { createClient } from "@/lib/supabase/server";

export async function saveOwnerContact(name: string, phone: string) {
  if (typeof name !== "string" || typeof phone !== "string") return { ok: false };
  const fullName = name.trim();
  const mobile = normalizeContactPhone(phone);
  if (!fullName || [...fullName].length > 80 || !mobile) return { ok: false };
  const db = await createClient();
  const { error } = await db.rpc("owner_update_contact", { p_full_name: fullName, p_phone: mobile });
  if (error) return { ok: false };
  revalidatePath("/owner/profile");
  revalidatePath("/owner/profile/details");
  return { ok: true, fullName, mobile };
}

export async function saveOwnerContactLinks(messenger: string, whatsapp: string, showMessenger: boolean, showWhatsapp: boolean) {
  if (typeof messenger !== "string" || typeof whatsapp !== "string") return { ok: false };
  const db = await createClient();
  const { error } = await db.rpc("owner_save_contact_links", {
    p_messenger_url: messenger.trim() || null,
    p_whatsapp_number: whatsapp,
    p_show_messenger: showMessenger,
    p_show_whatsapp: showWhatsapp,
  });
  if (error) return { ok: false, message: error.message };
  revalidatePath("/owner/profile/details");
  return { ok: true };
}
