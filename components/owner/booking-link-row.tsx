"use client";

import { useActionState } from "react";
import { cancelBookingLink, regenerateBookingLink } from "@/app/owner/booking-links/actions";

type LinkData = { id:string; car_id:string; mode:string; start_date:string; end_date:string; agreed_daily_rate:number|null; customer_name:string; hold_hours:number; expires_at:string; first_opened_at:string|null; claimed_at:string|null; booking_id:string|null; cancelled_at:string|null };
export function BookingLinkRow({link,vehicle,bookingStatus}:{link:LinkData;vehicle:string;bookingStatus:string|null}) {
  const [state,shareAction,pending]=useActionState(regenerateBookingLink,{} as {token?:string;error?:string});
  const status=link.cancelled_at?"Cancelled":link.claimed_at?(bookingStatus==="payment_review"?"Payment sent":bookingStatus==="confirmed"?"Confirmed":"Claimed"):new Date(link.expires_at)<=new Date()?"Expired":link.first_opened_at?"Opened":"Link sent";
  const dates=`${new Date(`${link.start_date}T12:00:00`).toLocaleDateString("en-PH",{month:"short",day:"numeric"})}–${new Date(`${link.end_date}T12:00:00`).toLocaleDateString("en-PH",{month:"short",day:"numeric"})}`;
  const tokenUrl=state.token&&typeof window!=="undefined"?`${window.location.origin}/b/${state.token}`:null;
  return <article className="rounded-xl border border-slate-200 bg-white p-4"><div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-semibold">{link.customer_name}</h3><p className="mt-1 text-sm text-slate-600">{vehicle} · {dates} · {link.mode==="with_driver"?"With driver":"Self drive"}</p><p className="mt-1 text-xs text-slate-500">{status}{!link.claimed_at&&!link.cancelled_at&&new Date(link.expires_at)>new Date()?` · ${link.hold_hours} hour hold`:""}</p></div><span className="rounded-full bg-slate-100 px-3 py-1 text-xs">{status}</span></div>
    {state.error&&<p role="alert" className="mt-2 text-sm text-red-700">{state.error}</p>}
    {tokenUrl&&<div className="mt-3 break-all rounded-lg bg-blue-50 p-3 text-sm"><p>{tokenUrl}</p><button className="mt-2 font-semibold text-blue-700" onClick={()=>navigator.clipboard.writeText(tokenUrl)}>Copy link</button></div>}
    <div className="mt-3 flex flex-wrap gap-2">
      {link.claimed_at&&link.booking_id&&bookingStatus==="payment_review"&&<a href={`/owner/bookings?booking=${link.booking_id}`} className="grid min-h-11 place-items-center rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white">Review payment</a>}
      {!link.claimed_at&&!link.cancelled_at&&new Date(link.expires_at)>new Date()&&<><form action={shareAction}><input type="hidden" name="link_id" value={link.id}/><button disabled={pending} className="min-h-11 rounded-lg border px-4 text-sm font-semibold">{pending?"Preparing…":"Share again"}</button></form><form action={cancelBookingLink}><input type="hidden" name="link_id" value={link.id}/><button className="min-h-11 rounded-lg border px-4 text-sm">Cancel link</button></form></>}
      {state.token&&tokenUrl&&<a className="grid min-h-11 place-items-center rounded-lg border px-4 text-sm" href={`https://wa.me/?text=${encodeURIComponent(`Hi ${link.customer_name.split(" ")[0]}, here is your booking for the ${vehicle}, ${link.start_date} to ${link.end_date}. Reserve here: ${tokenUrl}. This link is valid for ${link.hold_hours} hours.`)}`}>Send on WhatsApp</a>}
    </div>
  </article>;
}
