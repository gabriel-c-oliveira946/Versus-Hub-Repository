// /checkout-simulado.js
// Checkout SIMULADO (nenhuma cobrança real): usado na inscrição paga de
// torneios e na compra de campanhas de anúncio. Abre um diálogo com o resumo,
// a escolha do meio de pagamento (opcional) e o aviso de simulação.
//
// abrirCheckoutSimulado({...}) devolve Promise<{ confirmado, meio }>.

import { MEIOS_PAGAMENTO, formatarReais } from '/taxas.js';

function escapar(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

let contador = 0;

/**
 * opcoes:
 *  titulo, descricao
 *  linhas(meio) -> [{ rotulo, valor (centavos), discreta? }]
 *  total(meio)  -> centavos
 *  meios: ['pix', 'cartao'] para escolher o meio (ou [] para não perguntar)
 *  aviso: texto do aviso de simulação
 *  textoConfirmar(meio, total) -> texto do botão
 */
export function abrirCheckoutSimulado({
  titulo = 'Pagamento',
  descricao = '',
  linhas = () => [],
  total = () => 0,
  meios = ['pix', 'cartao'],
  aviso = 'Pagamento simulado',
  textoConfirmar = (meio, valor) => `Pagar ${formatarReais(valor)}`
} = {}) {
  return new Promise(resolve => {
    const id = `vhCheckout${++contador}`;
    const focoAnterior = document.activeElement;
    let meio = meios[0] || null;
    let finalizado = false;

    const overlay = document.createElement('div');
    overlay.className = 'vh-checkout-overlay';
    overlay.innerHTML = `
      <div class="vh-checkout" role="dialog" aria-modal="true" aria-labelledby="${id}Titulo" aria-describedby="${id}Aviso">
        <div class="vh-checkout-topo">
          <h2 class="vh-checkout-titulo" id="${id}Titulo">${escapar(titulo)}</h2>
          <button type="button" class="vh-checkout-fechar" aria-label="Fechar">
            <i class="fa-solid fa-xmark" aria-hidden="true"></i>
          </button>
        </div>
        ${descricao ? `<p class="vh-checkout-descricao">${escapar(descricao)}</p>` : ''}
        <p class="vh-checkout-aviso" id="${id}Aviso">
          <i class="fa-solid fa-circle-info" aria-hidden="true"></i> ${escapar(aviso)}
        </p>
        ${meios.length ? `
          <fieldset class="vh-checkout-meios">
            <legend>Meio de pagamento</legend>
            ${meios.map((m, i) => {
              const info = MEIOS_PAGAMENTO[m];
              return `
                <label class="vh-checkout-meio">
                  <input type="radio" name="${id}Meio" value="${m}" ${i === 0 ? 'checked' : ''}>
                  <span class="vh-checkout-meio-nome">${escapar(info?.nome || m)}</span>
                  <span class="vh-checkout-meio-tarifa">tarifa ${escapar(info?.rotulo || '')}</span>
                </label>`;
            }).join('')}
          </fieldset>` : ''}
        <dl class="vh-checkout-resumo" aria-live="polite"></dl>
        <p class="vh-checkout-erro" role="alert" hidden></p>
        <div class="vh-checkout-acoes">
          <button type="button" class="vh-checkout-cancelar">Cancelar</button>
          <button type="button" class="vh-checkout-confirmar"></button>
        </div>
      </div>`;

    const caixa = overlay.querySelector('.vh-checkout');
    const resumo = overlay.querySelector('.vh-checkout-resumo');
    const btnConfirmar = overlay.querySelector('.vh-checkout-confirmar');
    const btnCancelar = overlay.querySelector('.vh-checkout-cancelar');
    const btnFechar = overlay.querySelector('.vh-checkout-fechar');

    function desenhar() {
      const itens = linhas(meio) || [];
      const valorTotal = total(meio) || 0;
      resumo.innerHTML = itens.map(l => `
        <div class="vh-checkout-linha${l.discreta ? ' discreta' : ''}">
          <dt>${escapar(l.rotulo)}</dt>
          <dd>${formatarReais(l.valor)}</dd>
        </div>`).join('') + `
        <div class="vh-checkout-linha total">
          <dt>Total</dt>
          <dd>${formatarReais(valorTotal)}</dd>
        </div>`;
      btnConfirmar.textContent = textoConfirmar(meio, valorTotal);
    }

    function fechar(confirmado) {
      if (finalizado) return;
      finalizado = true;
      document.removeEventListener('keydown', teclado, true);
      overlay.remove();
      document.documentElement.classList.remove('vh-checkout-aberto');
      if (focoAnterior && typeof focoAnterior.focus === 'function') focoAnterior.focus();
      resolve({ confirmado, meio });
    }

    function teclado(ev) {
      if (ev.key === 'Escape' && !btnConfirmar.disabled) {
        ev.preventDefault();
        fechar(false);
        return;
      }
      if (ev.key === 'Tab') {
        // Mantém o foco dentro do diálogo
        const focaveis = Array.from(caixa.querySelectorAll('button:not([disabled]), input:not([disabled])'))
          .filter(el => el.offsetParent !== null);
        if (!focaveis.length) return;
        const primeiro = focaveis[0];
        const ultimo = focaveis[focaveis.length - 1];
        if (ev.shiftKey && document.activeElement === primeiro) { ev.preventDefault(); ultimo.focus(); }
        else if (!ev.shiftKey && document.activeElement === ultimo) { ev.preventDefault(); primeiro.focus(); }
      }
    }

    overlay.querySelectorAll(`input[name="${id}Meio"]`).forEach(r => {
      r.addEventListener('change', () => { meio = r.value; desenhar(); });
    });
    btnCancelar.addEventListener('click', () => fechar(false));
    btnFechar.addEventListener('click', () => fechar(false));
    overlay.addEventListener('click', ev => { if (ev.target === overlay && !btnConfirmar.disabled) fechar(false); });
    btnConfirmar.addEventListener('click', () => {
      // Simulação: só um instante de "processando"
      btnConfirmar.disabled = true;
      btnCancelar.disabled = true;
      btnFechar.disabled = true;
      btnConfirmar.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Processando...';
      setTimeout(() => fechar(true), 700);
    });

    desenhar();
    document.body.appendChild(overlay);
    document.documentElement.classList.add('vh-checkout-aberto');
    document.addEventListener('keydown', teclado, true);
    (overlay.querySelector(`input[name="${id}Meio"]:checked`) || btnConfirmar).focus();
  });
}
