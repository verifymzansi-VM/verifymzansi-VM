import { sqlJsonb } from "./foundation-sql-checks.mjs";
export function contactFixture({ syntheticMember, q, service }) {
  const owner = syntheticMember("reveal-owner");

  const OWNER_PHONE = "+27830000001";
  q(`do $$begin
      perform set_config('session_replication_role','replica',true);
      insert into private.verification_phone_proofs(owner_id,challenge_id,phone)
        values('${owner.id}',gen_random_uuid(),'${OWNER_PHONE}');
      perform set_config('session_replication_role','origin',true);
    end$$;
    create or replace function vmtest.slot(p_owner uuid) returns uuid language sql as $$
      insert into private.entitlements(owner_id,source,granted_by,slot_capacity,max_photos,max_videos,starts_at,ends_at)
        values(p_owner,'staff_grant',p_owner,1000,10,1,now()-interval '1 day',now()+interval '60 days') returning id $$;
    -- A post of p_kind (live unless p_live is false) with business numbers
    -- p_contacts, presentation p_data and contact choices p_channels
    -- (listings and events).
    create or replace function vmtest.post(p_owner uuid,p_slot uuid,p_kind text,p_contacts jsonb,p_channels text[],p_live boolean,
      p_data jsonb) returns uuid language plpgsql as $$
    declare pid uuid:=gen_random_uuid(); cat text; begin
      if p_kind='business' then
        select c.category_key into cat from private.post_category_contracts c
          where c.kind='business' and c.area='business' order by c.category_key limit 1;
        insert into private.posts(id,owner_id,kind,area,category_key,activity_key,title,description,province_id,city_id)
          values(pid,p_owner,'business','business',cat,(select a.key from private.category_activities a
            join private.categories c on c.key=a.category_key where a.category_key=cat and c.activity_required
            order by a.key limit 1),'Fixture business '||left(pid::text,8),
            'A synthetic description long enough for every rule.','gp','gp_johannesburg');
        insert into private.business_details(post_id) values(pid);
      elsif p_kind='event' then
        insert into private.posts(id,owner_id,kind,area,category_key,activity_key,title,description,province_id,city_id)
          values(pid,p_owner,'event','tourism_events','events',(select a.key from private.category_activities a
              join private.categories c on c.key=a.category_key where a.category_key='events' and c.activity_required
              order by a.key limit 1),
            'Fixture event '||left(pid::text,8),'A synthetic description long enough for every rule.','gp','gp_johannesburg');
        insert into private.event_details(post_id,starts_at,ends_at,timezone)
          values(pid,date_trunc('milliseconds',now()+interval '20 days'),
            date_trunc('milliseconds',now()+interval '21 days'),'Africa/Johannesburg');
        insert into private.post_contacts(post_id,post_kind,channels) values(pid,'event',p_channels);
      else
        insert into private.posts(id,owner_id,kind,area,category_key,title,description,province_id,city_id)
          values(pid,p_owner,'listing','market','other_items','Fixture listing '||left(pid::text,8),
            'A synthetic description long enough for every rule.','gp','gp_johannesburg');
        insert into private.listing_details(post_id,price_mode,price_cents) values(pid,'amount',12000);
        insert into private.post_contacts(post_id,post_kind,channels) values(pid,'listing',p_channels);
      end if;
      insert into private.post_presentations(post_id,data,contacts) values(pid,p_data,p_contacts);
      if p_live then
        insert into private.post_activations(post_id,entitlement_id,owner_id) values(pid,p_slot,p_owner);
        update private.posts set status='live',published_at=now()-interval '1 minute',visible_until=now()+interval '30 days'
          where id=pid;
        perform internal.write_post_projection(pid);
      end if;
      return pid;
    end$$;`);
  const slot = q(`select vmtest.slot('${owner.id}');`);
  const post = (kind, contacts, { channels = ["form"], live = true, methods } = {}) =>
    q(
      `select vmtest.post('${owner.id}','${slot}','${kind}',${sqlJsonb(contacts)},array[${channels
        .map((c) => `'${c}'`)
        .join(",")}]::text[],${live},${sqlJsonb(
        methods ? { category_details: { contact_methods: methods } } : {}
      )});`
    );
  const revealSql = (id, channel) => `select api.reveal_post_phone('${id}','${channel}');`;
  const reveal = (id, channel) => q(service(revealSql(id, channel)));
  return { post, owner, OWNER_PHONE, revealSql, reveal };
}
