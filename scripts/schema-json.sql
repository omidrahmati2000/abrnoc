-- Reads the live schema as one JSON document (input of scripts/gen-db-doc.py).
select json_build_object(
 'tables', (select json_agg(t) from (
   select c.table_schema s, c.table_name n,
     (select json_agg(json_build_object('name',cc.column_name,'type',case when cc.data_type='USER-DEFINED' then cc.udt_name when cc.data_type='ARRAY' then 'array' else cc.data_type end,'null',cc.is_nullable='YES','default',cc.column_default) order by cc.ordinal_position) from information_schema.columns cc where cc.table_schema=c.table_schema and cc.table_name=c.table_name) cols,
     (select json_agg(a.attname order by array_position(i.indkey::int[], a.attnum::int)) from pg_index i join pg_attribute a on a.attrelid=i.indrelid and a.attnum=any(i.indkey) where i.indrelid=(c.table_schema||'.'||c.table_name)::regclass and i.indisprimary) pk,
     (select json_agg(pg_get_indexdef(i.indexrelid)) from pg_index i where i.indrelid=(c.table_schema||'.'||c.table_name)::regclass and not i.indisprimary) idx,
     (select json_agg(pg_get_constraintdef(k.oid)) from pg_constraint k where k.conrelid=(c.table_schema||'.'||c.table_name)::regclass and k.contype='c') checks,
     (select relrowsecurity from pg_class where oid=(c.table_schema||'.'||c.table_name)::regclass) rls
   from information_schema.tables c where c.table_schema in ('platform','identity','catalog','inventory','ordering','notify') and c.table_type='BASE TABLE' order by 1,2) t),
 'fks', (select json_agg(json_build_object('s',n1.nspname,'t',c1.relname,'cols',(select json_agg(a.attname) from pg_attribute a where a.attrelid=k.conrelid and a.attnum=any(k.conkey)),'rs',n2.nspname,'rt',c2.relname)) from pg_constraint k join pg_class c1 on c1.oid=k.conrelid join pg_namespace n1 on n1.oid=c1.relnamespace join pg_class c2 on c2.oid=k.confrelid join pg_namespace n2 on n2.oid=c2.relnamespace where k.contype='f' and n1.nspname in ('platform','identity','catalog','inventory','ordering','notify'))
);
