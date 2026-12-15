SELECT 'table', tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename COLLATE "C";
SELECT 'index', tab.relname, idx.relname, i.indisvalid, i.indisready, pg_get_indexdef(idx.oid)
FROM pg_index i JOIN pg_class idx ON idx.oid=i.indexrelid JOIN pg_class tab ON tab.oid=i.indrelid
WHERE tab.relnamespace='public'::regnamespace ORDER BY tab.relname COLLATE "C", idx.relname COLLATE "C";
SELECT 'constraint', conrelid::regclass, conname, contype, convalidated, pg_get_constraintdef(oid)
FROM pg_constraint WHERE connamespace='public'::regnamespace ORDER BY conrelid::regclass::text COLLATE "C", conname COLLATE "C";
