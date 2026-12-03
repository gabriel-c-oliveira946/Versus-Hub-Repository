// /planos/js/planos.js
// Página de planos com valores simulados. A troca de plano é feita pela função
// vh_assinar_plano do banco (supabase_seguranca.sql); aqui não há cobrança.

import { supabase, getActiveSession, normalizarPlano, seloPlanoSVG, carregarPlanosPagos } from '/supabaseClient.js';

const PLANOS = {
  gratis:   { nome: 'Grátis', preco: 'R$ 0',     periodo: '' },
  pro:      { nome: 'Pro',    preco: 'R$ 19,90', periodo: '/mês' },
  pro_plus: { nome: 'Pro+',   preco: 'R$ 29,90', periodo: '/mês' }
};

const estado = {
  situacao: 'carregando', // 'carregando' | 'erro' | 'deslogado' | 'pronto'
  plano: 'gratis',
  planoDesde: null
};

const elEstado = document.getElementById('planosEstado');
const elGrid = document.getElementById('planosGrid');

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// ------------------------------------------------------------------
// TOAST
// ------------------------------------------------------------------
let toastTimer = null;
function mostrarToast(mensagem, tipo = 'sucesso') {
  let toast = document.getElementById('planosToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'planosToast';
    toast.className = 'planos-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
  }
  toast.textContent = mensagem;
  toast.classList.toggle('erro', tipo === 'erro');
  requestAnimationFrame(() => toast.classList.add('visivel'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visivel'), 4000);
}

// ------------------------------------------------------------------
// FAIXA DE ESTADO (carregando / erro / não logado)
// ------------------------------------------------------------------
function renderizarEstado() {
  if (!elEstado) return;
  elEstado.classList.remove('erro', 'deslogado');

  if (estado.situacao === 'carregando') {
    elEstado.hidden = false;
    elEstado.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin" aria-hidden="true"></i><span>Carregando seu plano...</span>';
  } else if (estado.situacao === 'erro') {
    elEstado.hidden = false;
    elEstado.classList.add('erro');
    elEstado.innerHTML = `
      <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
      <span>Não foi possível carregar o seu plano agora. Verifique a conexão e tente de novo.</span>
      <button type="button" class="planos-estado-acao" id="btnTentarNovamente">Tentar novamente</button>
    `;
    document.getElementById('btnTentarNovamente')?.addEventListener('click', carregarPlanoAtual);
  } else if (estado.situacao === 'deslogado') {
    elEstado.hidden = false;
    elEstado.classList.add('deslogado');
    elEstado.innerHTML = `
      <i class="fa-solid fa-lock" aria-hidden="true"></i>
      <span>Entre na sua conta para assinar um plano.</span>
      <a href="/login/login.html" class="planos-estado-acao">Entrar</a>
    `;
  } else {
    elEstado.hidden = true;
    elEstado.innerHTML = '';
  }
}

// ------------------------------------------------------------------
// CARDS DOS PLANOS
// ------------------------------------------------------------------
function formatarData(valor) {
  if (!valor) return '';
  const d = new Date(valor);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('pt-BR');
}

function renderizarCards() {
  if (elGrid) elGrid.setAttribute('aria-busy', estado.situacao === 'carregando' ? 'true' : 'false');

  document.querySelectorAll('.plano-card').forEach(card => {
    const plano = card.dataset.plano;
    const botao = card.querySelector('.plano-btn');
    const tag = card.querySelector('.plano-tag-atual');
    const ehAtual = estado.situacao === 'pronto' && plano === estado.plano;

    card.classList.toggle('atual', ehAtual);
    if (tag) tag.hidden = !ehAtual;

    // "Assinante desde" no card do plano pago atual
    card.querySelector('.plano-desde')?.remove();
    if (ehAtual && plano !== 'gratis' && estado.planoDesde) {
      const desde = formatarData(estado.planoDesde);
      if (desde) {
        const p = document.createElement('p');
        p.className = 'plano-desde';
        p.textContent = `Assinante desde ${desde}`;
        card.querySelector('.plano-resumo')?.after(p);
      }
    }

    if (!botao) return;
    botao.className = 'plano-btn';
    botao.disabled = false;
    botao.removeAttribute('aria-disabled');

    if (estado.situacao === 'carregando') {
      botao.disabled = true;
      botao.textContent = 'Carregando...';
    } else if (estado.situacao === 'erro') {
      botao.disabled = true;
      botao.textContent = plano === 'gratis' ? 'Grátis' : 'Assinar';
    } else if (estado.situacao === 'deslogado') {
      botao.textContent = plano === 'gratis' ? 'Entrar para começar' : 'Entrar para assinar';
      if (plano === 'gratis') botao.classList.add('secundario');
    } else if (ehAtual) {
      botao.disabled = true;
      botao.classList.add('atual');
      botao.textContent = 'Plano atual';
    } else if (plano === 'gratis') {
      botao.classList.add('secundario');
      botao.textContent = 'Voltar ao Grátis';
    } else {
      botao.textContent = 'Assinar';
    }
  });
}

function renderizar() {
  renderizarEstado();
  renderizarCards();
}

// ------------------------------------------------------------------
// CARREGAMENTO DO PLANO DO USUÁRIO
// ------------------------------------------------------------------
async function carregarPlanoAtual() {
  estado.situacao = 'carregando';
  renderizar();

  try {
    const session = await getActiveSession();
    if (!session || !session.user) {
      estado.situacao = 'deslogado';
      renderizar();
      return;
    }

    const email = String(session.user.email || '').toLowerCase().trim();
    let consulta = supabase.from('usuarios').select('plano, plano_desde');
    consulta = email ? consulta.eq('email', email) : consulta.eq('id', session.user.id);
    const { data, error } = await consulta.maybeSingle();
    if (error) throw error;

    estado.plano = normalizarPlano(data?.plano);
    estado.planoDesde = data?.plano_desde || null;
    estado.situacao = 'pronto';
  } catch (err) {
    console.warn('[VersusHub Planos] Erro ao carregar o plano:', err?.message || err);
    estado.situacao = 'erro';
  }
  renderizar();
}

// ------------------------------------------------------------------
// MODAL DE CHECKOUT SIMULADO
// ------------------------------------------------------------------
let elementoAntesDoModal = null;

function fecharModal() {
  const overlay = document.getElementById('planosModal');
  if (!overlay) return;
  overlay.classList.remove('active');
  document.removeEventListener('keydown', teclaModal);
  setTimeout(() => overlay.remove(), 200);
  if (elementoAntesDoModal && typeof elementoAntesDoModal.focus === 'function') {
    elementoAntesDoModal.focus();
  }
}

function teclaModal(e) {
  const overlay = document.getElementById('planosModal');
  if (!overlay) return;
  if (e.key === 'Escape') {
    const confirmar = overlay.querySelector('[data-modal="confirmar"]');
    if (!confirmar || !confirmar.disabled) fecharModal();
    return;
  }
  // Mantém o foco dentro do modal
  if (e.key === 'Tab') {
    const focaveis = Array.from(overlay.querySelectorAll('button:not([disabled])'));
    if (!focaveis.length) return;
    const primeiro = focaveis[0];
    const ultimo = focaveis[focaveis.length - 1];
    if (e.shiftKey && document.activeElement === primeiro) {
      e.preventDefault();
      ultimo.focus();
    } else if (!e.shiftKey && document.activeElement === ultimo) {
      e.preventDefault();
      primeiro.focus();
    }
  }
}

function abrirModal(planoDestino) {
  const info = PLANOS[planoDestino];
  if (!info) return;
  document.getElementById('planosModal')?.remove();
  elementoAntesDoModal = document.activeElement;

  const voltandoAoGratis = planoDestino === 'gratis';
  const infoAtual = PLANOS[estado.plano] || PLANOS.gratis;

  const icone = voltandoAoGratis
    ? '<div class="modal-confirm-icon-box warning"><i class="fa-solid fa-arrow-rotate-left" aria-hidden="true"></i></div>'
    : `<div class="modal-confirm-icon-box ${planoDestino === 'pro_plus' ? 'planos-icone-plus' : 'planos-icone-pro'}">${seloPlanoSVG(planoDestino)}</div>`;

  const corpo = voltandoAoGratis
    ? `
      <p class="modal-confirm-message" id="planosModalDescricao">
        Você sai do plano <strong>${escapeHtml(infoAtual.nome)}</strong> e o selo deixa de aparecer ao lado do seu nome.
        Seus torneios continuam como estão, mas no Grátis você só cria um novo enquanto tiver menos de 2 torneios ativos.
      </p>`
    : `
      <p class="modal-confirm-message" id="planosModalDescricao">
        Confira o resumo da assinatura. Este é um checkout simulado: nenhuma cobrança será feita.
      </p>
      <div class="planos-resumo-checkout">
        <div><span>Plano</span><strong>${escapeHtml(info.nome)}</strong></div>
        <div><span>Cobrança</span><strong>Mensal</strong></div>
        <div class="total"><span>Total</span><strong>${escapeHtml(info.preco)}${escapeHtml(info.periodo)}</strong></div>
      </div>`;

  const overlay = document.createElement('div');
  overlay.id = 'planosModal';
  overlay.className = 'modal-confirm-overlay';
  overlay.innerHTML = `
    <div class="modal-confirm-card" role="dialog" aria-modal="true" aria-labelledby="planosModalTitulo" aria-describedby="planosModalDescricao">
      <button type="button" class="modal-confirm-close-btn" data-modal="fechar" aria-label="Fechar">&times;</button>
      ${icone}
      <h3 class="modal-confirm-title" id="planosModalTitulo">${voltandoAoGratis ? 'Voltar ao Grátis' : `Assinar ${escapeHtml(info.nome)}`}</h3>
      ${corpo}
      <div class="modal-confirm-subtext planos-erro-modal" role="alert" hidden>
        <i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i><span></span>
      </div>
      <div class="modal-confirm-actions" style="margin-top: 18px;">
        <button type="button" class="btn-modal-cancel" data-modal="cancelar">Cancelar</button>
        <button type="button" class="btn-modal-confirm-danger ${voltandoAoGratis ? 'btn-modal-warning' : 'planos-btn-confirmar'}" data-modal="confirmar">
          ${voltandoAoGratis ? 'Voltar ao Grátis' : 'Confirmar assinatura'}
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const btnConfirmar = overlay.querySelector('[data-modal="confirmar"]');
  const btnCancelar = overlay.querySelector('[data-modal="cancelar"]');
  const btnFechar = overlay.querySelector('[data-modal="fechar"]');
  const caixaErro = overlay.querySelector('.planos-erro-modal');

  const fecharSeLivre = () => { if (!btnConfirmar.disabled) fecharModal(); };
  btnCancelar.addEventListener('click', fecharSeLivre);
  btnFechar.addEventListener('click', fecharSeLivre);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) fecharSeLivre(); });
  document.addEventListener('keydown', teclaModal);

  btnConfirmar.addEventListener('click', async () => {
    caixaErro.hidden = true;
    btnConfirmar.disabled = true;
    btnCancelar.disabled = true;
    btnFechar.disabled = true;
    const textoOriginal = btnConfirmar.innerHTML;
    btnConfirmar.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin" aria-hidden="true"></i> Processando...';

    try {
      const { error } = await supabase.rpc('vh_assinar_plano', { p_plano: planoDestino });
      if (error) throw error;

      estado.plano = planoDestino;
      estado.planoDesde = voltandoAoGratis ? null : new Date().toISOString();
      // selos da página e do menu do usuário passam a usar o plano novo
      carregarPlanosPagos(true).then(() => window.vhAtualizarPlanoMenu?.()).catch(() => {});
      btnConfirmar.disabled = false;
      fecharModal();
      renderizar();
      mostrarToast(voltandoAoGratis
        ? 'Pronto! Você voltou ao plano Grátis.'
        : `Assinatura ${info.nome} ativada (simulação).`);
    } catch (err) {
      console.warn('[VersusHub Planos] Erro ao trocar de plano:', err?.message || err);
      caixaErro.querySelector('span').textContent = err?.message
        ? `Não foi possível concluir: ${err.message}`
        : 'Não foi possível concluir agora. Tente de novo em instantes.';
      caixaErro.hidden = false;
      btnConfirmar.innerHTML = textoOriginal;
      btnConfirmar.disabled = false;
      btnCancelar.disabled = false;
      btnFechar.disabled = false;
      mostrarToast('Não foi possível trocar de plano.', 'erro');
    }
  });

  requestAnimationFrame(() => {
    overlay.classList.add('active');
    btnConfirmar.focus();
  });
}

// ------------------------------------------------------------------
// INICIALIZAÇÃO
// ------------------------------------------------------------------
document.querySelectorAll('.plano-selo[data-selo]').forEach(el => {
  el.innerHTML = seloPlanoSVG(el.dataset.selo);
});

document.querySelectorAll('.plano-btn[data-acao="plano"]').forEach(botao => {
  botao.addEventListener('click', () => {
    const plano = botao.dataset.plano;
    if (estado.situacao === 'deslogado') {
      window.location.href = '/login/login.html';
      return;
    }
    if (estado.situacao !== 'pronto' || plano === estado.plano) return;
    abrirModal(plano);
  });
});

carregarPlanoAtual();
