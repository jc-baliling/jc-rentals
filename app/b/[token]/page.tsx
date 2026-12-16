import Link from "next/link";
import { headers } from "next/headers";
import { connection } from "next/server";
import { createHash } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { claimBookingLink } from "@/app/owner/booking-links/actions";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const metadata = { title: "Your reservation", robots: { index: false, follow: false }, referrer: "no-referrer" as const };
const ipHits = new Map<string,{count:number;until:number}>();
type Preview={state:string;owner_name:string;vehicle:string;mode:string;start_date:string;end_date:string;pickup_time:string|null;pickup_location:string|null;daily_rate:number;total:number;reserve:number;first_name:string;expires_at:string};
const labels:Record<string,string>={expired:"This booking link has expired.",cancelled:"This booking link was cancelled.",claimed:"This booking link has already been reserved.",unavailable:"This booking link is unavailable."};

export default async function BookingLinkPage({params,searchParams}:{params:Promise<{token:string}>;searchParams:Promise<{step?:string;error?:string}>}) {
  await connection();
  const [{token},{step,error},requestHeaders]=await Promise.all([params,searchParams,headers()]);
  if(!/^[A-Za-z0-9]{22,80}$/.test(token)) return <Unavailable message={labels.unavailable}/>;
  const ip=requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim()??"unknown"; const now=Date.now(); const entry=ipHits.get(ip);
  if(entry&&entry.until>now&&entry.count>=40) return <Unavailable message="Please wait a moment before opening another link."/>;
  ipHits.set(ip,entry&&entry.until>now?{count:entry.count+1,until:entry.until}:{count:1,until:now+60000});
  const admin=createAdminClient(); if(!admin) return <Unavailable message={labels.unavailable}/>;
  const hash=createHash("sha256").update(token).digest("hex");
  const {data}=await admin.rpc("booking_link_preview",{p_token_hash:hash}); const preview=data as Preview|null;
  if(!preview||preview.state!=="active") return <Unavailable message={labels[preview?.state??""]??labels.unavailable}/>;
  const db=await createClient(); const {data:{user}}=await db.auth.getUser();
  const {data:profile}=user?await db.from("profiles").select("role,phone").eq("id",user.id).maybeSingle():{data:null};
  const reserve=claimBookingLink.bind(null,token);
  const currency=(n:number)=>`₱${Number(n).toLocaleString("en-PH")}`;
  return <main className="mx-auto min-h-screen max-w-lg bg-white px-5 py-8"><p className="text-sm text-blue-700">Booking reserved for {preview.first_name}</p><h1 className="mt-2 text-2xl font-semibold">{preview.vehicle}</h1><p className="mt-1 text-slate-600">{preview.owner_name}</p><section className="mt-6 space-y-3 rounded-2xl bg-slate-50 p-4 text-sm"><p>{preview.start_date} to {preview.end_date} · {preview.mode==="with_driver"?"With driver":"Self drive"}</p>{preview.pickup_time&&<p>Pickup time: {preview.pickup_time}</p>}{preview.pickup_location&&<p>Pickup place: {preview.pickup_location}</p>}<p>Daily price: {currency(preview.daily_rate)}</p><p>Total: {currency(preview.total)}</p><p className="font-semibold">Reserve amount: {currency(preview.reserve)}</p><p>Link expires {new Date(preview.expires_at).toLocaleString("en-PH")}</p></section>
    {step==="reserve"&&user&&profile?.role==="customer"?<form action={reserve} className="mt-6 space-y-4">{!profile.phone&&<label className="block text-sm">Confirm your mobile number<input name="phone" type="tel" required placeholder="09XX XXX XXXX" className="mt-2 min-h-12 w-full rounded-xl border p-3"/></label>}<label className="flex items-start gap-3 text-sm"><input name="accepted_policy" type="checkbox" required className="mt-1 size-5"/>I accept the <Link className="text-blue-700 underline" href="/terms#cancellation">cancellation policy</Link>.</label>{error&&<p role="alert" className="text-sm text-red-700">{error==="policy"?"Accept the cancellation policy to continue.":"Check your account and mobile number, then try again."}</p>}<button className="min-h-12 w-full rounded-xl bg-blue-700 font-semibold text-white">Continue to payment</button></form>:step==="reserve"&&user?<p className="mt-5 rounded-xl bg-amber-50 p-4 text-sm">Please use a customer account to reserve this booking.</p>:<div className="mt-6"><Link href={user?`/b/${token}?step=reserve`:`/login?next=${encodeURIComponent(`/b/${token}?step=reserve`)}`} className="grid min-h-12 place-items-center rounded-xl bg-blue-700 font-semibold text-white">Sign in to reserve</Link><p className="mt-3 text-center text-xs text-slate-500">Your payment goes directly to the vehicle owner.</p></div>}
  </main>;
}
function Unavailable({message}:{message:string}) { return <main className="mx-auto max-w-lg px-5 py-20 text-center"><h1 className="text-xl font-semibold">{message}</h1><Link className="mt-5 inline-block rounded-xl bg-blue-700 px-5 py-3 text-white" href="/cars">Browse other vehicles</Link></main>; }
