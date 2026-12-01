-- =====================================================================
-- Cobrança (controle interno, sem gateway), troca de plano e subdomínio
-- 1. planos: Trial, Básico, Pro e Enterprise com preço mensal (nulo = sob
--    consulta), limite de usuários (nulo = sem limite) e limite de IA padrão.
--    empresas.plano passa a apontar para planos.id (dados antigos
--    "Starter"/"Pro"/"Enterprise" normalizados).
-- 2. empresas: preço combinado (sobrepõe o do plano), dia de vencimento e
--    subdomínio (cliente.crm.donstech.com.br). Só o superadmin altera.
-- 3. faturas: uma por empresa e mês. Geradas no dia 1 pelo pg_cron (ou pelo
--    botão do dashboard); baixa manual pelo superadmin, que estende a validade
--    até o vencimento do mês seguinte + 5 dias de tolerância.
-- 4. Limite de usuários do plano: trigger em perfis.
-- 5. empresa_por_subdominio(): para o login abrir com a marca (anon).
-- =====================================================================

-- 1. Planos ---------------------------------------------------------------
create table if not exists public.planos (
  id text primary key check (id ~ '^[a-z0-9_]{2,30}$'),
  nome text not null check (char_length(nome) between 1 and 40),
  preco_mensal numeric(10, 2) check (preco_mensal >= 0),
  limite_usuarios integer check (limite_usuarios between 1 and 10000),
  ia_limite_mensal integer not null default 300 check (ia_limite_mensal between 0 and 100000),
  descricao text check (char_length(descricao) <= 300),
  ordem integer not null default 0
);
insert into public.planos (id, nome, preco_mensal, limite_usuarios, ia_limite_mensal, descricao, ordem) values
  ('trial', 'Trial', 0, 3, 50, 'Período de teste', 0),
  ('basico', 'Básico', null, 3, 300, 'Até 3 usuários', 1),
  ('pro', 'Pro', null, 10, 1000, 'Até 10 usuários', 2),
  ('enterprise', 'Enterprise', null, null, 3000, 'Sob consulta', 3)
on conflict (id) do nothing;

alter table public.planos enable row level security;
revoke all on public.planos from anon, authenticated;
grant select on public.planos to authenticated;
grant insert, update, delete on public.planos to authenticated;
drop policy if exists planos_select on public.planos;
create policy planos_select on public.planos for select to authenticated using (true);
drop policy if exists planos_superadmin on public.planos;
create policy planos_superadmin on public.planos for all to authenticated
  using ((select private.is_superadmin())) with check ((select private.is_superadmin()));

-- Normaliza os nomes antigos e liga empresas.plano a planos.id
update public.empresas set plano = case lower(coalesce(plano, ''))
  when 'starter' then 'basico' when 'básico' then 'basico' when 'basico' then 'basico'
  when 'pro' then 'pro' when 'enterprise' then 'enterprise' when 'trial' then 'trial'
  else 'trial' end;
alter table public.empresas alter column plano set default 'trial';
alter table public.empresas alter column plano set not null;
alter table public.empresas drop constraint if exists empresas_plano_fk;
alter table public.empresas add constraint empresas_plano_fk foreign key (plano) references public.planos(id) on update cascade;

-- 2. Campos de cobrança e subdomínio ----------------------------------------
alter table public.empresas
  add column if not exists preco_mensal numeric(10, 2) check (preco_mensal >= 0),
  add column if not exists dia_vencimento smallint not null default 10 check (dia_vencimento between 1 and 28),
  add column if not exists subdominio text;
alter table public.empresas drop constraint if exists empresas_subdominio_ok;
alter table public.empresas add constraint empresas_subdominio_ok check (
  subdominio is null or (
    subdominio ~ '^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$'
    and subdominio not in ('www', 'crm', 'app', 'api', 'admin', 'dashboard', 'painel', 'login', 'mail', 'email', 'ftp', 'suporte', 'dons', 'donstech', 'demo', 'ajuda', 'status', 'autodiscover', 'autoconfig')
  ));
create unique index if not exists empresas_subdominio_unico on public.empresas (subdominio) where subdominio is not null;

-- Só o superadmin mexe em plano, validade, preço, vencimento e subdomínio
create or replace function public.check_empresa_update()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') or private.is_superadmin() then
    return new;
  end if;

  if new.ativo          is distinct from old.ativo
  or new.valido_ate     is distinct from old.valido_ate
  or new.plano          is distinct from old.plano
  or new.status         is distinct from old.status
  or new.webhook_token  is distinct from old.webhook_token
  or new.email          is distinct from old.email
  or new.preco_mensal   is distinct from old.preco_mensal
  or new.dia_vencimento is distinct from old.dia_vencimento
  or new.subdominio     is distinct from old.subdominio then
    raise exception 'Acesso negado: apenas o suporte pode alterar plano, validade, cobrança, status ou token.';
  end if;

  return new;
end;
$$;

-- 3. Faturas -------------------------------------------------------------------
create table if not exists public.faturas (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  competencia date not null check (extract(day from competencia) = 1),
  plano text not null references public.planos(id) on update cascade,
  valor numeric(10, 2) not null check (valor >= 0),
  vencimento date not null,
  status text not null default 'aberta' check (status in ('aberta', 'paga', 'cancelada')),
  pago_em date,
  forma text check (forma in ('pix', 'boleto', 'cartao', 'transferencia', 'outro')),
  observacao text check (char_length(observacao) <= 300),
  criado_em timestamptz not null default now(),
  check ((status = 'paga') = (pago_em is not null))
);
create unique index if not exists faturas_uma_por_mes on public.faturas (empresa_id, competencia) where status <> 'cancelada';
create index if not exists faturas_status on public.faturas (status, vencimento);

alter table public.faturas enable row level security;
revoke all on public.faturas from anon, authenticated;
grant select on public.faturas to authenticated;
drop policy if exists faturas_select on public.faturas;
create policy faturas_select on public.faturas for select to authenticated
  using ( private.is_admin_da_empresa(empresa_id) or (select private.is_superadmin()) );

-- Preço que vale para a empresa: o combinado ou o do plano
create or replace function private.preco_da_empresa(p_empresa uuid)
returns numeric language sql stable security definer set search_path = ''
as $$
  select coalesce(e.preco_mensal, p.preco_mensal) from public.empresas e join public.planos p on p.id = e.plano where e.id = p_empresa
$$;
revoke all on function private.preco_da_empresa(uuid) from public, anon, authenticated;

-- Gera as faturas do mês para empresas ativas, fora do trial, com preço > 0.
-- Idempotente: quem já tem fatura do mês fica de fora.
create or replace function private.gerar_faturas(p_competencia date)
returns integer language plpgsql security definer set search_path = ''
as $$
declare v_total integer;
begin
  insert into public.faturas (empresa_id, competencia, plano, valor, vencimento)
  select e.id, date_trunc('month', p_competencia)::date, e.plano, private.preco_da_empresa(e.id),
         (date_trunc('month', p_competencia) + (e.dia_vencimento - 1) * interval '1 day')::date
    from public.empresas e
   where e.ativo and e.plano <> 'trial'
     and coalesce(private.preco_da_empresa(e.id), 0) > 0
     and not exists (select 1 from public.faturas f where f.empresa_id = e.id and f.competencia = date_trunc('month', p_competencia)::date and f.status <> 'cancelada');
  get diagnostics v_total = row_count;
  return v_total;
end $$;
revoke all on function private.gerar_faturas(date) from public, anon, authenticated;

create or replace function public.gerar_faturas_mes(p_competencia date default null)
returns integer language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_superadmin() then raise exception 'Só o superadmin' using errcode = '42501'; end if;
  return private.gerar_faturas(coalesce(p_competencia, (now() at time zone 'America/Sao_Paulo')::date));
end $$;
revoke all on function public.gerar_faturas_mes(date) from public, anon;
grant execute on function public.gerar_faturas_mes(date) to authenticated;

-- Baixa manual: marca paga e estende a validade até o vencimento do mês
-- seguinte + 5 dias (nunca encurta uma validade maior que já exista).
create or replace function public.baixar_fatura(p_fatura uuid, p_forma text, p_pago_em date default null, p_observacao text default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare f public.faturas;
begin
  if not private.is_superadmin() then raise exception 'Só o superadmin' using errcode = '42501'; end if;
  select * into f from public.faturas where id = p_fatura for update;
  if f.id is null then raise exception 'Fatura não encontrada' using errcode = '22023'; end if;
  if f.status <> 'aberta' then raise exception 'A fatura não está em aberto' using errcode = '22023'; end if;
  update public.faturas set status = 'paga', forma = p_forma, pago_em = coalesce(p_pago_em, (now() at time zone 'America/Sao_Paulo')::date),
         observacao = coalesce(nullif(btrim(p_observacao), ''), observacao)
   where id = p_fatura;
  update public.empresas set valido_ate = greatest(coalesce(valido_ate, '-infinity'::timestamptz),
         ((f.vencimento + interval '1 month' + interval '5 days')::date + interval '23 hours 59 minutes') at time zone 'America/Sao_Paulo')
   where id = f.empresa_id;
  insert into public.logs_auditoria (empresa_id, usuario_id, acao, entidade, entidade_id, detalhes)
  values (f.empresa_id, auth.uid(), 'fatura_paga', 'fatura', f.id, to_char(f.competencia, 'MM/YYYY') || ' · R$ ' || f.valor || ' · ' || coalesce(p_forma, ''));
end $$;
revoke all on function public.baixar_fatura(uuid, text, date, text) from public, anon;
grant execute on function public.baixar_fatura(uuid, text, date, text) to authenticated;

create or replace function public.cancelar_fatura(p_fatura uuid, p_observacao text default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare f public.faturas;
begin
  if not private.is_superadmin() then raise exception 'Só o superadmin' using errcode = '42501'; end if;
  select * into f from public.faturas where id = p_fatura for update;
  if f.id is null or f.status <> 'aberta' then raise exception 'Só faturas em aberto podem ser canceladas' using errcode = '22023'; end if;
  update public.faturas set status = 'cancelada', observacao = coalesce(nullif(btrim(p_observacao), ''), observacao) where id = p_fatura;
  insert into public.logs_auditoria (empresa_id, usuario_id, acao, entidade, entidade_id, detalhes)
  values (f.empresa_id, auth.uid(), 'fatura_cancelada', 'fatura', f.id, to_char(f.competencia, 'MM/YYYY'));
end $$;
revoke all on function public.cancelar_fatura(uuid, text) from public, anon;
grant execute on function public.cancelar_fatura(uuid, text) to authenticated;

-- Troca de plano: aplica o limite de IA do novo plano
create or replace function public.trocar_plano(p_empresa uuid, p_plano text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_antes text; v_ia integer;
begin
  if not private.is_superadmin() then raise exception 'Só o superadmin' using errcode = '42501'; end if;
  select ia_limite_mensal into v_ia from public.planos where id = p_plano;
  if v_ia is null then raise exception 'Plano inexistente' using errcode = '22023'; end if;
  select plano into v_antes from public.empresas where id = p_empresa for update;
  update public.empresas set plano = p_plano, ia_limite_mensal = v_ia where id = p_empresa;
  insert into public.logs_auditoria (empresa_id, usuario_id, acao, entidade, entidade_id, detalhes)
  values (p_empresa, auth.uid(), 'trocou_plano', 'empresa', p_empresa, coalesce(v_antes, '?') || ' → ' || p_plano);
end $$;
revoke all on function public.trocar_plano(uuid, text) from public, anon;
grant execute on function public.trocar_plano(uuid, text) to authenticated;

-- Agendamento: dia 1, 09:30 de Brasília (12:30 UTC), gera as faturas do mês
do $$
begin
  if exists (select 1 from cron.job where jobname = 'faturas-mensais') then perform cron.unschedule('faturas-mensais'); end if;
  perform cron.schedule('faturas-mensais', '30 12 1 * *', $c$select private.gerar_faturas((now() at time zone 'America/Sao_Paulo')::date)$c$);
end $$;

-- 4. Limite de usuários do plano -------------------------------------------------
create or replace function private.checar_limite_usuarios()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_limite integer; v_usados integer;
begin
  if new.empresa_id is null or new.role = 'superadmin' then return new; end if;
  if tg_op = 'UPDATE' and new.empresa_id is not distinct from old.empresa_id then return new; end if;
  select p.limite_usuarios into v_limite from public.empresas e join public.planos p on p.id = e.plano where e.id = new.empresa_id;
  if v_limite is null then return new; end if;
  select count(*) into v_usados from public.perfis where empresa_id = new.empresa_id and role <> 'superadmin' and id <> new.id;
  if v_usados >= v_limite then
    raise exception 'O plano permite até % usuários. Fale com a Dons para mudar de plano.', v_limite using errcode = 'P0001', hint = 'limite_usuarios';
  end if;
  return new;
end $$;
revoke all on function private.checar_limite_usuarios() from public, anon, authenticated;
drop trigger if exists perfis_limite_usuarios on public.perfis;
create trigger perfis_limite_usuarios before insert or update of empresa_id on public.perfis
  for each row execute function private.checar_limite_usuarios();

-- 5. Subdomínio → empresa (para a tela de login com a marca) ------------------------
create or replace function public.empresa_por_subdominio(p_sub text)
returns uuid language sql stable security definer set search_path = ''
as $$
  select id from public.empresas where subdominio = lower(btrim(p_sub)) and ativo limit 1
$$;
revoke all on function public.empresa_por_subdominio(text) from public;
grant execute on function public.empresa_por_subdominio(text) to anon, authenticated;
