-- Atomic rate limit hit: increments (or resets, if the window has passed) and returns the new count.
-- Replaces the racy select-then-write in src/lib/rate-limit.ts.
create or replace function public.rate_limit_hit(p_key text, p_window_ms bigint)
returns integer
language sql
security invoker
set search_path = public
as $$
  insert into public.rate_limits as rl (key, count, reset_at)
  values (p_key, 1, now() + (p_window_ms * interval '1 millisecond'))
  on conflict (key) do update
    set count = case when rl.reset_at <= now() then 1 else rl.count + 1 end,
        reset_at = case when rl.reset_at <= now()
                        then now() + (p_window_ms * interval '1 millisecond')
                        else rl.reset_at end
  returning rl.count;
$$;

revoke all on function public.rate_limit_hit(text, bigint) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, bigint) to service_role;
