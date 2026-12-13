import { ErrorState } from "@/components/loading/ErrorState";
import { getOwnerProfile } from "../data";
import { createClient } from "@/lib/supabase/server";
import { ProfileBack } from "../ui";
import { OwnerDetailsForm } from "./form";

export const instant = false;

export default async function OwnerDetailsPage() {
  const { user, profile, owner } = await getOwnerProfile();
  const db = await createClient();
  const { data: links } = await db.from("owners").select("messenger_url,whatsapp_number,show_messenger,show_whatsapp").eq("profile_id", user.id).maybeSingle();
  return <>
    <ProfileBack />
    <h1 className="mb-4 font-heading text-2xl font-bold">Your details</h1>
    {owner ? <OwnerDetailsForm fullName={profile.full_name ?? ""} phone={owner.contact_phone ?? ""}
      messenger={links?.messenger_url ?? ""} whatsapp={links?.whatsapp_number ?? ""}
      showMessenger={links?.show_messenger ?? true} showWhatsapp={links?.show_whatsapp ?? true}
      businessName={owner.business_name ?? ""} email={user.email ?? ""} hasBusiness={owner.has_business} />
      : <ErrorState variant="connection" message="Couldn’t load your contact details." />}
  </>;
}
