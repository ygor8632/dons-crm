-- Ensaio da migration 20261201030707_ia_resumo (rodado em 01/12/2026: 21/21). Cole DEPOIS do corpo da migration (sem begin/commit),
-- tudo num único BEGIN; o último bloco lança erro com os resultados, forçando o ROLLBACK.
-- IDs: admin 6b82b2d4 (Dons tech 8976ddf9), superadmin 29d9c75d, outra empresa Criaê 9b6de084.

create table private._ensaio (ord serial, label text, res text);
create function private._t(label text, q text) returns void language plpgsql as $f$
declare v text;
begin
  begin
    execute q into v;
    insert into private._ensaio(label, res) values (label, coalesce(v, '(null)'));
  exception when others then
    insert into private._ensaio(label, res) values (label, 'ERRO: ' || sqlerrm);
  end;
end $f$;
grant usage on schema private to anon;
grant execute on function private._t(text, text) to anon, authenticated, service_role;
grant insert on private._ensaio to anon, authenticated, service_role;
grant usage on sequence private._ensaio_ord_seq to anon, authenticated, service_role;

insert into auth.users (id, instance_id, aud, role, email) values
  ('00000000-0000-0000-0000-0000000000bb', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bb.ensaio@exemplo.com'),
  ('00000000-0000-0000-0000-0000000000cc', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cc.ensaio@exemplo.com');
insert into public.perfis (id, empresa_id, email, role) values
  ('00000000-0000-0000-0000-0000000000bb', '8976ddf9-5560-471e-81ca-cfb1839b5713', 'bb.ensaio@exemplo.com', 'vendedor'),
  ('00000000-0000-0000-0000-0000000000cc', '9b6de084-cbba-4093-9abf-b7d271f08c31', 'cc.ensaio@exemplo.com', 'vendedor');
insert into public.leads (id, empresa_id, nome, vendedor_id) values
  ('00000000-0000-0000-0000-00000000aa01', '8976ddf9-5560-471e-81ca-cfb1839b5713', 'Lead do Bruno', '00000000-0000-0000-0000-0000000000bb'),
  ('00000000-0000-0000-0000-00000000aa02', '8976ddf9-5560-471e-81ca-cfb1839b5713', 'Lead do admin', '6b82b2d4-8df3-4f5e-889e-4ca24ce4b27a');
insert into public.ia_usos (empresa_id, usuario_id, lead_id, modelo, tokens_entrada, tokens_saida, custo_usd) values
  ('8976ddf9-5560-471e-81ca-cfb1839b5713', '00000000-0000-0000-0000-0000000000bb', '00000000-0000-0000-0000-00000000aa01', 'claude-haiku-5-5', 3000, 500, 0.00055),
  ('8976ddf9-5560-471e-81ca-cfb1839b5713', '6b82b2d4-8df3-4f5e-889e-4ca24ce4b27a', '00000000-0000-0000-0000-00000000aa02', 'claude-haiku-5-5', 2000, 400, 0.0004);
insert into public.ia_usos (empresa_id, modelo, ok) values ('8976ddf9-5560-471e-81ca-cfb1839b5713', 'claude-haiku-5-5', false);
insert into public.lead_ia (lead_id, empresa_id, resumo) values
  ('00000000-0000-0000-0000-00000000aa01', '8976ddf9-5560-471e-81ca-cfb1839b5713', 'Resumo do lead do Bruno'),
  ('00000000-0000-0000-0000-00000000aa02', '8976ddf9-5560-471e-81ca-cfb1839b5713', 'Resumo do lead do admin');

select private._t('P1 limite padrão (esperado 300)', $q$select ia_limite_mensal::text from empresas where id='8976ddf9-5560-471e-81ca-cfb1839b5713'$q$);

-- ===== ADMIN =====
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"6b82b2d4-8df3-4f5e-889e-4ca24ce4b27a","role":"authenticated"}', true);
select private._t('A1 admin aumenta o próprio limite (esperado ERRO)', $q$with x as (update empresas set ia_limite_mensal = 9999 where id='8976ddf9-5560-471e-81ca-cfb1839b5713' returning 1) select count(*) from x$q$);
select private._t('A2 admin muda a cor normalmente (esperado 1)', $q$with x as (update empresas set cor_primaria = cor_primaria where id='8976ddf9-5560-471e-81ca-cfb1839b5713' returning 1) select count(*) from x$q$);
select private._t('A3 uso do mês, falha não conta (esperado 2/300)', $q$select usados || '/' || limite from public.ia_uso_mes()$q$);
select private._t('A4 admin vê os usos (esperado 3)', $q$select count(*) from ia_usos$q$);
select private._t('A5 admin grava uso (esperado ERRO)', $q$with x as (insert into ia_usos (empresa_id, modelo) values ('8976ddf9-5560-471e-81ca-cfb1839b5713','x') returning 1) select count(*) from x$q$);
select private._t('A6 admin grava resumo (esperado ERRO)', $q$with x as (update lead_ia set resumo='x' returning 1) select count(*) from x$q$);
select private._t('A7 admin vê os 2 resumos (esperado 2)', $q$select count(*) from lead_ia where lead_id::text like '00000000-0000-0000-0000-00000000aa0%'$q$);
select private._t('A8 admin chama o uso por empresa (esperado ERRO)', $q$select count(*) from public.ia_uso_empresas()$q$);
reset role;

-- ===== VENDEDOR =====
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000bb","role":"authenticated"}', true);
select private._t('V1 vendedor vê o uso do mês (esperado 2/300)', $q$select usados || '/' || limite from public.ia_uso_mes()$q$);
select private._t('V2 vendedor não vê o custo (esperado 0)', $q$select count(*) from ia_usos$q$);
select private._t('V3 vendedor só vê o resumo do lead dele (esperado 1)', $q$select count(*) from lead_ia where lead_id::text like '00000000-0000-0000-0000-00000000aa0%'$q$);
select private._t('V4 vendedor muda o limite (esperado ERRO ou 0)', $q$with x as (update empresas set ia_limite_mensal = 1 where id='8976ddf9-5560-471e-81ca-cfb1839b5713' returning 1) select count(*) from x$q$);
reset role;

-- ===== OUTRA EMPRESA =====
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000cc","role":"authenticated"}', true);
select private._t('O1 Criaê: uso do mês dela (esperado 0/300)', $q$select usados || '/' || limite from public.ia_uso_mes()$q$);
select private._t('O2 Criaê: resumos da Dons (esperado 0)', $q$select count(*) from lead_ia$q$);
reset role;

-- ===== SUPERADMIN =====
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"29d9c75d-1600-4d13-bf08-a82bbf01595e","role":"authenticated"}', true);
select private._t('S1 superadmin muda o limite (esperado 1)', $q$with x as (update empresas set ia_limite_mensal = 50 where id='8976ddf9-5560-471e-81ca-cfb1839b5713' returning 1) select count(*) from x$q$);
select private._t('S2 uso e custo por empresa (esperado 2|0.00095|50)', $q$select usados || '|' || custo_usd::float || '|' || limite from public.ia_uso_empresas() where empresa_id='8976ddf9-5560-471e-81ca-cfb1839b5713'$q$);
reset role;

-- ===== LGPD: anonimizar apaga o resumo =====
select set_config('request.jwt.claims', '', true);
update public.leads set anonimizado_em = now() where id = '00000000-0000-0000-0000-00000000aa01';
select private._t('L1 resumo apagado ao anonimizar (esperado 0)', $q$select count(*) from lead_ia where lead_id='00000000-0000-0000-0000-00000000aa01'$q$);
select private._t('L2 service muda o limite (esperado 1)', $q$with x as (update empresas set ia_limite_mensal = 300 where id='8976ddf9-5560-471e-81ca-cfb1839b5713' returning 1) select count(*) from x$q$);

-- ===== ANÔNIMO =====
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select private._t('N1 anon uso do mês (esperado ERRO)', $q$select count(*) from public.ia_uso_mes()$q$);
select private._t('N2 anon resumos (esperado ERRO ou 0)', $q$select count(*) from lead_ia$q$);
reset role;

do $$
declare r text;
begin
  select string_agg(label || ' => ' || res, E'\n' order by ord) into r from private._ensaio;
  raise exception E'RESULTADOS (rollback forçado):\n%', r;
end $$;
