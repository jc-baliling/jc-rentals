"use client";

import { Lock } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { toastSuccess } from "@/lib/alerts/toast";
import { AuthSpinner } from "@/components/auth/shared";
import { useConnectionStatus } from "@/lib/connection/provider";
import { normalizeContactPhone } from "@/lib/contact/schema";
import { profileCard, profileFocus } from "../ui";
import { saveOwnerContact, saveOwnerContactLinks } from "./actions";

const input = `min-h-11 w-full rounded-lg border border-[#91AAC7] px-3 text-base ${profileFocus}`;

export function OwnerDetailsForm({ fullName, phone, messenger, whatsapp, showMessenger, showWhatsapp, businessName, email, hasBusiness }: {
  fullName: string; phone: string; messenger: string; whatsapp: string; showMessenger: boolean; showWhatsapp: boolean; businessName: string; email: string; hasBusiness: boolean;
}) {
  const [baseline, setBaseline] = useState({ fullName, phone });
  const [name, setName] = useState(fullName);
  const [mobile, setMobile] = useState(phone);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [messengerLink, setMessengerLink] = useState(messenger);
  const [whatsappNumber, setWhatsappNumber] = useState(whatsapp);
  const [messengerVisible, setMessengerVisible] = useState(showMessenger);
  const [whatsappVisible, setWhatsappVisible] = useState(showWhatsapp);
  const [linksBusy, setLinksBusy] = useState(false);
  const submitting = useRef(false);
  const offline = useConnectionStatus() === "offline";
  const changed = name.trim() !== baseline.fullName.trim()
    || (normalizeContactPhone(mobile) ?? mobile.trim()) !== (normalizeContactPhone(baseline.phone) ?? baseline.phone.trim());

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changed || offline || submitting.current || !hasBusiness) return;
    setSaved(false);
    if (!normalizeContactPhone(mobile)) {
      setError("Enter a Philippine mobile number, such as 09171234567.");
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await saveOwnerContact(name, mobile);
      if (!result.ok || result.fullName === undefined || result.mobile === undefined) throw new Error();
      setBaseline({ fullName: result.fullName, phone: result.mobile });
      setName(result.fullName);
      setMobile(result.mobile);
      setSaved(true);
      void toastSuccess("Saved");
    } catch {
      setError("We couldn’t save. Your details are unchanged.");
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  }

  return <form onSubmit={submit} aria-busy={busy} className="group flex flex-col gap-4 max-sm:min-h-[calc(100svh-8rem)]">
    <div className={`${profileCard} space-y-4`}>
      <label className="block space-y-1 text-sm font-semibold">Your name
        <input className={input} autoComplete="name" value={name} required maxLength={80} disabled={busy || !hasBusiness}
          onChange={event => { setName(event.target.value); setSaved(false); }} />
      </label>
      <label className="block space-y-1 text-sm font-semibold">Mobile number
        <input className={input} type="tel" autoComplete="tel" value={mobile} required maxLength={40} disabled={busy || !hasBusiness}
          onChange={event => { setMobile(event.target.value); setSaved(false); }} />
      </label>
      <dl className="space-y-4 text-sm">
        <div><dt className="flex items-center gap-2 font-semibold"><Lock size={15} aria-hidden />Business name</dt>
          <dd className="break-words">{businessName || "Pending"}</dd>
          <dd className="text-[#5B6F89]">Shown to customers. To change it, message us and we will update it.</dd></div>
        <div><dt className="flex items-center gap-2 font-semibold"><Lock size={15} aria-hidden />Email</dt>
          <dd className="break-all">{email}</dd>
          <dd className="text-[#5B6F89]">Your sign-in email cannot be changed here.</dd></div>
      </dl>
    </div>
    <section className={`${profileCard} space-y-4`} aria-labelledby="confirmed-contact-heading">
      <div><h2 id="confirmed-contact-heading" className="font-semibold">Contact for confirmed bookings</h2>
        <p className="mt-1 text-sm text-[#5B6F89]">Customers can see these links only after their booking is confirmed and paid.</p></div>
      <label className="block space-y-1 text-sm font-semibold">Messenger link
        <input className={input} type="url" placeholder="https://m.me/yourpage" maxLength={200} value={messengerLink} disabled={busy || linksBusy || !hasBusiness} onChange={event => setMessengerLink(event.target.value)} />
      </label>
      <label className="flex min-h-11 items-center justify-between gap-3 text-sm">Show Messenger button
        <input type="checkbox" checked={messengerVisible} disabled={busy || linksBusy || !hasBusiness} onChange={event => setMessengerVisible(event.target.checked)} />
      </label>
      <label className="block space-y-1 text-sm font-semibold">WhatsApp number
        <input className={input} type="tel" inputMode="tel" placeholder="09171234567" maxLength={20} value={whatsappNumber} disabled={busy || linksBusy || !hasBusiness} onChange={event => setWhatsappNumber(event.target.value)} />
      </label>
      <label className="flex min-h-11 items-center justify-between gap-3 text-sm">Show WhatsApp button
        <input type="checkbox" checked={whatsappVisible} disabled={busy || linksBusy || !hasBusiness} onChange={event => setWhatsappVisible(event.target.checked)} />
      </label>
      <p className="text-xs text-[#5B6F89]">Preview: Messenger · WhatsApp · Call</p>
      <button type="button" disabled={linksBusy || busy || !hasBusiness} onClick={async () => {
        setLinksBusy(true); setError("");
        try {
          const result = await saveOwnerContactLinks(messengerLink, whatsappNumber, messengerVisible, whatsappVisible);
          if (!result.ok) throw new Error(result.message);
          void toastSuccess("Saved");
        } catch (caught) {
          const message = caught instanceof Error ? caught.message : "";
          setError(message.includes("Messenger") ? "Use a Messenger link like m.me/yourpage." : message.includes("mobile") ? "Enter a Philippine mobile number, such as 09171234567." : "We couldn’t save your booking contact links.");
        } finally { setLinksBusy(false); }
      }} className={`min-h-11 w-full rounded-lg bg-[#0A47B1] px-4 text-sm font-semibold text-white disabled:opacity-50 ${profileFocus}`}>{linksBusy ? "Saving…" : "Save contact links"}</button>
    </section>
    {!hasBusiness && <p className="text-sm text-[#5B6F89]">You can save contact details once your owner business is set up.</p>}
    {offline && <p role="status" className="text-sm text-[#8A5A00]">You’re offline. Reconnect to save your details.</p>}
    {error && <p role="alert" className="rounded-lg bg-[#FDE8E8] p-3 text-sm text-[#A12A2A]">{error}</p>}
    <div className="sticky bottom-0 mt-auto space-y-2 bg-[#F3F9FF] pb-[max(.75rem,env(safe-area-inset-bottom))] pt-2 group-has-[input:focus]:static">
      {saved && <p role="status" className="rounded-lg bg-[#E3F7EA] p-3 text-sm font-semibold text-[#12703A]">Saved</p>}
      <button disabled={!changed || busy || offline || !hasBusiness} className={`flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#0A47B1] px-4 text-sm font-semibold text-white disabled:opacity-50 ${profileFocus}`}>
        {busy && <AuthSpinner />}Save changes
      </button>
    </div>
  </form>;
}
