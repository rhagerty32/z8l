-- Collaborative Spaces: multi-user isolation and lifecycle suite (local Postgres only).
-- Every check raises on failure (ON_ERROR_STOP), so reaching the end means all passed.
\set QUIET on
set client_min_messages = notice;
create schema t;
grant usage on schema t to anon, authenticated, service_role;
create table t.results (n serial, name text);
grant insert, select on t.results to anon, authenticated, service_role;
grant usage on sequence t.results_n_seq to anon, authenticated, service_role;
create function t.ok(p_name text, p_cond boolean) returns void language plpgsql as $$
begin
  if p_cond is distinct from true then raise exception 'FAIL: %', p_name; end if;
  insert into t.results (name) values (p_name);
  raise notice 'PASS %', p_name;
end $$;
create function t.fails(p_name text, p_sql text, p_like text default null) returns void language plpgsql as $$
declare msg text;
begin
  begin
    execute p_sql;
  exception when others then
    msg := sqlerrm;
    if p_like is not null and msg not ilike '%' || p_like || '%' then raise exception 'FAIL: % (wrong error: %)', p_name, msg; end if;
    insert into t.results (name) values (p_name);
    raise notice 'PASS % (refused: %)', p_name, msg;
    return;
  end;
  raise exception 'FAIL: % (was allowed)', p_name;
end $$;
grant execute on all functions in schema t to anon, authenticated, service_role;
-- act as a signed-in user (the per-user JWT spaces-session mints), as anon, or as the Edge Function
create function t.as_user(p_id uuid, p_email text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_id, 'email', p_email, 'role', 'authenticated')::text, false);
  execute 'set role authenticated';
end $$;
create function t.as_anon() returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', '{"role":"anon"}', false); execute 'set role anon'; end $$;
create function t.as_service() returns void language plpgsql as $$
begin perform set_config('request.jwt.claims', '{"role":"service_role"}', false); execute 'set role service_role'; end $$;
grant execute on all functions in schema t to anon, authenticated, service_role;

-- People: A Ryan (owner, spotparking.com), B Tanner (spotparking.com), C Lena (outside, personal Gmail, no hd),
-- D Mallory (spotparking.com, never invited), E Eve (other.com Workspace), F Fred (invite will expire)
insert into auth.users (id, email) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ryan@spotparking.com'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'tanner@spotparking.com'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'lena@gmail.com'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'mallory@spotparking.com'),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'eve@other.com'),
  ('ffffffff-ffff-4fff-8fff-ffffffffffff', 'fred@northfield.com');
insert into public.z8l_google_accounts (google_sub, user_id, email) values
  ('1001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ryan@spotparking.com'),
  ('1002', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'tanner@spotparking.com'),
  ('1003', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'lena@gmail.com'),
  ('1004', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'mallory@spotparking.com'),
  ('1005', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'eve@other.com'),
  ('1006', 'ffffffff-ffff-4fff-8fff-ffffffffffff', 'fred@northfield.com');
-- hd is written by spaces-session (service role) from Google userinfo
select public.z8l_spaces_set_hd('1001', 'SpotParking.com'), public.z8l_spaces_set_hd('1002', 'spotparking.com'),
       public.z8l_spaces_set_hd('1003', null), public.z8l_spaces_set_hd('1004', 'spotparking.com'),
       public.z8l_spaces_set_hd('1005', 'other.com');
select t.ok('hd stored lowercase from userinfo', (select hd from public.z8l_google_accounts where google_sub = '1001') = 'spotparking.com');

\set A '''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'''
\set B '''bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'''
\set C '''cccccccc-cccc-4ccc-8ccc-cccccccccccc'''
\set D '''dddddddd-dddd-4ddd-8ddd-dddddddddddd'''
\set E '''eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'''
\set F '''ffffffff-ffff-4fff-8fff-ffffffffffff'''
create table t.ids (k text primary key, v text);
grant all on t.ids to authenticated, service_role, anon;
create function t.id(p text) returns uuid language sql stable as $$ select v::uuid from t.ids where k = p $$;
create function t.k(p text) returns text language sql immutable as $$ select encode(sha256(convert_to(p, 'utf8')), 'hex') $$;
grant execute on all functions in schema t to anon, authenticated, service_role;

-- ---------------------------------------------------------------- create, rules
select t.as_user(:A, 'ryan@spotparking.com');
select t.fails('public mail domain rule rejected (gmail.com)', $$select public.z8l_space_create('X', '{"domains":["gmail.com"]}', 1)$$, 'public mail domain');
select t.fails('keyword/label rules rejected for shared Spaces', $$select public.z8l_space_create('X', '{"domains":["evolutionpgs.com"],"keywordRules":[{"kind":"keyword","value":"fees"}]}', 1)$$, 'people and domain rules only');
select t.fails('consent version required', $$select public.z8l_space_create('X', '{"domains":["evolutionpgs.com"]}', 0)$$, 'consent');
insert into t.ids values ('S1', public.z8l_space_create('EPGS', '{"domains":["EvolutionPGS.com","@parkrevpass.com"],"emails":["marcus.hale.ops@gmail.com","Tanner@SpotParking.com"],"exclusions":["noreply@"]}', 1, 'Evolution Parking & Guest Services and RevPASS'));
insert into t.ids values ('S2', public.z8l_space_create('Tradewinds', '{"domains":["tradewinds.com"]}', 1));
select t.ok('specific gmail.com person allowed, domains normalized',
  (select rules from public.shared_spaces where id = t.id('S1')) = '{"domains":["evolutionpgs.com","parkrevpass.com"],"emails":["marcus.hale.ops@gmail.com","tanner@spotparking.com"],"exclusions":["noreply@"]}'::jsonb);
select t.ok('creator is the owner, org_domain = verified hd',
  (select role from public.shared_space_members where space_id = t.id('S1') and user_id = :A) = 'owner'
  and (select org_domain from public.shared_spaces where id = t.id('S1')) = 'spotparking.com');
select t.ok('org roster lists same-hd z8l users only', (select array_agg(email order by email) from public.z8l_org_roster()) = array['mallory@spotparking.com','ryan@spotparking.com','tanner@spotparking.com']);
reset role;
select t.as_user(:C, 'lena@gmail.com');
select t.fails('no-hd account cannot create a shared Space', $$select public.z8l_space_create('X', '{"domains":["a.com"]}', 1)$$, 'Workspace');
select t.ok('no-hd account has an empty roster', (select count(*) from public.z8l_org_roster()) = 0);
reset role;

-- ---------------------------------------------------------------- invites (7-day expiry, normalized email, roster hd)
select t.as_user(:A, 'ryan@spotparking.com');
insert into t.ids select 'invC', id from public.z8l_space_invite(t.id('S1'), array['Le.Na+z8l@GMAIL.com']);
select t.ok('invite stored with Gmail dot/plus normalization', (select invited_email from public.shared_space_invites where id = t.id('invC')) = 'lena@gmail.com');
select t.ok('invites expire after 7 days', (select expires_at - created_at from public.shared_space_invites where id = t.id('invC')) = interval '7 days');
select count(*) from public.z8l_space_invite_all(t.id('S1'));
insert into t.ids select 'invB', id from public.shared_space_invites where space_id = t.id('S1') and invited_email = 'tanner@spotparking.com';
insert into t.ids select 'invD', id from public.shared_space_invites where space_id = t.id('S1') and invited_email = 'mallory@spotparking.com';
select t.ok('invite all = roster invites for same-hd users not in the Space',
  (select count(*) from public.shared_space_invites where space_id = t.id('S1') and kind = 'roster' and status = 'pending') = 2);
insert into t.ids select 'invF', id from public.z8l_space_invite(t.id('S1'), array['fred@northfield.com']);
insert into t.ids select 'invE', id from public.z8l_space_invite(t.id('S1'), array['eve@other.com']);
reset role;
update public.shared_space_invites set expires_at = now() - interval '1 minute' where id = t.id('invF');
update public.shared_space_invites set kind = 'roster' where id = t.id('invE');   -- a roster invite to a wrong-hd account

select t.as_user(:D, 'mallory@spotparking.com');
select t.ok('invitee sees own invite only', (select count(*) from public.shared_space_invites) = 1);
select t.ok('invite preview: not for someone else''s invite', (select count(*) from public.z8l_space_invite_preview(t.id('invC'))) = 0);
select t.fails('cannot accept an invite for another email', format($$select public.z8l_space_accept_invite(%L, 1)$$, t.id('invC')), 'invite not found');
select t.ok('non-member cannot read the Space before joining', (select count(*) from public.shared_spaces) = 0);
reset role;

select t.as_user(:C, 'lena@gmail.com');
select t.ok('invite preview for the invited email: name, inviter, members, rules',
  (select name = 'EPGS' and inviter_email = 'ryan@spotparking.com' and member_count = 1 and rules ? 'domains' from public.z8l_space_invite_preview(t.id('invC'))));
select t.ok('outside invitee accepts by exact (normalized) email', public.z8l_space_accept_invite(t.id('invC'), 1) = t.id('S1'));
reset role;
select t.as_user(:E, 'eve@other.com');
select t.fails('wrong-hd user cannot accept a roster invite', format($$select public.z8l_space_accept_invite(%L, 1)$$, t.id('invE')), 'accounts');
reset role;
select t.as_user(:F, 'fred@northfield.com');
select t.fails('expired invite cannot be accepted', format($$select public.z8l_space_accept_invite(%L, 1)$$, t.id('invF')), 'expired');
reset role;
select public.z8l_expire_invites(null);
select t.ok('expired invite flips to status expired (nightly sweep)', (select status from public.shared_space_invites where id = t.id('invF')) = 'expired');
select t.as_user(:B, 'tanner@spotparking.com');
select t.ok('same-hd teammate accepts roster invite', public.z8l_space_accept_invite(t.id('invB'), 1) = t.id('S1'));
select t.fails('member cannot revoke someone else''s invite', format($$select public.z8l_space_invite_revoke(%L)$$, t.id('invD')), 'owner or inviter');
reset role;
select t.as_user(:A, 'ryan@spotparking.com');
select public.z8l_space_invite_revoke(t.id('invD'));
select t.ok('owner revokes a pending invite', (select status from public.shared_space_invites where id = t.id('invD')) = 'revoked');
select t.ok('resend resets the 7-day window', (select (public.z8l_space_invite_resend(t.id('invF'))).status = 'pending'));
reset role;
select t.as_user(:D, 'mallory@spotparking.com');
select t.fails('revoked invite cannot be accepted', format($$select public.z8l_space_accept_invite(%L, 1)$$, t.id('invD')), 'revoked');
reset role;

-- ---------------------------------------------------------------- share pipeline (Edge Function = service role)
select t.as_service();
-- A plans a message with a body and one attachment
select t.ok('plan: new message gets presigned-key slots for body and attachment', (
  select (p -> 0 ->> 'status') = 'upload' and (p -> 0 -> 'body' ->> 'key') like 'objects/' || t.id('S1') || '/%.1'
     and (p -> 0 -> 'attachments' -> 0 ->> 'key') like 'objects/%'
  from (select public.z8l_share_plan_as(:A, t.id('S1'), jsonb_build_array(jsonb_build_object(
    'msg_key', t.k('m1'), 'reason', 'rule',
    'body', jsonb_build_object('sha256', t.k('body1'), 'size', 2000, 'enc', 'gzip'),
    'attachments', jsonb_build_array(jsonb_build_object('idx', 0, 'sha256', t.k('pdf1'), 'plain_sha256', t.k('pdf1p'), 'size', 300000, 'mime', 'application/pdf')))))) x(p)));
insert into t.ids select 'b_body1', id from public.blobs where sha256 = t.k('body1');
insert into t.ids select 'b_pdf1', id from public.blobs where sha256 = t.k('pdf1');
select t.ok('commit: rule match from an external Space domain is shared', (
  select (public.z8l_share_commit_as(:A, t.id('S1'), jsonb_build_array(jsonb_build_object(
    'msg_key', t.k('m1'), 'root_key', t.k('m1'), 'subject', 'Re: Fees & Revenue Share', 'from_addr', 'carly@evolutionpgs.com', 'from_name', 'Carly Ruiz',
    'to_addrs', jsonb_build_array('ryan@spotparking.com'), 'cc_addrs', jsonb_build_array('ashley@evolutionpgs.com'),
    'sent_at', now() - interval '2 days', 'snippet', 'Looping in Ashley for the signed schedule.', 'reason', 'rule',
    'body_blob', t.id('b_body1'), 'attachments', jsonb_build_array(jsonb_build_object('idx', 0, 'filename', 'RevPASS-Fee-Schedule-v4.pdf',
      'mime', 'application/pdf', 'size', 300000, 'blob_id', t.id('b_pdf1')))))) ->> 'committed')::int = 1));
select t.ok('blobs committed by the commit step', (select count(*) from public.blobs where id in (t.id('b_body1'), t.id('b_pdf1')) and committed_at is not null) = 2);
reset role;
create function t.commit1(p_user uuid, p_key text, p_from text, p_to text[], p_reason text default 'rule', p_age interval default '1 day', p_extra jsonb default '{}')
returns jsonb language sql as $$
  select public.z8l_share_commit_as(p_user, t.id('S1'), jsonb_build_array(jsonb_build_object(
    'msg_key', t.k(p_key), 'root_key', t.k(p_key), 'subject', 'S ' || p_key, 'from_addr', p_from, 'to_addrs', to_jsonb(p_to),
    'sent_at', now() - p_age, 'snippet', 'snippet ' || p_key, 'reason', p_reason) || p_extra)) -> 'rows' -> 0 $$;
grant execute on function t.commit1 to service_role;
select t.as_service();
select t.ok('internal-only mail is refused for rule-based sharing (even when a teammate is in the rules)', t.commit1(:A, 'int1', 'tanner@spotparking.com', array['ryan@spotparking.com']) ->> 'reason' = 'internal_only');
select t.ok('keyword-only / non-rule mail is refused', t.commit1(:A, 'nomatch', 'someone@else.com', array['ryan@spotparking.com']) ->> 'reason' = 'no_rule_match');
select t.ok('exclusion rule beats include (noreply@evolutionpgs.com)', t.commit1(:A, 'noreply', 'noreply@evolutionpgs.com', array['ryan@spotparking.com']) ->> 'reason' = 'no_rule_match');
select t.ok('older than 90 days is refused', t.commit1(:A, 'old', 'carly@evolutionpgs.com', array['ryan@spotparking.com'], 'rule', '91 days') ->> 'reason' = 'window');
select t.ok('Bcc never uploads (a row carrying bcc is refused)', t.commit1(:A, 'bcc1', 'carly@evolutionpgs.com', array['ryan@spotparking.com'], 'rule', '1 day', '{"bcc_addrs":["x@y.com"]}') ->> 'reason' = 'bcc');
select t.ok('specific gmail.com person in rules matches', t.commit1(:A, 'marcus', 'marcus.hale.ops@gmail.com', array['ryan@spotparking.com']) ->> 'status' = 'committed');
select t.ok('manual share without a manual_add row is refused', t.commit1(:A, 'man1', 'pat@otherco.com', array['ryan@spotparking.com'], 'manual') ->> 'reason' = 'not_added');
select public.z8l_override_manual_add_as(:A, t.id('S1'), array[t.k('man1'), t.k('int2')]);
select t.ok('manual add works only by exact msg_key (outside the rules)', t.commit1(:A, 'man1', 'pat@otherco.com', array['ryan@spotparking.com'], 'manual') ->> 'status' = 'committed');
select t.ok('internal-only mail is refused even when added by hand', t.commit1(:A, 'int2', 'tanner@spotparking.com', array['ryan@spotparking.com'], 'manual') ->> 'reason' = 'internal_only');
select t.ok('another member cannot ride on someone else''s manual_add', t.commit1(:B, 'man1b', 'pat@otherco.com', array['ryan@spotparking.com'], 'manual') ->> 'reason' = 'not_added');
select t.ok('manual add is audited (reason manual + activity)', (select reason from public.message_sources where msg_key = t.k('man1')) = 'manual'
  and exists (select 1 from public.space_activity where space_id = t.id('S1') and kind = 'manual_add'));
select t.ok('second contributor: plan says have (dedupe by Message-ID)', (public.z8l_share_plan_as(:B, t.id('S1'), jsonb_build_array(jsonb_build_object('msg_key', t.k('m1')))) -> 0 ->> 'status') = 'have');
select t.ok('second contributor adds a source, first writer wins', t.commit1(:B, 'm1', 'carly@evolutionpgs.com', array['tanner@spotparking.com']) ->> 'status' = 'committed'
  and (select subject from public.shared_messages where msg_key = t.k('m1')) = 'Re: Fees & Revenue Share');
select t.commit1(:C, 'lena1', 'lorenzo@evolutionpgs.com', array['lena@gmail.com']);
select t.commit1(:B, 'tan1', 'lorenzo@evolutionpgs.com', array['tanner@spotparking.com']);
-- attachment dedupe by plain sha in Postgres
select t.ok('attachment dedupe by SHA-256 in Postgres, not by probing R2', (
  select (p -> 0 -> 'attachments' -> 0 ->> 'have')::boolean from (select public.z8l_share_plan_as(:B, t.id('S1'), jsonb_build_array(jsonb_build_object(
    'msg_key', t.k('dup'), 'reason', 'rule', 'attachments', jsonb_build_array(jsonb_build_object('idx', 0, 'sha256', t.k('pdf1'), 'plain_sha256', t.k('pdf1p'), 'size', 300000)))))) x(p)));
select t.ok('pending uploads list only my own uncommitted blobs (for HEAD verify)',
  jsonb_array_length(public.z8l_blob_pending_as(:A, t.id('S1'), array[t.id('b_body1'), t.id('b_pdf1')])) = 0);
-- 50 MB per file / 100 MB per message ceilings
select t.ok('50 MB file ceiling: a bigger attachment is skipped too_large', (
  select p -> 0 -> 'attachments' -> 0 ->> 'skipped' = 'too_large' from (select public.z8l_share_plan_as(:A, t.id('S1'), jsonb_build_array(jsonb_build_object(
    'msg_key', t.k('big'), 'reason', 'rule', 'attachments', jsonb_build_array(jsonb_build_object('idx', 0, 'sha256', t.k('big'), 'size', 52428801)))))) x(p)));
select t.ok('exactly 50 MB is accepted', (
  select p -> 0 -> 'attachments' -> 0 ? 'key' from (select public.z8l_share_plan_as(:A, t.id('S1'), jsonb_build_array(jsonb_build_object(
    'msg_key', t.k('fifty'), 'reason', 'rule', 'attachments', jsonb_build_array(jsonb_build_object('idx', 0, 'sha256', t.k('fifty'), 'size', 52428800)))))) x(p)));
select t.ok('100 MB per message ceiling', (
  select p -> 0 ->> 'reason' = 'too_large' from (select public.z8l_share_plan_as(:A, t.id('S1'), jsonb_build_array(jsonb_build_object(
    'msg_key', t.k('huge'), 'reason', 'rule', 'attachments', jsonb_build_array(
      jsonb_build_object('idx', 0, 'sha256', t.k('h0'), 'size', 52428800), jsonb_build_object('idx', 1, 'sha256', t.k('h1'), 'size', 52428800),
      jsonb_build_object('idx', 2, 'sha256', t.k('h2'), 'size', 1000)))))) x(p)));
select t.ok('pending: the 50 MB upload slot is listed for its uploader only',
  jsonb_array_length(public.z8l_blob_pending_as(:A, t.id('S1'), array(select id from public.blobs where sha256 = t.k('fifty')))) = 1
  and jsonb_array_length(public.z8l_blob_pending_as(:B, t.id('S1'), array(select id from public.blobs where sha256 = t.k('fifty')))) = 0);
select t.fails('blob table refuses > 50 MB rows', format($$insert into public.blobs (space_id, kind, sha256, size) values (%L, 'attachment', %L, 52428801)$$, t.id('S1'), t.k('x')), 'check');
reset role;

-- ---------------------------------------------------------------- isolation: members vs non-members vs other Space
select t.as_user(:B, 'tanner@spotparking.com');
select t.ok('member reads shared messages', (select count(*) from public.shared_messages where space_id = t.id('S1')) >= 4);
select t.ok('message_sources readable by members (Via X)', (select count(distinct user_id) from public.message_sources where space_id = t.id('S1')) = 3);
select t.ok('member of Space A cannot read Space B', (select count(*) from public.shared_spaces where id = t.id('S2')) = 0
  and (select count(*) from public.shared_space_members where space_id = t.id('S2')) = 0);
select t.fails('authenticated has no direct writes on shared tables', format($$insert into public.shared_messages (space_id, msg_key, from_addr, sent_at, first_contributor) values (%L, %L, 'a@b.c', now(), %L)$$, t.id('S1'), t.k('forged'), 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 'permission denied');
select t.fails('authenticated cannot update shared rows', $$update public.shared_messages set subject = 'x'$$, 'permission denied');
select t.fails('authenticated cannot delete members', $$delete from public.shared_space_members$$, 'permission denied');
select t.fails('authenticated cannot call service-role share RPCs', format($$select public.z8l_share_commit_as(%L, %L, '[]')$$, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', t.id('S1')), 'permission denied');
select t.fails('authenticated cannot read blob_gc', $$select * from public.blob_gc$$, 'permission denied');
select t.fails('authenticated cannot read z8l_google_accounts', $$select * from public.z8l_google_accounts$$, 'permission denied');
select t.fails('member (not owner) cannot change rules', format($$select public.z8l_space_set_rules(%L, '{"domains":["a.com"]}')$$, t.id('S1')), 'only the owner');
select t.fails('member (not owner) cannot remove members', format($$select public.z8l_space_remove_member(%L, %L)$$, t.id('S1'), 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'), 'only the owner');
reset role;
select t.as_user(:D, 'mallory@spotparking.com');
select t.ok('non-member sees 0 rows on every shared table',
  (select count(*) from public.shared_spaces) + (select count(*) from public.shared_messages) + (select count(*) from public.shared_attachments)
  + (select count(*) from public.message_sources) + (select count(*) from public.blobs) + (select count(*) from public.shared_pins)
  + (select count(*) from public.shared_overrides) + (select count(*) from public.space_activity) + (select count(*) from public.shared_tombstones)
  + (select count(*) from public.shared_space_members) + (select count(*) from public.shared_override_labels) = 0);
select t.fails('non-member RPC: stats refused', format($$select * from public.z8l_space_stats(%L)$$, t.id('S1')), 'not a member');
select t.fails('non-member RPC: invite refused', format($$select * from public.z8l_space_invite(%L, array['x@y.com'])$$, t.id('S1')), 'not a member');
select t.fails('non-member RPC: exclude refused', format($$select public.z8l_override_exclude(%L, '[{"key_type":"message","key":"%s"}]')$$, t.id('S1'), t.k('m1')), 'not a member');
reset role;
select t.as_anon();
select t.fails('anon denied on shared_messages', $$select * from public.shared_messages$$, 'permission denied');
select t.fails('anon denied on shared_spaces', $$select * from public.shared_spaces$$, 'permission denied');
select t.fails('anon denied on RPCs', $$select * from public.z8l_org_roster()$$, 'permission denied');
reset role;

-- ---------------------------------------------------------------- stats
select t.as_user(:A, 'ryan@spotparking.com');
select t.ok('stats: per-member thread counts and a totals row', (select threads from public.z8l_space_stats(t.id('S1')) where user_id = :B) = 2
  and (select members from public.z8l_space_stats(t.id('S1')) where user_id is null) = 3);
select t.ok('my contribution counts', (select messages from public.z8l_my_contribution(t.id('S1'))) = 3);
select t.ok('storage summary: space + bucket bytes against the 10 GB budget', (select space_bytes_hot = 302000 and budget_bytes = 10000000000 from public.z8l_space_storage(t.id('S1'))));
reset role;

-- ---------------------------------------------------------------- exclude / restore (veto semantics)
select t.as_user(:B, 'tanner@spotparking.com');
select public.z8l_override_exclude(t.id('S1'), jsonb_build_array(jsonb_build_object('key_type', 'message', 'key', t.k('m1'), 'label', 'Re: Fees & Revenue Share', 'sender', 'Carly Ruiz')));
select t.ok('exclude removes the message, its sources (A''s too) and attachments for everyone',
  (select count(*) from public.shared_messages where msg_key = t.k('m1')) = 0 and (select count(*) from public.message_sources where msg_key = t.k('m1')) = 0);
select t.ok('exclude leaves a tombstone members pull', (select count(*) from public.shared_tombstones where msg_key = t.k('m1')) = 1);
select t.ok('exclude activity shows a count, not the subject', (select meta::text not like '%Fees%' and n = 1 from public.space_activity where kind = 'exclude' order by id desc limit 1));
reset role;
select t.ok('orphan blobs of an excluded message go to blob_gc', (select count(*) from public.blob_gc where r2_key like 'objects/' || t.id('S1') || '/' || t.k('pdf1') || '%') = 1);
select t.as_service();
select t.ok('excluded message cannot be re-committed', t.commit1(:A, 'm1', 'carly@evolutionpgs.com', array['ryan@spotparking.com']) ->> 'reason' = 'excluded');
select t.ok('a reply whose in_reply_to_key hits an excluded key is refused',
  t.commit1(:A, 'm1reply', 'carly@evolutionpgs.com', array['ryan@spotparking.com'], 'rule', '1 day', jsonb_build_object('in_reply_to_key', t.k('m1'), 'root_key', null)) ->> 'reason' = 'excluded');
select t.ok('plan refuses excluded keys before any upload', (public.z8l_share_plan_as(:A, t.id('S1'), jsonb_build_array(jsonb_build_object('msg_key', t.k('m1')))) -> 0 ->> 'reason') = 'excluded');
reset role;
select t.as_user(:A, 'ryan@spotparking.com');
select public.z8l_override_exclude(t.id('S1'), jsonb_build_array(jsonb_build_object('key_type', 'message', 'key', t.k('m1'), 'label', 'mine')));
select t.ok('two people exclude; one restores; the message stays blocked', (public.z8l_override_restore(t.id('S1'), t.k('m1')) ->> 'still_blocked')::boolean);
select t.ok('labels are setter-only (A no longer has one, cannot see B''s)', (select count(*) from public.shared_override_labels) = 0);
select t.ok('override rows are member-readable but carry no subject', (select count(*) from public.shared_overrides where key = t.k('m1')) = 1
  and not exists (select 1 from information_schema.columns where table_name = 'shared_overrides' and column_name in ('label', 'subject')));
reset role;
select t.as_user(:B, 'tanner@spotparking.com');
select t.ok('setter sees own exclusion label', (select label from public.shared_override_labels where key = t.k('m1')) = 'Re: Fees & Revenue Share');
select t.ok('after the last veto is restored the key is unblocked', not (public.z8l_override_restore(t.id('S1'), t.k('m1')) ->> 'still_blocked')::boolean);
reset role;
select t.as_service();
select t.ok('restored message can be shared again on the next sync', t.commit1(:A, 'm1', 'carly@evolutionpgs.com', array['ryan@spotparking.com']) ->> 'status' = 'committed');
reset role;

-- ---------------------------------------------------------------- pins, TTL archive, eviction
select t.as_service();
select public.z8l_share_plan_as(:A, t.id('S1'), jsonb_build_array(jsonb_build_object('msg_key', t.k('pinme'), 'reason', 'rule',
  'body', jsonb_build_object('sha256', t.k('bodyP'), 'size', 1000),
  'attachments', jsonb_build_array(jsonb_build_object('idx', 0, 'sha256', t.k('fileP'), 'plain_sha256', t.k('filePp'), 'size', 5000)))));
insert into t.ids select 'b_bodyP', id from public.blobs where sha256 = t.k('bodyP');
insert into t.ids select 'b_fileP', id from public.blobs where sha256 = t.k('fileP');
select t.commit1(:A, 'pinme', 'carly@evolutionpgs.com', array['ryan@spotparking.com'], 'rule', '1 day',
  jsonb_build_object('body_blob', t.id('b_bodyP'), 'attachments', jsonb_build_array(jsonb_build_object('idx', 0, 'filename', 'f.pdf', 'size', 5000, 'blob_id', t.id('b_fileP')))));
select t.ok('pin plan copies objects/ -> pinned/ for each blob', (
  select (p ->> 'status') = 'ok' and jsonb_array_length(p -> 'copies') = 2 and (p -> 'copies' -> 0 ->> 'to_key') like 'pinned/%'
  from (select public.z8l_pin_plan_as(:B, t.id('S1'), t.k('pinme'), null)) x(p)));
select public.z8l_pin_as(:B, t.id('S1'), t.k('pinme'), null);
select t.ok('pinned blobs are tier pinned', (select count(*) from public.blobs where id in (t.id('b_bodyP'), t.id('b_fileP')) and tier = 'pinned') = 2);
update public.blobs set expires_at = now() - interval '1 day' where id in (t.id('b_bodyP'), t.id('b_fileP'));
-- an unpinned hot blob past expiry
select public.z8l_share_plan_as(:A, t.id('S1'), jsonb_build_array(jsonb_build_object('msg_key', t.k('ttlmsg'), 'reason', 'rule',
  'body', jsonb_build_object('sha256', t.k('bodyT'), 'size', 1000))));
insert into t.ids select 'b_bodyT', id from public.blobs where sha256 = t.k('bodyT');
select t.commit1(:A, 'ttlmsg', 'carly@evolutionpgs.com', array['ryan@spotparking.com'], 'rule', '1 day', jsonb_build_object('body_blob', t.id('b_bodyT')));
update public.blobs set expires_at = now() - interval '1 hour' where id = t.id('b_bodyT');
create temp table t_n as select public.z8l_archive_expired() n;
select t.ok('nightly TTL archive flips expired hot blobs (reason ttl)', (select n from t_n) >= 1
  and (select archived_reason from public.blobs where id = t.id('b_bodyT')) = 'ttl');
select t.ok('TTL archive nulls the snippet, keeps subject/people/date', (select snippet is null and subject is not null and from_addr is not null from public.shared_messages where msg_key = t.k('ttlmsg')));
select t.ok('pinned/ is exempt from the 90-day cull', (select count(*) from public.blobs where id in (t.id('b_bodyP'), t.id('b_fileP')) and tier = 'pinned') = 2);
select t.ok('archived activity carries reason ttl', exists (select 1 from public.space_activity where kind = 'archived' and meta ->> 'reason' = 'ttl'));
select t.ok('archived blobs cannot be pinned', (public.z8l_pin_plan_as(:A, t.id('S1'), t.k('ttlmsg'), null) ->> 'status') = 'archived');
select t.ok('read of an archived blob returns its reason, not a key', (public.z8l_read_as(:B, t.id('S1'), array[t.id('b_bodyT')]) -> 0 ->> 'reason') = 'ttl');
select t.fails('read refused for non-members', format($$select public.z8l_read_as(%L, %L, array[%L]::uuid[])$$, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', t.id('S1'), t.id('b_bodyP')), 'not a member');
select t.ok('unpin plan copies back to a new objects/ generation', (public.z8l_unpin_plan_as(:A, t.id('S1'), t.k('pinme'), null) -> 'copies' -> 0 ->> 'to_key') like 'objects/%.2');
select public.z8l_unpin_as(:A, t.id('S1'), t.k('pinme'), null);
select t.ok('unpin: fresh 90 days, new gen, old pinned key queued',
  (select tier = 'hot' and gen = 2 and expires_at > now() + interval '89 days' from public.blobs where id = t.id('b_fileP'))
  and exists (select 1 from public.blob_gc where r2_key = 'pinned/' || t.id('S1') || '/' || t.k('fileP')));
-- file-level pin (CS4)
select public.z8l_pin_as(:A, t.id('S1'), t.k('pinme'), t.id('b_fileP'));
select t.ok('file-level pin pins only that file', (select tier from public.blobs where id = t.id('b_fileP')) = 'pinned' and (select tier from public.blobs where id = t.id('b_bodyP')) = 'hot');
-- eviction: shrink the budget so the bucket is over the trigger
reset role;
update public.shared_storage_config set budget_bytes = 400000, alert_bytes = 100000, evict_trigger_bytes = 150000, evict_target_bytes = 130000, pin_limit_bytes = 5000;
insert into public.blobs (space_id, kind, sha256, size, committed_at, uploaded_at, uploaded_by) values
  (t.id('S1'), 'attachment', t.k('old-att'), 60000, now() - interval '10 days', now() - interval '10 days', :A),
  (t.id('S1'), 'body', t.k('old-body'), 60000, now() - interval '12 days', now() - interval '12 days', :A),
  (t.id('S1'), 'attachment', t.k('fresh-att'), 60000, now() - interval '1 hour', now() - interval '1 hour', :A);
select t.as_service();
create temp table t_f as select public.z8l_storage_evict() f;
select t.ok('eviction frees bytes when over the trigger', (select f from t_f) > 0);
reset role;
select t.ok('eviction takes attachments before bodies, oldest first', (select archived_reason from public.blobs where sha256 = t.k('old-att')) = 'storage'
  and (select tier from public.blobs where sha256 = t.k('old-body')) = 'hot');
select t.ok('24-hour floor: nothing uploaded in the last day is evicted', (select tier from public.blobs where sha256 = t.k('fresh-att')) = 'hot');
select t.ok('evictor never touches pinned blobs', (select tier from public.blobs where id = t.id('b_fileP')) = 'pinned');
select t.ok('archived_reason only ttl or storage', not exists (select 1 from public.blobs where archived_reason not in ('ttl', 'storage')));
select t.ok('evicted keys queued in blob_gc, one activity row', exists (select 1 from public.blob_gc where reason = 'storage')
  and exists (select 1 from public.space_activity where kind = 'evicted' and meta ->> 'reason' = 'storage'));
select t.as_service();
select t.ok('pins refused past the pin threshold', (public.z8l_pin_plan_as(:A, t.id('S1'), t.k('marcus'), null) ->> 'reason') = 'pin_limit');
reset role;
update public.shared_storage_config set daily_user_bytes = 1000;
select t.as_service();
select t.ok('per-user daily byte budget refuses a burst', (public.z8l_share_plan_as(:C, t.id('S1'), jsonb_build_array(jsonb_build_object('msg_key', t.k('burst'),
  'body', jsonb_build_object('sha256', t.k('burstb'), 'size', 5000)))) -> 0 ->> 'reason') = 'budget');
reset role;
update public.shared_storage_config set budget_bytes = 10000000000, alert_bytes = 7000000000, evict_trigger_bytes = 9000000000,
  evict_target_bytes = 8000000000, pin_limit_bytes = 6000000000, daily_user_bytes = 1000000000;

-- ---------------------------------------------------------------- contribute toggle, removal, leave
select t.as_user(:C, 'lena@gmail.com');
select t.ok('leave preview: my exclusive threads leave, shared ones stay', (select threads_leave = 1 and is_owner = false from public.z8l_space_leave_preview(t.id('S1'))));
reset role;
select t.as_user(:A, 'ryan@spotparking.com');
select public.z8l_space_remove_member(t.id('S1'), :C);
reset role;
select t.as_user(:C, 'lena@gmail.com');
select t.ok('removed member immediately loses access', (select count(*) from public.shared_messages) + (select count(*) from public.shared_spaces)
  + (select count(*) from public.message_sources) + (select count(*) from public.blobs) = 0);
select t.ok('removed member still sees only their own membership row', (select status from public.shared_space_members) = 'removed');
reset role;
select t.as_service();
select t.fails('removed member cannot read blobs through /read', format($$select public.z8l_read_as(%L, %L, array[%L]::uuid[])$$, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', t.id('S1'), t.id('b_bodyP')), 'not a member');
select t.fails('removed member cannot commit', $$select t.commit1('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'lena2', 'lorenzo@evolutionpgs.com', array['lena@gmail.com'])$$, 'not a member');
reset role;
select t.ok('mail only the removed member shared is gone', (select count(*) from public.shared_messages where msg_key = t.k('lena1')) = 0);
select t.as_user(:B, 'tanner@spotparking.com');
select public.z8l_space_set_contribute(t.id('S1'), false);
select t.ok('contribute off removes what I shared but keeps me a member', (select count(*) from public.message_sources where user_id = :B) = 0
  and (select count(*) from public.shared_messages where msg_key = t.k('tan1')) = 0 and public.z8l_is_member(t.id('S1')));
select public.z8l_space_set_contribute(t.id('S1'), true);
reset role;
select t.as_service();
select t.commit1(:B, 'tan2', 'lorenzo@evolutionpgs.com', array['tanner@spotparking.com']);
reset role;
select t.as_user(:A, 'ryan@spotparking.com');
select t.fails('owner cannot leave without choosing a new owner', format($$select public.z8l_space_leave(%L)$$, t.id('S1')), 'new owner');
reset role;
-- give C back an active membership to prove an outside account can never become owner
insert into public.shared_space_members (space_id, user_id, email, consent_version) values (t.id('S1'), :C, 'lena@gmail.com', 1)
  on conflict (space_id, user_id) do update set status = 'active';
select t.as_user(:A, 'ryan@spotparking.com');
select t.fails('new owner must have the org hd (outside invitee refused)', format($$select public.z8l_space_leave(%L, %L)$$, t.id('S1'), 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'), 'account');
select t.ok('owner hands over and leaves in one transaction', (public.z8l_space_leave(t.id('S1'), :B) ->> 'dissolved')::boolean = false);
select t.ok('member who left sees 0 rows', (select count(*) from public.shared_messages) + (select count(*) from public.shared_spaces where id = t.id('S1')) = 0);
reset role;
select t.ok('ownership moved to the chosen teammate', (select role from public.shared_space_members where space_id = t.id('S1') and user_id = :B) = 'owner');
select t.ok('owner_changed and leave logged', (select count(*) from public.space_activity where space_id = t.id('S1') and kind in ('owner_changed', 'leave')) >= 2);
select t.ok('mail A shared that B also shared stays; A-only mail is gone', (select count(*) from public.shared_messages where msg_key = t.k('marcus')) = 0
  and (select count(*) from public.shared_messages where msg_key = t.k('tan2')) = 1);

-- last member dissolves the Space; every key (pinned too) goes to blob_gc
select t.as_user(:A, 'ryan@spotparking.com');
select t.ok('last member leaving dissolves the Space', (public.z8l_space_leave(t.id('S2')) ->> 'dissolved')::boolean);
reset role;
select t.ok('dissolved Space rows are gone', (select count(*) from public.shared_spaces where id = t.id('S2')) = 0);

-- ---------------------------------------------------------------- solo Spaces unaffected
select t.as_user(:A, 'ryan@spotparking.com');
select count(*) from public.z8l_spaces_upsert(jsonb_build_array(jsonb_build_object('id', '11111111-1111-4111-8111-111111111111', 'name', 'Solo',
  'created_at', now(), 'updated_at', now())));
select t.ok('solo Space upsert still works', (select count(*) from public.spaces where user_id = :A) = 1);
reset role;
select t.as_user(:B, 'tanner@spotparking.com');
select t.ok('solo Spaces stay private to their owner', (select count(*) from public.spaces) = 0);
reset role;
select t.ok('cron: nightly job scheduled', exists (select 1 from cron.job where jobname = 'z8l-spaces-nightly'));
select t.ok('cron: blob_gc drain scheduled', exists (select 1 from cron.job where jobname = 'z8l-spaces-gc'));
select t.ok('nightly upkeep runs clean', (public.z8l_spaces_nightly()) ? 'archived');

do $$ begin raise notice 'ALL PASSED: % checks', (select count(*) from t.results); end $$;
