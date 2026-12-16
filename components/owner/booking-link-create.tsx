"use client";

import { useActionState, useMemo } from "react";
import { createBookingLink } from "@/app/owner/booking-links/actions";

type Car = { id: string; brand: string; model: string; allows_self_drive: boolean; allows_with_driver: boolean; rates: { mode: string; daily_rate: number }[] };
const initial = { } as { error?: string; token?: string };
const peso = (value: number) => `₱${Math.round(value).toLocaleString("en-PH")}`;

export function BookingLinkCreate({ cars }: { cars: Car[] }) {
  const [state, action, pending] = useActionState(createBookingLink, initial);
  const start = new Date().toISOString().slice(0, 10);
  const car = cars[0];
  const daily = car?.rates[0]?.daily_rate ?? 0;
  const reserve = Math.round(daily * 0.3);
  if (state.token) return <ShareLink token={state.token} />;
  return <form action={action} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
    <label className="block text-sm font-medium">Vehicle<select name="car_id" required className="mt-1 min-h-12 w-full rounded-xl border p-3">{cars.map(item=><option key={item.id} value={item.id}>{item.brand} {item.model}</option>)}</select></label>
    <label className="block text-sm font-medium">Rental type<select name="mode" className="mt-1 min-h-12 w-full rounded-xl border p-3"><option value="self_drive">Self drive</option><option value="with_driver">With driver</option></select></label>
    <div className="grid grid-cols-2 gap-3"><label className="text-sm font-medium">Start date<input name="start_date" type="date" min={start} required className="mt-1 min-h-12 w-full rounded-xl border p-3"/></label><label className="text-sm font-medium">End date<input name="end_date" type="date" min={start} required className="mt-1 min-h-12 w-full rounded-xl border p-3"/></label></div>
    <label className="block text-sm font-medium">Pickup time<input name="pickup_time" type="time" className="mt-1 min-h-12 w-full rounded-xl border p-3"/></label>
    <label className="block text-sm font-medium">Pickup place<input name="pickup_location" maxLength={160} className="mt-1 min-h-12 w-full rounded-xl border p-3"/></label>
    <label className="block text-sm font-medium">Itinerary notes<textarea name="itinerary" maxLength={500} rows={2} className="mt-1 w-full rounded-xl border p-3"/></label>
    <label className="block text-sm font-medium">Agreed price per day <span className="font-normal text-slate-500">(optional, at least half the list price)</span><input name="agreed_rate" type="number" min="1" step="1" placeholder="Leave blank to use list price and stay discounts" className="mt-1 min-h-12 w-full rounded-xl border p-3"/></label>
    <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">List price starts at {peso(daily)} per day. Reserve amount starts at {peso(reserve)} (30% estimate).</p>
    <label className="block text-sm font-medium">Customer name<input name="customer_name" minLength={2} maxLength={80} required className="mt-1 min-h-12 w-full rounded-xl border p-3"/></label>
    <label className="block text-sm font-medium">Customer mobile<input name="customer_phone" type="tel" required placeholder="09XX XXX XXXX" className="mt-1 min-h-12 w-full rounded-xl border p-3"/></label>
    <fieldset><legend className="text-sm font-medium">Link hold time</legend><div className="mt-2 flex gap-3">{[24,48].map(hours=><label key={hours} className="flex min-h-12 flex-1 items-center gap-2 rounded-xl border px-3"><input name="hold_hours" type="radio" value={hours} defaultChecked={hours===24}/>{hours} hours</label>)}</div></fieldset>
    {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
    <button disabled={pending||!cars.length} className="min-h-12 w-full rounded-xl bg-blue-700 px-4 font-semibold text-white disabled:opacity-50">{pending?"Creating…":"Create booking link"}</button>
  </form>;
}

export function ShareLink({ token }: { token: string }) {
  const url = typeof window === "undefined" ? `/b/${token}` : `${window.location.origin}/b/${token}`;
  const message = useMemo(() => `Hi, here is your booking. Reserve here: ${url}. This link is valid for 24 hours.`, [url]);
  async function copy() { await navigator.clipboard.writeText(message); }
  return <section className="rounded-2xl border border-blue-200 bg-white p-5"><h2 className="text-lg font-semibold">Your booking link is ready</h2><p className="mt-2 break-all text-sm text-slate-600">{url}</p><textarea readOnly value={message} className="mt-3 min-h-24 w-full rounded-xl border p-3 text-sm"/><div className="mt-3 grid grid-cols-2 gap-2"><button onClick={()=>navigator.share?.({text:message,url})} className="min-h-12 rounded-xl bg-blue-700 text-white">Share</button><a href={`https://wa.me/?text=${encodeURIComponent(message)}`} className="grid min-h-12 place-items-center rounded-xl border">WhatsApp</a><a href={`fb-messenger://share/?link=${encodeURIComponent(url)}`} className="grid min-h-12 place-items-center rounded-xl border">Messenger</a><button onClick={copy} className="min-h-12 rounded-xl border">Copy message</button></div><a className="mt-4 inline-block text-sm font-semibold text-blue-700" href="/owner/booking-links">Go to booking links</a></section>;
}

