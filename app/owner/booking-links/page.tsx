import Link from "next/link";
import { PageHeading } from "@/components/owner/ui";
import { BookingLinkCreate } from "@/components/owner/booking-link-create";
import { BookingLinkRow } from "@/components/owner/booking-link-row";
import { getOwnerContext } from "@/lib/owner-context";

export const instant = false;
export const metadata = { robots: { index: false, follow: false } };

export default async function OwnerBookingLinksPage() {
  const { supabase, owner } = await getOwnerContext();
  const [{ data: cars }, { data: links, error }] = await Promise.all([
    supabase.from("cars").select("id,brand,model,is_active,allows_self_drive,allows_with_driver,rates:car_rates(mode,daily_rate)").eq("owner_id",owner.id).eq("is_active",true),
    supabase.from("owner_booking_links").select("id,car_id,mode,start_date,end_date,pickup_time,agreed_daily_rate,customer_name,hold_hours,expires_at,first_opened_at,claimed_at,booking_id,cancelled_at,created_at").eq("owner_id",owner.id).order("created_at",{ascending:false}).limit(100),
  ]);
  if (error) throw new Error("Could not load your booking links.");
  const carById = new Map((cars??[]).map(car=>[car.id,`${car.brand} ${car.model}`]));
  const ids = (links??[]).map(link=>link.booking_id).filter((id):id is string=>Boolean(id));
  const bookings = ids.length ? await supabase.from("bookings").select("id,status").in("id",ids) : {data:[]};
  const bookingById = new Map((bookings.data??[]).map(row=>[row.id,row.status]));
  return <><PageHeading eyebrow="Reservations" title="Booking links" description="Create a private link for a customer you have already agreed dates and a price with." action={<Link href="/owner/bookings" className="min-h-11 rounded-xl border px-4 py-3 text-sm font-medium">All bookings</Link>}/>
    {cars?.length ? <BookingLinkCreate cars={cars as never}/> : <p className="rounded-xl border bg-white p-5 text-sm">Add an active vehicle before creating a booking link.</p>}
    <section className="mt-8"><h2 className="mb-3 text-lg font-semibold">Your links</h2>{links?.length ? <div className="space-y-3">{links.map(link=><BookingLinkRow key={link.id} link={link} vehicle={carById.get(link.car_id)??"Vehicle"} bookingStatus={bookingById.get(link.booking_id??"")??null}/>)}</div>:<p className="rounded-xl border bg-white p-5 text-sm text-slate-600">No booking links yet.</p>}</section>
  </>;
}
