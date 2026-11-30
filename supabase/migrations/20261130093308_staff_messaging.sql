create schema if not exists messaging;

create type messaging.conversation_kind as enum ('channel_open', 'channel_private', 'dm', 'group_dm');
create type messaging.member_role as enum ('owner', 'moderator', 'member');

create table messaging.conversations (
  id uuid primary key default gen_random_uuid(),
  clinic_id uuid not null references identity.clinics(id) on delete restrict,
  kind messaging.conversation_kind not null,
  name text,
  description text,
  direct_key text,
  created_by uuid not null references identity.staff_profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  check ((kind in ('channel_open','channel_private') and name is not null and length(trim(name)) between 1 and 80) or (kind in ('dm','group_dm') and name is null)),
  check ((kind = 'dm' and direct_key is not null) or (kind <> 'dm' and direct_key is null))
);
create unique index messaging_direct_key_unique on messaging.conversations(clinic_id,direct_key) where kind='dm';
create index messaging_conversations_clinic_recent on messaging.conversations(clinic_id,updated_at desc);

create table messaging.conversation_members (
  conversation_id uuid not null references messaging.conversations(id) on delete restrict,
  user_id uuid not null references identity.staff_profiles(id) on delete restrict,
  member_role messaging.member_role not null default 'member',
  joined_at timestamptz not null default now(),
  last_read_at timestamptz not null default now(),
  primary key(conversation_id,user_id)
);
create index messaging_members_by_user on messaging.conversation_members(user_id,conversation_id);

create table messaging.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references messaging.conversations(id) on delete restrict,
  sender_id uuid not null references identity.staff_profiles(id) on delete restrict,
  body text not null default '' check(char_length(body)<=10000),
  search_vector tsvector generated always as(to_tsvector('english',coalesce(body,''))) stored,
  parent_message_id uuid,
  client_message_id uuid,
  forwarded_from_message_id uuid references messaging.messages(id) on delete set null,
  forwarded_source_name text,
  forwarded_source_author text,
  forwarded_source_created_at timestamptz,
  edited_at timestamptz,
  deleted_at timestamptz,
  deleted_by uuid references identity.staff_profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique(id,conversation_id),
  unique(sender_id,client_message_id),
  foreign key(parent_message_id,conversation_id) references messaging.messages(id,conversation_id) on delete restrict,
  check((forwarded_from_message_id is null)=(forwarded_source_created_at is null))
);
create index messaging_messages_conversation_recent on messaging.messages(conversation_id,created_at desc);
create index messaging_messages_search on messaging.messages using gin(search_vector);
create index messaging_messages_parent on messaging.messages(parent_message_id) where parent_message_id is not null;

create table messaging.message_versions (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references messaging.messages(id) on delete restrict,
  edited_by uuid not null references identity.staff_profiles(id) on delete restrict,
  previous_body text not null,
  changed_at timestamptz not null default now()
);
create index messaging_message_versions_message on messaging.message_versions(message_id,changed_at desc);

create table messaging.message_attachments (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references messaging.messages(id) on delete restrict,
  storage_path text not null,
  file_name text not null check(char_length(file_name) between 1 and 255),
  content_type text not null check(content_type in('image/jpeg','image/png','image/webp')),
  size_bytes bigint not null check(size_bytes between 1 and 10485760),
  uploaded_by uuid not null references identity.staff_profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique(message_id,storage_path)
);
create index messaging_attachments_message on messaging.message_attachments(message_id);

create table messaging.message_patient_links (
  message_id uuid not null references messaging.messages(id) on delete restrict,
  patient_id uuid not null references patients.records(id) on delete restrict,
  linked_by uuid not null references identity.staff_profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key(message_id,patient_id)
);
create table messaging.message_mentions (
  message_id uuid not null references messaging.messages(id) on delete restrict,
  user_id uuid not null references identity.staff_profiles(id) on delete restrict,
  seen_at timestamptz,
  created_at timestamptz not null default now(),
  primary key(message_id,user_id)
);
create index messaging_mentions_unread on messaging.message_mentions(user_id,created_at desc) where seen_at is null;
create table messaging.message_reactions (
  message_id uuid not null references messaging.messages(id) on delete restrict,
  user_id uuid not null references identity.staff_profiles(id) on delete restrict,
  emoji text not null check(emoji in('👍','❤️','✅','👀','🎉','🙏')),
  created_at timestamptz not null default now(),
  primary key(message_id,user_id,emoji)
);
create index messaging_reactions_message on messaging.message_reactions(message_id);

create or replace function messaging.is_active_clinic_staff(p_clinic_id uuid)
returns boolean language sql stable security definer set search_path=pg_catalog
as $$
  select exists(select 1 from identity.staff_profiles s
    join identity.staff_clinic_memberships scm on scm.staff_id=s.id
    join identity.clinics c on c.id=scm.clinic_id
    where s.id=auth.uid() and s.status='active' and s.role<>'patient'::identity.user_role
      and scm.clinic_id=p_clinic_id and c.status='active')
$$;

create or replace function messaging.can_view_conversation(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path=pg_catalog
as $$
  select exists(select 1 from messaging.conversations c
    join messaging.conversation_members cm on cm.conversation_id=c.id and cm.user_id=auth.uid()
    where c.id=p_conversation_id and messaging.is_active_clinic_staff(c.clinic_id))
$$;

create or replace function messaging.can_manage_conversation(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path=pg_catalog
as $$
  select exists(select 1 from messaging.conversations c
    join messaging.conversation_members cm on cm.conversation_id=c.id and cm.user_id=auth.uid()
    where c.id=p_conversation_id and cm.member_role in('owner'::messaging.member_role,'moderator'::messaging.member_role)
      and messaging.is_active_clinic_staff(c.clinic_id))
$$;

create or replace function messaging.can_upload_to_conversation(p_clinic_id uuid,p_conversation_id uuid,p_user_id uuid)
returns boolean language sql stable security definer set search_path=pg_catalog
as $$
  select p_user_id=auth.uid() and messaging.is_active_clinic_staff(p_clinic_id)
    and messaging.can_view_conversation(p_conversation_id)
    and exists(select 1 from messaging.conversations c where c.id=p_conversation_id and c.clinic_id=p_clinic_id and c.archived_at is null)
$$;

create or replace function messaging.can_read_image(p_storage_path text)
returns boolean language sql stable security definer set search_path=pg_catalog
as $$
  select exists(select 1 from messaging.message_attachments a
    join messaging.messages m on m.id=a.message_id
    where a.storage_path=p_storage_path and m.deleted_at is null and messaging.can_view_conversation(m.conversation_id))
$$;

create or replace function messaging.create_channel(p_clinic_id uuid,p_name text,p_private boolean default false,p_description text default null)
returns uuid language plpgsql security definer set search_path=pg_catalog
as $$
declare v_id uuid;
begin
  if not messaging.is_active_clinic_staff(p_clinic_id) then raise exception 'Active clinic staff required'; end if;
  if length(trim(coalesce(p_name,''))) not between 1 and 80 then raise exception 'Channel name must be 1 to 80 characters'; end if;
  insert into messaging.conversations(clinic_id,kind,name,description,created_by)
  values(p_clinic_id,case when p_private then 'channel_private'::messaging.conversation_kind else 'channel_open'::messaging.conversation_kind end,
    trim(p_name),nullif(trim(p_description),''),auth.uid()) returning id into v_id;
  insert into messaging.conversation_members(conversation_id,user_id,member_role) values(v_id,auth.uid(),'owner');
  return v_id;
end
$$;

create or replace function messaging.join_open_channel(p_conversation_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog
as $$
declare v_clinic uuid;
begin
  select clinic_id into v_clinic from messaging.conversations where id=p_conversation_id and kind='channel_open' and archived_at is null;
  if v_clinic is null or not messaging.is_active_clinic_staff(v_clinic) then raise exception 'Open channel is unavailable'; end if;
  insert into messaging.conversation_members(conversation_id,user_id) values(p_conversation_id,auth.uid()) on conflict do nothing;
end
$$;

create or replace function messaging.invite_member(p_conversation_id uuid,p_user_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog
as $$
declare v_clinic uuid; v_kind messaging.conversation_kind;
begin
  select clinic_id,kind into v_clinic,v_kind from messaging.conversations where id=p_conversation_id and archived_at is null;
  if v_clinic is null or not messaging.can_manage_conversation(p_conversation_id) then raise exception 'Conversation manager access required'; end if;
  if v_kind not in('channel_private','group_dm') then raise exception 'This conversation does not accept invitations'; end if;
  if not exists(select 1 from identity.staff_profiles s join identity.staff_clinic_memberships m on m.staff_id=s.id
    where s.id=p_user_id and s.status='active' and s.role<>'patient'::identity.user_role and m.clinic_id=v_clinic) then
    raise exception 'Recipient must be active staff in this clinic';
  end if;
  insert into messaging.conversation_members(conversation_id,user_id,member_role) values(p_conversation_id,p_user_id,'member') on conflict do nothing;
end
$$;

create or replace function messaging.remove_member(p_conversation_id uuid,p_user_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog
as $$
declare v_role messaging.member_role;
begin
  if not messaging.can_manage_conversation(p_conversation_id) then raise exception 'Conversation manager access required'; end if;
  select member_role into v_role from messaging.conversation_members where conversation_id=p_conversation_id and user_id=p_user_id;
  if v_role='owner' and (select count(*) from messaging.conversation_members where conversation_id=p_conversation_id and member_role='owner')<=1 then
    raise exception 'Transfer ownership before removing the last owner';
  end if;
  delete from messaging.conversation_members where conversation_id=p_conversation_id and user_id=p_user_id;
end
$$;

create or replace function messaging.get_or_create_dm(p_clinic_id uuid,p_recipient_id uuid)
returns uuid language plpgsql security definer set search_path=pg_catalog
as $$
declare v_key text; v_id uuid;
begin
  if p_recipient_id=auth.uid() or not messaging.is_active_clinic_staff(p_clinic_id) then raise exception 'A different active staff member is required'; end if;
  if not exists(select 1 from identity.staff_profiles s join identity.staff_clinic_memberships m on m.staff_id=s.id
    where s.id=p_recipient_id and s.status='active' and s.role<>'patient'::identity.user_role and m.clinic_id=p_clinic_id) then
    raise exception 'Recipient must be active staff in this clinic';
  end if;
  v_key:=p_clinic_id::text||':'||least(auth.uid()::text,p_recipient_id::text)||':'||greatest(auth.uid()::text,p_recipient_id::text);
  insert into messaging.conversations(clinic_id,kind,direct_key,created_by) values(p_clinic_id,'dm',v_key,auth.uid())
    on conflict(clinic_id,direct_key) where kind='dm' do nothing;
  select id into v_id from messaging.conversations where clinic_id=p_clinic_id and direct_key=v_key and kind='dm';
  insert into messaging.conversation_members(conversation_id,user_id,member_role)
    values(v_id,auth.uid(),'owner'),(v_id,p_recipient_id,'member') on conflict do nothing;
  return v_id;
end
$$;

create or replace function messaging.create_group_dm(p_clinic_id uuid,p_member_ids uuid[])
returns uuid language plpgsql security definer set search_path=pg_catalog
as $$
declare v_id uuid; v_recipient uuid;
begin
  if not messaging.is_active_clinic_staff(p_clinic_id) then raise exception 'Active clinic staff required'; end if;
  if coalesce(cardinality(p_member_ids),0)<2 or cardinality(p_member_ids)>9 then raise exception 'Select 2 to 9 other staff members'; end if;
  for v_recipient in select distinct unnest(p_member_ids) loop
    if v_recipient=auth.uid() or not exists(select 1 from identity.staff_profiles s join identity.staff_clinic_memberships m on m.staff_id=s.id
      where s.id=v_recipient and s.status='active' and s.role<>'patient'::identity.user_role and m.clinic_id=p_clinic_id) then
      raise exception 'Every member must be active staff in this clinic';
    end if;
  end loop;
  insert into messaging.conversations(clinic_id,kind,created_by) values(p_clinic_id,'group_dm',auth.uid()) returning id into v_id;
  insert into messaging.conversation_members(conversation_id,user_id,member_role) values(v_id,auth.uid(),'owner');
  insert into messaging.conversation_members(conversation_id,user_id,member_role)
    select v_id,x.member_id,'member' from(select distinct unnest(p_member_ids) member_id) x;
  return v_id;
end
$$;

create or replace function messaging.archive_channel(p_conversation_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog
as $$
begin
  if not messaging.can_manage_conversation(p_conversation_id) then raise exception 'Channel manager access required'; end if;
  update messaging.conversations set archived_at=coalesce(archived_at,now())
    where id=p_conversation_id and kind in('channel_open','channel_private');
  if not found then raise exception 'Only channels can be archived'; end if;
end
$$;

create or replace function messaging.list_staff(p_clinic_id uuid)
returns table(user_id uuid,full_name text,role identity.user_role)
language sql stable security definer set search_path=pg_catalog
as $$
  select s.id,s.full_name,s.role from identity.staff_profiles s
  join identity.staff_clinic_memberships m on m.staff_id=s.id
  where m.clinic_id=p_clinic_id and s.status='active' and s.role<>'patient'::identity.user_role
    and messaging.is_active_clinic_staff(p_clinic_id)
  order by s.full_name
$$;

create or replace function messaging.list_conversation_members(p_conversation_id uuid)
returns table(user_id uuid,full_name text,role identity.user_role,member_role messaging.member_role)
language sql stable security definer set search_path=pg_catalog
as $$
  select s.id,s.full_name,s.role,cm.member_role from messaging.conversation_members cm
  join identity.staff_profiles s on s.id=cm.user_id
  where cm.conversation_id=p_conversation_id and s.status='active' and messaging.can_view_conversation(p_conversation_id)
  order by s.full_name
$$;

create or replace function messaging.staff_name_for_message(p_user_id uuid,p_conversation_id uuid)
returns text language sql stable security definer set search_path=pg_catalog
as $$
  select s.full_name from identity.staff_profiles s
  join messaging.conversation_members cm on cm.user_id=s.id and cm.conversation_id=p_conversation_id
  where s.id=p_user_id and s.status='active' and messaging.can_view_conversation(p_conversation_id)
$$;

create or replace function messaging.can_link_patient(p_patient_id uuid,p_clinic_id uuid)
returns boolean language sql stable security definer set search_path=pg_catalog
as $$
  select identity.can_access_patient(p_patient_id) and messaging.is_active_clinic_staff(p_clinic_id)
    and exists(select 1 from patients.records p where p.id=p_patient_id and
      (p.primary_clinic_id=p_clinic_id or exists(select 1 from patients.clinic_access ca where ca.patient_id=p.id and ca.clinic_id=p_clinic_id and (ca.expires_at is null or ca.expires_at>now()))))
$$;

create or replace function messaging.can_access_message_patient(p_patient_id uuid,p_message_id uuid)
returns boolean language sql stable security definer set search_path=pg_catalog
as $$
  select exists(select 1 from messaging.messages m join messaging.conversations c on c.id=m.conversation_id
    where m.id=p_message_id and messaging.can_view_conversation(m.conversation_id)
      and messaging.can_link_patient(p_patient_id,c.clinic_id))
$$;

create or replace function messaging.list_accessible_patients(p_clinic_id uuid,p_query text default '')
returns table(patient_id uuid,full_name text,registration_no text)
language sql stable security definer set search_path=pg_catalog
as $$
  select p.id,p.full_name,p.registration_no from patients.records p
  where messaging.can_link_patient(p.id,p_clinic_id) and (trim(coalesce(p_query,''))='' or p.full_name ilike '%'||trim(p_query)||'%' or coalesce(p.registration_no,'') ilike '%'||trim(p_query)||'%')
    and messaging.is_active_clinic_staff(p_clinic_id)
  order by p.full_name limit 20
$$;

create or replace function messaging.send_message(
  p_conversation_id uuid,p_body text,p_attachments jsonb default '[]'::jsonb,p_mention_ids uuid[] default '{}'::uuid[],
  p_patient_ids uuid[] default '{}'::uuid[],p_parent_message_id uuid default null,p_client_message_id uuid default null
)
returns uuid language plpgsql security definer set search_path=pg_catalog
as $$
declare v_clinic uuid; v_message_id uuid; v_item jsonb; v_path text; v_type text; v_size bigint; v_user uuid; v_patient uuid; v_prefix text;
begin
  select clinic_id into v_clinic from messaging.conversations where id=p_conversation_id and archived_at is null;
  if v_clinic is null or not messaging.can_view_conversation(p_conversation_id) then raise exception 'Conversation access required'; end if;
  if length(coalesce(p_body,''))>10000 then raise exception 'Message must be 10000 characters or fewer'; end if;
  if jsonb_typeof(coalesce(p_attachments,'[]'::jsonb))<>'array' or jsonb_array_length(coalesce(p_attachments,'[]'::jsonb))>5 then raise exception 'Attach up to five images'; end if;
  if nullif(trim(coalesce(p_body,'')),'') is null and jsonb_array_length(coalesce(p_attachments,'[]'::jsonb))=0 and coalesce(cardinality(p_patient_ids),0)=0 then raise exception 'Add text, an image, or a chart link'; end if;
  if p_parent_message_id is not null and not exists(select 1 from messaging.messages where id=p_parent_message_id and conversation_id=p_conversation_id and deleted_at is null) then raise exception 'Reply target is unavailable'; end if;
  v_prefix:=v_clinic::text||'/'||p_conversation_id::text||'/'||auth.uid()::text||'/';
  for v_item in select value from jsonb_array_elements(coalesce(p_attachments,'[]'::jsonb)) loop
    v_path:=v_item->>'path'; v_type:=v_item->>'content_type'; v_size:=(v_item->>'size_bytes')::bigint;
    if v_path is null or left(v_path,length(v_prefix))<>v_prefix or v_type not in('image/jpeg','image/png','image/webp')
      or v_size not between 1 and 10485760
      or not exists(select 1 from storage.objects o where o.bucket_id='staff-message-images' and o.name=v_path) then
      raise exception 'Image upload is invalid or unavailable';
    end if;
  end loop;
  foreach v_patient in array coalesce(p_patient_ids,'{}'::uuid[]) loop
    if not messaging.can_link_patient(v_patient,v_clinic) then raise exception 'You do not have access to the linked patient in this clinic'; end if;
  end loop;
  foreach v_user in array coalesce(p_mention_ids,'{}'::uuid[]) loop
    if not exists(select 1 from messaging.conversation_members cm join identity.staff_profiles s on s.id=cm.user_id
      where cm.conversation_id=p_conversation_id and cm.user_id=v_user and s.status='active' and s.role<>'patient'::identity.user_role) then
      raise exception 'Mentioned staff must be a current conversation member';
    end if;
  end loop;
  insert into messaging.messages(conversation_id,sender_id,body,parent_message_id,client_message_id)
  values(p_conversation_id,auth.uid(),coalesce(p_body,''),p_parent_message_id,p_client_message_id)
  on conflict(sender_id,client_message_id) do nothing returning id into v_message_id;
  if v_message_id is null and p_client_message_id is not null then
    select id into v_message_id from messaging.messages where sender_id=auth.uid() and client_message_id=p_client_message_id;
    return v_message_id;
  end if;
  for v_item in select value from jsonb_array_elements(coalesce(p_attachments,'[]'::jsonb)) loop
    insert into messaging.message_attachments(message_id,storage_path,file_name,content_type,size_bytes,uploaded_by)
    values(v_message_id,v_item->>'path',v_item->>'file_name',v_item->>'content_type',(v_item->>'size_bytes')::bigint,auth.uid());
  end loop;
  insert into messaging.message_mentions(message_id,user_id)
    select v_message_id,x.user_id from(select distinct unnest(coalesce(p_mention_ids,'{}'::uuid[])) user_id) x where x.user_id<>auth.uid();
  insert into messaging.message_patient_links(message_id,patient_id,linked_by)
    select v_message_id,x.patient_id,auth.uid() from(select distinct unnest(coalesce(p_patient_ids,'{}'::uuid[])) patient_id) x;
  update messaging.conversations set updated_at=now() where id=p_conversation_id;
  return v_message_id;
end
$$;

create or replace function messaging.edit_message(p_message_id uuid,p_body text)
returns void language plpgsql security definer set search_path=pg_catalog
as $$
declare v_old text; v_conversation uuid; v_created timestamptz;
begin
  select body,conversation_id,created_at into v_old,v_conversation,v_created
    from messaging.messages where id=p_message_id and sender_id=auth.uid() and deleted_at is null for update;
  if v_old is null or not messaging.can_view_conversation(v_conversation) then raise exception 'Message is unavailable'; end if;
  if exists(select 1 from messaging.conversations c where c.id=v_conversation and c.archived_at is not null) then raise exception 'Archived channels are read-only'; end if;
  if now()>v_created+interval '15 minutes' then raise exception 'Messages can only be edited for 15 minutes'; end if;
  if length(coalesce(p_body,''))>10000 or nullif(trim(coalesce(p_body,'')),'') is null then raise exception 'Edited message must contain text'; end if;
  insert into messaging.message_versions(message_id,edited_by,previous_body) values(p_message_id,auth.uid(),v_old);
  update messaging.messages set body=p_body,edited_at=now() where id=p_message_id;
  update messaging.conversations set updated_at=now() where id=v_conversation;
end
$$;

create or replace function messaging.delete_message(p_message_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog
as $$
declare v_old text; v_conversation uuid;
begin
  select body,conversation_id into v_old,v_conversation from messaging.messages
    where id=p_message_id and sender_id=auth.uid() and deleted_at is null for update;
  if v_old is null or not messaging.can_view_conversation(v_conversation) then raise exception 'Message is unavailable'; end if;
  if exists(select 1 from messaging.conversations c where c.id=v_conversation and c.archived_at is not null) then raise exception 'Archived channels are read-only'; end if;
  insert into messaging.message_versions(message_id,edited_by,previous_body) values(p_message_id,auth.uid(),v_old);
  update messaging.messages set body='',deleted_at=now(),deleted_by=auth.uid() where id=p_message_id;
  update messaging.conversations set updated_at=now() where id=v_conversation;
end
$$;

create or replace function messaging.forward_message(p_message_id uuid,p_recipient_ids uuid[])
returns table(recipient_id uuid,conversation_id uuid,message_id uuid)
language plpgsql security definer set search_path=pg_catalog
as $$
declare v_source messaging.messages%rowtype; v_source_name text; v_source_author text; v_clinic uuid; v_dm uuid; v_new_id uuid; v_recipient uuid;
begin
  select m into v_source
  from messaging.messages m join messaging.conversations c on c.id=m.conversation_id
  join identity.staff_profiles s on s.id=m.sender_id where m.id=p_message_id and m.deleted_at is null;
  if v_source.id is null or not messaging.can_view_conversation(v_source.conversation_id) then raise exception 'Source message is unavailable'; end if;
  select c.name,c.clinic_id,s.full_name into v_source_name,v_clinic,v_source_author
  from messaging.conversations c join identity.staff_profiles s on s.id=v_source.sender_id
  where c.id=v_source.conversation_id;
  if coalesce(cardinality(p_recipient_ids),0) not between 1 and 10 then raise exception 'Select 1 to 10 staff recipients'; end if;
  for v_recipient in select distinct unnest(p_recipient_ids) loop
    if v_recipient=auth.uid() or not exists(select 1 from identity.staff_profiles s join identity.staff_clinic_memberships scm on scm.staff_id=s.id
      where s.id=v_recipient and s.status='active' and s.role<>'patient'::identity.user_role and scm.clinic_id=v_clinic) then
      raise exception 'Recipients must be active staff in the source clinic';
    end if;
    v_dm:=messaging.get_or_create_dm(v_clinic,v_recipient);
    insert into messaging.messages(conversation_id,sender_id,body,forwarded_from_message_id,forwarded_source_name,forwarded_source_author,forwarded_source_created_at)
      values(v_dm,auth.uid(),v_source.body,v_source.id,coalesce(v_source_name,'Direct message'),v_source_author,v_source.created_at) returning id into v_new_id;
    insert into messaging.message_attachments(message_id,storage_path,file_name,content_type,size_bytes,uploaded_by)
      select v_new_id,a.storage_path,a.file_name,a.content_type,a.size_bytes,a.uploaded_by from messaging.message_attachments a where a.message_id=v_source.id;
    insert into messaging.message_patient_links(message_id,patient_id,linked_by)
      select v_new_id,l.patient_id,auth.uid() from messaging.message_patient_links l where l.message_id=v_source.id;
    insert into messaging.message_mentions(message_id,user_id) values(v_new_id,v_recipient);
    update messaging.conversations set updated_at=now() where id=v_dm;
    recipient_id:=v_recipient; conversation_id:=v_dm; message_id:=v_new_id; return next;
  end loop;
end
$$;

create or replace function messaging.toggle_reaction(p_message_id uuid,p_emoji text)
returns boolean language plpgsql security definer set search_path=pg_catalog
as $$
declare v_conversation uuid; v_exists boolean;
begin
  if p_emoji not in('👍','❤️','✅','👀','🎉','🙏') then raise exception 'Reaction is not supported'; end if;
  select conversation_id into v_conversation from messaging.messages where id=p_message_id and deleted_at is null;
  if v_conversation is null or not messaging.can_view_conversation(v_conversation) then raise exception 'Message is unavailable'; end if;
  if exists(select 1 from messaging.conversations c where c.id=v_conversation and c.archived_at is not null) then raise exception 'Archived channels are read-only'; end if;
  select exists(select 1 from messaging.message_reactions where message_id=p_message_id and user_id=auth.uid() and emoji=p_emoji) into v_exists;
  if v_exists then delete from messaging.message_reactions where message_id=p_message_id and user_id=auth.uid() and emoji=p_emoji;
  else insert into messaging.message_reactions(message_id,user_id,emoji) values(p_message_id,auth.uid(),p_emoji); end if;
  return not v_exists;
end
$$;

create or replace function messaging.mark_read(p_conversation_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog
as $$
begin
  if not messaging.can_view_conversation(p_conversation_id) then raise exception 'Conversation access required'; end if;
  update messaging.conversation_members set last_read_at=now() where conversation_id=p_conversation_id and user_id=auth.uid();
  update messaging.message_mentions set seen_at=now() where user_id=auth.uid() and seen_at is null
    and message_id in(select id from messaging.messages where conversation_id=p_conversation_id);
end
$$;

create or replace function messaging.unread_mention_counts()
returns table(conversation_id uuid,mention_count bigint)
language sql stable security invoker set search_path=pg_catalog
as $$
  select m.conversation_id,count(*) from messaging.message_mentions mm
    join messaging.messages m on m.id=mm.message_id
  where mm.user_id=auth.uid() and mm.seen_at is null and m.deleted_at is null
    and messaging.can_view_conversation(m.conversation_id)
  group by m.conversation_id
$$;
create or replace function messaging.search_messages(p_query text,p_conversation_id uuid default null,p_sender_id uuid default null,p_after date default null,p_before date default null,p_limit integer default 50)
returns table(message_id uuid,conversation_id uuid,conversation_name text,sender_id uuid,sender_name text,body text,created_at timestamptz,rank real,headline text)
language sql stable security invoker set search_path=pg_catalog
as $$
  select m.id,m.conversation_id,coalesce(c.name,'Direct message'),m.sender_id,
    messaging.staff_name_for_message(m.sender_id,m.conversation_id),m.body,m.created_at,
    ts_rank(m.search_vector,websearch_to_tsquery('english',trim(p_query)))::real,
    ts_headline('english',m.body,websearch_to_tsquery('english',trim(p_query)),'MaxWords=24, MinWords=8, StartSel=<mark>, StopSel=</mark>')
  from messaging.messages m join messaging.conversations c on c.id=m.conversation_id
  where trim(coalesce(p_query,''))<>'' and m.deleted_at is null
    and m.search_vector @@ websearch_to_tsquery('english',trim(p_query))
    and (p_conversation_id is null or m.conversation_id=p_conversation_id)
    and (p_sender_id is null or m.sender_id=p_sender_id)
    and (p_after is null or m.created_at >= p_after::timestamptz)
    and (p_before is null or m.created_at < (p_before + 1)::timestamptz)
    and messaging.can_view_conversation(m.conversation_id)
  order by ts_rank(m.search_vector,websearch_to_tsquery('english',trim(p_query))) desc,m.created_at desc
  limit least(greatest(coalesce(p_limit,50),1),100)
$$;

create or replace function messaging.touch_conversation_after_message()
returns trigger language plpgsql set search_path=pg_catalog
as $$
begin
  update messaging.conversations set updated_at=now() where id=new.conversation_id;
  return new;
end
$$;
create trigger messaging_touch_conversation after insert on messaging.messages for each row execute function messaging.touch_conversation_after_message();

alter table messaging.conversations enable row level security;
alter table messaging.conversation_members enable row level security;
alter table messaging.messages enable row level security;
alter table messaging.message_versions enable row level security;
alter table messaging.message_attachments enable row level security;
alter table messaging.message_patient_links enable row level security;
alter table messaging.message_mentions enable row level security;
alter table messaging.message_reactions enable row level security;

create policy messaging_conversations_read on messaging.conversations for select to authenticated
using(messaging.is_active_clinic_staff(clinic_id) and (kind='channel_open' or messaging.can_view_conversation(id)));
create policy messaging_members_read on messaging.conversation_members for select to authenticated
using(messaging.can_view_conversation(conversation_id));
create policy messaging_messages_read on messaging.messages for select to authenticated
using(messaging.can_view_conversation(conversation_id));
create policy messaging_versions_read on messaging.message_versions for select to authenticated
using(exists(select 1 from messaging.messages m where m.id=message_id and messaging.can_view_conversation(m.conversation_id)));
create policy messaging_attachments_read on messaging.message_attachments for select to authenticated
using(exists(select 1 from messaging.messages m where m.id=message_id and m.deleted_at is null and messaging.can_view_conversation(m.conversation_id)));
create policy messaging_patient_links_read on messaging.message_patient_links for select to authenticated
using(messaging.can_access_message_patient(patient_id,message_id));
create policy messaging_mentions_read on messaging.message_mentions for select to authenticated
using(exists(select 1 from messaging.messages m where m.id=message_id and messaging.can_view_conversation(m.conversation_id)));
create policy messaging_reactions_read on messaging.message_reactions for select to authenticated
using(exists(select 1 from messaging.messages m where m.id=message_id and messaging.can_view_conversation(m.conversation_id)));

revoke all on schema messaging from public,anon;
grant usage on schema messaging to authenticated;
revoke all on all tables in schema messaging from public,anon,authenticated;
grant select on all tables in schema messaging to authenticated;
revoke all on all functions in schema messaging from public,anon;
grant execute on all functions in schema messaging to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('staff-message-images','staff-message-images',false,10485760,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

create policy staff_message_images_insert on storage.objects for insert to authenticated
with check(bucket_id='staff-message-images' and messaging.can_upload_to_conversation(
  (storage.foldername(name))[1]::uuid,(storage.foldername(name))[2]::uuid,(storage.foldername(name))[3]::uuid));
create policy staff_message_images_read on storage.objects for select to authenticated
using(bucket_id='staff-message-images' and messaging.can_read_image(name));
create policy staff_message_images_delete_unattached on storage.objects for delete to authenticated
using(bucket_id='staff-message-images' and (storage.foldername(name))[3]=auth.uid()::text
  and messaging.is_active_clinic_staff((storage.foldername(name))[1]::uuid)
  and not exists(select 1 from messaging.message_attachments a where a.storage_path=name));

do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    begin alter publication supabase_realtime add table messaging.messages; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table messaging.message_reactions; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table messaging.message_mentions; exception when duplicate_object then null; end;
  end if;
end
$$;

comment on schema messaging is 'Internal staff messaging; not part of the signed clinical record.';
comment on table messaging.messages is 'Staff coordination messages, not a source of clinical orders, signatures, or confirmed chart content.';

