-- ============================================================
-- ZER01 — Entrada em vendas no fiado (crediário / cartão da loja)
-- Execute no SQL Editor do Supabase DEPOIS de migration_aumento_limite.sql
-- e ANTES de publicar os arquivos atualizados.
--
-- Como funciona:
--   * vendas.valor_entrada  = quanto o cliente pagou na hora (0 = sem entrada).
--     vendas.valor_total continua sendo o valor cheio da venda.
--   * A entrada vira uma parcela já PAGA (parcelas.tipo = 'entrada', numero 1)
--     com um registro em pagamentos. Assim ela entra sozinha em Pagamentos,
--     Relatórios, Gastos (receita por recebimento) e deixa de ocupar o limite.
-- ============================================================

alter table public.vendas
  add column if not exists valor_entrada numeric(12,2) not null default 0;

alter table public.vendas drop constraint if exists vendas_valor_entrada_check;
alter table public.vendas
  add constraint vendas_valor_entrada_check
  check (valor_entrada >= 0 and valor_entrada <= valor_total);

alter table public.parcelas
  add column if not exists tipo text not null default 'parcela';

alter table public.parcelas drop constraint if exists parcelas_tipo_check;
alter table public.parcelas
  add constraint parcelas_tipo_check
  check (tipo in ('parcela', 'entrada'));

-- ------------------------------------------------------------
-- Trava do limite: só o que fica a prazo (total - entrada) consome limite.
-- (Mesma função de migration_aumento_limite.sql, com 1 linha alterada.)
-- ------------------------------------------------------------
create or replace function public.zer01_validar_venda_crediario()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base numeric(12,2);
  v_limite numeric(12,2);
  v_em_aberto numeric(12,2);
  v_a_prazo numeric(12,2);
  v_tem_atraso boolean;
begin
  if coalesce(new.forma_pagamento, '') not in ('crediario', 'cartao_loja') then
    return new;
  end if;

  if new.cliente_id is null then
    raise exception 'Selecione um cliente para vender no crediário.';
  end if;

  if new.forma_pagamento = 'cartao_loja' and not exists (
    select 1
    from public.cartoes_clientes cc
    where cc.cliente_id = new.cliente_id
      and cc.status = 'ativo'
  ) then
    raise exception 'Este cliente não possui cartão da loja ativo.';
  end if;

  select exists (
    select 1
    from public.parcelas p
    join public.vendas v on v.id = p.venda_id
    where v.cliente_id = new.cliente_id
      and v.status <> 'cancelada'
      and p.vencimento < current_date
      and p.status <> 'paga'
      and greatest(coalesce(p.valor,0) - coalesce(p.valor_pago,0),0) > 0
  ) into v_tem_atraso;

  if v_tem_atraso then
    raise exception 'Crediário bloqueado: o cliente possui parcela vencida em aberto.';
  end if;

  select limite_aprovado
    into v_base
  from public.cliente_score
  where cliente_id = new.cliente_id;

  if v_base is null then
    raise exception 'Cliente sem limite aprovado. Realize uma análise de crédito no Zer01 Score.';
  end if;

  v_limite := v_base + public.zer01_limite_temporario(new.cliente_id);
  v_em_aberto := public.zer01_saldo_em_aberto(new.cliente_id);
  -- ALTERADO: desconta a entrada paga na hora.
  v_a_prazo := greatest(coalesce(new.valor_total,0) - coalesce(new.valor_entrada,0), 0);

  if v_em_aberto + v_a_prazo > v_limite then
    raise exception 'Venda acima do limite disponível. Limite: R$ %, em aberto: R$ %.',
      to_char(v_limite, 'FM999G999G990D00'),
      to_char(v_em_aberto, 'FM999G999G990D00');
  end if;

  return new;
end;
$$;

-- O trigger trg_zer01_validar_venda_crediario já aponta para esta função.
