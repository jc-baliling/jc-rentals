import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { BookingCancellationPolicy } from "@/components/customer/cancellation-policy";
import { BookingStatusChip, BookingStepper } from "@/components/customer/booking-progress";
import { CancelBookingButton, PaymentCountdown } from "@/components/customer/booking-payment-controls";
import { CopyButton } from "@/components/ui/CopyButton";
import { PaymentDisputeButton } from "@/components/customer/payment-dispute-button";
import { PaymentStatusRefresh } from "@/components/customer/payment-status-refresh";
import { BookingPaymentOptions } from "@/components/customer/booking-payment-options";
import { BookingPaymentConfirmation } from "@/components/customer/payment-confirmation";
import { DisputeList, type Dispute } from "@/components/payment-disputes";
import { customerBookingStatus } from "@/lib/customer-bookings";
import { paymentDate, paymentDeadline, paymentPeso, safetyDepositCopy } from "@/lib/payment-format";
import type { Receipt } from "@/lib/payment-receipt";
import { bookingPaymentOptions, signPaymentQr } from "@/lib/payments/qr";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const instant = false;

export default async function BookingPayPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) redirect("/login");
  const { data: booking } = await db.from("bookings")
    .select("id,reference,status,mode,agent_name,start_date,end_date,days,daily_rate,list_daily_rate,price_adjusted_at,price_adjusted_from_daily_rate,rental_starts_at,car:cars!bookings_car_id_fkey(brand,model),deposit_amount,payment_due_at,payment_resubmit_due_at,review_due_at,amount_due_now,balance_at_pickup,total_price,cancel_free_until,cancel_fee_percent,amount_paid_online,delivery_requested,delivery_area_key,delivery_address,delivery_fee")
    .eq("id", id).eq("customer_id", user.id).maybeSingle();
  if (!booking) notFound();
  const [{ data: proofs, error: proofError }, { data: receipt }, { data: disputes }, { data: pickup }, { data: refund }, { data: ownerContact }] = await Promise.all([
    db.from("payments").select("paid_at,status,method,rejection_reason,amount,reference_no").eq("booking_id", id).eq("method", "owner_qr").order("paid_at", { ascending: false }),
    db.from("payment_receipts").select("id,receipt_no,public_code,status,created_at,details").eq("booking_id", id).maybeSingle<Receipt>(),
    db.from("customer_payment_disputes").select("*").eq("booking_id", id).order("created_at").returns<Dispute[]>(),
    db.rpc("customer_booking_pickup", { p_booking_id: id }).maybeSingle<{ pickup_location: string | null; pickup_time: string | null; contact_phone: string | null }>(),
    db.from("booking_refunds").select("status,amount,due_at,refund_reference").eq("booking_id", id).maybeSingle(),
    db.rpc("customer_booking_contact", { p_booking_id: id }).maybeSingle<{ contact_phone: string | null; messenger_url: string | null; whatsapp_url: string | null; booking_ref: string | null; contact_expired: boolean }>(),
  ]);
  const now = new Date().getTime();
  const deadline = paymentDeadline(booking);
  const payBy = deadline && new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  }).format(new Date(deadline));
  const status = customerBookingStatus(booking.status, proofs);
  const confirmed = status === "confirmed";
  const hasSafetyDeposit = booking.mode === "self_drive" && booking.deposit_amount > 0;
  const inReview = status === "payment_review";
  const proof = (confirmed ? proofs?.find(payment => payment.status === "verified")
    : inReview ? proofs?.find(payment => payment.status === "pending") : undefined) ?? proofs?.[0];
  const available = !proofError && status === "awaiting_payment" && (!deadline || Date.parse(deadline) > now);
  const reviewDeadline = booking.review_due_at ?? booking.payment_due_at;
  const { data: paymentOptions } = available ? await bookingPaymentOptions(db,id) : { data: null };
  const admin = createAdminClient();
  const options = await Promise.all((paymentOptions ?? []).map(async ({ qr_path, qr_bucket, ...option }) => ({
    ...option, qrUrl: await signPaymentQr({ qr_path, qr_bucket }, admin),
  })));
  const paymentDispute = inReview || (status === "awaiting_payment" && !proofError && (!available || proof?.status === "rejected")) || status === "expired";
  const refundDispute = refund?.status === "refunded";
  const hasDispute = (kind: string) => disputes?.some((dispute) => dispute.kind === kind && dispute.status === "open");
  const adjusted = Boolean(booking.price_adjusted_at);
  const oldDailyRate = Number(booking.list_daily_rate);
  const oldTotal = oldDailyRate * Number(booking.days);

  const mobileCard = "mt-4 min-w-0 rounded-2xl border border-[#D6E6F7] bg-white p-4 md:hidden";
  const car = Array.isArray(booking.car) ? booking.car[0] : booking.car;
  const phone = pickup?.contact_phone?.replace(/[^+0-9]/g, "");
  const paid = booking.status !== "confirmed" && proof?.status === "verified" ? proof.amount : booking.amount_paid_online;

  return <main data-payment-closed={!available ? "" : undefined} className="payment-flow mx-auto w-full max-w-5xl px-0 py-2 font-body text-[#0F2342]">
    <PaymentStatusRefresh status={status} />
    {!available && <>
      <h1 className="text-2xl font-bold">{inReview ? "Proof sent" : "Booking payment"}</h1>
      {!inReview && <><BookingStepper status={status} /><BookingStatusChip status={status} />
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
          <span className="break-all">Booking reference · {booking.reference}</span>
          <CopyButton mobileTouch label="Copy reference" value={booking.reference} />
        </div>
      </>}
    </>}
    {booking.agent_name && <p className="mt-3 rounded-xl bg-[#EAF4FF] p-3 text-sm font-semibold text-[#0A3D91]">
      Booked through {booking.agent_name} · Rental total {paymentPeso(booking.total_price)}
    </p>}
    {adjusted && <section role="status" className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
      <h2 className="font-semibold">The owner lowered your price</h2>
      <p className="mt-1">{paymentPeso(oldDailyRate)} per day · {booking.days} days <span className="line-through">{paymentPeso(oldTotal)}</span></p>
      <p className="mt-1 text-lg font-bold">New total · {paymentPeso(booking.total_price)}</p>
      <p>{paymentPeso(booking.daily_rate)} per day for {booking.days} days. You save {paymentPeso(oldTotal - Number(booking.total_price))}.</p>
      {booking.status === "awaiting_payment" && <p className="mt-2">The down payment amount changed. Use the new amount when you send your payment.</p>}
    </section>}
    {!available && !confirmed && !receipt && hasSafetyDeposit && <p className="mt-4 text-sm">Safety deposit · {paymentPeso(booking.deposit_amount)}. {safetyDepositCopy}</p>}
    {available && <>
      {proof?.status === "rejected" && <div className="rounded-lg bg-amber-50 p-3 text-sm">
        <p className="font-semibold">Your proof was rejected</p>
        <p className="break-words">{proof.rejection_reason}</p>
        <p>Check your transfer history before sending any additional payment.</p>
      </div>}
      <BookingPaymentOptions options={options} bookingId={id} customerId={user.id} reference={booking.reference}
        amount={Number(booking.amount_due_now)} retry={proof?.status === "rejected"} paySummary={<>
          <section className="space-y-2 rounded-2xl bg-[#0A47B1] p-4 text-white">
            <h2 className="font-heading font-semibold">Down payment · pay now</h2>
            <p className="break-words text-4xl font-bold">{paymentPeso(booking.amount_due_now)}</p>
            <CopyButton mobileTouch label="Copy amount" value={Number(booking.amount_due_now).toFixed(2)} />
            {deadline && <><PaymentCountdown deadline={deadline} now={now} />
              <p className="text-sm">Pay by {payBy}</p></>}
          </section>
          <section aria-label="Due at pickup" className="mt-3 space-y-2 rounded-xl border border-[#D6E6F7] bg-white px-4 py-3 text-sm">
            <dl className="space-y-2">
              <div className="flex justify-between gap-3"><dt>Balance at pickup</dt><dd>{paymentPeso(booking.balance_at_pickup)}</dd></div>
              {hasSafetyDeposit && <div className="flex justify-between gap-3"><dt>Safety deposit · pay owner at pickup</dt><dd>{paymentPeso(booking.deposit_amount)}</dd></div>}
            </dl>
            {hasSafetyDeposit && <p className="text-[13px] text-[#5B6F89]">{safetyDepositCopy}</p>}
          </section>
        </>}>
        <BookingCancellationPolicy booking={booking} now={now} />
      </BookingPaymentOptions>
    </>}
    {confirmed && <section role="status" className="mt-4 space-y-1 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950 max-md:rounded-2xl max-md:bg-[#E3F7EA] max-md:text-[#12703A]">
      <h2 className="font-semibold">Payment confirmed</h2>
      <p>Down payment received · {paymentPeso(paid)}</p>
      <p className="hidden md:block">Balance at pickup · {paymentPeso(booking.balance_at_pickup)}</p>
      {!receipt && hasSafetyDeposit && <p className="hidden md:block">Safety deposit · {paymentPeso(booking.deposit_amount)}. {safetyDepositCopy}</p>}
    </section>}
    {["cancelled", "completed", "expired"].includes(booking.status) && <p role="status" className="mt-4 text-sm">This booking is {booking.status}. You can still view its payment and refund records here.</p>}
    {inReview && <section role="status" className="mt-4 space-y-3 rounded-2xl border border-[#D6E6F7] bg-white p-4 text-sm">
      <span aria-hidden="true" className="inline-grid size-11 place-items-center rounded-full bg-[#E3F7EA] text-2xl text-[#12703A]">✓</span>
      <p>The owner is checking your payment. We’ll email you and send a notification.</p>
      <dl className="space-y-2 rounded-xl bg-[#F3F9FF] p-3">
        <div><dt className="font-semibold">Amount</dt><dd>{paymentPeso(proof?.amount ?? booking.amount_due_now)}</dd></div>
        <div><dt className="font-semibold">Reference</dt><dd className="break-all">{proof?.reference_no ?? booking.reference}</dd></div>
        {reviewDeadline && <div><dt className="font-semibold">Owner replies by</dt><dd>{paymentDate(reviewDeadline)}</dd></div>}
      </dl>
      <p className="text-[#5B6F89]">This page updates by itself. Pull down to refresh.</p>
      <Link href={`/account/bookings#trip-${id}`} className="flex min-h-[52px] items-center justify-center rounded-full bg-[#0A47B1] px-4 font-semibold text-white">View my booking</Link>
      <Link href={`/account/bookings/${id}/messages`} className="flex min-h-11 items-center justify-center font-semibold text-[#0A47B1] underline">Message the owner</Link>
    </section>}
    {confirmed && <>
      <section className={mobileCard}>
        <h2 className="font-heading font-semibold">Your trip</h2>
        {car && <p className="mt-2 font-semibold">{car.brand} {car.model}</p>}
        <p className="mt-1 text-sm">{booking.start_date} to {booking.end_date}</p>
        <dl className="mt-3 space-y-2 text-sm">
          <div className="flex justify-between gap-2"><dt>Down payment paid</dt><dd>{paymentPeso(paid)}</dd></div>
          <div className="flex justify-between gap-2"><dt>Balance at pickup</dt><dd>{paymentPeso(booking.balance_at_pickup)}</dd></div>
          {hasSafetyDeposit && <div className="flex justify-between gap-2"><dt>Safety deposit · pay owner at pickup</dt><dd>{paymentPeso(booking.deposit_amount)}</dd></div>}
        </dl>
        {hasSafetyDeposit && <p className="mt-2 text-sm text-[#5B6F89]">{safetyDepositCopy}</p>}
      </section>
      {booking.delivery_requested && <section className={mobileCard}><h2 className="font-heading font-semibold">Delivery</h2><p className="mt-2 text-sm">{booking.delivery_area_key?.replaceAll("_"," ")} · {booking.delivery_address}</p><p className="mt-1 text-sm font-semibold">{Number(booking.delivery_fee)===0?"Free":`${paymentPeso(booking.delivery_fee)} paid directly to the owner`}</p>{Number(booking.delivery_fee)>0&&<p className="mt-1 text-xs text-[#8A5A00]">Pay {paymentPeso(booking.delivery_fee)} to the owner when the car arrives.</p>}</section>}
      <section className={mobileCard}>
        <h2 className="font-heading font-semibold">Contact your owner</h2>
        {ownerContact?.contact_expired && <p className="mt-2 text-sm text-[#5B6F89]">Contact details are no longer shown for this booking.</p>}
        <div className="mt-3 grid gap-2">
          {ownerContact?.messenger_url && <a target="_blank" rel="noopener noreferrer" className="flex min-h-12 items-center justify-center rounded-lg bg-[#0A47B1] px-3 text-sm font-semibold text-white" href={ownerContact.messenger_url}>Messenger</a>}
          {ownerContact?.whatsapp_url && <a target="_blank" rel="noopener noreferrer" className="flex min-h-12 items-center justify-center rounded-lg border border-[#168F4C] px-3 text-sm font-semibold text-[#12703A]" href={ownerContact.whatsapp_url}>WhatsApp</a>}
          {phone && <a className="flex min-h-12 items-center justify-center rounded-lg border border-[#D6E6F7] px-3 text-sm font-semibold text-[#0A3D91]" href={`tel:${phone}`}>Call owner</a>}
        </div>
        {(ownerContact?.messenger_url || ownerContact?.whatsapp_url || phone) && <p className="mt-3 text-xs text-[#8A5A00]">Please keep payments on Kuyog Bohol. Never send money outside the app.</p>}
        <h3 className="mt-4 font-heading font-semibold">Pickup</h3>
        <p className="mt-2 break-words text-sm">{pickup?.pickup_location || "Arrange pickup with the rental owner"}{pickup?.pickup_time && ` · ${pickup.pickup_time.slice(0, 5)} Manila time`}</p>
        <p className="mt-2 text-sm text-[#5B6F89]">Bring your government ID{booking.mode === "self_drive" && " and driver’s license"}.</p>
        <div className="flex flex-wrap gap-x-4">
          {phone && <a className="inline-flex min-h-11 items-center text-sm font-semibold text-[#0A3D91] underline" href={`sms:${phone}`}>Message owner</a>}
          {pickup?.pickup_location && <a className="inline-flex min-h-11 items-center text-sm font-semibold text-[#0A3D91] underline" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pickup.pickup_location)}`}>Directions</a>}
        </div>
      </section>
      {booking.status === "confirmed" && <Link prefetch={false} href={`/account/bookings/${id}/pickup`} className="mt-4 flex h-[52px] items-center justify-center rounded-full bg-[#0A47B1] px-4 text-sm font-semibold text-white md:hidden">Show my pickup pass</Link>}
      {receipt?.status === "valid" && <a href={`/api/receipts/${receipt.id}/pdf`} download className="mt-2 flex min-h-11 items-center justify-center rounded-full border border-[#D6E6F7] text-sm font-semibold text-[#0A3D91] md:hidden">Download receipt</a>}
    </>}
    {!["confirmed", "picked_up", "returned", "completed"].includes(booking.status) && ["awaiting_payment", "payment_review"].includes(booking.status) && <section className={mobileCard}>
      <h2 className="font-heading font-semibold">Contact your owner</h2><p className="mt-2 text-sm text-[#5B6F89]">🔒 Owner contact unlocks after confirmation</p>
    </section>}
    {["awaiting_payment", "payment_review", "confirmed"].includes(booking.status) && booking.rental_starts_at
      && now < Date.parse(booking.rental_starts_at) && <CancelBookingButton id={id} reference={booking.reference} />}
    {!available && status === "awaiting_payment" && <p role="status" className="mt-4 text-sm">{proofError ? "We couldn’t check your payment status. Please try again in a moment." : "The payment window has passed."}</p>}
    {pickup && <section className={`mt-4 rounded-xl border bg-white p-4 text-sm ${confirmed ? "hidden md:block" : ""}`}>
      <h2 className="font-semibold">Pickup details</h2>
      <p>{pickup.pickup_location || "Arrange pickup with the rental owner"}{pickup.pickup_time && ` · ${pickup.pickup_time.slice(0, 5)} Manila time`}</p>
      {pickup.contact_phone && <p>Owner contact · <a className="text-blue-800 underline" href={`tel:${pickup.contact_phone.replace(/[^+0-9]/g, "")}`}>{pickup.contact_phone}</a></p>}
    </section>}
    {receipt && <div className={confirmed && receipt.status === "valid" ? "hidden md:contents" : "contents"}><BookingPaymentConfirmation receipt={receipt} /></div>}
    {refund && <section className="mt-4 space-y-1 rounded-xl border bg-white p-4 text-sm">
      <h2 className="font-semibold">Refund · {paymentPeso(refund.amount)}</h2>
      <p className="capitalize">{refund.status}{refund.status === "owed" && ` · Due ${paymentDate(refund.due_at)} Manila time`}</p>
      {refund.refund_reference && <p className="break-words">Refund reference · {refund.refund_reference}</p>}
      {refundDispute && !hasDispute("refund_not_received") && <PaymentDisputeButton bookingId={id} kind="refund_not_received" />}
    </section>}
    {paymentDispute && !hasDispute("paid_not_confirmed") && <>
      <div className={inReview ? "hidden md:contents" : "contents"}><PaymentDisputeButton bookingId={id} kind="paid_not_confirmed"
        availableAt={inReview && proof?.paid_at ? new Date(Date.parse(proof.paid_at) + 7_200_000).toISOString() : undefined} /></div>
      {inReview && reviewDeadline && Date.parse(reviewDeadline) <= now && <section className={mobileCard}>
        <h2 className="font-heading font-semibold">Owner not responding?</h2>
        <PaymentDisputeButton bookingId={id} kind="paid_not_confirmed" />
      </section>}
    </>}
    {receipt?.status === "valid" && !hasDispute("wrong_amount") && <div><PaymentDisputeButton bookingId={id} kind="wrong_amount" /></div>}
    <DisputeList disputes={disputes ?? []} role="customer" />
    <Link href={`/contact?topic=payment&ref=${encodeURIComponent(booking.reference)}`} className="mt-5 inline-block text-sm font-semibold text-blue-800 underline">Need help with this payment?</Link>
  </main>;
}
