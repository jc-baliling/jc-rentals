# Owner contact links (confirmed bookings only) and per-vehicle delivery

Spec for Codex. Design boards on the canvas: **CtOw1, CtCu1, CtCu2** (contact) and **DlOw1, DlOw2, DlOw3, DlCu1–DlCu5** (delivery). All mobile.
Date written: Dec 13, 2026. Two features, build **Part A first**, then Part B.

## 0. Report first, then build

Before changing anything, read the code and report:

1. How `public.customer_booking_pickup(p_booking_id)` works today (migration `202611210004_qr_payment_hardening.sql`). It returns `pickup_location`, `pickup_time` and the owner's `contact_phone` only when the booking status is `confirmed`, `picked_up`, `returned` or `completed` **and** `amount_paid_online > 0`. Part A reuses exactly this gate.
2. Where `owners.contact_phone` is edited (`app/(owner-profile)/owner/profile/details`) and shown to customers (`app/account/bookings/[id]/pay/page.tsx`, `components/customer/dashboard-home.tsx`).
3. The existing `private.contains_contact_details(body, strict_page)` function (migration `202612120001_owner_public_pages.sql`). Do not weaken it. Delivery area names and addresses must not be used to leak contact details.
4. The booking insert grant and policy, and the trigger `set_booking_owner_and_earnings` (computes daily rate, total, commission, owner earnings, amount due). Delivery must **not** change these numbers.
5. How `cars` rows are edited (`app/owner/cars/[carId]`), and how `pickup_locations` and `bookings.pickup_location_id` differ from delivery (they are the owner's handover points, not delivery).
6. Latest migration file name. Suggested new files: `202612140001_owner_contact_links.sql` and `202612140002_vehicle_delivery.sql` (renumber after the real latest).
7. Read `node_modules/next/dist/docs/` for any route, action or form API you use (this Next.js version has breaking changes).

Report files you plan to change. Do not widen scope.

## Decisions already made by Jabez

- Delivery is set **per vehicle**, with an **Apply to all my vehicles** option.
- The delivery fee is **between the owner and the customer**. The platform does not collect it, does not charge commission on it, and does not add it to the booking total or down payment.

---

# Part A. Owner contact links

## A1. Rules

- Owner can add a **Messenger link** and a **WhatsApp number**, each with an on/off switch.
- Customers see them **only on their own confirmed booking**, using the same gate as `customer_booking_pickup` (status in `confirmed, picked_up, returned, completed` and `amount_paid_online > 0`).
- Never on the car page, owner public page, listings, messages, emails sent before confirmation, or public APIs.
- Hide them **7 days after the rental end date** (setting `owner_contact_visible_days_after_end`, default 7). After that the card shows "Contact details are no longer shown for this booking."
- The existing `contact_phone` keeps its current behavior. The new card groups Messenger, WhatsApp and call in one place (CtCu1).
- Not shown for cancelled, refunded or rejected bookings.

## A2. Database

Add to `public.owners`:

- `messenger_url text` with check: null or matches `^https://(m\.me|www\.facebook\.com|facebook\.com|fb\.com|web\.facebook\.com)/[A-Za-z0-9._\-/?=&]+$`, length ≤ 200.
- `whatsapp_number text` stored as digits with country code, e.g. `639171234567`. Check: null or `^639\d{9}$`. Normalize in the action from `0917…`, `+63917…`, `917…`.
- `show_messenger boolean not null default true`, `show_whatsapp boolean not null default true`.

Owners already update their own row through the existing profile flow. Follow the same pattern (RLS, audit trigger, `lib/audit/labels.ts` labels: "Messenger link", "WhatsApp number").

Extend (do not break) the booking contact RPC. Preferred: create `public.customer_booking_contact(p_booking_id uuid)` with the same gate as `customer_booking_pickup`, plus the 7 day window, returning:

```
contact_phone text, messenger_url text, whatsapp_url text, booking_ref text
```

- `whatsapp_url` is built in SQL as `https://wa.me/<number>?text=<urlencoded "Hi, I booked KB-xxxx on Kuyog Bohol.">` and only when `show_whatsapp` and a number exist. `messenger_url` only when `show_messenger`.
- `security definer`, `set search_path = ''`, `where b.customer_id = auth.uid()`, `revoke all … from public, anon, authenticated; grant execute … to authenticated;`.
- Keep `customer_booking_pickup` unchanged to avoid regressions.
- No select policy or view may expose `messenger_url` or `whatsapp_number` to anon or to customers directly. Verify that the existing `owners` select policies do not already expose all columns to customers; if they do, move the new fields to a separate table `owner_contact_links (owner_id pk, messenger_url, whatsapp_number, show_messenger, show_whatsapp)` with owner-only RLS, and read through the RPC only. Report which route you chose.

## A3. App

- Owner: new section **Contact for confirmed bookings** on the owner details page (`CtOw1`): two inputs, two toggles, helper text, and a small preview of the customer button. Save button sticky at the bottom. Validate on the server too and show friendly errors ("Use a Messenger link like m.me/yourpage").
- Customer: **Contact your owner** card on the confirmed booking page (`app/account/bookings/[id]/…`) with Messenger, WhatsApp and Call buttons (`CtCu1`). Show only buttons that exist. Warning note: "Please keep payments on Kuyog Bohol. Never send money outside the app."
- Before confirmation: show the locked card (`CtCu2`) with the lock icon and "Owner contact unlocks after confirmation". It must not contain any real contact data.
- Open links with `target="_blank" rel="noopener noreferrer"`.
- Dashboard hero (`components/customer/dashboard-home.tsx`) may keep the phone link as it is.
- Do not add the contact to the booking messages screen.

## A4. Audit and safety

- Changing contact links is audited like other owner profile changes.
- Do not log the full contact values in analytics.
- Admin can see the owner's links on the admin owner page (read only).

## A5. Tests (Part A)

1. Owner saves a valid Messenger link and WhatsApp number (all accepted formats normalize correctly). Invalid links fail.
2. Customer with a `confirmed` and paid booking gets the links; with `awaiting_payment`, `payment_review`, `cancelled` they get nothing.
3. Another customer cannot read them for someone else's booking.
4. Anonymous and other owners cannot read them (try direct select on `owners` and any view).
5. After 7 days past end date the RPC returns no links.
6. Toggle off hides that button only.
7. `whatsapp_url` is correct and encoded.
8. Mobile 390px: three buttons are full width, tap targets ≥ 48px.
9. Lint and existing tests pass.

---

# Part B. Delivery per vehicle

## B1. Rules

Each vehicle has a delivery mode:

| Mode | Meaning |
|---|---|
| `none` | Pickup only (default, no change for existing vehicles) |
| `free` | Free delivery in the owner's chosen areas |
| `fee` | Delivery with a fee per area (an area with fee 0 is free) |

- Areas come from a **preset list**, not free text: Tagbilaran City, Panglao, Dauis, Tagbilaran Airport, Panglao Airport, Tagbilaran Port, Tubigon Port, Loboc (store in a table or constant so more can be added, e.g. Carmen, Baclayon, Corella). Owners may add a custom area name from the same list only in v1. No custom text in v1.
- **Only listed areas.** There is no "Other area" in v1, because customers cannot message the owner before confirmation.
- The customer chooses **Pickup** or **Delivery** during booking, then an area and an address or landmark.
- The delivery fee is **snapshotted on the booking** at creation. Later owner edits do not change old bookings.
- The delivery fee is **not** part of: `base_total`, commission, `owner_earnings`, `amount_due_now`, down payment, or any credit calculation. It is shown separately as "Paid directly to the owner".
- The platform does not handle delivery money. No receipts or refunds for it in the app. Copy must say so.
- Delivery works for self-drive and with-driver. For with-driver, delivery still means the vehicle and driver come to the customer; keep the existing required `pickup_location` rule satisfied by the delivery address.
- Agent referral bookings can also use delivery. Fee is the same.

## B2. Database

New tables and columns:

```
vehicle_delivery_settings
  car_id uuid primary key references public.cars(id) on delete cascade
  mode text not null default 'none' check (mode in ('none','free','fee'))
  updated_at timestamptz not null default now()

vehicle_delivery_areas
  id uuid primary key default gen_random_uuid()
  car_id uuid not null references public.cars(id) on delete cascade
  area_key text not null check (area_key in (<preset keys>))
  fee numeric(10,2) not null default 0 check (fee >= 0 and fee <= 5000)
  unique (car_id, area_key)

bookings (add)
  delivery_requested boolean not null default false
  delivery_area_key text
  delivery_address text check (length(delivery_address) <= 160 and not private.contains_contact_details(delivery_address, true))
  delivery_fee numeric(10,2) not null default 0
  check (delivery_requested or (delivery_area_key is null and delivery_address is null and delivery_fee = 0))
```

- RLS: owners manage settings and areas for their own cars only. **Public (anon and customers) read** is needed for badges and the booking form: expose through a view or RPC that returns only `mode`, `area_key`, `fee` for **active, published** vehicles of active owners. Follow the pattern used for rate tiers (see `202612110002_fix_car_rate_tier_read_policy.sql`) and report if a view or policy is used.
- If `mode = 'free'` all stored fees are treated as 0 (enforce in the save RPC).
- If `mode = 'none'` areas are deleted by the save RPC.
- Booking insert: add the delivery columns to the column grant, but **do not trust the client**. Add a `before insert` trigger (or extend `set_booking_owner_and_earnings`) that, when `delivery_requested`, validates `delivery_area_key` against the vehicle's current settings, rejects if the mode is `none` or the area is not offered, and **overwrites** `delivery_fee` with the server value. When not requested it clears the three fields. This trigger must not change `base_total`, commission, earnings or amount due.
- If the owner later removes an area, old bookings keep their snapshot.

### Save and apply-to-all RPCs

- `owner_save_vehicle_delivery(p_car_id uuid, p_mode text, p_areas jsonb)` (`jsonb` array of `{area_key, fee}`): owner-only for that car, validates keys against the preset list, fee 0 to 5,000, max 12 areas, replaces the rows in one transaction.
- `owner_apply_delivery_to_all(p_source_car_id uuid)`: copies the source vehicle's mode and areas to every other **non-archived** vehicle of the same owner, in one transaction, and returns the number of vehicles changed. Audit it as one action with the count.
- Both: `security definer`, `set search_path = ''`, check `owner_id` through the owner's own profile, use the audit-context pattern used by other owner RPCs.

## B3. App

Owner (edit vehicle, `app/owner/cars/[carId]`):
- New **Delivery** section (`DlOw1`, `DlOw2`): three radio cards, area chips for free mode, a fee list for fee mode with "Add area".
- Helper text: "Delivery is arranged between you and the customer. Kuyog Bohol does not collect delivery fees or charge commission on them."
- "Apply to all my vehicles" opens the confirm sheet (`DlOw3`) showing the count and what will be replaced. Only available once the vehicle is saved. Hide when the owner has one vehicle.
- Fee inputs: whole pesos, 0 to 5,000, numeric keyboard.
- Show a small warning when mode is `free` or `fee` but no areas are chosen, and block save.

Customer:
- Listings (`DlCu1`): green badge "Free delivery in Tagbilaran" (first area name, or "in 3 areas"), or "Delivery from ₱200" (lowest fee) for fee mode. New filter chip **Delivery available**, and optional filter by area if easy.
- Car page (`DlCu2`): "Pickup and delivery" card listing areas and fees, plus a pickup line.
- Booking form (`DlCu3`): "How do you want the car?" with Pickup or Delivery. For delivery: area chips from that vehicle's areas, address or landmark (required, 160 chars max), fee box "Paid directly to the owner when the car is delivered. Not part of your booking payment."
- Price summary (`DlCu4`): rental lines stay as today; add a separate delivery row and "Estimated total with delivery". The pay-now amount is unchanged.
- Confirmed booking (`DlCu5`): delivery area, address, fee, a warning note "Pay ₱200 to the owner when the car arrives", and a Messenger shortcut using Part A links.
- Owner bookings screens and the admin booking page: show a Delivery line (area, address, fee) so the owner knows where to bring the vehicle. Include in emails and notifications of confirmed bookings: "Delivery to Panglao, Alona Beach (₱200 paid to owner)".
- Existing cancellation rules and refunds are unchanged. Delivery fee is never refunded by the platform.
- Do not cache these customer views in the service worker.

## B4. Copy

- Badges: "Free delivery in Tagbilaran", "Delivery from ₱200".
- Booking: "Delivery fee paid directly to the owner when the car is delivered. Not part of your booking payment."
- Owner: "Delivery is arranged between you and the customer."
- No em dashes. Peso sign with thousands separators.

## B5. Tests (Part B)

1. Owner saves free, fee and none; areas are validated and capped; fee over 5,000 fails.
2. Mode `free` forces fees to 0; mode `none` clears areas.
3. Another owner cannot edit someone else's vehicle delivery.
4. Apply to all copies to every other active vehicle, skips archived, reports the count, and is one audit row.
5. Anonymous and customers can read badge data only for active, published vehicles.
6. Booking with delivery: server overwrites a tampered `delivery_fee`; an area not offered is rejected; delivery on a `none` vehicle is rejected.
7. `base_total`, commission, owner earnings, `amount_due_now` are identical with and without delivery (compare in a test).
8. Changing the owner's fee later does not change an existing booking.
9. Address containing a phone number or link is rejected.
10. With-driver booking with delivery satisfies the required pickup location rule.
11. Listing badge and filter show correct vehicles. Mobile 390px and tablet landscape 1024px have no overflow.
12. Lint and existing tests pass.

---

## Codex prompt

> Read `kuyog-bohol-owner-contact-and-delivery.md` and the boards CtOw1, CtCu1, CtCu2, DlOw1–DlOw3, DlCu1–DlCu5. First report what you found (section 0). Build **Part A** (owner contact links, reusing the `customer_booking_pickup` gate and 7 day window), run lint and tests, then build **Part B** (per-vehicle delivery, fee never part of totals or commission, server-side fee overwrite, apply to all). Use one migration per part. Do not weaken `private.contains_contact_details`. List what you could not verify.

## Open questions for Jabez

- Is 7 days after the rental ends the right time to hide the contact?
- Should owners also see a "Delivery" reminder on the day of the booking (a notification)? Not in this spec.
- Should the preset area list include more places (Carmen, Baclayon, Corella, Anda)? Easy to add.
- Later idea, not in this spec: let the customer ask the owner about delivery outside the listed areas after the booking is confirmed.
