import { ErrorState } from "@/components/loading/ErrorState";
import { ScanPickupLink } from "@/components/pickup/ScanPickupLink";
import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { BookingWorkflow, type OwnerBooking } from "@/components/owner/booking-workflow";
import { PageHeading } from "@/components/owner/ui";
import { getOwnerContext } from "@/lib/owner-context";

export const instant = false;

export default async function OwnerBookingsPage() {
  const { supabase, owner } = await getOwnerContext();
  const [{ data, error }, { data: contacts, error: contactsError }, { data: history, error: historyError }] = await Promise.all([
    supabase.from("bookings").select("id, reference, start_date, end_date, days, daily_rate, list_daily_rate, tier_min_days, price_adjusted_at, price_adjusted_from_daily_rate, commission_rate, deposit_fraction, agent_id, pickup_time, pickup_location, itinerary_notes, total_price, balance_at_pickup, amount_paid_online, amount_due_now, deposit_refund_status, cancelled_at, refund_amount, commission_amount, owner_earnings, status, payment, mode, created_at, car:cars!bookings_car_id_fkey(id, brand, model, plate_number)").eq("owner_id", owner.id).order("created_at", { ascending: false }),
    supabase.from("owner_booking_contacts").select("booking_id, full_name, phone"),
    supabase.rpc("owner_pickup_history").overrideTypes<{ booking_id: string; kind: string; created_at: string; staff_name: string | null }[], { merge: false }>(),
  ]);
  if (error || contactsError) {
    const describe = (failure: typeof error) => failure
      ? [failure.code, failure.message, failure.details, failure.hint].filter(Boolean).join(" | ")
      : "ok";
    console.error(`Could not load owner bookings: bookings [${describe(error)}]; contacts [${describe(contactsError)}]`);
    if (error) throw new Error("Could not load bookings for this rental business.");
  }
  const contactByBooking = new Map((contacts ?? []).map((contact) => [contact.booking_id, contact]));
  if (historyError) console.error("Could not load pickup history", { code: historyError.code });
  const byPickup = new Map((Array.isArray(history) ? history : []).map(event => [event.booking_id, event]));
  const bookingIds = (data ?? []).map(booking => booking.id);
  const [{ data: payments }, { data: messages }] = bookingIds.length ? await Promise.all([
    supabase.from("payments").select("booking_id").in("booking_id", bookingIds),
    supabase.from("booking_messages").select("booking_id,body,created_at,sender_role").in("booking_id", bookingIds).eq("sender_role", "customer").order("created_at", { ascending: false }),
  ]) : [{ data: [] }, { data: [] }];
  const paidBookingIds = new Set((payments ?? []).map(payment => payment.booking_id));
  const latestCustomerMessage = new Map<string, string>();
  for (const message of messages ?? []) if (!latestCustomerMessage.has(message.booking_id)) latestCustomerMessage.set(message.booking_id, message.body);
  const bookings = (data ?? []).map((booking) => ({ ...booking, customer: contactByBooking.get(booking.id) ?? null, pickup_event: byPickup.get(booking.id), payment_submitted: paidBookingIds.has(booking.id), latest_customer_message: latestCustomerMessage.get(booking.id) ?? null })) as unknown as OwnerBooking[];
  const requests = bookings.filter((booking) => booking.status === "payment_review").length;

  return <><PageHeading eyebrow="Reservations" title="Bookings" description="Manage confirmed rentals and record the pickup balance when collected." action={<div className="flex flex-wrap items-center gap-2"><Link href="/owner/booking-links" className="inline-flex min-h-11 items-center rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-800">Booking links</Link><ScanPickupLink className="inline-flex min-h-11 items-center rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white">Scan pickup pass</ScanPickupLink><span className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#e1e7ef] bg-white px-3 text-[10px] font-medium text-[#6f7d91]"><CalendarDays size={13}/>{requests} deposits to review</span></div>}/><Link id="refunds" href="/owner/payments?tab=refunds" className="mb-4 inline-block rounded-lg border bg-white p-3 text-sm font-semibold">View refund queue</Link>{contactsError && <ErrorState variant="connection" message="Couldn't load customer contact details" />}<BookingWorkflow bookings={bookings} feeMode={owner.fee_mode} todayManila={new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date())}/></>;
}
