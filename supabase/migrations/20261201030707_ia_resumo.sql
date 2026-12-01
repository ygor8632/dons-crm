-- =====================================================================
-- IA que resume e sugere (Claude Haiku 5.5, cobrado na conta da Dons)
-- 1. empresas.ia_limite_mensal: quantos resumos a empresa pode gerar por mês
--    (padrão 300; 0 desliga). Só o superadmin muda (trigger protege a coluna).
-- 2. ia_usos: cada chamada, com tokens e custo em dólar, para o controle do
--    limite e para o dashboard. Leitura: admin da empresa e superadmin.
-- 3. lead_ia: o último resumo de cada lead (abrir a ficha de novo não gasta).
--    Leitura: quem vê o lead (RLS de leads).
-- 4. ia_uso_mes(): usados e limite do mês para quem está logado.
-- Escrita de ia_usos e lead_ia: só a Edge Function (service role).
-- =====================================================================

-- 1. Limite por empresa -----------------------------------------------------
alter table public.empresas add column if not exists ia_limite_mensal integer not null default 300
  check (ia_limite_mensal between 0 and 100000);

-- O admin da empresa pode editar empresas (marca etc.), mas não o próprio limite de IA
create or replace function private.proteger_limite_ia()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.ia_limite_mensal is distinct from old.ia_limite_mensal
     and (select auth.uid()) is not null and not private.is_superadmin() then
    raise exception 'Só a Dons altera o limite de IA' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function private.proteger_limite_ia() from public, anon, authenticated;
drop trigger if exists empresas_proteger_limite_ia on public.empresas;
create trigger empresas_proteger_limite_ia before update of ia_limite_mensal on public.empresas
  for each row execute function private.proteger_limite_ia();

-- 2. Registro de uso -----------------------------------------------------------
create table if not exists public.ia_usos (
  id uuid primary key default gen_random_uuid(),
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  usuario_id uuid references public.perfis(id) on delete set null,
  lead_id uuid references public.leads(id) on delete set null,
  tipo text not null default 'resumo' check (tipo in ('resumo')),
  modelo text not null check (char_length(modelo) <= 60),
  tokens_entrada integer not null default 0 check (tokens_entrada >= 0),
  tokens_saida integer not null default 0 check (tokens_saida >= 0),
  custo_usd numeric(12, 6) not null default 0 check (custo_usd >= 0),
  ok boolean not null default true,
  criado_em timestamptz not null default now()
);
create index if not exists ia_usos_empresa_mes on public.ia_usos (empresa_id, criado_em desc);
alter table public.ia_usos enable row level security;
revoke all on public.ia_usos from anon, authenticated;
grant select on public.ia_usos to authenticated;
drop policy if exists ia_usos_select on public.ia_usos;
create policy ia_usos_select on public.ia_usos for select to authenticated
  using ( private.is_admin_da_empresa(empresa_id) or (select private.is_superadmin()) );

-- 3. Último resumo por lead ---------------------------------------------------------
create table if not exists public.lead_ia (
  lead_id uuid primary key references public.leads(id) on delete cascade,
  empresa_id uuid not null references public.empresas(id) on delete cascade,
  resumo text not null check (char_length(resumo) <= 2000),
  proximo_passo jsonb not null default '{}'::jsonb,
  mensagem text check (char_length(mensagem) <= 2000),
  alerta text check (char_length(alerta) <= 500),
  gerado_por uuid references public.perfis(id) on delete set null,
  gerado_em timestamptz not null default now()
);
alter table public.lead_ia enable row level security;
revoke all on public.lead_ia from anon, authenticated;
grant select on public.lead_ia to authenticated;
drop policy if exists lead_ia_select on public.lead_ia;
create policy lead_ia_select on public.lead_ia for select to authenticated
  using ( exists (select 1 from public.leads l where l.id = lead_ia.lead_id) );

-- Anonimizar o lead apaga também o resumo da IA (LGPD)
create or replace function private.apagar_ia_do_lead()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.anonimizado_em is not null and old.anonimizado_em is null then
    delete from public.lead_ia where lead_id = new.id;
  end if;
  return new;
end $$;
revoke all on function private.apagar_ia_do_lead() from public, anon, authenticated;
drop trigger if exists leads_apagar_ia on public.leads;
create trigger leads_apagar_ia after update of anonimizado_em on public.leads
  for each row execute function private.apagar_ia_do_lead();

-- 4. Uso do mês -------------------------------------------------------------------
create or replace function public.ia_uso_mes()
returns table (usados integer, limite integer)
language sql stable security definer set search_path = ''
as $$
  select (select count(*)::int from public.ia_usos u
           where u.empresa_id = e.id and u.ok and u.criado_em >= date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'),
         e.ia_limite_mensal
    from public.empresas e
   where e.id = private.minha_empresa_id()
$$;
revoke all on function public.ia_uso_mes() from public, anon;
grant execute on function public.ia_uso_mes() to authenticated;

-- Para o dashboard da Dons: uso e custo do mês por empresa (só superadmin)
create or replace function public.ia_uso_empresas()
returns table (empresa_id uuid, usados integer, custo_usd numeric, limite integer)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_superadmin() then
    raise exception 'Só o superadmin' using errcode = '42501';
  end if;
  return query
    select e.id,
           coalesce(count(u.id) filter (where u.ok), 0)::int,
           coalesce(sum(u.custo_usd), 0)::numeric,
           e.ia_limite_mensal
      from public.empresas e
      left join public.ia_usos u on u.empresa_id = e.id
        and u.criado_em >= date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'
     group by e.id, e.ia_limite_mensal;
end $$;
revoke all on function public.ia_uso_empresas() from public, anon;
grant execute on function public.ia_uso_empresas() to authenticated;
