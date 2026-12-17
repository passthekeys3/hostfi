-- Reserve one use of a monthly AI limit before the AI call is made.
--
-- The app used to count this month's ai_usage_events and then make the call, so
-- simultaneous requests could all see room and all go through. claim_ai_usage takes a
-- per-user advisory lock for the rest of the transaction, counts the events that
-- count toward the limit and, if there is room, inserts a placeholder row
-- (model 'pending') that counts toward the limit at once. It returns the row id, or
-- null when the limit is used up.
--
-- After the call, src/lib/ai-usage.ts fills the placeholder in with the model, tokens
-- and cost. If the call fails, the app deletes the placeholder so a failed call does
-- not use up the limit.
--
-- Service role only, like the table.

create or replace function public.claim_ai_usage(
  p_user_id uuid,
  p_feature text,
  p_counted text[],
  p_limit integer,
  p_since timestamptz
)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_used integer;
  v_id bigint;
begin
  perform pg_advisory_xact_lock(hashtextextended('hostfi_ai_usage:' || p_user_id::text, 0));

  select count(*) into v_used
    from public.ai_usage_events
   where user_id = p_user_id
     and feature = any(p_counted)
     and created_at >= p_since;

  if v_used >= p_limit then
    return null;
  end if;

  insert into public.ai_usage_events (user_id, feature, model, input_tokens, output_tokens, cost_usd)
  values (p_user_id, p_feature, 'pending', 0, 0, 0)
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.claim_ai_usage(uuid, text, text[], integer, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_ai_usage(uuid, text, text[], integer, timestamptz) to service_role;
