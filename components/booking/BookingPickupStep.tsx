"use client";

import { MobileBookingButton, MobileNumberNotice } from "@/components/customer/mobile-number";
import Link from "next/link";
import { useState } from "react";
import { ChevronLeft } from "lucide-react";
import { BookingRequestForm } from "./BookingRequestForm";
import { BookingPolicyDialog } from "./BookingPolicyDialog";
import { ListingCancellation } from "@/components/customer/listing-cancellation";
import { dateFocus } from "@/components/customer/rental-date-picker";
import { pickupPlaces } from "@/lib/cars/pickup-places";
import { paymentPeso } from "@/lib/payment-format";
import { cancellationRule } from "@/lib/cancellation";

type Place = typeof pickupPlaces[number];
const times = [{ value: "08:00", label: "8:00 AM" }, { value: "09:00", label: "9:00 AM" }, { value: "10:00", label: "10:00 AM" }, { value: "other", label: "Other time" }] as const;
const inputClass = `mt-1 min-h-11 w-full min-w-0 rounded-xl border border-[#D6E6F7] bg-white px-3 py-2 text-base ${dateFocus}`;

type Props = {
  action: (data: FormData) => Promise<void>; from: string; to: string; back: string; pickup?: string;
  withDriver: boolean; total: number; reservation: number;
  policy: { hours: number; percent: number; pickupHour: number; policyText: string };
  deliveryAreas: { key: string; name: string; fee: number; mode: string }[];
};

function Chip({ active, label, choose }: { active: boolean; label: string; choose: () => void }) {
  return <button type="button" aria-pressed={active} onClick={choose}
    className={`min-h-11 rounded-full border px-3 text-sm font-semibold ${dateFocus} ${active ? "border-[#0A47B1] bg-[#EAF4FF] text-[#0A47B1]" : "border-[#D6E6F7] bg-white text-[#0F2342]"}`}>{label}</button>;
}

export function BookingPickupStep({ action, from, to, back, pickup, withDriver, total, reservation, policy, deliveryAreas }: Props) {
  const matchedPlace = pickupPlaces.find(place => place.toLowerCase() === pickup?.toLowerCase());
  const [place, setPlace] = useState<Place | undefined>(matchedPlace ?? (pickup ? "Other" : undefined));
  const [customPlace, setCustomPlace] = useState(matchedPlace ? "" : pickup ?? "");
  const [time, setTime] = useState("");
  const [customTime, setCustomTime] = useState("");
  const [notes, setNotes] = useState("");
  const [delivery, setDelivery] = useState(false);
  const [deliveryArea, setDeliveryArea] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const enterPlace = place === "My hotel" || place === "Other";
  const location = enterPlace ? customPlace.trim() : place ?? "";
  const pickupTime = time === "other" ? customTime : time;
  const effectiveLocation = delivery ? deliveryAddress.trim() : location;
  const fee = deliveryAreas.find(area => area.key === deliveryArea)?.fee ?? 0;
  const missing = (withDriver && (!effectiveLocation || !pickupTime || !notes.trim())) || (delivery && (!deliveryArea || !deliveryAddress.trim()));

  return <main className="min-h-[100svh] bg-[#F3F9FF] px-5 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-3 font-body text-[#0F2342] md:py-10">
    <div className="mx-auto max-w-lg">
      <Link data-page-parent href={back} className={`inline-flex min-h-11 items-center gap-1 rounded-lg text-sm font-semibold text-[#0A3D91] ${dateFocus}`}>
        <ChevronLeft size={20} aria-hidden/> Back to your dates
      </Link>
      <h1 className="mt-2 font-heading text-[28px] font-bold tracking-tight">How do you want the car?</h1>
      <p className="mt-1 text-sm text-[#5B6F89]">Choose pickup or delivery.</p>
      <MobileNumberNotice booking/>
      <BookingRequestForm action={action} amount={total} className="mt-5 space-y-4">
        <input type="hidden" name="start_date" value={from}/>
        <input type="hidden" name="end_date" value={to}/>
        <input type="hidden" name="pickup_location" value={effectiveLocation}/>
        <input type="hidden" name="delivery_requested" value={String(delivery)}/>
        <input type="hidden" name="delivery_area_key" value={deliveryArea}/>
        <input type="hidden" name="delivery_address" value={deliveryAddress}/>
        <fieldset className="grid grid-cols-2 gap-2">
          <button type="button" aria-pressed={!delivery} onClick={() => setDelivery(false)} className={`min-h-12 rounded-xl border p-3 text-sm font-semibold ${!delivery ? "border-[#0A47B1] bg-[#EAF4FF]" : "border-[#D6E6F7] bg-white"}`}>Pickup</button>
          <button type="button" disabled={!deliveryAreas.length} aria-pressed={delivery} onClick={() => setDelivery(true)} className={`min-h-12 rounded-xl border p-3 text-sm font-semibold disabled:opacity-40 ${delivery ? "border-[#0A47B1] bg-[#EAF4FF]" : "border-[#D6E6F7] bg-white"}`}>Delivery</button>
        </fieldset>
        {delivery && <section className="space-y-3 rounded-2xl border border-[#D6E6F7] bg-white p-4">
          <h2 className="text-sm font-semibold">Choose a delivery area</h2>
          <div className="flex flex-wrap gap-2">{deliveryAreas.map(area => <Chip key={area.key} active={deliveryArea === area.key} label={`${area.name}${area.fee ? ` · ₱${area.fee.toLocaleString("en-PH")}` : " · Free"}`} choose={() => setDeliveryArea(area.key)}/>)}</div>
          <label className="block text-sm font-semibold">Address or landmark
            <input maxLength={160} required type="text" value={deliveryAddress} onChange={event => setDeliveryAddress(event.target.value)} className={inputClass}/>
          </label>
          <p className="text-xs text-[#5B6F89]">Delivery fee paid directly to the owner when the car is delivered. Not part of your booking payment.</p>
          <p className="text-sm font-semibold">Delivery · {fee === 0 ? "Free" : `₱${fee.toLocaleString("en-PH")}`} <span className="font-normal text-[#5B6F89]">Estimated total with delivery · ₱{(total + fee).toLocaleString("en-PH")}</span></p>
        </section>}
        {withDriver && <input type="hidden" name="pickup_time" value={pickupTime}/>}
        {!delivery && <fieldset className="min-w-0 space-y-2 rounded-2xl border border-[#E3EEF9] bg-white p-4">
          <legend className="px-1 text-sm font-semibold">Place {!withDriver && <span className="font-normal text-[#5B6F89]">(optional)</span>}</legend>
          <div className="flex flex-wrap gap-2">
            {pickupPlaces.map(option => <Chip key={option} active={place === option} label={option}
              choose={() => setPlace(place === option && !withDriver ? undefined : option)}/>)}
          </div>
          {enterPlace && <label className="block text-sm font-medium">{place === "My hotel" ? "Hotel name" : "Pickup place"}
            <input type="text" value={customPlace} required={withDriver} onChange={event => setCustomPlace(event.target.value)} className={inputClass}/>
          </label>}
        </fieldset>}
        {withDriver && <>
          <fieldset className="min-w-0 space-y-2 rounded-2xl border border-[#E3EEF9] bg-white p-4">
            <legend className="px-1 text-sm font-semibold">Pickup time <span className="font-normal text-[#5B6F89]">(Manila)</span></legend>
            <div className="flex flex-wrap gap-2">
              {times.map(option => <Chip key={option.value} active={time === option.value} label={option.label} choose={() => setTime(option.value)}/>)}
            </div>
            {time === "other" && <label className="block text-sm font-medium">Other pickup time
              <input type="time" required value={customTime} onChange={event => setCustomTime(event.target.value)} className={inputClass}/>
            </label>}
          </fieldset>
          <label className="block text-sm font-semibold">Itinerary notes
            <textarea name="itinerary_notes" required rows={3} value={notes} onChange={event => setNotes(event.target.value)} className={inputClass}/>
          </label>
          <details className="rounded-xl border border-[#E3EEF9] bg-white p-3 text-sm">
            <summary className={`flex min-h-11 cursor-pointer items-center font-semibold ${dateFocus}`}>Rental terms</summary>
            <ListingCancellation start={from} {...policy} reservation={reservation} withDriver pickup={pickupTime}/>
          </details>
        </>}
        <div className="fixed inset-x-0 bottom-0 z-30 mx-auto grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-3 border-t border-[#E3EEF9] bg-white px-5 pt-3 pb-[max(.75rem,env(safe-area-inset-bottom))] md:static md:mx-0 md:rounded-xl md:border md:p-4">
          <p className="min-w-0 font-heading font-bold">{paymentPeso(total)} <span className="font-body text-[13px] font-medium text-[#5B6F89]">total</span></p>
          <MobileBookingButton className="w-full"><BookingPolicyDialog label="Continue" disabled={Boolean(missing)}
            className={`h-12 w-full rounded-full bg-[#0A47B1] text-sm font-semibold text-white disabled:opacity-50 ${dateFocus}`}
            summary={cancellationRule(policy.hours, policy.percent)} hours={policy.hours} policyText={policy.policyText}/></MobileBookingButton>
        </div>
      </BookingRequestForm>
    </div>
  </main>;
}
