# Owner booking link (owner creates a booking, customer reserves and downloads the pickup pass)

Spec for Codex. Design boards on the canvas: **BkLk1 to BkLk8** (mobile).
Date written: Dec 16, 2026.

## 0. The idea in one paragraph

Many owners agree dates and price with a customer in Messenger or WhatsApp. This feature lets the owner type those details into Kuyog Bohol, get a private booking link, and share it with the customer. The customer opens the link, reviews the booking without signing in, signs in with one tap only at the pay step, pays the reserve amount to the owner by QR (the existing flow), and gets the pickup pass once the owner confirms.

Kuyog Bohol does **not** message the customer. The owner shares the link himself.

## 1. Report first, then build

Before changing anything, read the code and report:

1. How a booking is created today: `create_policy_accepted_booking(...)` and `create_agent_policy_accepted_booking(...)` (called with the service client in `app/cars/[id]/page.tsx`). It needs a signed-in customer with a confirmed email, a non-empty `profiles.phone`, and the cancellation policy version. The new claim must go through the **same internals** so price, deposit, commission, owner earnings and `payment_due_at` are calculated by the same trigger (`set_booking_owner_and_earnings`).
2. How availability is read and enforced: `readAvailability`, any overlap or exclusion constraint on `bookings`, `car_blocked_dates` or similar. Links must hold dates in both the read and the write path.
3. How the stay-longer tiers (`lib/pricing.ts` `dailyRateFor`) and the owner price adjustment (`owner_adjust_booking_price`, rule: only while `awaiting_payment` with no payment submitted, at least 50% of the list price) work. Report whether the adjustment function is already built. The link's "agreed price" must reuse that same rule and function.
4. How the pay page (`app/account/bookings/[id]/pay`), the owner payment review, and the pickup pass (`app/account/bookings/[id]/pickup`) work. They are **reused unchanged**.
5. The login flow (`/login?next=`), the Google sign-in option if any, and how `next` return URLs are validated.
6. How the agent referral cookie `kb_ref` and `bookings.agent_id` interact, so links and agent bookings never mix.
7. The latest migration (latest seen: `202612130001_listing_ready_seen.sql`). Suggested file: `202612170001_owner_booking_links.sql`.
8. Read `node_modules/next/dist/docs/` for route handlers, server actions and metadata before writing code (this Next.js version has breaking changes).

Report the files you plan to change. Do not widen scope.

## 2. Rules

- Owner only. Active owners with at least one active vehicle. Not for agents, not for admin on behalf of an owner in v1.
- One link = one booking for one vehicle, one rental mode, one date range.
- The link **holds the dates** for the customer until it expires (24 or 48 hours, owner chooses, default 24), is cancelled, or is claimed. Nobody else can book or hold those dates meanwhile.
- A link is a bearer link: the first signed-in customer who reserves it claims it. The booking then belongs to that account. The owner sees the claiming customer's name on the booking, and the ID check at pickup is the protection if a link is forwarded.
- The customer cannot change the vehicle, dates, mode or price. The owner can edit or cancel the link only before it is claimed.
- Price: list price by default (including stay-longer tiers). The owner may enter an **agreed price per day**, lower than the list price and not below 50% of it. This is the same rule as the existing owner price adjustment. When an agreed price is set, no stay-longer tier is applied on top of it. Never higher than list.
- Platform fee: same as a normal booking by default (see section 3.4 for an optional setting).
- The payment flow is unchanged: customer pays the reserve amount (deposit percent, default 30%) to the owner's QR, uploads proof, owner confirms, customer gets the pickup pass. Customer money goes to the owner, never to Kuyog Bohol.
- Cancellation policy: the customer accepts the current policy version at the reserve step, same as today.
- The link page never shows the customer's phone number or the owner's phone. After confirmation the existing booking pages apply.

## 3. Database

New migration, no edits to old ones.

### 3.1 Table `owner_booking_links`

```
id uuid primary key default gen_random_uuid()
owner_id uuid not null references public.owners(id)
car_id uuid not null references public.cars(id)
mode public.rental_mode not null
start_date date not null
end_date date not null
pickup_time time
pickup_location text check (char_length(pickup_location) <= 160)
itinerary_notes text check (char_length(itinerary_notes) <= 500)
agreed_daily_rate numeric(10,2) check (agreed_daily_rate > 0)   -- null = list price
customer_name text not null check (char_length(customer_name) between 2 and 80)
customer_phone text not null                                      -- normalized, see lib/contact/schema normalizeContactPhone
token_hash text not null unique                                   -- sha256 of the token, never store the token
hold_hours int not null check (hold_hours in (24,48))
expires_at timestamptz not null
first_opened_at timestamptz
claimed_by uuid references public.profiles(id)
claimed_at timestamptz
booking_id uuid references public.bookings(id)
cancelled_at timestamptz
created_at timestamptz not null default now()
```

- Pickup details follow the same rule as normal bookings: `with_driver` requires pickup time, location and itinerary notes.
- `customer_name`, `customer_phone`, notes: run `private.contains_contact_details` on `pickup_location` and `itinerary_notes` (same as booking text fields). The phone number is stored in its own column only.
- Derived status (do not store): `active` (not claimed, not cancelled, `expires_at > now()`), `expired`, `cancelled`, `claimed`. For the owner list combine with the booking status: **Link sent** (active, never opened), **Opened** (active, `first_opened_at` set), **Payment sent** (claimed, booking `payment_review`), **Confirmed**, **Expired**, **Cancelled**.
- Indexes: `(owner_id, created_at desc)`, `(car_id, start_date, end_date)` where active-ish, unique `token_hash`.
- Add to `bookings`: `booking_source text not null default 'customer' check (booking_source in ('customer','owner_link'))` and `owner_link_id uuid references public.owner_booking_links(id)`.

### 3.2 RLS and grants

- Enable RLS. Owners can `select` their own links (through `owners.profile_id = auth.uid()`). Admins can select all.
- **No direct insert, update or delete for any client role.** All writes go through the RPCs below. `revoke all … from public, anon, authenticated` then grant only `select` to authenticated with the owner policy.
- The token hash must never be exposed in client queries: grant `select` on columns, excluding `token_hash`.

### 3.3 RPCs (security definer, `set search_path = ''`, audit-context pattern used by other owner RPCs)

- `owner_create_booking_link(p_car_id, p_mode, p_start, p_end, p_pickup_time, p_pickup_location, p_itinerary, p_agreed_rate, p_customer_name, p_customer_phone, p_hold_hours, p_token_hash)`
  - Owner of the car, car active and published, owner active and approved.
  - Dates: start today or later (Asia/Manila), end after start.
  - **Availability and hold:** lock the car row (`for update`), then reject if the dates overlap a booking that blocks dates, owner blocked dates, or another **active** link for the same car. Return a friendly error code (`dates_taken`, `dates_held`).
  - Agreed rate: if set, must be at most the list rate for that mode and at least 50% of it.
  - Limits: at most 20 active links per owner, and at most 30 links created per owner per hour.
  - The app generates the token (at least 22 random base62 characters, crypto random), sends only its SHA-256 hash to the RPC, and shows the full link once. The owner can reshare from the list: the app cannot recover the token, so **"Share again"** must either store an encrypted copy or regenerate the token (invalidating the old one). Choose regenerate: add `owner_regenerate_booking_link_token(p_link_id, p_token_hash)` for active unclaimed links, keep the same hold, extend nothing.
- `owner_cancel_booking_link(p_link_id)`: only if unclaimed. Frees the dates.
- `owner_update_booking_link(...)` is **not** needed in v1. To change anything, cancel and create a new link.
- `public.booking_link_preview(p_token_hash)` (callable by `anon` and `authenticated`): returns only what the link page may show before sign-in: owner business name, vehicle name, mode, dates, pickup time, price per day, total, reserve amount, customer **first name**, expires_at, and a `state` (`active`, `expired`, `cancelled`, `claimed`, `unavailable`). Sets `first_opened_at` once. Never returns phone numbers, ids, notes beyond pickup time and place, or the owner's contact. Rate limit by IP at the route level.
- `claim_owner_booking_link(p_token_hash, p_customer_id, p_policy_version)` (service client only, not granted to `authenticated`):
  - Lock the link row, require `active`, `expires_at > now()`.
  - Re-check availability **excluding this link's own hold**.
  - Create the booking by calling the same internal function used by `create_policy_accepted_booking` with the link's values, so the existing trigger computes everything. Set `booking_source = 'owner_link'` and `owner_link_id`.
  - If `agreed_daily_rate` is set, apply the same price adjustment function (or inline equivalent with the same checks) inside the same transaction so the customer never sees the list price.
  - Mark the link claimed (`claimed_by`, `claimed_at`, `booking_id`). Return the booking id.
  - Idempotent: a second call by the **same** customer returns the same booking id; a different customer gets `already_claimed`.
- Notify the owner (existing `public.notify`) when a link is claimed: "Maria reserved your booking link. Review her payment when it arrives." Do not notify on every open.

### 3.4 Platform fee (open question, default = same as normal)

Add an admin setting `owner_link_commission_rate` (nullable). When null, bookings with `booking_source = 'owner_link'` use the owner's normal rate (default behavior, no change). When set, `set_booking_owner_and_earnings` uses it for those bookings only. Build the setting and the trigger branch, but leave the value **null** until Jabez decides.

### 3.5 Availability reads

- Public availability for a vehicle must treat active links as unavailable dates (no customer or owner details exposed, just "unavailable").
- The owner's calendar shows held dates as "Held for <first name>".

### 3.6 Cleanup and audit

- Include the table in permanent owner deletion and customer deletion cleanup (see `202612100002_permanent_owner_deletion.sql` and `202612100003_delete_customer_linked_records.sql`). Customer fields on links of a deleted owner are removed with the links.
- Audit labels in `lib/audit/labels.ts`: "Booking link created", "Booking link cancelled", "Booking link claimed". Do not log the customer's phone in audit details.
- Expired links need no cron: every read compares `expires_at`. Optionally purge rows older than 90 days.

## 4. App

### Owner (boards BkLk1 to BkLk3)

- Entry: Owner → Bookings → **Booking links** (list screen, `BkLk3`) with a **Create booking link** button. Also add the button as a quick action on the owner dashboard.
- Form `BkLk1`: vehicle, rental type, start (date and time), end, agreed price per day (shows list price and the allowed minimum), customer name, customer mobile, hold time chips (24h or 48h). Live total and reserve amount preview computed with `lib/pricing.ts`. Sticky **Create booking link**.
- Share sheet `BkLk2`: shows the message and three actions. Use `navigator.share` when available, plus `https://wa.me/?text=…` for WhatsApp, `fb-messenger://share/?link=…` for Messenger on mobile (fall back to copy on desktop), and **Copy message**. Message text, plain English, no emoji:
  `Hi {first name}, here is your booking for the {vehicle}, {start} to {end}. Total {total}, reserve with {reserve}. Reserve here: {url}. This link is valid for {hours} hours.`
- List `BkLk3`: each row shows customer, vehicle, dates, status chip, hold time left, and the right action (Share again, Cancel link, Review payment, Create a new link).
- "Review payment" goes to the existing owner payment review for the claimed booking.

### Customer (boards BkLk4 to BkLk8)

- Route `/b/[token]` (server component). `robots: noindex`, no caching of the response (`Cache-Control: no-store`). Hash the token server side and call `booking_link_preview`.
- `BkLk4` link page: greeting with first name, vehicle, owner business name, dates, agreed price, total, reserve amount, hold countdown, the cancellation policy checkbox with a link to the policy, sticky **Sign in to reserve**.
- `BkLk5` sign in: send the customer to the existing login with `next=/b/<token>?step=reserve`. After login, if `profiles.phone` is empty show the "Confirm your mobile number" field prefilled with the link's number (editable) and save it to the profile. Keep the existing rules: email confirmed, role `customer`. A signed-in owner or admin gets the existing "use a customer account" message.
- Reserve action (server action): checks policy version, calls `claim_owner_booking_link` with the service client, then redirects to the existing pay page for the new booking.
- `BkLk6` and `BkLk7` are the **existing** booking screens after payment (waiting for the owner, then confirmed with **Download pickup pass**). Only update copy or small details if the existing screen differs from the boards. Do not rebuild them.
- `BkLk8` states for `expired`, `cancelled`, `claimed` by another account, and `unavailable`: friendly page with "Browse other vehicles". Never reveal who claimed it.
- Mobile first, 390px, tap targets at least 48px. Tablet landscape 1024 to 1279 follows the existing breakpoint contract.

## 5. Security checklist

- Token: crypto random, at least 22 characters base62, only the hash stored, never logged, never in analytics. Do not put the token in third party requests (check the referrer policy on the page: `Referrer-Policy: no-referrer`).
- Lookups by hash only. Constant time compare is not needed for a hash lookup, but rate limit `/b/[token]` per IP.
- Link preview exposes the minimum. No phone numbers, no emails, no owner contact.
- Owners cannot create links for other owners' vehicles. Customers cannot read the links table.
- The owner can only lower the price. Customers cannot change any booking field.
- Race safety: two customers claiming at once gets one winner (row lock), the other sees `already_claimed`.
- Sanitize `pickup_location` and `itinerary_notes` like existing booking text.

## 6. Tests

1. Owner creates a link: dates are held, a second link or a normal booking for the same dates fails with the right message.
2. Link expiry frees the dates without any job. Cancel frees them immediately.
3. Agreed price: above list fails, below 50% fails, valid price is stored and the claimed booking shows that price and the correct deposit.
4. No stay-longer tier is applied on top of an agreed price. With no agreed price the tier price is used.
5. Preview returns the right data signed out and never returns phone numbers or ids. First open sets `first_opened_at` once.
6. Claim: signed-in customer with phone and accepted policy creates one booking with `booking_source = 'owner_link'`, then lands on the pay page. Second claim by the same customer returns the same booking. Another customer gets `already_claimed`.
7. Claim fails for expired and cancelled links, and when dates became unavailable in the meantime.
8. Customer without phone is asked to add it. Owner and admin accounts cannot claim.
9. Commission and owner earnings match a normal booking with the same price, unless `owner_link_commission_rate` is set.
10. Owner can read only their own links. Direct insert, update and delete are denied for every role. `token_hash` is not readable.
11. Limits: 21st active link and the 31st creation in an hour are rejected.
12. Share actions: Messenger and WhatsApp URLs are encoded correctly, copy works.
13. Existing flows (normal booking, agent booking, pay page, owner confirmation, pickup pass) still pass their tests.
14. Account and owner deletion remove link rows without errors.
15. Lint and existing tests pass. Check 390px and 1024px layouts.

## 7. Out of scope (v1)

- Sending messages automatically, guest checkout without sign-in, editing a link after creation, custom message text, admin creating links for owners, links for agent bookings.

## Codex prompt

> Read `kuyog-bohol-owner-booking-link.md` and the boards BkLk1 to BkLk8. First report what you found (section 1). Then add one migration with `owner_booking_links`, the booking columns, the RPCs (create, cancel, regenerate token, preview, claim) and the availability hold. Build the owner screens (create form, share sheet, links list) and the customer route `/b/[token]` with sign-in at the reserve step, reusing the existing pay page, owner payment review and pickup pass. Reuse the existing booking creation internals and the price adjustment rule. Keep `owner_link_commission_rate` null. Run lint and tests and list what you could not verify.

## Open questions for Jabez

- Should bookings from the owner's own customers have a lower platform fee than normal? The spec builds the setting but leaves it empty.
- Hold time: is 24 or 48 hours enough, or should owners be able to type their own?
- Should a link be restricted to the phone number the owner typed (customer must sign in with a profile using that number), or is first signed-in customer fine? The spec uses first signed-in customer.
- Should the owner be able to edit a link instead of cancelling and creating a new one?
