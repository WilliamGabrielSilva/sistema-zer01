/* As configurações da loja ficam no frontend apenas até existir uma tabela própria no schema. Credenciais nunca são salvas aqui. */
document.getElementById('store-settings')?.addEventListener('submit',e=>{e.preventDefault();toast('As credenciais do banco devem ser alteradas somente em js/supabase.js.','error')});


/* =========================================================
   RELATÓRIO SEMANAL POR E-MAIL (somente administrador)
   ========================================================= */
(function () {
  const panel = document.getElementById('weekly-report-panel');
  if (!panel) return;

  const form = document.getElementById('weekly-form');
  const emailInput = document.getElementById('weekly-email');
  const activeInput = document.getElementById('weekly-active');
  const statusEl = document.getElementById('weekly-status');
  const infoEl = document.getElementById('weekly-info');
  const testButton = document.getElementById('weekly-test');

  function showStatus(config) {
    const on = !!(config && config.ativo);
    statusEl.textContent = on ? 'LIGADO' : 'DESLIGADO';
    statusEl.className = 'status ' + (on ? 'status-paga' : 'status-pendente');
    const parts = [];
    if (config?.ultimo_envio) parts.push('Último envio: ' + new Date(config.ultimo_envio).toLocaleString('pt-BR') + '.');
    if (config?.ultimo_erro) parts.push('Último erro: ' + config.ultimo_erro);
    infoEl.textContent = parts.join(' ');
  }

  async function load() {
    try {
      const config = await supabaseQuery(c => c.from('relatorio_semanal_config').select('*').eq('id', 1).maybeSingle());
      if (config) {
        emailInput.value = config.email || '';
        activeInput.checked = !!config.ativo;
      }
      showStatus(config);
    } catch (error) {
      console.error(error);
      infoEl.textContent = 'Não foi possível carregar. Confirme se a migration_relatorio_semanal.sql foi executada.';
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const email = emailInput.value.trim();
    if (!email || !email.includes('@')) { toast('Informe um e-mail válido.', 'error'); return; }
    try {
      await supabaseQuery(c => c.from('relatorio_semanal_config').upsert({
        id: 1,
        email,
        ativo: activeInput.checked,
        atualizado_em: new Date().toISOString()
      }));
      toast('E-mail do relatório semanal salvo.');
      await load();
    } catch (error) {
      console.error(error);
      toast(error?.message || 'Erro ao salvar o e-mail.', 'error');
    }
  });

  testButton.addEventListener('click', async () => {
    if (!emailInput.value.trim()) { toast('Cadastre e salve um e-mail primeiro.', 'error'); return; }
    testButton.disabled = true;
    const original = testButton.textContent;
    testButton.textContent = 'Enviando…';
    try {
      const { data } = await supabaseClient.auth.getSession();
      const token = data?.session?.access_token;
      if (!token) throw new Error('Sessão expirada. Entre novamente.');
      const response = await fetch('/api/relatorio-semanal', { headers: { Authorization: 'Bearer ' + token } });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.erro || 'Falha no envio.');
      if (result.enviado) toast('Relatório enviado para ' + result.para + '.');
      else toast(result.motivo || 'Nada foi enviado.', 'error');
    } catch (error) {
      console.error(error);
      toast(error?.message || 'Erro ao enviar o relatório.', 'error');
    } finally {
      testButton.disabled = false;
      testButton.textContent = original;
      load();
    }
  });

  if (typeof isAdmin === 'function' && isAdmin()) {
    panel.hidden = false;
    load();
  }
})();
