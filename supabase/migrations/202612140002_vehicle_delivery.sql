create table if not exists public.vehicle_delivery_settings(
  car_id uuid primary key references public.cars(id) on delete cascade,
  mode text not null default 'none' check(mode in ('none','free','fee')),
  updated_at timestamptz not null default now()
);
create table if not exists public.vehicle_delivery_areas(
  id uuid primary key default gen_random_uuid(),
  car_id uuid not null references public.cars(id) on delete cascade,
  area_key text not null check(area_key in ('tagbilaran_city','panglao','dauis','tagbilaran_airport','panglao_airport','tagbilaran_port','tubigon_port','loboc','carmen','baclayon','corella')),
  fee numeric(10,2) not null default 0 check(fee between 0 and 5000),
  unique(car_id,area_key)
);
alter table public.vehicle_delivery_settings enable row level security;
alter table public.vehicle_delivery_areas enable row level security;
revoke all on public.vehicle_delivery_settings,public.vehicle_delivery_areas from public,anon,authenticated;
grant select on public.vehicle_delivery_settings,public.vehicle_delivery_areas to authenticated;
drop policy if exists vehicle_delivery_owner_read on public.vehicle_delivery_settings;
create policy vehicle_delivery_owner_read on public.vehicle_delivery_settings for select to authenticated using(exists(select from public.cars c join public.owners o on o.id=c.owner_id where c.id=car_id and o.profile_id=auth.uid()));
drop policy if exists vehicle_delivery_area_owner_read on public.vehicle_delivery_areas;
create policy vehicle_delivery_area_owner_read on public.vehicle_delivery_areas for select to authenticated using(exists(select from public.cars c join public.owners o on o.id=c.owner_id where c.id=car_id and o.profile_id=auth.uid()));

drop view if exists public.public_vehicle_delivery;
create view public.public_vehicle_delivery with(security_barrier=true) as
 select c.id as car_id,s.mode,a.area_key,case when s.mode='free' then 0::numeric else a.fee end as fee
 from public.vehicle_delivery_settings s join public.cars c on c.id=s.car_id
 join public.owners o on o.id=c.owner_id and o.is_active and o.archived_at is null
 left join public.owner_public_pages p on p.owner_id=o.id and p.is_published
 join public.vehicle_delivery_areas a on a.car_id=c.id
 where c.is_active and (p.is_published or public.owner_can_accept(o.id));
revoke all on public.public_vehicle_delivery from public,anon,authenticated;
grant select on public.public_vehicle_delivery to anon,authenticated;

alter table public.bookings
 add column if not exists delivery_requested boolean not null default false,
 add column if not exists delivery_area_key text,
 add column if not exists delivery_address text check(length(delivery_address)<=160 and not private.contains_contact_details(delivery_address,true)),
 add column if not exists delivery_fee numeric(10,2) not null default 0;
do $$ begin
 if not exists(select 1 from pg_constraint where conrelid='public.bookings'::regclass and conname='bookings_delivery_area_key_check') then
  alter table public.bookings add constraint bookings_delivery_area_key_check check(delivery_area_key is null or delivery_area_key in ('tagbilaran_city','panglao','dauis','tagbilaran_airport','panglao_airport','tagbilaran_port','tubigon_port','loboc','carmen','baclayon','corella'));
 end if;
 if not exists(select 1 from pg_constraint where conrelid='public.bookings'::regclass and conname='bookings_delivery_consistency') then
  alter table public.bookings add constraint bookings_delivery_consistency check(delivery_requested or (delivery_area_key is null and delivery_address is null and delivery_fee=0));
 end if;
end $$;

create or replace function public.owner_save_vehicle_delivery(p_car_id uuid,p_mode text,p_areas jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare owner uuid; item jsonb; area text; amount numeric;
begin
 select c.owner_id into owner from public.cars c join public.owners o on o.id=c.owner_id where c.id=p_car_id and o.profile_id=auth.uid();
 if owner is null then raise exception 'Not allowed.'; end if;
 if p_mode not in ('none','free','fee') or jsonb_typeof(coalesce(p_areas,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_areas,'[]'::jsonb))>12 then raise exception 'Invalid delivery settings.'; end if;
 if p_mode<>'none' and jsonb_array_length(p_areas)=0 then raise exception 'Choose at least one delivery area.'; end if;
 delete from public.vehicle_delivery_areas where car_id=p_car_id;
 if p_mode<>'none' then
  for item in select value from jsonb_array_elements(p_areas) loop
   area:=item->>'area_key'; amount:=case when p_mode='free' then 0 else (item->>'fee')::numeric end;
   if area not in ('tagbilaran_city','panglao','dauis','tagbilaran_airport','panglao_airport','tagbilaran_port','tubigon_port','loboc','carmen','baclayon','corella') or amount<0 or amount>5000 then raise exception 'Invalid delivery area or fee.'; end if;
   insert into public.vehicle_delivery_areas(car_id,area_key,fee) values(p_car_id,area,amount);
  end loop;
 end if;
 insert into public.vehicle_delivery_settings(car_id,mode,updated_at) values(p_car_id,p_mode,now()) on conflict(car_id) do update set mode=excluded.mode,updated_at=excluded.updated_at;
 perform public.audit_write('vehicle.delivery_updated','car',p_car_id::text,null,'Vehicle delivery settings updated','{}');
end $$;

create or replace function public.owner_apply_delivery_to_all(p_source_car_id uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare oid uuid; src public.vehicle_delivery_settings%rowtype; changed integer;
begin
 select c.owner_id into oid from public.cars c join public.owners o on o.id=c.owner_id where c.id=p_source_car_id and o.profile_id=auth.uid();
 if oid is null then raise exception 'Not allowed.'; end if;
 select * into src from public.vehicle_delivery_settings where car_id=p_source_car_id;
 if not found then raise exception 'Save this vehicle first.'; end if;
 select count(*) into changed from public.cars c where c.owner_id=oid and c.id<>p_source_car_id;
 insert into public.vehicle_delivery_settings(car_id,mode,updated_at)
 select c.id,src.mode,now() from public.cars c where c.owner_id=oid and c.id<>p_source_car_id
 on conflict(car_id) do update set mode=excluded.mode,updated_at=excluded.updated_at;
 delete from public.vehicle_delivery_areas a using public.cars c where a.car_id=c.id and c.owner_id=oid and c.id<>p_source_car_id;
 insert into public.vehicle_delivery_areas(car_id,area_key,fee)
 select c.id,a.area_key,a.fee from public.cars c cross join public.vehicle_delivery_areas a where c.owner_id=oid and c.id<>p_source_car_id and a.car_id=p_source_car_id;
 perform public.audit_write('vehicle.delivery_applied_all','owner',oid::text,null,'Delivery settings applied to other vehicles','{}',null,jsonb_build_object('vehicles_changed',changed));
 return changed;
end $$;

create or replace function public.snapshot_booking_delivery()
returns trigger language plpgsql security definer set search_path='' as $$
declare mode text; charge numeric; address text;
begin
 new.delivery_requested:=coalesce(nullif(current_setting('app.booking_delivery_requested',true),''),'false')::boolean;
 new.delivery_area_key:=nullif(current_setting('app.booking_delivery_area',true),'');
 new.delivery_address:=nullif(current_setting('app.booking_delivery_address',true),'');
 if not new.delivery_requested then new.delivery_area_key:=null; new.delivery_address:=null; new.delivery_fee:=0; return new; end if;
 if length(coalesce(new.delivery_address,'')) not between 1 and 160 or private.contains_contact_details(new.delivery_address,true) then raise exception 'Enter an address or landmark without phone numbers or links.'; end if;
 select s.mode,a.fee into mode,charge from public.vehicle_delivery_settings s join public.vehicle_delivery_areas a on a.car_id=s.car_id and a.area_key=new.delivery_area_key where s.car_id=new.car_id;
 if not found or mode='none' then raise exception 'Delivery is not available for this area.'; end if;
 new.delivery_fee:=case when mode='free' then 0 else charge end;
 new.pickup_location:=new.delivery_address;
 return new;
end $$;
drop trigger if exists a_snapshot_booking_delivery on public.bookings;
create trigger a_snapshot_booking_delivery before insert on public.bookings for each row execute function public.snapshot_booking_delivery();

create or replace function public.create_delivery_policy_accepted_booking(
 p_customer_id uuid,p_car_id uuid,p_mode public.rental_mode,p_start date,p_end date,p_pickup_time time,
 p_pickup_location text,p_itinerary text,p_version text,p_ref_owner_id uuid,p_ref_car_id uuid,p_ref_src text,
 p_delivery_requested boolean,p_delivery_area text,p_delivery_address text)
returns uuid language plpgsql security definer set search_path='' as $$
declare previous_requested text:=current_setting('app.booking_delivery_requested',true); previous_area text:=current_setting('app.booking_delivery_area',true); previous_address text:=current_setting('app.booking_delivery_address',true); result uuid;
begin
 perform set_config('app.booking_delivery_requested',coalesce(p_delivery_requested,false)::text,true);
 perform set_config('app.booking_delivery_area',coalesce(p_delivery_area,''),true);
 perform set_config('app.booking_delivery_address',coalesce(p_delivery_address,''),true);
 result:=public.create_policy_accepted_booking(p_customer_id,p_car_id,p_mode,p_start,p_end,p_pickup_time,p_pickup_location,p_itinerary,p_version,p_ref_owner_id,p_ref_car_id,p_ref_src);
 perform set_config('app.booking_delivery_requested',coalesce(previous_requested,''),true);
 perform set_config('app.booking_delivery_area',coalesce(previous_area,''),true);
 perform set_config('app.booking_delivery_address',coalesce(previous_address,''),true);
 return result;
end $$;
create or replace function public.create_agent_delivery_policy_accepted_booking(
 p_customer_id uuid,p_car_id uuid,p_mode public.rental_mode,p_start date,p_end date,p_pickup_time time,
 p_pickup_location text,p_itinerary text,p_version text,p_ref_owner_id uuid,p_ref_car_id uuid,p_ref_src text,
 p_agent_ref uuid,p_expected_rate numeric,p_delivery_requested boolean,p_delivery_area text,p_delivery_address text)
returns uuid language plpgsql security definer set search_path='' as $$
declare previous_requested text:=current_setting('app.booking_delivery_requested',true); previous_area text:=current_setting('app.booking_delivery_area',true); previous_address text:=current_setting('app.booking_delivery_address',true); result uuid;
begin
 perform set_config('app.booking_delivery_requested',coalesce(p_delivery_requested,false)::text,true);
 perform set_config('app.booking_delivery_area',coalesce(p_delivery_area,''),true);
 perform set_config('app.booking_delivery_address',coalesce(p_delivery_address,''),true);
 result:=public.create_agent_policy_accepted_booking(p_customer_id,p_car_id,p_mode,p_start,p_end,p_pickup_time,p_pickup_location,p_itinerary,p_version,p_ref_owner_id,p_ref_car_id,p_ref_src,p_agent_ref,p_expected_rate);
 perform set_config('app.booking_delivery_requested',coalesce(previous_requested,''),true);
 perform set_config('app.booking_delivery_area',coalesce(previous_area,''),true);
 perform set_config('app.booking_delivery_address',coalesce(previous_address,''),true);
 return result;
end $$;
revoke all on function public.owner_save_vehicle_delivery(uuid,text,jsonb),public.owner_apply_delivery_to_all(uuid),public.snapshot_booking_delivery() from public,anon,authenticated;
grant execute on function public.owner_save_vehicle_delivery(uuid,text,jsonb),public.owner_apply_delivery_to_all(uuid) to authenticated;
revoke all on function public.create_delivery_policy_accepted_booking(uuid,uuid,public.rental_mode,date,date,time,text,text,text,uuid,uuid,text,boolean,text,text),public.create_agent_delivery_policy_accepted_booking(uuid,uuid,public.rental_mode,date,date,time,text,text,text,uuid,uuid,text,uuid,numeric,boolean,text,text) from public,anon,authenticated;
grant execute on function public.create_delivery_policy_accepted_booking(uuid,uuid,public.rental_mode,date,date,time,text,text,text,uuid,uuid,text,boolean,text,text),public.create_agent_delivery_policy_accepted_booking(uuid,uuid,public.rental_mode,date,date,time,text,text,text,uuid,uuid,text,uuid,numeric,boolean,text,text) to service_role;
