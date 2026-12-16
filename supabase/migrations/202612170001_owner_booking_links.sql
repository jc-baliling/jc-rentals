-- Owner created reservation links. Tokens are hashed at rest and link holds are
-- enforced in both the listing trigger and the public availability view.
create table public.owner_booking_links (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners(id) on delete cascade,
  car_id uuid not null references public.cars(id) on delete cascade,
  mode public.rental_mode not null,
  start_date date not null,
  end_date date not null,
  pickup_time time,
  pickup_location text check (char_length(pickup_location) <= 160),
  itinerary_notes text check (char_length(itinerary_notes) <= 500),
  agreed_daily_rate numeric(10,2) check (agreed_daily_rate > 0),
  customer_name text not null check (char_length(customer_name) between 2 and 80),
  customer_phone text not null,
  token_hash text not null unique,
  hold_hours int not null check (hold_hours in (24,48)),
  expires_at timestamptz not null,
  first_opened_at timestamptz,
  claimed_by uuid references public.profiles(id) on delete set null,
  claimed_at timestamptz,
  booking_id uuid references public.bookings(id) on delete set null,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  check (end_date > start_date),
  check ((mode <> 'with_driver') or (pickup_time is not null and nullif(btrim(pickup_location),'') is not null and nullif(btrim(itinerary_notes),'') is not null)),
  check ((pickup_location is null or not private.contains_contact_details(pickup_location,true)) and (itinerary_notes is null or not private.contains_contact_details(itinerary_notes,true)))
);
create index owner_booking_links_owner_created_idx on public.owner_booking_links(owner_id,created_at desc);
create index owner_booking_links_car_dates_idx on public.owner_booking_links(car_id,start_date,end_date) where cancelled_at is null and claimed_at is null;
alter table public.owner_booking_links enable row level security;
revoke all on public.owner_booking_links from public,anon,authenticated;
grant select (id,owner_id,car_id,mode,start_date,end_date,pickup_time,pickup_location,itinerary_notes,agreed_daily_rate,customer_name,customer_phone,hold_hours,expires_at,first_opened_at,claimed_by,claimed_at,booking_id,cancelled_at,created_at) on public.owner_booking_links to authenticated;
create policy owner_booking_links_read on public.owner_booking_links for select to authenticated using (
  exists(select 1 from public.owners o where o.id=owner_id and (o.profile_id=auth.uid() or public.is_admin()))
);

alter table public.bookings add column booking_source text not null default 'customer' check (booking_source in ('customer','owner_link'));
alter table public.bookings add column owner_link_id uuid references public.owner_booking_links(id) on delete set null;
create unique index bookings_owner_link_unique on public.bookings(owner_link_id) where owner_link_id is not null;

-- Let public calendars see only dates and a generic held kind.
create or replace view public.public_car_booking_dates with (security_barrier=true) as
 select b.car_id,b.start_date,b.end_date,case when b.status in ('confirmed','picked_up') then 'booked' else 'held' end as kind
 from public.bookings b join public.cars c on c.id=b.car_id and c.is_active
 where b.status in ('confirmed','picked_up') or (b.status in ('awaiting_payment','payment_review') and b.payment_due_at>now())
 union all
 select l.car_id,l.start_date,l.end_date,'held'::text from public.owner_booking_links l
 join public.cars c on c.id=l.car_id and c.is_active
 where l.cancelled_at is null and l.claimed_at is null and l.expires_at>now();
grant select on public.public_car_booking_dates to anon,authenticated;

-- Also protect bookings created outside the UI. The claim's own hold is ignored
-- only within its transaction; all other links remain exclusive.
create function public.reject_booking_link_overlap() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.owner_booking_links l where l.car_id=new.car_id and l.cancelled_at is null and l.claimed_at is null and l.expires_at>now()
   and l.id is distinct from nullif(current_setting('app.claim_owner_link',true),'')::uuid
   and daterange(l.start_date,l.end_date,'[]') && daterange(new.start_date,new.end_date,'[]')) then
   raise exception 'DATES_HELD';
 end if;
 return new;
end $$;
create trigger reject_booking_link_overlap before insert on public.bookings for each row execute function public.reject_booking_link_overlap();

create function public.owner_create_booking_link(
 p_car_id uuid,p_mode public.rental_mode,p_start date,p_end date,p_pickup_time time,p_pickup_location text,p_itinerary text,
 p_agreed_rate numeric,p_customer_name text,p_customer_phone text,p_hold_hours int,p_token_hash text)
returns uuid language plpgsql security definer set search_path='' as $$
declare oid uuid:=private.page_owner(); car public.cars%rowtype; rate numeric; link_id uuid; now_manila date:=(now() at time zone 'Asia/Manila')::date;
begin
 if oid is null or not exists(select 1 from public.owners o where o.id=oid and o.is_active and o.archived_at is null and public.owner_can_accept(o.id)) then raise exception 'OWNER_UNAVAILABLE'; end if;
 if p_hold_hours not in (24,48) or p_start<now_manila or p_end<=p_start or p_token_hash !~ '^[a-f0-9]{64}$' then raise exception 'INVALID_LINK'; end if;
 if char_length(btrim(p_customer_name)) not between 2 and 80 or p_customer_phone !~ '^\+639[0-9]{9}$' then raise exception 'INVALID_CUSTOMER'; end if;
 if p_mode='with_driver' and (p_pickup_time is null or nullif(btrim(p_pickup_location),'') is null or nullif(btrim(p_itinerary),'') is null) then raise exception 'INVALID_PICKUP'; end if;
 if coalesce(private.contains_contact_details(p_pickup_location,true),false) or coalesce(private.contains_contact_details(p_itinerary,true),false) then raise exception 'REMOVE_CONTACT_DETAILS'; end if;
 select * into car from public.cars where id=p_car_id and owner_id=oid and is_active for update;
 if not found then raise exception 'CAR_UNAVAILABLE'; end if;
 select daily_rate into rate from public.car_rates where car_id=p_car_id and mode=p_mode;
 if rate is null then raise exception 'MODE_UNAVAILABLE'; end if;
 if p_agreed_rate is not null and (p_agreed_rate<>trunc(p_agreed_rate) or p_agreed_rate>rate or p_agreed_rate<rate*0.5) then raise exception 'INVALID_AGREED_RATE'; end if;
 if exists(select 1 from public.car_blocked_dates d where d.car_id=p_car_id and daterange(d.start_date,d.end_date,'[]') && daterange(p_start,p_end,'[]'))
 or exists(select 1 from public.bookings b where b.car_id=p_car_id and (b.status in ('confirmed','picked_up') or (b.status in ('awaiting_payment','payment_review') and b.payment_due_at>now())) and daterange(b.start_date,b.end_date,'[]') && daterange(p_start,p_end,'[]')) then raise exception 'DATES_TAKEN'; end if;
 if exists(select 1 from public.owner_booking_links l where l.car_id=p_car_id and l.cancelled_at is null and l.claimed_at is null and l.expires_at>now() and daterange(l.start_date,l.end_date,'[]') && daterange(p_start,p_end,'[]')) then raise exception 'DATES_HELD'; end if;
 if (select count(*) from public.owner_booking_links where owner_id=oid and cancelled_at is null and claimed_at is null and expires_at>now())>=20 then raise exception 'ACTIVE_LINK_LIMIT'; end if;
 if (select count(*) from public.owner_booking_links where owner_id=oid and created_at>now()-interval '1 hour')>=30 then raise exception 'HOURLY_LINK_LIMIT'; end if;
 insert into public.owner_booking_links(owner_id,car_id,mode,start_date,end_date,pickup_time,pickup_location,itinerary_notes,agreed_daily_rate,customer_name,customer_phone,token_hash,hold_hours,expires_at)
 values(oid,p_car_id,p_mode,p_start,p_end,p_pickup_time,nullif(btrim(p_pickup_location),''),nullif(btrim(p_itinerary),''),p_agreed_rate,btrim(p_customer_name),p_customer_phone,p_token_hash,p_hold_hours,now()+make_interval(hours=>p_hold_hours)) returning id into link_id;
 perform public.audit_write('owner_booking_link_created','booking_link',link_id::text,null,'Booking link created',jsonb_build_object('car_id',p_car_id,'mode',p_mode,'start_date',p_start,'end_date',p_end));
 return link_id;
end $$;
revoke all on function public.owner_create_booking_link(uuid,public.rental_mode,date,date,time,text,text,numeric,text,text,int,text) from public,anon;
grant execute on function public.owner_create_booking_link(uuid,public.rental_mode,date,date,time,text,text,numeric,text,text,int,text) to authenticated;

create function public.owner_cancel_booking_link(p_link_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare oid uuid:=private.page_owner(); begin
 update public.owner_booking_links set cancelled_at=now() where id=p_link_id and owner_id=oid and claimed_at is null and cancelled_at is null;
 if not found then raise exception 'LINK_UNAVAILABLE'; end if;
 perform public.audit_write('owner_booking_link_cancelled','booking_link',p_link_id::text,null,'Booking link cancelled');
end $$;
revoke all on function public.owner_cancel_booking_link(uuid) from public,anon; grant execute on function public.owner_cancel_booking_link(uuid) to authenticated;

create function public.owner_regenerate_booking_link_token(p_link_id uuid,p_token_hash text) returns void language plpgsql security definer set search_path='' as $$
declare oid uuid:=private.page_owner(); begin
 if p_token_hash !~ '^[a-f0-9]{64}$' then raise exception 'INVALID_TOKEN'; end if;
 update public.owner_booking_links set token_hash=p_token_hash where id=p_link_id and owner_id=oid and claimed_at is null and cancelled_at is null and expires_at>now();
 if not found then raise exception 'LINK_UNAVAILABLE'; end if;
end $$;
revoke all on function public.owner_regenerate_booking_link_token(uuid,text) from public,anon; grant execute on function public.owner_regenerate_booking_link_token(uuid,text) to authenticated;

create function public.booking_link_preview(p_token_hash text) returns jsonb language plpgsql security definer set search_path='' as $$
declare l public.owner_booking_links%rowtype; result jsonb; list_rate numeric; daily numeric; days int; state text;
begin
 select * into l from public.owner_booking_links where token_hash=p_token_hash;
 if not found then return jsonb_build_object('state','unavailable'); end if;
 state:=case when l.claimed_at is not null then 'claimed' when l.cancelled_at is not null then 'cancelled' when l.expires_at<=now() then 'expired' else 'active' end;
 if state='active' then update public.owner_booking_links set first_opened_at=coalesce(first_opened_at,now()) where id=l.id; end if;
 select r.daily_rate into list_rate from public.car_rates r where r.car_id=l.car_id and r.mode=l.mode;
 days:=greatest(1,l.end_date-l.start_date);
 select t.daily_rate into daily from public.car_rate_tiers t where t.car_id=l.car_id and t.mode=l.mode and t.min_days<=days order by t.min_days desc limit 1;
 daily:=coalesce(l.agreed_daily_rate,daily,list_rate);
 select jsonb_build_object('state',state,'owner_name',o.business_name,'vehicle',concat(c.brand,' ',c.model),'mode',l.mode,'start_date',l.start_date,'end_date',l.end_date,'pickup_time',l.pickup_time,'pickup_location',l.pickup_location,'daily_rate',daily,'total',round(daily*days,2),'reserve',round(daily*days*coalesce((select (value#>>'{}')::numeric from public.settings where key='deposit_percent'),0.30),2),'first_name',split_part(l.customer_name,' ',1),'expires_at',l.expires_at)
 into result from public.owners o join public.cars c on c.id=l.car_id where o.id=l.owner_id;
 return coalesce(result,jsonb_build_object('state','unavailable'));
end $$;
revoke all on function public.booking_link_preview(text) from public; grant execute on function public.booking_link_preview(text) to anon,authenticated;

create function public.claim_owner_booking_link(p_token_hash text,p_customer_id uuid,p_policy_version text) returns uuid language plpgsql security definer set search_path='' as $$
declare l public.owner_booking_links%rowtype; booking_uuid uuid; prof public.profiles%rowtype; mail_confirmed boolean; old_claim text:=current_setting('app.claim_owner_link',true); result public.bookings%rowtype;
begin
 select * into l from public.owner_booking_links where token_hash=p_token_hash for update;
 if not found then raise exception 'LINK_UNAVAILABLE'; end if;
 if l.claimed_at is not null then if l.claimed_by=p_customer_id then return l.booking_id; else raise exception 'ALREADY_CLAIMED'; end if; end if;
 if l.cancelled_at is not null then raise exception 'LINK_CANCELLED'; end if;
 if l.expires_at<=now() then raise exception 'LINK_EXPIRED'; end if;
 if p_policy_version is distinct from '2026-11-21' then raise exception 'BOOKING_POLICY_REQUIRED'; end if;
 select * into prof from public.profiles where id=p_customer_id and role='customer' and verification='approved' and nullif(btrim(phone),'') is not null for share;
 if not found then raise exception 'CUSTOMER_VERIFICATION_REQUIRED'; end if;
 select email_confirmed_at is not null into mail_confirmed from auth.users where id=p_customer_id;
 if not coalesce(mail_confirmed,false) then raise exception 'EMAIL_CONFIRMATION_REQUIRED'; end if;
 if exists(select 1 from public.car_blocked_dates d where d.car_id=l.car_id and daterange(d.start_date,d.end_date,'[]') && daterange(l.start_date,l.end_date,'[]')) then raise exception 'DATES_TAKEN'; end if;
 if exists(select 1 from public.bookings b where b.car_id=l.car_id and (b.status in ('confirmed','picked_up') or (b.status in ('awaiting_payment','payment_review') and b.payment_due_at>now())) and daterange(b.start_date,b.end_date,'[]') && daterange(l.start_date,l.end_date,'[]')) then raise exception 'DATES_TAKEN'; end if;
 perform set_config('app.claim_owner_link',l.id::text,true);
 booking_uuid:=public.create_policy_accepted_booking(p_customer_id,l.car_id,l.mode,l.start_date,l.end_date,l.pickup_time,l.pickup_location,l.itinerary_notes,p_policy_version,null,null,null);
 update public.bookings set booking_source='owner_link',owner_link_id=l.id where id=booking_uuid;
 if l.agreed_daily_rate is not null then
  select * into result from public.bookings where id=booking_uuid for update;
  if l.agreed_daily_rate>=result.daily_rate or l.agreed_daily_rate<result.list_daily_rate*0.5 then raise exception 'INVALID_AGREED_RATE'; end if;
  update public.bookings set daily_rate=l.agreed_daily_rate,total_price=round(l.agreed_daily_rate*days,2),commission_amount=round(round(l.agreed_daily_rate*days,2)*commission_rate,2),owner_earnings=round(l.agreed_daily_rate*days,2)-round(round(l.agreed_daily_rate*days,2)*commission_rate,2),amount_due_now=round(round(l.agreed_daily_rate*days,2)*deposit_fraction,2),balance_at_pickup=round(l.agreed_daily_rate*days,2)-round(round(l.agreed_daily_rate*days,2)*deposit_fraction,2),tier_min_days=null,price_adjusted_at=now(),price_adjusted_from_daily_rate=result.daily_rate where id=booking_uuid;
 end if;
 update public.owner_booking_links set claimed_by=p_customer_id,claimed_at=now(),booking_id=booking_uuid where id=l.id;
 perform set_config('app.claim_owner_link',coalesce(old_claim,''),true);
 perform public.notify(l.owner_id,'owner_booking_link_claimed','Booking link reserved',format('%s reserved your booking link. Review their payment when it arrives.',split_part(l.customer_name,' ',1)),'/owner/bookings',booking_uuid,'{in_app}',false,'owner-link-claimed:'||l.id::text);
 perform public.audit_write('owner_booking_link_claimed','booking_link',l.id::text,null,'Booking link claimed',jsonb_build_object('booking_id',booking_uuid));
 return booking_uuid;
end $$;
revoke all on function public.claim_owner_booking_link(text,uuid,text) from public,anon,authenticated;
grant execute on function public.claim_owner_booking_link(text,uuid,text) to service_role;

-- Include pending links in deletion cleanup. Owner links are removed before bookings
-- so the booking's owner_link_id FK never blocks owner cleanup.
create or replace function public.booking_link_cleanup_placeholder() returns void language sql as $$ select $$;
