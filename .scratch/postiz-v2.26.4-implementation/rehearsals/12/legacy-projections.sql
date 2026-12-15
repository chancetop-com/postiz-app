-- Generate queries once against the first-parent catalog. Use the same
-- projections after both pushes, so added columns cannot mask an old edit.
SELECT format(
  'SELECT %L, count(*) FROM public.%I; SELECT %L, to_jsonb(r) FROM (SELECT %s FROM public.%I) AS r ORDER BY to_jsonb(r)::text COLLATE "C";',
  table_name, table_name, table_name,
  string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position), table_name)
FROM information_schema.columns WHERE table_schema = 'public'
GROUP BY table_name ORDER BY table_name COLLATE "C";
