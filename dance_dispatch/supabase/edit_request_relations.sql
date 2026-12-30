-- Apply immediately after edit_requests.sql, before deploying the application.
begin;

-- This state is used only while submitting a request; it is not stored.
create function public.edit_submission_state(p_kind text, p_id bigint)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  state jsonb;
  related jsonb;
begin
  if p_kind = 'event' then
    select to_jsonb(e) into state from public."Events" e where id = p_id for update;
    if state is null then return null; end if;
    perform 1 from public.event_hosts where event_id = p_id for update;
    select coalesce(jsonb_agg(host_id order by host_id), '[]'::jsonb) into related
    from public.event_hosts where event_id = p_id and host_id is not null;
    return state || jsonb_build_object('_event_hosts', related);
  elsif p_kind = 'venue' then
    select to_jsonb(v) into state from public."Venues" v where id = p_id and status = 'approve' for update;
    if state is null then return null; end if;
    perform 1 from public.venue_attributes where venue_id = p_id for update;
    select coalesce(jsonb_agg(jsonb_build_object('id',id,'attribute',attribute,'value',value,'data_type',data_type) order by id), '[]'::jsonb)
    into related from public.venue_attributes where venue_id = p_id;
    return state || jsonb_build_object('_venue_attributes', related);
  elsif p_kind = 'host' then
    select to_jsonb(h) into state from public."Hosts" h where id = p_id and status = 'approve' for update;
    if state is null then return null; end if;
    perform 1 from public.host_media where host_id = p_id for update;
    select coalesce(jsonb_agg(jsonb_build_object('id',id,'type',type,'link',link,'embed_code',embed_code) order by id), '[]'::jsonb)
    into related from public.host_media where host_id = p_id;
    return state || jsonb_build_object('_host_media', related);
  end if;
  raise exception 'invalid edit target';
end;
$$;

create function public.submit_edit_request(
  p_kind text, p_id bigint, p_changes jsonb, p_submitted_by uuid,
  p_expected_related jsonb default null, p_new_venue text default null
)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  state jsonb;
  normalized jsonb;
  allowed text[];
  scalar_changes jsonb;
  scalar_previous jsonb;
  new_request_id uuid;
  venue_id bigint;
  relation_key text;
  relation_table text;
  item jsonb;
  old_item jsonb;
  diff jsonb;
  previous_diff jsonb;
  item_id bigint;
  ids bigint[] := array[]::bigint[];
  host_id bigint;
begin
  if p_submitted_by is null or p_id is null or p_id <= 0
     or jsonb_typeof(p_changes) is distinct from 'object'
     or (p_changes = '{}'::jsonb and p_new_venue is null) then raise exception 'invalid edit request'; end if;
  if p_kind = 'event' then
    allowed := array['title','start','end','location','description','price','flyer_url','external_url','_event_hosts'];
  elsif p_kind = 'venue' then
    allowed := array['name','address','type','bio','image_url','external_url','_venue_attributes'];
  elsif p_kind = 'host' then
    allowed := array['name','bio','image_url','host_type','genres','_host_media'];
  else raise exception 'invalid edit target'; end if;
  if exists (select 1 from jsonb_object_keys(p_changes) k where not (k = any(allowed))) then
    raise exception 'unsupported edit field';
  end if;
  if (p_changes ? '_event_hosts' and jsonb_typeof(p_changes->'_event_hosts') is distinct from 'array')
     or (p_changes ? '_venue_attributes' and jsonb_typeof(p_changes->'_venue_attributes') is distinct from 'array')
     or (p_changes ? '_host_media' and jsonb_typeof(p_changes->'_host_media') is distinct from 'array') then
    raise exception 'invalid related records';
  end if;
  state := public.edit_submission_state(p_kind, p_id);
  if state is null then raise exception 'editable record not found'; end if;
  if p_expected_related is not null and (jsonb_typeof(p_expected_related) is distinct from 'object' or exists (
    select 1 from jsonb_object_keys(p_expected_related) k
    where k not in ('_event_hosts','_venue_attributes','_host_media')
       or state->k is distinct from p_expected_related->k
  )) then raise exception 'related records changed; reload and try again'; end if;
  if p_new_venue is not null then
    if p_kind <> 'event' or p_changes ? 'location' or btrim(p_new_venue) = '' then raise exception 'invalid new venue'; end if;
    perform pg_advisory_xact_lock(hashtextextended('venue:' || lower(btrim(p_new_venue)),0));
    select id into venue_id from public."Venues" where lower(name) = lower(btrim(p_new_venue)) and status <> 'rejected'
    order by case when status = 'approve' then 0 else 1 end, id limit 1;
    if venue_id is null then
      insert into public."Venues" (name,address,type,bio,image_url,external_url)
      values (btrim(p_new_venue),'','Venue','','','') returning id into venue_id;
    end if;
    p_changes := p_changes || jsonb_build_object('location',venue_id);
  end if;
  if p_kind = 'event' and p_changes ? '_event_hosts'
     and state->>'series_id' is not null and not (state->>'host_override')::boolean then
    p_changes := p_changes || jsonb_build_object('host_override',true);
  end if;
  if p_kind = 'event' then
    normalized := to_jsonb(jsonb_populate_record(null::public."Events",state || p_changes));
  elsif p_kind = 'venue' then
    normalized := to_jsonb(jsonb_populate_record(null::public."Venues",state || p_changes));
  else
    normalized := to_jsonb(jsonb_populate_record(null::public."Hosts",state || p_changes));
  end if;
  select jsonb_object_agg(k, normalized->k), jsonb_object_agg(k, state->k)
  into scalar_changes, scalar_previous from jsonb_object_keys(p_changes) k
  where k not in ('_event_hosts','_venue_attributes','_host_media') and normalized->k is distinct from state->k;

  insert into public.edit_requests (event_id,venue_id,host_id,submitted_by)
  values (case when p_kind='event' then p_id end, case when p_kind='venue' then p_id end,
          case when p_kind='host' then p_id end, p_submitted_by) returning id into new_request_id;
  if scalar_changes is not null then
    insert into public.edit_request_items (request_id,table_name,operation,record_id,changes,previous)
    values (new_request_id,case p_kind when 'event' then 'events' when 'host' then 'hosts' else 'venues' end,
            'update',p_id,scalar_changes,scalar_previous);
  end if;

  if p_changes ? '_event_hosts' then
    for host_id in select distinct value::bigint from jsonb_array_elements_text(p_changes->'_event_hosts') loop
      if host_id is null or host_id <= 0 then raise exception 'invalid host id'; end if;
      if not (state->'_event_hosts' @> jsonb_build_array(host_id)) then
        insert into public.edit_request_items (request_id,table_name,operation,changes)
        values (new_request_id,'event_hosts','insert',jsonb_build_object('host_id',host_id));
      end if;
    end loop;
    for host_id in select value::bigint from jsonb_array_elements_text(state->'_event_hosts') loop
      if not (p_changes->'_event_hosts' @> jsonb_build_array(host_id)) then
        insert into public.edit_request_items (request_id,table_name,operation,previous)
        values (new_request_id,'event_hosts','delete',jsonb_build_object('host_id',host_id));
      end if;
    end loop;
  end if;

  if p_kind = 'venue' and p_changes ? '_venue_attributes' then
    relation_key := '_venue_attributes'; relation_table := 'venue_attributes';
  elsif p_kind = 'host' and p_changes ? '_host_media' then
    relation_key := '_host_media'; relation_table := 'host_media';
  end if;
  if relation_key is not null then
    for item in select value from jsonb_array_elements(p_changes->relation_key) loop
      if jsonb_typeof(item) is distinct from 'object' then raise exception 'invalid related record'; end if;
      item_id := (item->>'id')::bigint;
      if relation_table = 'venue_attributes' then
        if (select array_agg(k order by k) from jsonb_object_keys(item) k) is distinct from
           array['attribute','data_type','id','value']::text[]
           or coalesce(btrim(item->>'attribute'),'') = '' or coalesce(btrim(item->>'value'),'') = ''
           or coalesce(item->>'data_type','') not in ('unique','rating')
           or (item->>'data_type'='rating' and item->>'value' !~ '^[1-5]$') then
          raise exception 'invalid venue attribute';
        end if;
      else
        if (select array_agg(k order by k) from jsonb_object_keys(item) k) is distinct from
           array['embed_code','id','link','type']::text[]
           or coalesce(btrim(item->>'type'),'') = ''
           or (coalesce(btrim(item->>'link'),'') = '' and coalesce(btrim(item->>'embed_code'),'') = '') then
          raise exception 'invalid host media';
        end if;
      end if;
      if item_id is null then
        insert into public.edit_request_items (request_id,table_name,operation,changes)
        values (new_request_id,relation_table,'insert',item - 'id');
      else
        if item_id = any(ids) then raise exception 'duplicate related record'; end if;
        ids := array_append(ids,item_id);
        select value into old_item from jsonb_array_elements(state->relation_key) where (value->>'id')::bigint = item_id;
        if old_item is null then raise exception 'related record not found'; end if;
        select jsonb_object_agg(k,item->k), jsonb_object_agg(k,old_item->k)
        into diff,previous_diff from jsonb_object_keys(item - 'id') k where item->k is distinct from old_item->k;
        if diff is not null then
          insert into public.edit_request_items (request_id,table_name,operation,record_id,changes,previous)
          values (new_request_id,relation_table,'update',item_id,diff,previous_diff);
        end if;
      end if;
    end loop;
    for old_item in select value from jsonb_array_elements(state->relation_key) loop
      item_id := (old_item->>'id')::bigint;
      if not (item_id = any(ids)) then
        insert into public.edit_request_items (request_id,table_name,operation,record_id,previous)
        values (new_request_id,relation_table,'delete',item_id,old_item - 'id');
      end if;
    end loop;
  end if;
  if not exists (select 1 from public.edit_request_items where request_id = new_request_id) then
    delete from public.edit_requests where id = new_request_id;
    return jsonb_build_object('changed',false);
  end if;
  return jsonb_build_object('changed',true,'id',new_request_id);
end;
$$;

-- Returns only the fields whose values are relevant to this item.
create function public.edit_item_current(r public.edit_requests, i public.edit_request_items)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  row_data jsonb;
  fields jsonb;
  item_host_id bigint;
begin
  if i.table_name = 'events' and r.event_id = i.record_id and i.operation = 'update' then
    select to_jsonb(e) into row_data from public."Events" e where id = r.event_id for update;
  elsif i.table_name = 'hosts' and r.host_id = i.record_id and i.operation = 'update' then
    select to_jsonb(h) into row_data from public."Hosts" h where id = r.host_id and status = 'approve' for update;
  elsif i.table_name = 'venues' and r.venue_id = i.record_id and i.operation = 'update' then
    select to_jsonb(v) into row_data from public."Venues" v where id = r.venue_id and status = 'approve' for update;
  elsif i.table_name = 'venue_attributes' and r.venue_id is not null then
    if i.operation = 'insert' then return null; end if;
    select to_jsonb(a) into row_data from public.venue_attributes a where id = i.record_id and venue_id = r.venue_id for update;
  elsif i.table_name = 'host_media' and r.host_id is not null then
    if i.operation = 'insert' then return null; end if;
    select to_jsonb(m) into row_data from public.host_media m where id = i.record_id and host_id = r.host_id for update;
  elsif i.table_name = 'event_hosts' and r.event_id is not null and i.operation in ('insert','delete') then
    item_host_id := (coalesce(i.changes,i.previous)->>'host_id')::bigint;
    select jsonb_build_object('host_id',e.host_id) into row_data from public.event_hosts e
    where event_id = r.event_id and e.host_id = item_host_id for update;
    return row_data;
  else raise exception 'edit item does not match request';
  end if;
  if row_data is null then return null; end if;
  select jsonb_object_agg(k,row_data->k) into fields from jsonb_object_keys(i.previous) k;
  return fields;
end;
$$;

create function public.approve_edit_request(p_request_id uuid, p_reviewer_id uuid, p_expected_current jsonb default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r public.edit_requests%rowtype;
  i public.edit_request_items%rowtype;
  current_value jsonb;
  current_values jsonb := '{}'::jsonb;
  conflicts boolean := false;
  allowed text[];
  item_host_id bigint;
begin
  if not exists (select 1 from public.admin_users where user_id = p_reviewer_id) then raise exception 'not authorized'; end if;
  select * into r from public.edit_requests where id = p_request_id and status = 'pending' for update;
  if not found then raise exception 'pending edit request not found'; end if;
  if r.event_id is not null then
    perform 1 from public."Events" where id = r.event_id for update;
  elsif r.venue_id is not null then
    perform 1 from public."Venues" where id = r.venue_id and status = 'approve' for update;
  else
    perform 1 from public."Hosts" where id = r.host_id and status = 'approve' for update;
  end if;
  if not found then raise exception 'editable record not found'; end if;
  if not exists (select 1 from public.edit_request_items where request_id = r.id) then raise exception 'empty edit request'; end if;
  for i in select * from public.edit_request_items where request_id = r.id order by table_name,record_id,id loop
    if i.operation = 'update' and (jsonb_typeof(i.changes) is distinct from 'object'
       or i.changes = '{}'::jsonb or jsonb_typeof(i.previous) is distinct from 'object'
       or (select array_agg(k order by k) from jsonb_object_keys(i.changes) k) is distinct from
          (select array_agg(k order by k) from jsonb_object_keys(i.previous) k)) then
      raise exception 'invalid edit item';
    end if;
    allowed := case i.table_name
      when 'events' then array['title','start','end','location','description','price','flyer_url','external_url','host_override']
      when 'venues' then array['name','address','type','bio','image_url','external_url']
      when 'hosts' then array['name','bio','image_url','host_type','genres']
      when 'venue_attributes' then array['attribute','value','data_type']
      when 'host_media' then array['type','link','embed_code']
      when 'event_hosts' then array['host_id'] end;
    if exists (select 1 from jsonb_object_keys(coalesce(i.changes,i.previous)) k where not (k = any(allowed))) then
      raise exception 'unsupported edit field';
    end if;
    current_value := public.edit_item_current(r,i);
    current_values := current_values || jsonb_build_object(i.id::text,current_value);
    if current_value is distinct from i.previous and
       (p_expected_current is null or not (p_expected_current ? i.id::text)
        or p_expected_current->(i.id::text) is distinct from coalesce(current_value,'null'::jsonb)) then
      conflicts := true;
    end if;
  end loop;
  if conflicts then return jsonb_build_object('conflict',true,'current',current_values); end if;

  for i in select * from public.edit_request_items where request_id = r.id order by table_name,record_id,id loop
    if i.operation = 'update' and current_values->(i.id::text) = 'null'::jsonb then
      raise exception 'edited record no longer exists';
    end if;
    if i.table_name = 'venues' then
      update public."Venues" v set (name,address,type,bio,image_url,external_url) =
        (select n.name,n.address,n.type,n.bio,n.image_url,n.external_url from jsonb_populate_record(v,i.changes) n) where id = r.venue_id;
    elsif i.table_name = 'hosts' then
      update public."Hosts" h set (name,bio,image_url,host_type,genres) =
        (select n.name,n.bio,n.image_url,n.host_type,n.genres from jsonb_populate_record(h,i.changes) n) where id = r.host_id;
    elsif i.table_name = 'events' then
      if i.changes ? 'location' and i.changes->>'location' is not null then
        perform 1 from public."Venues" where id = (i.changes->>'location')::bigint and status = 'approve' for share;
        if not found then raise exception 'event venue must be approved first'; end if;
      end if;
      update public."Events" e set (title,start,"end",location,description,price,flyer_url,external_url,host_override) =
        (select n.title,n.start,n."end",n.location,n.description,n.price,n.flyer_url,n.external_url,n.host_override from jsonb_populate_record(e,i.changes) n) where id = r.event_id;
    elsif i.table_name = 'event_hosts' then
      item_host_id := (coalesce(i.changes,i.previous)->>'host_id')::bigint;
      if i.operation = 'insert' then
        perform 1 from public."Hosts" where id = item_host_id and status = 'approve' for share;
        if not found then raise exception 'event hosts must be approved first'; end if;
        if current_values->(i.id::text) = 'null'::jsonb then
          insert into public.event_hosts (event_id,host_id) values (r.event_id,item_host_id);
        end if;
      else
        delete from public.event_hosts where event_id = r.event_id and event_hosts.host_id = item_host_id;
      end if;
    elsif i.table_name = 'venue_attributes' then
      if i.operation = 'insert' then
        insert into public.venue_attributes (venue_id,attribute,value,data_type)
        select r.venue_id,n.attribute,n.value,n.data_type from jsonb_populate_record(null::public.venue_attributes,i.changes) n;
      elsif i.operation = 'update' then
        update public.venue_attributes a set (attribute,value,data_type) =
          (select n.attribute,n.value,n.data_type from jsonb_populate_record(a,i.changes) n)
        where id = i.record_id and venue_id = r.venue_id;
      else delete from public.venue_attributes where id = i.record_id and venue_id = r.venue_id;
      end if;
    elsif i.table_name = 'host_media' then
      if i.operation = 'insert' then
        insert into public.host_media (host_id,type,link,embed_code)
        select r.host_id,n.type,n.link,n.embed_code from jsonb_populate_record(null::public.host_media,i.changes) n;
      elsif i.operation = 'update' then
        update public.host_media m set (type,link,embed_code) =
          (select n.type,n.link,n.embed_code from jsonb_populate_record(m,i.changes) n)
        where id = i.record_id and host_id = r.host_id;
      else delete from public.host_media where id = i.record_id and host_id = r.host_id;
      end if;
    end if;
  end loop;
  update public.edit_requests set status = 'approved', reviewed_by = p_reviewer_id, reviewed_at = now() where id = r.id;
  return jsonb_build_object('approved',true);
end;
$$;

revoke all on function public.edit_submission_state(text,bigint) from public, anon, authenticated;
revoke all on function public.edit_item_current(public.edit_requests,public.edit_request_items) from public, anon, authenticated;
revoke all on function public.submit_edit_request(text,bigint,jsonb,uuid,jsonb,text) from public, anon, authenticated;
revoke all on function public.approve_edit_request(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.submit_edit_request(text,bigint,jsonb,uuid,jsonb,text) to service_role;
grant execute on function public.approve_edit_request(uuid,uuid,jsonb) to service_role;
commit;
