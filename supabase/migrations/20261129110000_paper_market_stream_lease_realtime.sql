-- Enable server-side Supabase Realtime notifications for stream lease changes.
-- The service-role gateway subscribes; the table remains RLS-protected and is
-- never granted to anon/authenticated clients.
do $$
begin
  if not exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) then
    create publication supabase_realtime for table public.paper_market_stream_leases;
  elsif not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'paper_market_stream_leases'
  ) then
    alter publication supabase_realtime add table public.paper_market_stream_leases;
  end if;
end
$$;
