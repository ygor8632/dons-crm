-- Ensaio da migration 20261201051621_cobranca (rodado em 01/12/2026: 36/36). Cole DEPOIS do corpo da migration (sem begin/commit),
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
  ('00000000-0000-0000-0000-0000000000cc', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'cc.ensaio@exemplo.com'),
  ('00000000-0000-0000-0000-0000000000dd', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'dd.ensaio@exemplo.com'),
  ('00000000-0000-0000-0000-0000000000ee', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'ee.ensaio@exemplo.com');
insert into public.perfis (id, empresa_id, email, role) values
  ('00000000-0000-0000-0000-0000000000bb', '8976ddf9-5560-471e-81ca-cfb1839b5713', 'bb.ensaio@exemplo.com', 'vendedor'),
  ('00000000-0000-0000-0000-0000000000cc', '9b6de084-cbba-4093-9abf-b7d271f08c31', 'cc.ensaio@exemplo.com', 'admin');

select private._t('P1 nomes de plano normalizados (esperado só ids de planos)', $q$select string_agg(distinct plano, ',' order by plano) from empresas$q$);
select private._t('P2 faturas-mensais agendado (esperado 30 12 1 * *)', $q$select schedule from cron.job where jobname = 'faturas-mensais'$q$);
select private._t('P3 plano inexistente (esperado ERRO)', $q$with x as (update empresas set plano = 'ouro' where id = '8976ddf9-5560-471e-81ca-cfb1839b5713' returning 1) select count(*) from x$q$);

-- ===== ADMIN (Dons tech) =====
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"6b82b2d4-8df3-4f5e-889e-4ca24ce4b27a","role":"authenticated"}', true);
select private._t('A1 admin vê os planos (esperado 4)', $q$select count(*) from planos$q$);
select private._t('A2 admin muda preço de plano (esperado 0)', $q$with x as (update planos set preco_mensal = 1 returning 1) select count(*) from x$q$);
select private._t('A3 admin escolhe o próprio subdomínio (esperado ERRO)', $q$with x as (update empresas set subdominio = 'meu' where id = '8976ddf9-5560-471e-81ca-cfb1839b5713' returning 1) select count(*) from x$q$);
select private._t('A4 admin muda o próprio preço (esperado ERRO)', $q$with x as (update empresas set preco_mensal = 1 where id = '8976ddf9-5560-471e-81ca-cfb1839b5713' returning 1) select count(*) from x$q$);
select private._t('A5 admin troca de plano (esperado ERRO)', $q$select public.trocar_plano('8976ddf9-5560-471e-81ca-cfb1839b5713', 'enterprise')::text$q$);
select private._t('A6 admin gera faturas (esperado ERRO)', $q$select public.gerar_faturas_mes()::text$q$);
select private._t('A7 admin muda a cor normalmente (esperado 1)', $q$with x as (update empresas set cor_primaria = cor_primaria where id = '8976ddf9-5560-471e-81ca-cfb1839b5713' returning 1) select count(*) from x$q$);
reset role;

-- ===== SUPERADMIN =====
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"29d9c75d-1600-4d13-bf08-a82bbf01595e","role":"authenticated"}', true);
select private._t('S1 superadmin define preço do Pro (esperado 1)', $q$with x as (update planos set preco_mensal = 299 where id = 'pro' returning 1) select count(*) from x$q$);
select private._t('S2 troca Dons tech para Pro (esperado vazio)', $q$select public.trocar_plano('8976ddf9-5560-471e-81ca-cfb1839b5713', 'pro')::text$q$);
select private._t('S3 IA segue o plano (esperado pro,1000)', $q$select plano || ',' || ia_limite_mensal from empresas where id = '8976ddf9-5560-471e-81ca-cfb1839b5713'$q$);
select private._t('S4 subdomínio reservado (esperado ERRO)', $q$with x as (update empresas set subdominio = 'www' where id = '8976ddf9-5560-471e-81ca-cfb1839b5713' returning 1) select count(*) from x$q$);
select private._t('S5 subdomínio com maiúscula (esperado ERRO)', $q$with x as (update empresas set subdominio = 'Dons' where id = '8976ddf9-5560-471e-81ca-cfb1839b5713' returning 1) select count(*) from x$q$);
select private._t('S6 subdomínio válido (esperado 1)', $q$with x as (update empresas set subdominio = 'dons-ensaio' where id = '8976ddf9-5560-471e-81ca-cfb1839b5713' returning 1) select count(*) from x$q$);
select private._t('S7 mesmo subdomínio em outra empresa (esperado ERRO)', $q$with x as (update empresas set subdominio = 'dons-ensaio' where id = '9b6de084-cbba-4093-9abf-b7d271f08c31' returning 1) select count(*) from x$q$);
select private._t('S8 gera faturas de dez/2026 (esperado >= 1)', $q$select public.gerar_faturas_mes('2026-12-15')::text$q$);
select private._t('S9 de novo não duplica (esperado 0)', $q$select public.gerar_faturas_mes('2026-12-15')::text$q$);
select private._t('S10 fatura da Dons: valor e vencimento (esperado 299.00|2026-12-10|aberta)', $q$select valor || '|' || vencimento || '|' || status from faturas where empresa_id = '8976ddf9-5560-471e-81ca-cfb1839b5713' and competencia = '2026-12-01'$q$);
select private._t('S11 trial não recebe fatura (esperado 0)', $q$select count(*) from faturas f join empresas e on e.id = f.empresa_id where e.plano = 'trial'$q$);
reset role;

-- ===== ADMIN vê a própria fatura; vendedor e outra empresa não =====
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"6b82b2d4-8df3-4f5e-889e-4ca24ce4b27a","role":"authenticated"}', true);
select private._t('F1 admin vê a fatura da empresa (esperado 1)', $q$select count(*) from faturas$q$);
select private._t('F2 admin dá baixa (esperado ERRO)', $q$select public.baixar_fatura((select id from faturas limit 1), 'pix')::text$q$);
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000bb","role":"authenticated"}', true);
select private._t('F3 vendedor vê faturas (esperado 0)', $q$select count(*) from faturas$q$);
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000cc","role":"authenticated"}', true);
select private._t('F4 admin da Criaê vê faturas da Dons (esperado 0)', $q$select count(*) from faturas where empresa_id = '8976ddf9-5560-471e-81ca-cfb1839b5713'$q$);
reset role;

-- ===== Baixa e validade =====
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"29d9c75d-1600-4d13-bf08-a82bbf01595e","role":"authenticated"}', true);
select private._t('B1 superadmin dá baixa por Pix (esperado vazio)', $q$select public.baixar_fatura((select id from faturas where empresa_id = '8976ddf9-5560-471e-81ca-cfb1839b5713' and competencia = '2026-12-01'), 'pix', '2026-12-08')::text$q$);
select private._t('B2 validade vai a 15/01/2027 23:59 de Brasília (esperado 2027-01-15 23:59)', $q$select to_char(valido_ate at time zone 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') from empresas where id = '8976ddf9-5560-471e-81ca-cfb1839b5713'$q$);
select private._t('B3 baixa repetida (esperado ERRO)', $q$select public.baixar_fatura((select id from faturas where empresa_id = '8976ddf9-5560-471e-81ca-cfb1839b5713' and competencia = '2026-12-01'), 'pix')::text$q$);
select private._t('B4 cancelar fatura paga (esperado ERRO)', $q$select public.cancelar_fatura((select id from faturas where empresa_id = '8976ddf9-5560-471e-81ca-cfb1839b5713' and competencia = '2026-12-01'))::text$q$);
select private._t('B5 auditoria (esperado 2)', $q$select count(*) from logs_auditoria where acao in ('fatura_paga','trocou_plano') and created_at > now() - interval '1 minute'$q$);
-- Limite de usuários: plano de teste com limite igual ao número atual de membros da Dons
insert into planos (id, nome, limite_usuarios) values ('teste_limite', 'Teste', (select count(*) from perfis where empresa_id = '8976ddf9-5560-471e-81ca-cfb1839b5713' and role <> 'superadmin'));
select public.trocar_plano('8976ddf9-5560-471e-81ca-cfb1839b5713', 'teste_limite');
reset role;
select private._t('L1 convite além do limite (esperado ERRO)', $q$with x as (insert into perfis (id, empresa_id, email, role) values ('00000000-0000-0000-0000-0000000000dd', '8976ddf9-5560-471e-81ca-cfb1839b5713', 'dd.ensaio@exemplo.com', 'vendedor') returning 1) select count(*) from x$q$);
update planos set limite_usuarios = null where id = 'teste_limite';
select private._t('L2 sem limite entra (esperado 1)', $q$with x as (insert into perfis (id, empresa_id, email, role) values ('00000000-0000-0000-0000-0000000000ee', '8976ddf9-5560-471e-81ca-cfb1839b5713', 'ee.ensaio@exemplo.com', 'vendedor') returning 1) select count(*) from x$q$);

-- ===== ANÔNIMO =====
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select private._t('N1 subdomínio → empresa (esperado o id da Dons)', $q$select public.empresa_por_subdominio('Dons-Ensaio ')::text$q$);
select private._t('N2 subdomínio inexistente (esperado null)', $q$select public.empresa_por_subdominio('nao-existe')::text$q$);
select private._t('N3 anon vê planos (esperado ERRO)', $q$select count(*) from planos$q$);
select private._t('N4 anon vê faturas (esperado ERRO)', $q$select count(*) from faturas$q$);
reset role;

do $$
declare r text;
begin
  select string_agg(label || ' => ' || res, E'\n' order by ord) into r from private._ensaio;
  raise exception E'RESULTADOS (rollback forçado):\n%', r;
end $$;
