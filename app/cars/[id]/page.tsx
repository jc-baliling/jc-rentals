import { MobileBookingButton, MobileNumberNotice, MobileNumberProvider } from "@/components/customer/mobile-number";
import { phonePromptUser } from "@/lib/customer-phone";
import { PageAvatar } from "@/components/page-profile";
import { type PaymentProvider } from "@/lib/payments/providers";
import { JsonLd } from "@/components/seo/json-ld";
import { defaultShareImage, publicMetadata } from "@/lib/site/public-metadata";
import { SITE_URL } from "@/lib/site-url";
import { agentRefPattern } from "@/lib/agents/model";
import { downPaymentQuote, paymentPeso, safetyDepositCopy } from "@/lib/payment-format";
import { DateUpdateForm, ListingAvailabilityCalendar, ListingDatesConflict } from "@/components/booking/DateUpdateForm";
import { BookingPickupStep } from "@/components/booking/BookingPickupStep";
import { AvailabilityRetry } from "@/components/customer/rental-date-picker";
import { CANCELLATION_POLICY_VERSION } from "@/lib/policies/cancellation";
import { createAdminClient } from "@/lib/supabase/admin";
import type { SupabaseClient } from "@supabase/supabase-js";
import { RentalTerms } from "@/components/customer/rental-terms";
import { StayLongerPrices } from "@/components/customer/stay-longer-prices";
import { readCancellationSettings } from "@/lib/cancellation-settings";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { cookies } from "next/headers";
import type { Metadata } from "next";
import { CarFront } from "lucide-react";
import { createClient, createPublicServerClient } from "@/lib/supabase/server";
import { carPhotoUrl } from "@/lib/car-photo";
import { addCalendarDays, overlapsAvailability } from "@/lib/cars/availability";
import { rentalDays } from "@/lib/cars/date-selection";
import { readAvailability } from "@/lib/cars/read-availability";
import { CarPhotoCarousel } from "@/components/customer/car-photo-carousel";
import { PublicFooter } from "@/components/public-footer";
import { getPublicPromoCar, lowestDailyRate, normalizePromoAgentRef, publicPromoDailyRate } from "@/lib/promo/data";
import { dailyRateFor, type RateTier } from "@/lib/pricing";

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  await connection();
  const [{ id }, { ref }] = await Promise.all([params, searchParams]);
  const car = await getPublicPromoCar(id);
  if (!car) return { title: "Vehicle rental in Bohol", robots: { index: false, follow: false } };
  const name = [car.brand, car.model, car.year].filter(Boolean).join(" ");
  const title = `${name} for rent in Bohol`;
  const agentRef = normalizePromoAgentRef(firstParam(ref));
  const price = await publicPromoDailyRate(car, agentRef);
  const description = `Rent a ${name} in Bohol${price === undefined ? "" : ` from ₱${price.toLocaleString("en-PH")} per day`}. See vehicle details and check availability for your trip with Kuyog Bohol.`;
  return publicMetadata(`/cars/${id}`, title, description, {
    sharePath: agentRef ? `/cars/${id}?ref=${agentRef}` : undefined,
    image: {
      ...defaultShareImage,
      url: `/cars/${id}/opengraph-image?v=3${agentRef ? `&ref=${agentRef}` : ""}`,
      alt: title,
    },
  });
}

export const instant = false;
type Props = { params: Promise<{id:string}>; searchParams: Promise<Record<string, string | string[] | undefined>> };

function isIsoDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function manilaToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
function firstParam(value: string | string[] | undefined) { return Array.isArray(value) ? value[0] : value; }

export default function CarDetail(props: Props) {
  return <CarDetailContent {...props} />;
}

import { PublicReviews } from "@/components/reviews/PublicReviews";
import { RatingBadge } from "@/components/reviews/ReviewContent";
import { publicReviewPage } from "@/lib/reviews/public";

type CarRate = {
  mode: string; daily_rate: number; deposit_amount: number; included_hours: number | null;
  overtime_per_hour: number | null; notes: string | null; fuel_policy: string | null;
  mileage_limit: string | null; minimum_age: number | null; license_required: boolean;
  fuel_included: boolean; driver_meals_included: boolean; accommodation_included: boolean; coverage_area: string | null;
  car_rate_tiers: { min_days: number; daily_rate: number }[];
};
type Listing = {
  brand: string; model: string; year: number | null; car_type: string | null; vehicle_type: string;
  description: string | null; owner_id: string; rating_avg: number; rating_count: number;
  allows_self_drive: boolean; allows_with_driver: boolean; seats: number | null; engine_cc: number | null;
  helmets_included: number | null; transmission: string | null; fuel_type: string | null;
  car_rates: CarRate[]; car_photos: { path: string; sort_order: number }[];
};
const deliveryAreaLabels: Record<string,string> = { tagbilaran_city:"Tagbilaran City",panglao:"Panglao",dauis:"Dauis",tagbilaran_airport:"Tagbilaran Airport",panglao_airport:"Panglao Airport",tagbilaran_port:"Tagbilaran Port",tubigon_port:"Tubigon Port",loboc:"Loboc",carmen:"Carmen",baclayon:"Baclayon",corella:"Corella" };

async function CarDetailContent({ params, searchParams }: Props) {
  await connection();
  const { id } = await params;
  const query = await searchParams;
  const rawAgentRef = firstParam(query.ref);
  const requestedModeValue = firstParam(query.mode);
  const requestedMode = requestedModeValue === "driver" || requestedModeValue === "with_driver" ? "with_driver" : "self_drive";
  const rawStart = firstParam(query.from) ?? firstParam(query.start);
  const rawEnd = firstParam(query.to) ?? firstParam(query.end);
  const validDatePair = Boolean(rawStart && rawEnd && isIsoDate(rawStart) && isIsoDate(rawEnd) && rawStart >= manilaToday() && rawEnd > rawStart);
  const invalidSearchDates = Boolean(rawStart || rawEnd) && !validDatePair;
  const start = validDatePair ? rawStart : undefined;
  const end = validDatePair ? rawEnd : undefined;
  const pickup = firstParam(query.pickup)?.trim().slice(0, 80) || undefined;
  const bookingError = firstParam(query.bookingError);
  let db: SupabaseClient;
  let car: Listing | null;
  try {
    db = await createClient();
    const publicDb = createPublicServerClient();
    const result = await publicDb.from("cars").select("*,car_photos(path,sort_order),car_rates(mode,daily_rate,included_hours,overtime_per_hour,deposit_amount,notes,fuel_policy,mileage_limit,minimum_age,license_required,fuel_included,driver_meals_included,accommodation_included,coverage_area,car_rate_tiers(min_days,daily_rate))").eq("id", id).eq("is_active", true).maybeSingle<Listing>();
    if (result.error) {
      console.error(`Vehicle detail query failed: ${result.error.message} (code=${result.error.code || "none"}, status=${result.status})`);
      // Keep vehicle details available while local PostgREST metadata or migrations lag.
      const fallback = await publicDb.from("cars").select("*,car_photos(path,sort_order),car_rates(mode,daily_rate,included_hours,overtime_per_hour,deposit_amount,notes,fuel_policy,mileage_limit,minimum_age,license_required,fuel_included,driver_meals_included,accommodation_included,coverage_area)").eq("id", id).eq("is_active", true).maybeSingle();
      if (fallback.error) {
        console.error(`Vehicle fallback query failed: ${fallback.error.message} (code=${fallback.error.code || "none"}, status=${fallback.status})`);
        throw new Error(`Could not load vehicle details: ${fallback.error.message}`);
      }
      if (!fallback.data) console.error("Vehicle detail fallback found no active listing for the requested ID");
      car = fallback.data ? { ...fallback.data, car_rates: (fallback.data.car_rates ?? []).map((rate: Record<string, unknown>) => ({ ...rate, car_rate_tiers: [] })) } as Listing : null;
    } else {
      car = result.data;
      if (!car) console.error("Vehicle detail query found no active listing for the requested ID");
    }
  } catch (error) {
    console.error("Vehicle detail lookup could not start", error instanceof Error ? error.message : "unknown error");
    throw error;
  }
  if (!car) notFound();
  const { data: deliveryRows } = await db.from("public_vehicle_delivery").select("mode,area_key,fee").eq("car_id",id);
  const deliveryAreas = (deliveryRows ?? []).map(row => ({ key: row.area_key as string, name: deliveryAreaLabels[row.area_key as string] ?? row.area_key as string, fee: Number(row.fee), mode: row.mode as string }));
  const pause = await db.rpc("bookings_are_paused");
  const bookingUnavailable = pause.error || typeof pause.data !== "boolean";
  const bookingsPaused = pause.data === true;
  const [reviewPage, acceptedProviders, distribution, reviewTags, listing, reviewOwner] = await Promise.all([
    publicReviewPage(db, id, "newest"),
    db.rpc("get_owner_accepted_providers", { p_owner_id: car.owner_id }),
    db.from("public_review_distribution").select("rating,total").eq("car_id", id),
    db.from("public_review_tags").select("tag,total").eq("car_id", id).order("total", { ascending: false }),
    db.rpc("public_listing_owner",{p_car:id}),
    db.from("public_review_owners").select("business_name,rating_avg,rating_count").eq("car_id", id).maybeSingle(),
  ]);
  const paymentMethods = Array.isArray(acceptedProviders.data) ? acceptedProviders.data as { provider: PaymentProvider }[] : [];
  const reviewCount = Number(car.rating_count ?? 0);
  const reviewAverage = Number(car.rating_avg ?? 0);
  const mode = requestedMode === "with_driver" && car.allows_with_driver ? "with_driver" : requestedMode === "self_drive" && car.allows_self_drive ? "self_drive" : car.allows_with_driver ? "with_driver" : "self_drive";
  const modeUnavailable = mode !== requestedMode;

  const policy = await readCancellationSettings(car.owner_id);
  let promptUser: string | null = null;
  let signedIn = false;
  let accountRole: string | undefined;
  try {
    const { data: { user } } = await db.auth.getUser();
    if (user) {
      signedIn = true;
      const { data: profile } = await db.from("profiles").select("role,phone").eq("id", user.id).maybeSingle();
      accountRole = profile?.role;
      if ((start && end) || bookingError === "contact") promptUser = await phonePromptUser(db,user.id,profile);
    }
  } catch {
    // Booking requirements are rechecked by the server action and database RPC.
  }

  const businessAccount = Boolean(accountRole && accountRole !== "customer");
  const bookingAccessUnknown = signedIn && !accountRole;

  const today = manilaToday();
  const windowEnd = addCalendarDays(today, 120);
  const through = end && end > windowEnd ? end : windowEnd;
  const periods = await readAvailability(db, id, today, through);
  const availabilityError = periods === null;
  const dateConflict = Boolean(start && end && periods && overlapsAvailability(start, end, periods));
  const rate = car.car_rates?.find(item => item.mode === mode);
  const agentRef = rawAgentRef && agentRefPattern.test(rawAgentRef) ? rawAgentRef.toLowerCase() : undefined;
  const quote = agentRef ? await db.rpc("agent_listing_quote", { p_ref: agentRef, p_car: id, p_mode: mode })
    .maybeSingle<{ agent_name: string; daily_rate: number }>() : null;
  if (quote?.error) throw new Error("Could not calculate this referral price.");
  const agent = quote?.data;
  const days = start && end ? rentalDays(start, end) : 0;
  const rateTiers: RateTier[] = (rate?.car_rate_tiers ?? []).map(tier => ({ minDays: Number(tier.min_days), dailyRate: Number(tier.daily_rate) }));
  const tierPrice = rate ? dailyRateFor(Number(rate.daily_rate), rateTiers, days) : { rate: 0, tier: null };
  const dailyRate = rate ? Number(agent?.daily_rate ?? tierPrice.rate) : undefined;
  const appliedTier = agent ? null : tierPrice.tier;
  const datePicker = { rate: dailyRate, agentRef: agent ? agentRef : undefined, path: `/cars/${id}`, from: start, to: end, mode: mode === "with_driver" ? "driver" : "self", pickup, today, through, periods };

  const carListQuery = new URLSearchParams();
  if (start) carListQuery.set("from", start);
  if (end) carListQuery.set("to", end);
  if (requestedModeValue) carListQuery.set("mode", mode === "with_driver" ? "driver" : "self");
  if (pickup) carListQuery.set("pickup", pickup);
  const carListHref = `/cars${carListQuery.size ? `?${carListQuery.toString()}` : ""}`;
  const total = days * (dailyRate ?? 0);
  const deposit = Number(rate?.deposit_amount ?? 0);
  const photos = [...(car.car_photos ?? [])].sort((a, b) => a.sort_order - b.sort_order);
  const photoUrls = photos.map((photo) => carPhotoUrl(photo.path)).filter((photo: string | null): photo is string => Boolean(photo));
  const vehicleName = [car.brand, car.model, car.year].filter(Boolean).join(" ");
  const lowestModeTier = rateTiers.length ? [...rateTiers].sort((a, b) => a.dailyRate - b.dailyRate)[0] : null;
  const listingUrl = `${SITE_URL}/cars/${id}`;
  const lowestRate = lowestDailyRate(car, car.car_rates ?? []);
  const specs = car.vehicle_type === "motorcycle"
    ? [car.seats && `${car.seats} passengers`, car.engine_cc && `${car.engine_cc} cc`, car.helmets_included && `${car.helmets_included} helmets`, car.transmission, car.fuel_type]
    : [car.seats && `${car.seats} seats`, car.transmission, car.car_type, car.fuel_type];

  async function book(formData: FormData) {
    "use server";
    const startDate = String(formData.get("start_date") ?? "");
    const endDate = String(formData.get("end_date") ?? "");
    const pickupTime = String(formData.get("pickup_time") ?? "").trim();
    const deliveryRequested = formData.get("delivery_requested") === "true";
    const deliveryArea = String(formData.get("delivery_area_key") ?? "").trim();
    const deliveryAddress = String(formData.get("delivery_address") ?? "").trim();
    const pickupLocation = String(formData.get("pickup_location") ?? "").trim();
    const itineraryNotes = String(formData.get("itinerary_notes") ?? "").trim();
    const detailUrl = `/cars/${id}?from=${encodeURIComponent(startDate)}&to=${encodeURIComponent(endDate)}&mode=${mode === "with_driver" ? "driver" : "self"}${pickup ? `&pickup=${encodeURIComponent(pickup)}` : ""}${agentRef ? `&ref=${agentRef}` : ""}`;
    if (!isIsoDate(startDate) || !isIsoDate(endDate) || startDate < manilaToday() || endDate <= startDate) {
      redirect(`${detailUrl}&bookingError=dates`);
    }
    if (formData.get("policy_accepted") !== "1" || formData.get("policy_version") !== CANCELLATION_POLICY_VERSION) {
      redirect(`${detailUrl}&bookingError=policy#booking-summary`);
    }
    if (mode === "with_driver" && (!pickupLocation || !pickupTime || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(pickupTime) || !itineraryNotes)) {
      redirect(`${detailUrl}&bookingError=details`);
    }
    if (deliveryRequested && (!deliveryArea || !deliveryAddress || deliveryAddress.length > 160)) redirect(`${detailUrl}&bookingError=delivery`);

    const client = await createClient();
    const {data:{user}} = await client.auth.getUser();
    if (!user || !user.email_confirmed_at) redirect(`/login?next=${encodeURIComponent(detailUrl)}`);

    const { data: profile, error: profileError } = await client.from("profiles").select("role,phone").eq("id", user.id).maybeSingle();
    if (profileError) redirect(`${detailUrl}&bookingError=retry`);
    if (profile && profile.role !== "customer") redirect(`${detailUrl}&bookingError=customer_account#booking-summary`);
    if (!profile) redirect(`${detailUrl}&bookingError=customer_account#booking-summary`);
    if (!profile.phone?.trim()) redirect(`${detailUrl}&bookingError=contact#booking-summary`);

    const availability = await readAvailability(client, id, startDate, endDate);
    if (!availability) redirect(`${detailUrl}&bookingError=availability#booking-summary`);
    if (availability.some(period => period.kind !== "blocked")) redirect(`${detailUrl}&bookingError=taken#booking-summary`);
    if (availability.length) redirect(`${detailUrl}&bookingError=unavailable#booking-summary`);

    // Send only booking choices. The database insert trigger fetches the saved rate
    // and calculates the authoritative total, deposit, commission, and owner earnings.
    let referral: { ref_owner_id?: string; ref_car_id?: string; ref_src?: string } = {};
    try {
      const rawReferral = (await cookies()).get("kb_ref")?.value;
      const saved = rawReferral ? JSON.parse(rawReferral) as { o?: string; c?: string; s?: string } : null;
      const allowedSources = ["post", "story", "poster", "sticker", "cover", "share"];
      if (saved?.o && saved.c && saved.s && allowedSources.includes(saved.s)) {
        const { data: referredCar } = await client.from("cars").select("id,owner_id").eq("id", saved.c).eq("owner_id", saved.o).maybeSingle();
        if (referredCar) referral = { ref_owner_id: referredCar.owner_id, ref_car_id: referredCar.id, ref_src: saved.s };
      }
    } catch {
      // A missing or invalid attribution cookie does not block a booking.
    }

    const admin = createAdminClient();
    if (!admin) redirect(`${detailUrl}&bookingError=retry#booking-summary`);
    const { data: createdBooking, error: bookingError } = await admin.rpc(agent && agentRef ? "create_agent_delivery_policy_accepted_booking" : "create_delivery_policy_accepted_booking", {
      ...(agent && agentRef ? { p_agent_ref: agentRef, p_expected_rate: dailyRate } : {}),
      p_car_id: id, p_customer_id: user.id, p_mode: mode, p_start: startDate, p_end: endDate,
      p_pickup_time: mode === "with_driver" ? pickupTime : null,
      p_pickup_location: pickupLocation || null, p_itinerary: itineraryNotes || null,
      p_delivery_requested: deliveryRequested, p_delivery_area: deliveryRequested ? deliveryArea : null,
      p_delivery_address: deliveryRequested ? deliveryAddress : null,
      p_version: CANCELLATION_POLICY_VERSION, p_ref_owner_id: referral.ref_owner_id ?? null,
      p_ref_car_id: referral.ref_car_id ?? null, p_ref_src: referral.ref_src ?? null,
    });
    if (bookingError || !createdBooking) {
      const message = bookingError?.message ?? "";
      const conflict = bookingError?.code === "23P01" || /blocked|overlap/i.test(message);
      const listingUnavailable = /car is unavailable for bookings/i.test(message);
      const error = message.includes("AGENT_QUOTE_CHANGED") ? "agent_quote" : message.includes("AGENT_SELF_BOOKING") ? "agent_self" : message.includes("BOOKINGS_PAUSED") ? "paused" : message.includes("CUSTOMER_VERIFICATION_REQUIRED") ? "verification" : message.includes("BOOKING_POLICY_REQUIRED") ? "policy" : message.includes("CUSTOMER_ARCHIVED") ? "customer_archived" : conflict ? "taken" : listingUnavailable ? "listing" : message.includes("LICENSE_CLASS_REQUIRED") ? "license_class" : bookingError?.code === "42501" ? "documents" : "retry";
      redirect(`${detailUrl}&bookingError=${error}#booking-summary`);
    }
    redirect(`/account/bookings/${createdBooking}/pay`);
  }

  const { dueNow: reservation, balanceAtPickup, percent } = downPaymentQuote(total, policy.depositRate);
  const withDriver = mode === "with_driver";
  const hasSafetyDeposit = !withDriver && deposit > 0;
  const disabled = Boolean(availabilityError || dateConflict || !rate || !start || !end || bookingsPaused || bookingUnavailable || businessAccount || bookingAccessUnknown);
  const bookingQuery = new URLSearchParams();
  if (start && end) { bookingQuery.set("from", start); bookingQuery.set("to", end); }
  bookingQuery.set("mode", datePicker.mode);
  if (pickup) bookingQuery.set("pickup", pickup);
  if (agent && agentRef) bookingQuery.set("ref", agentRef);
  const bookingHref = `${datePicker.path}?${bookingQuery}`;
  const pickupHref = `${bookingHref}&step=pickup`;
  const reserveLabel = businessAccount ? "Customer booking only" : !start || !end ? "Choose dates" : withDriver ? "Request" : "Reserve";
  const reserveClass = "inline-flex min-h-[52px] items-center justify-center rounded-full bg-[#0A47B1] px-4 text-sm font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0A47B1] disabled:bg-[#EAF4FF] disabled:text-[#5B6F89]";
  const priceSummary = days > 0 && rate ? <div className="min-w-0">
    <p className="font-heading text-lg font-bold tabular-nums">{paymentPeso(total)}</p>
    <p className="text-[13px] text-[#5B6F89]">Down payment · {paymentPeso(reservation)}</p>
  </div> : null;
  function reserveButton(className: string) {
    return disabled ? <button type="button" disabled className={`${reserveClass} ${className}`}>{reserveLabel}</button>
      : <MobileBookingButton className={className}><Link href={pickupHref} prefetch={false} className={`${reserveClass} ${className}`}>{reserveLabel}</Link></MobileBookingButton>;
  }
  if (query.step === "pickup" && !disabled && start && end) return <MobileNumberProvider userId={promptUser}><BookingPickupStep
    key={bookingHref} action={book} from={start} to={end} back={`${bookingHref}#booking-summary`} pickup={pickup}
    withDriver={withDriver} total={total} reservation={reservation} policy={policy} deliveryAreas={deliveryAreas}/></MobileNumberProvider>;

  return <MobileNumberProvider userId={promptUser}><JsonLd data={{
    "@context": "https://schema.org",
    "@type": "Product",
    name: vehicleName,
    description: car.description?.trim() || `${vehicleName} for rent in Bohol.`,
    image: photoUrls.length ? photoUrls : undefined,
    brand: { "@type": "Brand", name: car.brand },
    url: listingUrl,
    offers: lowestRate === undefined ? undefined : {
      "@type": "Offer",
      price: lowestRate,
      priceCurrency: "PHP",
      availability: "https://schema.org/InStock",
      url: listingUrl,
    },
  }} /><main className="theme-public min-h-screen bg-white px-5 py-8 text-[#0F2342] sm:px-8 md:py-12 max-md:bg-[#F3F9FF] max-md:pt-2 max-md:font-body"><div className="mx-auto max-w-6xl max-md:flex max-md:flex-col max-md:gap-4">
    <Link data-page-parent href={carListHref} className="text-sm font-semibold text-[#0B63CE] max-md:order-first max-md:-mb-2 max-md:flex max-md:min-h-11 max-md:items-center max-md:text-[#0A3D91]">← All vehicles</Link>
    <div className="mt-4 flex flex-wrap items-end justify-between gap-3 max-md:order-2 max-md:mt-0">
      <div className="min-w-0">
        <h1 className="text-3xl font-semibold max-md:font-heading max-md:text-[28px] max-md:leading-tight max-md:font-bold md:text-4xl">{car.brand} {car.model}<span className="max-md:sr-only"> for rent in Bohol</span></h1>
        {agent && <p className="mt-2 inline-block rounded-full bg-[#EAF4FF] px-3 py-1 text-[13px] font-semibold text-[#0A3D91]">Booked through {agent.agent_name}</p>}
        <p className="mt-2 text-[13px] text-[#5B6F89]">{[car.year, ...specs].filter(Boolean).join(" · ")}</p>
        {rate && lowestModeTier && !agent && <p className="mt-2 text-[13px] font-semibold text-[#0A3D91]">From {paymentPeso(lowestModeTier.dailyRate)} per day for {lowestModeTier.minDays} days or more</p>}
      </div>
    </div>
    <div className="mt-6 grid items-start gap-7 max-md:contents lg:grid-cols-[1.45fr_0.85fr]">
      <div className="min-w-0 space-y-6 max-md:contents max-md:space-y-0 max-md:[&>*]:order-6">
        <div className="relative aspect-[16/9] overflow-hidden max-md:order-1! rounded-2xl bg-[#EAF4FF] max-md:aspect-[4/3] max-md:rounded-[22px]">{photoUrls.length ? <CarPhotoCarousel photos={photoUrls} alt={`${vehicleName} for rent in Bohol`} priority/> : <div className="car-photo-placeholder flex h-full items-center justify-center text-[#0B63CE]"><CarFront size={60} strokeWidth={1.2}/></div>}</div>

        <section className="hidden rounded-2xl border border-[#D6E6F7] bg-white p-5 md:block">
          <h2 className="mb-3 font-semibold">Availability</h2>
          <ListingAvailabilityCalendar {...datePicker}/>
        </section>

        {!agent && rateTiers.length > 0 && <StayLongerPrices baseRate={Number(rate?.daily_rate ?? 0)} tiers={rateTiers} days={days}/>}

        <RentalTerms start={start} {...policy} reservation={reservation} withDriver={withDriver} rate={rate} paymentMethods={paymentMethods}/>
        {car.description && <section className="rounded-2xl border border-blue-100 p-5">
          <h2 className="font-semibold">About this vehicle</h2><p className="mt-2 whitespace-pre-wrap break-words text-sm">{car.description}</p>
        </section>}
        {reviewOwner.data && <section className="rounded-2xl border border-blue-100 p-5">
          <h2 className="font-semibold">Listed by</h2>
          {listing.data?.slug ? <Link className="my-3 flex items-center gap-4 rounded-xl bg-blue-50 p-4" href={"/o/"+listing.data.slug+(agentRef?"?ref="+agentRef:"")}>
            <PageAvatar page={listing.data}/><span className="min-w-0 wrap-anywhere"><strong>{listing.data.business_name}</strong><br/>
            {listing.data.vehicles} vehicles in {listing.data.pickup_areas.join(", ") || "Bohol"}<br/><span className="font-semibold text-blue-800">See all vehicles from this owner &rarr;</span></span>
          </Link> : <div className="my-3 flex items-center gap-4"><PageAvatar page={{business_name:listing.data?.business_name ?? reviewOwner.data.business_name,avatar_path:null}}/><span className="wrap-anywhere">{listing.data?.business_name ?? reviewOwner.data.business_name}<br/>Local owner in Bohol</span></div>}
          <RatingBadge average={Number(reviewOwner.data.rating_avg)} count={Number(reviewOwner.data.rating_count)}/>
        </section>}
        <PublicReviews key={id + ":" + reviewCount + ":" + reviewAverage} carId={id} count={reviewCount} average={reviewAverage}
          owner={reviewOwner.data?.business_name ?? "the rental owner"} canReport={signedIn}
          distribution={distribution.data ?? []} tags={reviewTags.data ?? []} initial={reviewPage}/>
      </div>

      <aside id="booking-summary" className="h-fit scroll-mt-24 rounded-2xl border border-[#D6E6F7] bg-white p-5 shadow-[0_14px_38px_-28px_rgba(10,61,145,.5)] max-md:order-4 max-md:min-w-0 max-md:rounded-[22px] max-md:shadow-sm lg:sticky lg:top-24">
        {car.allows_self_drive && car.allows_with_driver && <nav aria-label="Rental mode" className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-[#EAF4FF] p-1">
          {([["self", "Self-drive"], ["driver", "With driver"]] as const).map(([value, label]) => {
            const params = new URLSearchParams(bookingQuery);
            params.set("mode", value);
            const active = value === datePicker.mode;
            return <Link key={value} href={`${datePicker.path}?${params}`} aria-current={active ? "true" : undefined} scroll={false}
              className={`flex min-h-11 items-center justify-center rounded-lg px-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-[#0A47B1] ${active ? "bg-white text-[#0A47B1] shadow-sm" : "text-[#5B6F89]"}`}>{label}</Link>;
          })}
        </nav>}
        {modeUnavailable && requestedMode === "with_driver" && <p className="mb-3 text-sm text-[#5B6F89]">This car is available self-drive only.</p>}
        <h2 className="mb-3 font-heading text-lg font-bold">Your dates</h2>
        <DateUpdateForm {...datePicker} invalid={invalidSearchDates}/>
        {rate && (days > 0 || hasSafetyDeposit || agent) && <div className="mt-3 border-t border-[#E3EEF9] pt-3 text-sm">
          <dl className="space-y-2">
            {days > 0 && <>
              <div className="flex justify-between gap-3"><dt>{days} {days === 1 ? "day" : "days"} × {paymentPeso(dailyRate ?? 0)}</dt><dd>{paymentPeso(total)}</dd></div>
              {appliedTier && <div className="rounded-lg bg-[#E3F7EA] px-3 py-2 text-[13px] font-semibold text-[#0B4A27]">You save {paymentPeso((Number(rate?.daily_rate ?? 0) - (dailyRate ?? 0)) * days)} with the {appliedTier.minDays}+ day price</div>}
              <div className="flex justify-between gap-3 font-semibold"><dt>Down payment ({Number(percent.toFixed(2))}%) · pay now</dt><dd>{paymentPeso(reservation)}</dd></div>
              <div className="flex justify-between gap-3 text-[#5B6F89]"><dt>Balance at pickup</dt><dd>{paymentPeso(balanceAtPickup)}</dd></div>
            </>}
            {days === 0 && agent && <div className="flex justify-between gap-3 font-semibold"><dt>Rental per day</dt><dd>{paymentPeso(dailyRate ?? 0)}</dd></div>}
            {hasSafetyDeposit && <div className="flex justify-between gap-3 font-semibold"><dt>Safety deposit · pay owner at pickup</dt><dd>{paymentPeso(deposit)}</dd></div>}
          </dl>
          {hasSafetyDeposit && <p className="mt-2 text-[13px] text-[#5B6F89]">{safetyDepositCopy}</p>}
        </div>}
        {!rate && <p role="status" className="mt-3 text-sm text-[#5B6F89]">This mode is not available for this car.</p>}
        {(availabilityError || bookingError === "availability") && <div className="mt-3"><AvailabilityRetry/></div>}
        {dateConflict && <div className="mt-3"><ListingDatesConflict {...datePicker}/></div>}
        {bookingError === "unavailable" && !dateConflict && <p role="alert" className="mt-3 rounded-xl bg-[#FDE8E8] p-3 text-sm text-[#A12A2A]">Choose different dates and try again.</p>}
        {car.vehicle_type === "motorcycle" && <div className="mt-5 rounded-xl bg-[#f5f8ff] p-4 text-[13px] leading-5 text-[#51657F]"><p className="font-semibold text-[#0F2342]">Before you ride</p><p className="mt-1">Use a verified motorcycle license class, wear a helmet, and follow the fuel and damage rules. Maximum two riders.</p></div>}
        {businessAccount && <div role="status" className="mt-5 rounded-xl bg-[#EAF4FF] p-3.5 text-[13px] leading-5 text-[#0F2342]">
          <p className="font-semibold">{accountRole === "owner" ? "Viewing as an owner" : "Viewing as an administrator"}</p>
          <p className="mt-1">Bookings are available through customer accounts.</p>
        </div>}
        {bookingAccessUnknown && <p role="status" className="mt-4 rounded-xl bg-[#fffaf0] p-3 text-sm text-[#76551b]">We couldn’t check your booking access. Refresh and try again.</p>}
        {car.vehicle_type === "motorcycle" && <div role="status" className="mt-5 rounded-xl bg-[#EAF4FF] p-4 text-[13px] leading-5 text-[#51657F]"><p className="font-semibold text-[#0F2342]">At pickup</p><p className="mt-1">Bring your original driver license and one valid ID. The owner checks them in person.</p></div>}
        {(bookingsPaused || bookingUnavailable || bookingError === "paused") && <p role="status" className="mt-4 rounded-xl bg-[#fffaf0] p-3 text-sm text-[#76551b]">{bookingsPaused || bookingError === "paused" ? "Bookings are temporarily paused" : "Booking requests are temporarily unavailable. Try again shortly."}</p>}
        <MobileNumberNotice booking fallback={bookingError === "contact"}/>
        {bookingError && bookingError !== "contact" && !(businessAccount && ["customer_account", "documents", "verification", "license_class"].includes(bookingError)) && !["paused", "availability", "unavailable"].includes(bookingError) && !(bookingError === "taken" && dateConflict) && <div role="alert" className="mt-3 rounded-xl bg-[#fff5f3] p-3 text-[13px] leading-5 text-[#9a3c30]">{bookingError === "agent_quote" ? "The price changed. Review the updated total before booking." : bookingError === "agent_self" ? "You can’t book through your own agent link. Open the listing directly to book at the owner’s rate." : bookingError === "customer_archived" ? "Your account cannot make new bookings right now. Contact us for help." : bookingError === "policy" ? "Please accept the cancellation policy to continue." : bookingError === "details" ? "Add a pickup location, pickup time, and itinerary notes to continue." : bookingError === "dates" ? "Choose valid rental dates starting today or later." : bookingError === "customer_account" ? "Bookings are available through customer accounts." : bookingError === "taken" ? "Someone just booked these dates. Please choose other dates." : bookingError === "listing" ? "This listing isn’t accepting bookings right now. Please choose another car or contact the owner." : "We couldn’t verify availability right now. Please try again."}</div>}
        <div className="mt-4 hidden items-center gap-3 md:flex">{priceSummary}{reserveButton(priceSummary ? "ml-auto" : "w-full")}</div>
      </aside>
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#E3EEF9] bg-white pt-2 pb-[max(.5rem,env(safe-area-inset-bottom))] md:hidden">
        <div className="mx-auto flex max-w-xl items-center gap-3 px-5">{priceSummary}{reserveButton(priceSummary ? "ml-auto min-w-32" : "w-full")}</div>
      </div>
    </div>
  </div></main><div className="max-md:pb-[calc(5.5rem+env(safe-area-inset-bottom))]"><PublicFooter/></div></MobileNumberProvider>;
}
