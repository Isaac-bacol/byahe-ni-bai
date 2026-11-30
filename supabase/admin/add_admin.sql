-- Makes one person an admin. Run by the owner in the Supabase SQL editor.
-- Their account must exist and its email must be confirmed. Replace the text between the quotes.
-- To remove an admin: delete their row from admin_members, then set their users.role to 'user'
-- and their users.user_type to 'motorist'. Only admin_members decides who has admin access.
do $$
declare
  admin_email text := 'PUT-ADMIN-EMAIL-HERE';
  admin_id uuid;
begin
  select a.id into admin_id
  from auth.users a join public.users p on p.id = a.id
  where lower(a.email) = lower(admin_email) and a.email_confirmed_at is not null;

  if admin_id is null then
    raise exception 'Stopped: no confirmed account with a profile uses that email.';
  end if;

  insert into public.admin_members (user_id) values (admin_id) on conflict do nothing;
  update public.users set role = 'admin', user_type = 'admin' where id = admin_id; -- labels only
end
$$;
