/* =========================================================
   RELATÓRIO SEMANAL POR E-MAIL — ZER01
   Roda toda segunda-feira (vercel.json) e também sob demanda
   pelo botão "Enviar agora" em Configurações.

   Variáveis de ambiente (Vercel):
     SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   (já usadas em cobranca.js)
     RESEND_API_KEY      chave da conta no resend.com
     RELATORIO_FROM      remetente, ex.: "ZER01 <relatorio@seudominio.com.br>"
     CRON_SECRET         texto qualquer longo; a Vercel o envia no cron
========================================================= */

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const RELATORIO_FROM = process.env.RELATORIO_FROM || "ZER01 <onboarding@resend.dev>";
const CRON_SECRET = process.env.CRON_SECRET;

/* ---------- datas (horário de Brasília) ---------- */

function hojeBR() {
    // en-CA => AAAA-MM-DD
    return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}

function somarDias(iso, dias) {
    const d = new Date(iso + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + dias);
    return d.toISOString().slice(0, 10);
}

function dataBR(iso) {
    if (!iso) return "—";
    const [a, m, d] = String(iso).slice(0, 10).split("-");
    return `${d}/${m}/${a}`;
}

const money = v => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(v) || 0);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const soma = (lista, campo) => lista.reduce((t, x) => t + (Number(x[campo]) || 0), 0);

/* ---------- Supabase REST ---------- */

async function rest(path, { token, method = "GET", body, headers } = {}) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
        method,
        headers: {
            apikey: SERVICE_KEY,
            Authorization: `Bearer ${token || SERVICE_KEY}`,
            "Content-Type": "application/json",
            ...(headers || {})
        },
        body: body ? JSON.stringify(body) : undefined
    });
    const texto = await res.text();
    if (!res.ok) throw new Error(`Supabase ${res.status} em ${path.split("?")[0]}: ${texto.slice(0, 200)}`);
    return texto ? JSON.parse(texto) : null;
}

/* ---------- coleta dos números ---------- */

async function coletar(hoje) {
    const fim = somarDias(hoje, -1);          // ontem (domingo, quando roda na segunda)
    const ini = somarDias(hoje, -7);          // 7 dias de dados
    const iniAnt = somarDias(hoje, -14);
    const fimAnt = somarDias(hoje, -8);
    const proxFim = somarDias(hoje, 6);

    const vendasSel = "select=id,valor_total,forma_pagamento,status,data_venda";
    const [vendas, vendasAnt, pagamentos, parcelas, despesas, aPagar] = await Promise.all([
        rest(`vendas?${vendasSel}&status=neq.cancelada&data_venda=gte.${ini}&data_venda=lte.${fim}`),
        rest(`vendas?${vendasSel}&status=neq.cancelada&data_venda=gte.${iniAnt}&data_venda=lte.${fimAnt}`),
        rest(`pagamentos?select=valor,forma_pagamento&status=eq.confirmado&data_pagamento=gte.${ini}&data_pagamento=lte.${fim}`),
        rest(`parcelas?select=valor,valor_pago,vencimento,status,vendas(status,clientes(nome))&status=neq.paga&limit=5000`),
        rest(`despesas?select=descricao,categoria,valor&status=eq.pago&or=(and(data_pagamento.gte.${ini},data_pagamento.lte.${fim}),and(data_pagamento.is.null,data.gte.${ini},data.lte.${fim}))`),
        rest(`despesas?select=descricao,valor,vencimento&status=eq.a_pagar&vencimento=lte.${proxFim}&order=vencimento.asc`)
    ]);

    // Parcelas em aberto de vendas não canceladas, com saldo.
    const abertas = (parcelas || [])
        .filter(p => p.vendas && p.vendas.status !== "cancelada")
        .map(p => ({
            cliente: p.vendas.clientes?.nome || "Sem cliente",
            vencimento: p.vencimento,
            saldo: Math.max((Number(p.valor) || 0) - (Number(p.valor_pago) || 0), 0)
        }))
        .filter(p => p.saldo > 0.004);

    const vencidas = abertas.filter(p => p.vencimento < hoje);
    const proximas = abertas.filter(p => p.vencimento >= hoje && p.vencimento <= proxFim);

    // Agrupa atrasos por cliente.
    const atrasoPorCliente = {};
    for (const p of vencidas) {
        const c = atrasoPorCliente[p.cliente] || (atrasoPorCliente[p.cliente] = { cliente: p.cliente, saldo: 0, maisAntiga: p.vencimento });
        c.saldo += p.saldo;
        if (p.vencimento < c.maisAntiga) c.maisAntiga = p.vencimento;
    }
    const maioresAtrasos = Object.values(atrasoPorCliente).sort((a, b) => b.saldo - a.saldo).slice(0, 8);

    const ehFiado = v => v.forma_pagamento === "crediario" || v.forma_pagamento === "cartao_loja";
    const aVistaSem = vendas.filter(v => !ehFiado(v));
    const fiadoSem = vendas.filter(ehFiado);

    const porForma = {};
    for (const p of pagamentos || []) porForma[p.forma_pagamento] = (porForma[p.forma_pagamento] || 0) + (Number(p.valor) || 0);

    const totalVendas = soma(vendas, "valor_total");
    const totalVendasAnt = soma(vendasAnt, "valor_total");
    const recebido = soma(pagamentos || [], "valor");
    const despesasPagas = soma(despesas || [], "valor");

    return {
        ini, fim, hoje, proxFim,
        qtdVendas: vendas.length,
        totalVendas,
        totalVendasAnt,
        totalAVista: soma(aVistaSem, "valor_total"),
        totalFiado: soma(fiadoSem, "valor_total"),
        recebido,
        porForma,
        despesasPagas,
        saldoSemana: recebido - despesasPagas,
        totalAberto: soma(abertas, "saldo"),
        totalVencido: soma(vencidas, "saldo"),
        qtdVencidas: vencidas.length,
        clientesEmAtraso: Object.keys(atrasoPorCliente).length,
        maioresAtrasos,
        totalProximas: soma(proximas, "saldo"),
        qtdProximas: proximas.length,
        aPagar: aPagar || []
    };
}

/* ---------- e-mail ---------- */

const FORMAS = { pix: "PIX", dinheiro: "Dinheiro", cartao: "Cartão", outros: "Outros" };

function variacao(atual, anterior) {
    if (!anterior) return atual > 0 ? "sem vendas na semana anterior" : "";
    const pct = ((atual - anterior) / anterior) * 100;
    const sinal = pct > 0 ? "▲" : pct < 0 ? "▼" : "=";
    return `${sinal} ${Math.abs(pct).toFixed(0)}% vs. semana anterior (${money(anterior)})`;
}

function montarEmail(d) {
    const cartao = (rotulo, valor, nota, cor) => `
      <td style="padding:6px;width:50%;vertical-align:top">
        <div style="border:1px solid #e5e5e5;border-radius:10px;padding:14px">
          <div style="font-size:12px;color:#777">${esc(rotulo)}</div>
          <div style="font-size:21px;font-weight:700;color:${cor || "#111"};margin-top:2px">${esc(valor)}</div>
          ${nota ? `<div style="font-size:12px;color:#777;margin-top:3px">${esc(nota)}</div>` : ""}
        </div>
      </td>`;

    const formas = Object.entries(d.porForma)
        .map(([f, v]) => `<tr><td style="padding:3px 0">${esc(FORMAS[f] || f)}</td><td style="padding:3px 0;text-align:right">${money(v)}</td></tr>`)
        .join("");

    const atrasos = d.maioresAtrasos.length
        ? `<table style="width:100%;border-collapse:collapse;font-size:13px">
            <tr style="color:#777;text-align:left"><th style="padding:4px 0">Cliente</th><th style="padding:4px 0">Mais antiga</th><th style="padding:4px 0;text-align:right">Em atraso</th></tr>
            ${d.maioresAtrasos.map(a => `<tr style="border-top:1px solid #eee"><td style="padding:5px 0">${esc(a.cliente)}</td><td>${dataBR(a.maisAntiga)}</td><td style="text-align:right">${money(a.saldo)}</td></tr>`).join("")}
           </table>`
        : `<p style="color:#2e7d32;margin:0">Nenhuma parcela em atraso. 🎉</p>`;

    const aPagar = d.aPagar.length
        ? `<table style="width:100%;border-collapse:collapse;font-size:13px">
            ${d.aPagar.map(x => `<tr style="border-top:1px solid #eee"><td style="padding:5px 0">${esc(x.descricao)}</td><td>${dataBR(x.vencimento)}</td><td style="text-align:right">${money(x.valor)}</td></tr>`).join("")}
           </table>`
        : `<p style="color:#777;margin:0">Nenhuma despesa a pagar até ${dataBR(d.proxFim)}.</p>`;

    const titulo = (t) => `<h3 style="margin:22px 0 8px;font-size:15px;border-bottom:2px solid #111;padding-bottom:4px">${t}</h3>`;

    const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f4f4f4;font-family:Arial,Helvetica,sans-serif;color:#111">
  <div style="max-width:640px;margin:0 auto;background:#fff;padding:24px">
    <h1 style="margin:0;font-size:22px;letter-spacing:1px">ZER01</h1>
    <p style="margin:4px 0 0;color:#777;font-size:13px">Relatório semanal · ${dataBR(d.ini)} a ${dataBR(d.fim)}</p>

    ${titulo("Resumo da semana")}
    <table style="width:100%;border-collapse:collapse"><tr>
      ${cartao("Vendas", money(d.totalVendas), `${d.qtdVendas} venda(s) · ${variacao(d.totalVendas, d.totalVendasAnt)}`)}
      ${cartao("Recebido", money(d.recebido), "pagamentos confirmados", "#2e7d32")}
    </tr><tr>
      ${cartao("Despesas pagas", money(d.despesasPagas), "", "#c62828")}
      ${cartao("Recebido − despesas", money(d.saldoSemana), "", d.saldoSemana >= 0 ? "#2e7d32" : "#c62828")}
    </tr></table>
    <p style="font-size:13px;color:#555;margin:8px 6px 0">Vendas à vista: <b>${money(d.totalAVista)}</b> · Vendas no fiado: <b>${money(d.totalFiado)}</b></p>

    ${formas ? titulo("Recebimentos por forma") + `<table style="width:100%;border-collapse:collapse;font-size:13px">${formas}</table>` : ""}

    ${titulo("Contas a receber")}
    <table style="width:100%;border-collapse:collapse"><tr>
      ${cartao("Total em aberto", money(d.totalAberto), "")}
      ${cartao("Em atraso", money(d.totalVencido), `${d.qtdVencidas} parcela(s) · ${d.clientesEmAtraso} cliente(s)`, d.totalVencido > 0 ? "#c62828" : "#111")}
    </tr></table>
    <p style="font-size:13px;color:#555;margin:8px 6px 12px">A vencer nos próximos 7 dias (até ${dataBR(d.proxFim)}): <b>${money(d.totalProximas)}</b> em ${d.qtdProximas} parcela(s).</p>
    ${atrasos}

    ${titulo("Despesas a pagar (próximos 7 dias e vencidas)")}
    ${aPagar}

    <p style="margin:26px 0 0;font-size:11px;color:#999">Enviado automaticamente pelo Sistema ZER01. Para trocar o e-mail ou desligar o envio, use Configurações → Relatório semanal.</p>
  </div></body></html>`;

    const texto = [
        `ZER01 — Relatório semanal (${dataBR(d.ini)} a ${dataBR(d.fim)})`,
        `Vendas: ${money(d.totalVendas)} (${d.qtdVendas}) | à vista ${money(d.totalAVista)} | fiado ${money(d.totalFiado)}`,
        `Recebido: ${money(d.recebido)} | Despesas pagas: ${money(d.despesasPagas)} | Saldo: ${money(d.saldoSemana)}`,
        `Em aberto: ${money(d.totalAberto)} | Em atraso: ${money(d.totalVencido)} (${d.clientesEmAtraso} cliente(s))`,
        `A vencer em 7 dias: ${money(d.totalProximas)}`
    ].join("\n");

    return { html, texto, assunto: `ZER01 · Relatório semanal ${dataBR(d.ini)} a ${dataBR(d.fim)}` };
}

async function enviarEmail(para, email) {
    const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: RELATORIO_FROM, to: [para], subject: email.assunto, html: email.html, text: email.texto })
    });
    const corpo = await res.text();
    if (!res.ok) throw new Error(`Resend ${res.status}: ${corpo.slice(0, 250)}`);
}

/* ---------- autorização ---------- */

async function autorizado(req) {
    const auth = req.headers.authorization || "";
    const token = auth.replace(/^Bearer\s+/i, "");
    if (!token) return { ok: false };

    // Cron da Vercel
    if (CRON_SECRET && token === CRON_SECRET) return { ok: true, origem: "cron" };

    // Administrador logado (botão "Enviar agora")
    try {
        const ehAdmin = await rest("rpc/zer01_is_admin", { token, method: "POST", body: {} });
        if (ehAdmin === true) return { ok: true, origem: "manual" };
    } catch (_) { /* token inválido */ }
    return { ok: false };
}

/* ---------- handler ---------- */

async function handler(req, res) {
    try {
        if (!SUPABASE_URL || !SERVICE_KEY) return res.status(500).json({ erro: "SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY não configurados na Vercel." });

        const permissao = await autorizado(req);
        if (!permissao.ok) return res.status(401).json({ erro: "Não autorizado." });

        if (!RESEND_API_KEY) return res.status(500).json({ erro: "RESEND_API_KEY não configurada na Vercel." });

        const [config] = (await rest("relatorio_semanal_config?select=*&id=eq.1")) || [];
        if (!config) return res.status(200).json({ enviado: false, motivo: "Nenhum e-mail cadastrado." });
        if (!config.ativo && permissao.origem === "cron") return res.status(200).json({ enviado: false, motivo: "Envio semanal desligado." });

        try {
            const dados = await coletar(hojeBR());
            await enviarEmail(config.email, montarEmail(dados));
            await rest("relatorio_semanal_config?id=eq.1", {
                method: "PATCH",
                body: { ultimo_envio: new Date().toISOString(), ultimo_erro: null }
            });
            return res.status(200).json({ enviado: true, para: config.email });
        } catch (erro) {
            await rest("relatorio_semanal_config?id=eq.1", {
                method: "PATCH",
                body: { ultimo_erro: String(erro.message || erro).slice(0, 400) }
            }).catch(() => {});
            throw erro;
        }
    } catch (erro) {
        console.error("Erro no relatório semanal:", erro);
        return res.status(500).json({ erro: erro.message || "Erro ao enviar o relatório." });
    }
}

module.exports = handler;
module.exports._interno = { coletar, montarEmail, somarDias, hojeBR };
