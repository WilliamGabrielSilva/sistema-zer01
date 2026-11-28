-- ============================================================
-- ZER01 — Relatório semanal por e-mail
-- Execute no SQL Editor do Supabase DEPOIS de migration_gastos.sql
-- (usa a função zer01_is_admin() criada lá).
--
-- Guarda o e-mail cadastrado e se o envio está ligado.
-- O relatório traz valores de vendas e despesas, por isso a tabela
-- é restrita ao ADMINISTRADOR, também no banco.
-- ============================================================

create table if not exists public.relatorio_semanal_config (
  id integer primary key default 1 check (id = 1),   -- uma única linha
  email text not null check (position('@' in email) > 1),
  ativo boolean not null default true,
  ultimo_envio timestamptz null,
  ultimo_erro text null,
  atualizado_em timestamptz not null default now()
);

alter table public.relatorio_semanal_config enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'relatorio_semanal_config'
      and policyname = 'relatorio_semanal_config_admin_all'
  ) then
    create policy relatorio_semanal_config_admin_all
      on public.relatorio_semanal_config
      for all to authenticated
      using (public.zer01_is_admin())
      with check (public.zer01_is_admin());
  end if;
end
$$;
