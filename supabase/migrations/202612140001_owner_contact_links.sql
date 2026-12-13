alter table public.owners
  add column messenger_url text check (messenger_url is null or (length(messenger_url) <= 200 and messenger_url ~ '^https://(m\.me|www\.facebook\.com|facebook\.com|fb\.com|web\.facebook\.com)/[A-Za-z0-9._\-/?=&]+$')),
  add column whatsapp_number text check (whatsapp_number is null or whatsapp_number ~ '^639[0-9]{9}$'),
  add column show_messenger boolean not null default true,
  add column show_whatsapp boolean not null default true;

insert into public.settings(key,value) values ('owner_contact_visible_days_after_end','7') on conflict (key) do nothing;

drop trigger if exists audit_owners on public.owners;
create trigger audit_owners after insert or update or delete on public.owners
for each row execute function public.audit_row_change('owner','business_name','business_name,commission_rate,fee_mode,deposit_percent,is_active,payment_qr_verified,archived_at,cancellation_free_hours,cancellation_fee_percent','contact_phone,payment_qr_path,payment_method_label,payment_account_name,gcash_number,messenger_url,whatsapp_number');

create or replace function public.owner_save_contact_links(p_messenger_url text,p_whatsapp_number text,p_show_messenger boolean,p_show_whatsapp boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare oid uuid; url text:=nullif(btrim(p_messenger_url),''); number text:=nullif(regexp_replace(coalesce(p_whatsapp_number,''),'[^0-9]','','g'),'');
begin
  select id into oid from public.owners where profile_id=auth.uid() and is_active and archived_at is null;
  if oid is null then raise exception 'Active owner required.'; end if;
  if url is not null and (length(url)>200 or url !~ '^https://(m\.me|www\.facebook\.com|facebook\.com|fb\.com|web\.facebook\.com)/[A-Za-z0-9._\-/?=&]+$') then raise exception 'Use a Messenger link like m.me/yourpage.'; end if;
  if number like '0%' and length(number)=11 then number:='63'||substr(number,2);
  elsif number like '9%' and length(number)=10 then number:='63'||number;
  end if;
  if number is not null and number !~ '^639[0-9]{9}$' then raise exception 'Enter a Philippine mobile number, such as 09171234567.'; end if;
  update public.owners set messenger_url=url,whatsapp_number=number,show_messenger=coalesce(p_show_messenger,true),show_whatsapp=coalesce(p_show_whatsapp,true) where id=oid;
end $$;

create function public.customer_booking_contact(p_booking_id uuid)
returns table(contact_phone text,messenger_url text,whatsapp_url text,booking_ref text,contact_expired boolean)
language sql stable security definer set search_path = '' as $$
  select o.contact_phone,
    case when o.show_messenger and (now() at time zone 'Asia/Manila')::date <= b.end_date + coalesce((select (value #>> '{}')::integer from public.settings where key='owner_contact_visible_days_after_end'),7) then o.messenger_url end,
    case when o.show_whatsapp and o.whatsapp_number is not null and (now() at time zone 'Asia/Manila')::date <= b.end_date + coalesce((select (value #>> '{}')::integer from public.settings where key='owner_contact_visible_days_after_end'),7) then
      'https://wa.me/'||o.whatsapp_number||'?text='||replace(replace(replace(replace('Hi, I booked '||b.reference||' on Kuyog Bohol.','%','%25'),' ','%20'),',','%2C'),'.','%2E') end,
    b.reference,
    (now() at time zone 'Asia/Manila')::date > b.end_date + coalesce((select (value #>> '{}')::integer from public.settings where key='owner_contact_visible_days_after_end'),7)
  from public.bookings b join public.owners o on o.id=b.owner_id
  where b.id=p_booking_id and b.customer_id=auth.uid()
    and b.status in ('confirmed','picked_up','returned','completed') and b.amount_paid_online>0
$$;
revoke all on function public.customer_booking_contact(uuid) from public,anon,authenticated;
grant execute on function public.customer_booking_contact(uuid) to authenticated;
revoke all on function public.owner_save_contact_links(text,text,boolean,boolean) from public,anon,authenticated;
grant execute on function public.owner_save_contact_links(text,text,boolean,boolean) to authenticated;
