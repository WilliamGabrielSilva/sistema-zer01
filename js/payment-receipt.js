/* =========================================================
   COMPROVANTE DE PAGAMENTO — ZER01
   Recibo interno, não fiscal, para bobina 58 mm (OIA-8383).
   Usa o registro da tabela `pagamentos`, então serve tanto para
   o pagamento recém-feito quanto para a 2ª via (Pagamentos).

   API:
     ZER01PaymentReceipt.offer(pagamentoId)  -> pergunta se quer imprimir
     ZER01PaymentReceipt.print(pagamentoId, { segundaVia: true })
   ========================================================= */
(function () {
  // Largura útil da impressora. Se o comprovante de venda (receipt.js)
  // imprime inteiro com outra largura, ajuste só aqui.
  const LARGURA = '44mm';
  const MARGEM = '1.5mm';

  const formaLabels = { pix: 'PIX', dinheiro: 'Dinheiro', cartao: 'Cartão', outros: 'Outros' };
  const money = v => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v) || 0);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dateBR = v => {
    if (!v) return '—';
    const p = String(v).slice(0, 10).split('-');
    return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : esc(v);
  };

  /* Busca tudo que o comprovante precisa a partir do id do pagamento. */
  async function loadData(pagamentoId) {
    const pay = await supabaseQuery(c => c
      .from('pagamentos')
      .select('*,parcelas(*,vendas(id,descricao,valor_total,cliente_id,clientes(nome)))')
      .eq('id', pagamentoId)
      .single());
    if (!pay?.parcelas) throw new Error('Pagamento não encontrado.');

    // Saldo da parcela logo depois deste pagamento (soma os pagamentos até ele).
    const siblings = await supabaseQuery(c => c
      .from('pagamentos')
      .select('id,valor,criado_em')
      .eq('parcela_id', pay.parcela_id)
      .order('criado_em', { ascending: true })
      .order('id', { ascending: true })) || [];
    let paidUntil = 0;
    for (const s of siblings) {
      paidUntil += Number(s.valor) || 0;
      if (String(s.id) === String(pay.id)) break;
    }
    const parcelaValor = Number(pay.parcelas.valor) || 0;
    const saldoParcela = Math.max(parcelaValor - paidUntil, 0);

    // Saldo atual do cliente (todas as vendas ativas). Se falhar, a linha some.
    let saldoCliente = null;
    const clienteId = pay.parcelas.vendas?.cliente_id;
    if (clienteId && window.supabaseClient) {
      try {
        const { data, error } = await window.supabaseClient.rpc('zer01_saldo_em_aberto', { p_cliente_id: clienteId });
        if (!error && data !== null && data !== undefined) saldoCliente = Number(data);
      } catch (_) { /* opcional */ }
    }

    return { pay, parcela: pay.parcelas, venda: pay.parcelas.vendas || {}, saldoParcela, saldoCliente };
  }

  function receiptHTML(d, segundaVia) {
    const { pay, parcela, venda, saldoParcela, saldoCliente } = d;
    const isEntrada = parcela.tipo === 'entrada';
    const quitada = saldoParcela <= 0.004;
    const referente = isEntrada ? 'Entrada da venda' : `Parcela ${esc(parcela.numero)}`;
    const venc = isEntrada ? '' : `<div class="meta"><span>Vencimento</span><span>${dateBR(parcela.vencimento)}</span></div>`;
    const nome = venda.clientes?.nome || 'Não identificado';
    const reciboId = String(pay.id || '').slice(0, 8).toUpperCase() || '—';
    const vendaId = String(venda.id || '').slice(0, 8).toUpperCase() || '—';
    const impresso = new Date().toLocaleString('pt-BR');

    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Comprovante de pagamento Zer01</title><style>
      :root { --largura: ${LARGURA}; --margem: ${MARGEM}; }
      @page { size: 58mm auto; margin: 0; }
      * { box-sizing: border-box; }
      html, body { margin: 0; padding: 0; width: var(--largura); min-width: 0; }
      body { font: 10px/1.3 Arial, sans-serif; color: #111; padding: 0 var(--margem); overflow-wrap: anywhere; word-break: normal; }
      h1 { font-size: 17px; text-align: center; margin: 0; letter-spacing: 1px; }
      .subtitle { text-align: center; font-size: 8px; line-height: 1.25; letter-spacing: .2px; margin-bottom: 5px; }
      .rule { border-top: 1px dashed #555; margin: 5px 0; }
      .meta { display: flex; justify-content: space-between; align-items: flex-start; gap: 2px; margin: 2px 0; min-width: 0; }
      .meta > * { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
      .meta > span:last-child, .meta > strong:last-child { text-align: right; }
      .meta > strong { white-space: nowrap; flex-shrink: 0; }
      .total-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 2px; font-size: 12px; font-weight: bold; margin-top: 5px; }
      .total-row > strong { white-space: nowrap; flex-shrink: 0; }
      .status { text-align: center; font-weight: bold; font-size: 11px; margin: 5px 0; padding: 3px; border: 1px solid #111; }
      .footer { text-align: center; font-size: 8px; margin-top: 7px; overflow-wrap: anywhere; }
      @media print {
        @page { size: 58mm auto; margin: 0; }
        html, body { margin: 0 !important; padding: 0 !important; width: var(--largura) !important; min-width: 0 !important; }
        body { padding: 0 var(--margem) !important; }
      }
    </style></head><body>
      <h1>ZER01</h1>
      <div class="subtitle">MODA MASCULINA<br>COMPROVANTE DE PAGAMENTO${segundaVia ? '<br>*** 2ª VIA ***' : ''}</div>
      <div class="rule"></div>
      <div class="meta"><span>Recibo</span><strong>#${esc(reciboId)}</strong></div>
      <div class="meta"><span>Data</span><span>${dateBR(pay.data_pagamento)}</span></div>
      <div class="meta"><span>Cliente</span><span>${esc(nome)}</span></div>
      <div class="meta"><span>Venda</span><strong>#${esc(vendaId)}</strong></div>
      <div class="rule"></div>
      <div class="meta"><span>Referente a</span><strong>${referente}</strong></div>
      ${venc}
      <div class="meta"><span>Forma</span><strong>${esc(formaLabels[pay.forma_pagamento] || pay.forma_pagamento || '—')}</strong></div>
      <div class="rule"></div>
      <div class="total-row"><span>VALOR PAGO</span><strong>${money(pay.valor)}</strong></div>
      <div class="status">${quitada ? (isEntrada ? 'ENTRADA PAGA' : 'PARCELA QUITADA') : 'PAGAMENTO PARCIAL'}</div>
      <div class="meta"><span>Saldo da parcela</span><strong>${money(saldoParcela)}</strong></div>
      ${saldoCliente !== null ? `<div class="meta"><span>Saldo em aberto</span><strong>${money(saldoCliente)}</strong></div>` : ''}
      <div class="rule"></div>
      <div class="footer">
        <div>Avenida Inglaterra, 626<br>Londrina/PR</div><br>
        Este documento é um comprovante interno,<br>não é documento fiscal.<br><br>
        Impresso em ${esc(impresso)}<br><br>Obrigado pela preferência!<br>ZER01
      </div>
      <script>
        window.addEventListener('load', () => { setTimeout(() => window.print(), 300); });
        window.addEventListener('afterprint', () => setTimeout(() => window.close(), 250));
      </script>
    </body></html>`;
  }

  /* Abre a janela na hora do clique (evita bloqueio de pop-up) e preenche depois. */
  async function print(pagamentoId, opts = {}) {
    const popup = window.open('', '_blank', 'width=420,height=720');
    if (!popup) {
      alert('O navegador bloqueou a janela de impressão. Permita pop-ups para este site e tente novamente.');
      return;
    }
    popup.document.open();
    popup.document.write('<p style="font:14px Arial;padding:12px">Gerando comprovante…</p>');
    popup.document.close();
    try {
      const data = await loadData(pagamentoId);
      popup.document.open();
      popup.document.write(receiptHTML(data, !!opts.segundaVia));
      popup.document.close();
    } catch (error) {
      popup.close();
      console.error('Erro ao gerar comprovante de pagamento:', error);
      if (typeof toast === 'function') toast(error?.message || 'Não foi possível gerar o comprovante.', 'error');
    }
  }

  function ensureStyle() {
    if (document.getElementById('payment-receipt-style')) return;
    const style = document.createElement('style');
    style.id = 'payment-receipt-style';
    style.textContent = `
      .pr-backdrop { position: fixed; inset: 0; z-index: 10000; display: grid; place-items: center; padding: 18px; background: rgba(0,0,0,.58); }
      .pr-card { width: min(420px, 100%); padding: 24px; border: 1px solid var(--line, #ddd); border-radius: 16px; background: var(--panel, #fff); color: var(--text, #111); box-shadow: 0 20px 70px rgba(0,0,0,.25); }
      .pr-card h2 { margin: 0 0 8px; font-size: 20px; }
      .pr-card p { line-height: 1.5; color: var(--muted, #777); }
      .pr-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 10px; margin-top: 20px; }`;
    document.head.appendChild(style);
  }

  function offer(pagamentoId) {
    if (!pagamentoId) return;
    ensureStyle();
    document.getElementById('payment-receipt-prompt')?.remove();
    const modal = document.createElement('div');
    modal.id = 'payment-receipt-prompt';
    modal.innerHTML = `<div class="pr-backdrop"><section class="pr-card" role="dialog" aria-modal="true" aria-labelledby="pr-title"><h2 id="pr-title">Pagamento registrado!</h2><p>Deseja imprimir o comprovante deste pagamento agora?</p><div class="pr-actions"><button type="button" class="btn btn-ghost" data-pr-close>Agora não</button><button type="button" class="btn btn-primary" data-pr-print>Imprimir comprovante</button></div></section></div>`;
    document.body.appendChild(modal);
    modal.querySelector('[data-pr-close]').onclick = () => modal.remove();
    modal.querySelector('[data-pr-print]').onclick = () => { modal.remove(); print(pagamentoId); };
  }

  window.ZER01PaymentReceipt = { offer, print };
})();
