-- =============================================================================
-- Contact page messages (Forge #422)
--
-- Messages sent from the Contact page. The submit-contact-message Edge Function
-- stores each one here with the service role and emails contact@togetherforge.net.
-- The browser never writes or reads this table directly, except staff
-- (is_staff()), who read it in the Moderator dashboard "Contact" tab and mark
-- messages handled through set_contact_message_handled().
--
-- Run on STAGING first, then production. Safe to re-run.
-- Run it after supabase_role_management.sql (is_staff()).
-- =============================================================================

create table if not exists public.contact_messages (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  message text not null,
  user_id uuid references auth.users (id) on delete set null,
  emailed boolean not null default false,
  created_at timestamptz not null default now(),
  handled_at timestamptz,
  handled_by uuid references auth.users (id) on delete set null,
  constraint contact_messages_name_len check (
    char_length(trim(name)) between 1 and 80
  ),
  constraint contact_messages_email_len check (
    char_length(trim(email)) between 3 and 254
  ),
  constraint contact_messages_message_len check (
    char_length(trim(message)) between 1 and 2000
  )
);

-- Staff list: unhandled first, newest first
create index if not exists idx_contact_messages_created
  on public.contact_messages (created_at desc);
create index if not exists idx_contact_messages_unhandled
  on public.contact_messages (created_at desc)
  where handled_at is null;

comment on table public.contact_messages is
  'Contact page messages. Written only by the submit-contact-message Edge Function (service_role). Staff read.';

alter table public.contact_messages enable row level security;

-- No browser inserts or reads, except staff reads below.
revoke all on table public.contact_messages from public, anon, authenticated;
grant select, insert, update, delete on table public.contact_messages to service_role;
grant select on table public.contact_messages to authenticated;

drop policy if exists "Staff can read contact messages" on public.contact_messages;
create policy "Staff can read contact messages"
  on public.contact_messages
  for select
  to authenticated
  using (public.is_staff());

-- Mark handled / unhandled. Staff only; the server sets who and when.
create or replace function public.set_contact_message_handled(
  p_id uuid,
  p_handled boolean default true
)
returns public.contact_messages
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.contact_messages;
begin
  if auth.uid() is null or not public.is_staff() then
    raise exception 'Only staff can update contact messages.'
      using errcode = '42501';
  end if;

  update public.contact_messages
     set handled_at = case when p_handled then now() else null end,
         handled_by = case when p_handled then auth.uid() else null end
   where id = p_id
  returning * into v_row;

  if v_row.id is null then
    raise exception 'Message not found.' using errcode = 'P0002';
  end if;

  return v_row;
end;
$$;

comment on function public.set_contact_message_handled(uuid, boolean) is
  'Staff: mark a contact message handled (true) or open again (false).';

revoke all on function public.set_contact_message_handled(uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.set_contact_message_handled(uuid, boolean)
  to authenticated, service_role;

notify pgrst, 'reload schema';

-- Verify (expect: rls on; anon has no privileges; authenticated has SELECT only)
-- select relrowsecurity from pg_class where oid = 'public.contact_messages'::regclass;
-- select grantee, privilege_type from information_schema.role_table_grants
--  where table_schema = 'public' and table_name = 'contact_messages' order by 1, 2;
