import { ScanPickupLink } from "@/components/pickup/ScanPickupLink";
import { CreditBanner, type CreditState } from "@/components/owner/credit-state";
import { bookingRevenue, earnsCommission, hasKeptFee, manilaMonth } from "@/lib/booking-revenue";
import Link from "next/link";
import { MobileDashboard, type UpcomingHandover } from "@/components/owner/mobile-dashboard";
import { ownerWorkCounts } from "@/lib/owner-work-counts";
import { ArrowRight, ArrowUpRight, CalendarDays, CarFront, CircleDollarSign, ClipboardList, Plus, Receipt, Star, MessageCircle } from "lucide-react";
import { PageHeading, StatCard, StatusPill, formatPeso, formatShortDate } from "@/components/owner/ui";
import { getOwnerContext } from "@/lib/owner-context";
import { Suspense } from "react";
import { OwnerChecklist, OwnerChecklistSkeleton } from "@/components/onboarding/owner-checklist";
import { readOwnerOnboarding } from "@/lib/onboarding/owner";
import { ownerListingIssue, type OwnerListingStatus } from "@/lib/onboarding/listing";
import { vehicleChecklistState, vehicleSetupIssues } from "@/lib/onboarding/checklist";
import { ownerHomeState } from "@/lib/owner-home-state";
import { SetupCard, type EmptyVehicle } from "@/components/owner/mobile-dashboard-empty";
import { getCurrentOrigin } from "@/lib/promo/origin";
import { carShortUrl } from "@/lib/promo/qr";
import { lowestDailyRate } from "@/lib/promo/data";

type BookingRow = {
  id: string;
  reference: string;
  start_date: string;
  end_date: string;
  total_price: number; cancel_fee_amount: number;
  owner_earnings: number;
  status: string;
  customer: { full_name: string } | null;
  car: { brand: string; model: string } | null;
};

type HandoverRow = {
  id: string; start_date: string; end_date: string; pickup_time: string | null; mode: string;
  car: BookingRow["car"];
};
const manilaDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" });
const handoverFields = "id,start_date,end_date,pickup_time,mode,car:cars!bookings_car_id_fkey(brand,model)";

export const instant = false;

type OnboardingData = Promise<Awaited<ReturnType<typeof readOwnerOnboarding>> | null>;

async function DashboardOnboarding({ onboarding, desktopOnly }: { onboarding: OnboardingData; desktopOnly: boolean }) {
  const data = await onboarding;
  return data ? <OwnerChecklist key={data.ownerId} data={data} desktopOnly={desktopOnly} /> : null;
}

async function DashboardSetup({ onboarding }: { onboarding: OnboardingData }) {
  const data = await onboarding;
  return <SetupCard setup={data && { qr: data.qr, credits: data.credits }} />;
}

export default async function OwnerOverviewPage() {
  const context = await getOwnerContext();
  const { supabase, owner, profile } = context;
  const now = new Date();
  const today = manilaDate.format(now);
  const [{ data: cars }, { data: bookings }, { data: contacts }, { data: creditState }, { data: reviewSummary }, workCounts, handovers, listingStatus, { data: messageInbox }] = await Promise.all([
    supabase.from("cars").select("id, brand, model, year, is_active, allows_self_drive, allows_with_driver, short_code, car_photos(id), car_rates(mode,daily_rate)").eq("owner_id", owner.id),
    supabase.from("bookings").select("id, reference, start_date, end_date, total_price, agent_markup_total, cancel_fee_amount, owner_earnings, status, created_at, customer_id, car:cars!bookings_car_id_fkey(brand, model)").eq("owner_id", owner.id).order("created_at", { ascending: false }).limit(100),
    supabase.from("owner_booking_contacts").select("booking_id, full_name, phone"),
    supabase.rpc("owner_credit_state", { p_owner_id: owner.id }).maybeSingle<CreditState>(),
    supabase.rpc("owner_review_counts").maybeSingle<{ rating_avg: number; rating_count: number; unanswered: number }>(),
    ownerWorkCounts(owner.id),
    supabase.from("owners")
      .select(`pickups:bookings!bookings_owner_id_fkey(${handoverFields}),returns:bookings!bookings_owner_id_fkey(${handoverFields})`)
      .eq("id", owner.id)
      .eq("pickups.status", "confirmed").gte("pickups.start_date", today)
      .order("start_date", { referencedTable: "pickups" }).order("pickup_time", { referencedTable: "pickups", nullsFirst: false }).order("id", { referencedTable: "pickups" }).limit(3, { referencedTable: "pickups" })
      .eq("returns.status", "picked_up").gte("returns.end_date", today)
      .order("end_date", { referencedTable: "returns" }).order("id", { referencedTable: "returns" }).limit(3, { referencedTable: "returns" })
      .maybeSingle<{ pickups: HandoverRow[]; returns: HandoverRow[] }>(),
    supabase.rpc("owner_listing_status").maybeSingle<OwnerListingStatus>(),
    supabase.rpc("my_booking_message_inbox"),
  ]);
  const unreadMessages = (messageInbox ?? []).reduce((sum:number,row:{unread_count:number})=>sum+Number(row.unread_count||0),0);
  if (handovers.error) console.error("Could not load upcoming owner handovers");

  const contactByBooking = new Map((contacts ?? []).map((contact) => [contact.booking_id, contact]));
  const allBookings = (bookings ?? []).map((booking) => ({ ...booking, customer: contactByBooking.get(booking.id) ?? null })) as unknown as (BookingRow & { created_at: string })[];
  const carList = cars ?? [];
  const upcoming: UpcomingHandover[] = [
    ...(handovers.data?.pickups ?? []).map(booking => ({
      id: booking.id, date: booking.start_date, time: booking.pickup_time, kind: "Pickup" as const,
      car: booking.car, customer: contactByBooking.get(booking.id) ?? null, mode: booking.mode,
    })),
    ...(handovers.data?.returns ?? []).map(booking => ({
      id: booking.id, date: booking.end_date, kind: "Return" as const,
      car: booking.car, customer: contactByBooking.get(booking.id) ?? null, mode: booking.mode,
    })),
  ];
  upcoming.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "24:00").localeCompare(b.time ?? "24:00"));
  const monthKey = manilaMonth(now);
  const { count: refundCount, error: refundError } = await supabase.from("bookings").select("id", { count: "exact", head: true }).eq("owner_id", owner.id).eq("deposit_refund_status", "owed");
  if (refundError) throw new Error("Could not load pending refunds.");
  const eligible = allBookings.filter(earnsCommission);
  const monthBookings = eligible.filter((booking) => manilaMonth(new Date(booking.created_at)) === monthKey);
  const gross = monthBookings.reduce((sum, booking) => sum + bookingRevenue(booking), 0);
  const net = monthBookings.reduce((sum, booking) => sum + Number(booking.owner_earnings), 0);
  const pendingCount = allBookings.filter((booking) => booking.status === "pending").length;
  const rate = Number(owner.commission_rate) * 100;

  const chartMonths = Array.from({ length: 6 }, (_, index) => {
    const [year, month] = monthKey.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 6 + index, 1));
    const key = manilaMonth(date);
    const amount = eligible.filter((booking) => manilaMonth(new Date(booking.created_at)) === key).reduce((sum, booking) => sum + Number(booking.owner_earnings), 0);
    return { label: new Intl.DateTimeFormat("en", { month: "short" }).format(date), amount };
  });
  const maxChart = Math.max(...chartMonths.map(({ amount }) => amount), 1);
  const recent = allBookings.slice(0, 6);
  const listingIssue = listingStatus.error ? null : ownerListingIssue(listingStatus.data);
  const emptyListingIssue = ownerListingIssue(listingStatus.data) ?? vehicleSetupIssues(carList)[0] ?? null;
  const mobileState = ownerHomeState(carList.length, recent.length, emptyListingIssue);
  const desktopChecklist = mobileState !== "normal";
  const onboarding = readOwnerOnboarding(context).catch(() => {
    console.warn("Could not load owner onboarding.");
    return null;
  });
  let emptyVehicle: EmptyVehicle | null = null;
  if (mobileState === "live_empty" || mobileState === "hidden") {
    const car = (emptyListingIssue && "vehicleId" in emptyListingIssue
      ? carList.find(car => car.id === emptyListingIssue.vehicleId)
      : carList.find(car => vehicleChecklistState([car]).ready)) ?? carList[0];
    let link = null;
    if (mobileState === "live_empty") {
      const origin = await getCurrentOrigin();
      link = car.short_code ? carShortUrl(car.short_code, "share", origin) : `${origin}/cars/${encodeURIComponent(car.id)}`;
    }
    emptyVehicle = {
      id: car.id,
      name: `${car.brand} ${car.model}`,
      dailyRate: lowestDailyRate(car, car.car_rates),
      selfDrive: car.allows_self_drive,
      withDriver: car.allows_with_driver,
      photoCount: car.car_photos.length,
      link,
    };
  }

  const refunds = refundCount ?? 0;
  const showCredits = owner.fee_mode === "credits" && creditState !== null;
  const summaryLinkClass = "group flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-blue-300 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700";

  const recentBookings = (
      <article className="overflow-hidden rounded-xl border border-[#e7ecf3] bg-white shadow-[0_2px_6px_rgba(20,42,78,.025)]"><div className="flex items-center justify-between border-b border-[#edf0f4] px-4 py-4 sm:px-5"><div><h2 className="text-sm font-semibold text-[#33445b]">Recent bookings</h2><p className="mt-1 text-[10px] text-[#8b97a8]">The latest activity across your fleet</p></div><Link href="/owner/bookings" className="text-[10px] font-semibold text-[#4b6dc4] hover:underline">See all</Link></div>
        {recent.length ? <>
          <div className="hidden overflow-x-auto sm:block"><table className="w-full min-w-[620px] text-left"><thead className="bg-[#f9fafc] text-[9px] font-medium uppercase tracking-wide text-[#8d99aa]"><tr><th className="px-5 py-3">Customer</th><th className="px-4 py-3">Vehicle</th><th className="px-4 py-3">Dates</th><th className="px-4 py-3">Amount</th><th className="px-4 py-3">Status</th></tr></thead><tbody className="divide-y divide-[#f0f2f6]">{recent.map((booking) => <tr key={booking.id} className="text-[10px] text-[#68778c]"><td className="px-5 py-3.5"><span className="font-medium text-[#42536a]">{booking.customer?.full_name || "Customer"}</span><span className="mt-0.5 block text-[9px] text-[#9aa4b2]">{booking.reference}</span></td><td className="px-4 py-3.5 text-[#53637a]">{booking.car ? `${booking.car.brand} ${booking.car.model}` : "Vehicle"}</td><td className="px-4 py-3.5">{formatShortDate(booking.start_date)}</td><td className="px-4 py-3.5 font-semibold text-[#42536a]">{formatPeso(bookingRevenue(booking))}</td><td className="px-4 py-3.5">{hasKeptFee(booking) ? "Cancelled (fee kept)" : <StatusPill status={booking.status}/>}</td></tr>)}</tbody></table></div></> : <div className="px-5 py-12 text-center"><p className="text-xs font-medium text-[#56657b]">No bookings yet</p><p className="mt-1 text-[10px] text-[#8b97a8]">Your booking activity will appear here.</p></div>}
      </article>
  );

  return <>
    <Suspense fallback={<div className={desktopChecklist ? "hidden sm:contents" : "contents"}><OwnerChecklistSkeleton /></div>}>
      <DashboardOnboarding onboarding={onboarding} desktopOnly={desktopChecklist} />
    </Suspense>
    <MobileDashboard name={(owner.business_name?.trim() || profile.full_name?.trim() || "Owner").split(/\s+/)[0]}
      now={now} today={today} deposits={workCounts.pendingBookings} requests={workCounts.bookingRequests}
      refunds={refunds} reviews={reviewSummary?.unanswered ?? 0} gross={gross} net={net} rate={rate} chartMonths={chartMonths}
      credits={showCredits ? creditState : null} upcoming={upcoming} recent={recent.slice(0, 3)}
      listingIssue={listingIssue} emptyListingIssue={emptyListingIssue} emptyVehicle={emptyVehicle}
      setup={mobileState === "no_vehicles" ? <Suspense fallback={null}><DashboardSetup onboarding={onboarding} /></Suspense> : null}
      fleet={{ total: carList.length, active: carList.filter(car => car.is_active).length }} />
    <div className="hidden sm:block">
    <PageHeading eyebrow="Owner dashboard" title={`Good morning, ${owner.business_name}`} description="Here’s how your rental business is doing today." action={<div className="flex flex-wrap gap-2"><ScanPickupLink className="inline-flex h-9 items-center rounded-lg border border-[#dfe5ed] bg-white px-3 text-[11px] font-semibold text-blue-800">Scan pickup pass</ScanPickupLink><Link href="/owner/booking-links" className="inline-flex h-9 items-center rounded-lg border border-blue-200 bg-blue-50 px-3 text-[11px] font-semibold text-blue-800">Create booking link</Link><Link href="/owner/calendar" className="inline-flex h-9 items-center gap-2 rounded-lg border border-[#dfe5ed] bg-white px-3 text-[11px] font-medium text-[#5f6f85] hover:bg-[#f8faff]"><CalendarDays size={14}/>Calendar</Link><Link href="/owner/cars?new=1" className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#2457d6] px-3.5 text-[11px] font-semibold text-white shadow-sm hover:bg-[#1d4ed8]"><Plus size={14}/>Add car</Link></div>} />

    <Link href="/owner/messages" className="mb-5 flex min-h-16 items-center gap-3 rounded-xl border border-[#D6E6F7] bg-white px-4 py-3 hover:border-[#0A47B1]"><span className="grid size-10 place-items-center rounded-xl bg-[#EAF4FF] text-[#0A47B1]"><MessageCircle size={20}/></span><span className="flex-1"><span className="block text-sm font-semibold text-[#0F2342]">Booking messages</span><span className="block text-xs text-[#5B6F89]">Reply to customers and coordinate rental details</span></span>{unreadMessages>0&&<span className="rounded-full bg-red-600 px-2 py-1 text-xs font-bold text-white">{unreadMessages>9?"9+":unreadMessages} unread</span>}<ArrowRight size={16}/></Link>
    <section aria-label="Credits, refunds and reviews" className={`mb-5 hidden gap-3 sm:grid sm:grid-cols-2 ${showCredits && reviewSummary ? "xl:grid-cols-3" : ""}`}>
      {showCredits && <CreditBanner state={creditState} className={reviewSummary ? "sm:col-span-2 xl:col-span-1" : ""} />}
      <Link href="/owner/payments?tab=refunds" className={summaryLinkClass}>
        <div className="flex items-center gap-3">
          <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${refunds ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-600"}`}><Receipt size={19} aria-hidden /></span>
          <h2 className="text-sm font-semibold text-slate-800">Refunds to send</h2>
        </div>
        <p className="mt-4 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">{refunds}</p>
        <p className="mt-1 text-sm text-slate-600">{refunds === 0 ? "No refunds waiting" : refunds === 1 ? "Refund waiting to be sent" : "Refunds waiting to be sent"}</p>
        <div className="mt-auto pt-4">
          <p className="flex min-h-11 items-center justify-between gap-2 border-t border-slate-100 pt-3 text-sm font-semibold text-blue-700 group-hover:underline">
            View refunds <ArrowRight size={16} aria-hidden />
          </p>
        </div>
      </Link>
      {reviewSummary && <Link href="/owner/reviews" className={summaryLinkClass}>
        <div className="flex items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-violet-50 text-violet-700"><Star size={19} aria-hidden /></span>
          <h2 className="text-sm font-semibold text-slate-800">Trip reviews</h2>
        </div>
        {reviewSummary.rating_count > 0 ? <>
          <p className="mt-4 text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {Number(reviewSummary.rating_avg).toFixed(1)} <span className="text-base font-medium text-slate-500">/ 5</span>
          </p>
          <p className="mt-1 text-sm text-slate-600">{reviewSummary.rating_count} {reviewSummary.rating_count === 1 ? "review" : "reviews"}</p>
          <p className={`mt-3 w-fit rounded-full px-2.5 py-1 text-xs font-medium ${reviewSummary.unanswered ? "bg-violet-50 text-violet-800" : "bg-slate-100 text-slate-600"}`}>
            {reviewSummary.unanswered > 0 ? `${reviewSummary.unanswered} awaiting reply` : "All caught up"}
          </p>
        </> : <p className="mt-4 text-sm text-slate-600">No trip reviews yet</p>}
        <div className="mt-auto pt-4">
          <p className="flex min-h-11 items-center justify-between gap-2 border-t border-slate-100 pt-3 text-sm font-semibold text-blue-700 group-hover:underline">
            {reviewSummary.unanswered > 0 ? "Reply to reviews" : "View reviews"} <ArrowRight size={16} aria-hidden />
          </p>
        </div>
      </Link>}
    </section>
    <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <StatCard title="Total vehicles" value={String(carList.length)} note={`${carList.filter((car) => car.is_active).length} active in fleet`} icon={CarFront} tone="blue"/>
      <StatCard title="Booking requests" value={String(pendingCount).padStart(2, "0")} note="Waiting for your response" icon={ClipboardList} tone="orange"/>
      <StatCard title="Gross bookings · this month" value={formatPeso(gross)} note={`${monthBookings.length} confirmed rentals`} icon={CircleDollarSign} tone="green"/>
      <StatCard title="Your earnings · this month" value={formatPeso(net)} note={`${rate}% platform fee`} icon={CircleDollarSign} tone="violet"/>
    </section>

    <section className="mt-5 grid gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(280px,.8fr)]">
      <article className="rounded-xl border border-[#e7ecf3] bg-white p-4 shadow-[0_2px_6px_rgba(20,42,78,.025)] sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-sm font-semibold text-[#33445b]">Earnings overview</h2><p className="mt-1 text-[10px] text-[#8b97a8]">Your net earnings over the last six months</p></div><Link href="/owner/earnings" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#e4e9f0] px-2.5 text-[10px] font-medium text-[#68778c] hover:bg-[#f8faff]">View report <ArrowRight size={12}/></Link></div>
        <div className="mt-6 grid grid-cols-6 gap-2 sm:gap-4">{chartMonths.map(({ label, amount }) => <div key={label} className="flex flex-col items-center"><div className="flex h-36 w-full items-end overflow-hidden rounded-t-md bg-[#f4f7fd] sm:h-44"><div className="w-full rounded-t-md bg-[#6f91e8] transition-all" style={{ height: `${Math.max(amount ? 8 : 2, (amount / maxChart) * 100)}%` }} title={formatPeso(amount)}/></div><span className="mt-2 text-[9px] text-[#8b97a8]">{label}</span></div>)}</div>
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#eef1f5] pt-4 text-[10px] text-[#7c899d]"><span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-sm bg-[#6f91e8]"/>Net earnings</span><span className="flex items-center gap-1 text-[#3c8b6a]"><ArrowUpRight size={12}/>Based on stored owner earnings</span></div>
      </article>

      <article className="rounded-xl border border-[#e7ecf3] bg-white p-4 shadow-[0_2px_6px_rgba(20,42,78,.025)] sm:p-5"><div className="flex items-start justify-between"><div><h2 className="text-sm font-semibold text-[#33445b]">Earnings breakdown</h2><p className="mt-1 text-[10px] text-[#8b97a8]">This month</p></div><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#edf2ff] text-[#4c6fc9]"><CircleDollarSign size={16}/></span></div><div className="mt-7"><p className="text-[10px] text-[#8995a6]">Total gross</p><p className="mt-1 text-2xl font-semibold tracking-tight text-[#2a3b53]">{formatPeso(gross)}</p></div><div className="my-5 h-px bg-[#edf0f4]"/><div className="space-y-3 text-[11px]"><div className="flex justify-between text-[#758298]"><span>Platform fee ({rate}%)</span><span className="font-medium text-[#45556c]">−{formatPeso(gross - net)}</span></div><div className="flex justify-between text-[#45556c]"><span>Your net earnings</span><span className="font-semibold">{formatPeso(net)}</span></div></div><Link href="/owner/earnings" className="mt-6 flex h-9 items-center justify-center gap-2 rounded-lg bg-[#f2f5fd] text-[10px] font-semibold text-[#4669c4] hover:bg-[#eaf0ff]">Open earnings report <ArrowRight size={13}/></Link></article>
    </section>

    <section className="mt-5 grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(280px,.9fr)]">
      <div className="hidden sm:flex sm:[&>article]:w-full">{recentBookings}</div>

      <article className="rounded-xl border border-[#e7ecf3] bg-white p-4 shadow-[0_2px_6px_rgba(20,42,78,.025)] sm:p-5"><div className="flex items-start justify-between"><div><h2 className="text-sm font-semibold text-[#33445b]">Fleet at a glance</h2><p className="mt-1 text-[10px] text-[#8b97a8]">Vehicle availability overview</p></div><Link href="/owner/cars" className="text-[10px] font-semibold text-[#4b6dc4] hover:underline">Manage</Link></div><div className="mt-5 space-y-3">{carList.slice(0, 4).map((car, index) => <div key={car.id} className="flex items-center gap-3 rounded-lg border border-[#eef1f5] p-2.5"><span className={`flex h-9 w-9 items-center justify-center rounded-lg ${["bg-[#edf2ff] text-[#4d6ec7]", "bg-[#edf7f1] text-[#438664]", "bg-[#fff5e8] text-[#bb8235]", "bg-[#f2efff] text-[#755eb4]"][index % 4]}`}><CarFront size={17}/></span><div className="min-w-0 flex-1"><p className="truncate text-[11px] font-semibold text-[#45556c]">{car.year ? `${car.year} ` : ""}{car.brand} {car.model}</p><p className="mt-0.5 text-[9px] text-[#8b97a8]">{car.allows_self_drive && car.allows_with_driver ? "Two rental options" : car.allows_with_driver ? "With driver" : "Self drive"}</p></div><span className={`rounded-full px-2 py-1 text-[9px] ${car.is_active ? "bg-[#edf7f1] text-[#39825f]" : "bg-[#f1f3f6] text-[#7d8999]"}`}>{car.is_active ? "Active" : "Hidden"}</span></div>)}</div>{carList.length === 0 && <div className="py-8 text-center text-[10px] text-[#8b97a8]">Add your first vehicle to get started.</div>}<Link href="/owner/cars?new=1" className="mt-4 flex h-9 items-center justify-center gap-2 rounded-lg border border-dashed border-[#d8e0eb] text-[10px] font-semibold text-[#64748a] hover:border-[#9cb1e7] hover:text-[#4567be]"><Plus size={13}/>Add a vehicle</Link></article>
    </section>
    </div>
  </>;
}
