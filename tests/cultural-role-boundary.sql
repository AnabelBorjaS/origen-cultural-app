-- STAGING ONLY. Synthetic database identities, no Auth API/email calls.
-- All fixture users, consent rows, cultural profiles and follows roll back.
begin;
select set_config('origen.qa_explorer_id', gen_random_uuid()::text, true);
select set_config('origen.qa_creator_id', gen_random_uuid()::text, true);
insert into auth.users (id,email,raw_user_meta_data,raw_app_meta_data,is_anonymous)
values
 (current_setting('origen.qa_explorer_id')::uuid, current_setting('origen.qa_explorer_id') || '@qa.invalid', '{"accepted_legal":true,"account_type":"explorer","display_name":"Synthetic Explorer"}', '{"provider":"email"}', false),
 (current_setting('origen.qa_creator_id')::uuid, current_setting('origen.qa_creator_id') || '@qa.invalid', '{"accepted_legal":true,"account_type":"creator","display_name":"Synthetic Agent"}', '{"provider":"email"}', false);
set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('origen.qa_explorer_id'), true);
do $$ begin
  if (select role from public.profiles where id=auth.uid()) <> 'explorer' then raise exception 'Explorer fixture missing'; end if;
  begin
    insert into public.cultural_profiles(owner_id,slug,name,status) values(auth.uid(),'qa-explorer-'||auth.uid(),'Should be denied','pending');
    raise exception using errcode='ZX001', message='Explorer created an Agent profile';
  exception when insufficient_privilege then null; end;
  begin
    update public.profiles set role='creator' where id=auth.uid();
    raise exception using errcode='ZX001', message='Explorer promoted own role';
  exception when raise_exception then
    if sqlerrm not like '%privileged profile fields%' then raise; end if;
  end;
end $$;
select set_config('request.jwt.claim.sub', current_setting('origen.qa_creator_id'), true);
do $$ begin
  insert into public.cultural_profiles(owner_id,slug,name,status)
  values(auth.uid(),'qa-agent-'||auth.uid(),'Synthetic Agent','pending');
  begin
    insert into public.cultural_profiles(owner_id,slug,name,status)
    values(current_setting('origen.qa_explorer_id')::uuid,'qa-cross-owner-'||auth.uid(),'Denied','pending');
    raise exception using errcode='ZX001', message='Agent forged another owner';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.cultural_profiles(owner_id,slug,name,status,verified_at)
    values(auth.uid(),'qa-verification-'||auth.uid(),'Denied','pending',now());
    raise exception using errcode='ZX001', message='Agent forged verification';
  exception when insufficient_privilege then null; end;
  if exists(select 1 from public.profiles where id=current_setting('origen.qa_explorer_id')::uuid) then raise exception 'Explorer private profile exposed to Agent'; end if;
  update public.profiles set display_name='Should not change' where id=current_setting('origen.qa_explorer_id')::uuid;
  if found then raise exception 'Agent edited Explorer profile'; end if;
end $$;
select set_config('request.jwt.claim.sub', current_setting('origen.qa_explorer_id'), true);
do $$ declare cp uuid; begin
  select id into strict cp from public.cultural_profiles where owner_id=current_setting('origen.qa_creator_id')::uuid;
  insert into public.follows(user_id,cultural_profile_id) values(auth.uid(),cp);
  insert into public.favorites(user_id,cultural_profile_id) values(auth.uid(),cp);
  if not exists(select 1 from public.follows where user_id=auth.uid() and cultural_profile_id=cp) then raise exception 'Explorer follow failed'; end if;
  if not exists(select 1 from public.favorites where user_id=auth.uid() and cultural_profile_id=cp) then raise exception 'Explorer save failed'; end if;
  begin
    insert into public.follows(user_id,cultural_profile_id) values(current_setting('origen.qa_creator_id')::uuid,cp);
    raise exception using errcode='ZX001', message='Explorer forged follow identity';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub', current_setting('origen.qa_creator_id'), true);
do $$ begin
  if exists(select 1 from public.follows where user_id=current_setting('origen.qa_explorer_id')::uuid) then raise exception 'Agent read private follows'; end if;
  if exists(select 1 from public.favorites where user_id=current_setting('origen.qa_explorer_id')::uuid) then raise exception 'Agent read private saves'; end if;
  delete from public.follows where user_id=current_setting('origen.qa_explorer_id')::uuid;
  if found then raise exception 'Agent deleted Explorer follow'; end if;
end $$;
reset role;
rollback;
select 'PASS: Explorer/Agent separation, own-role protection, verification protection, private Explorer profile, follow/save ownership and cross-account isolation; fixtures rolled back.' as result;
