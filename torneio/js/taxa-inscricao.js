// /torneio/js/taxa-inscricao.js
// Inscrição paga (só exibição; o pagamento é simulado): divisão do valor entre
// organizador e plataforma (8%), a tarifa do meio de pagamento, paga por quem
// se inscreve (Pix 0,99% ou cartão 4,98%), e o checkout simulado.

import { centavosDaTaxa, divisaoDaInscricao, formatarReais, torneioEhPago, MEIOS_PAGAMENTO } from '/taxas.js';
import { abrirCheckoutSimulado } from '/checkout-simulado.js';

/** Mostra a divisão da taxa no container (ou esconde, se o torneio for grátis). */
export function renderizarDivisaoTaxa(torneio, container) {
  if (!container) return;
  if (!torneioEhPago(torneio)) {
    container.hidden = true;
    container.innerHTML = '';
    return;
  }
  const d = divisaoDaInscricao(centavosDaTaxa(torneio.taxaValor));
  container.hidden = false;
  container.innerHTML = `
    <p class="vh-taxa-linha">
      Inscrição <strong>${formatarReais(d.inscricao)}</strong>
      <span aria-hidden="true">→</span><span class="sr-only">, dividida em:</span>
      organizador <strong>${formatarReais(d.organizador)}</strong> + plataforma 8% (${formatarReais(d.plataforma)})
    </p>
    <p class="vh-taxa-linha vh-taxa-tarifa">
      Tarifa do meio de pagamento, paga por quem se inscreve:
      Pix 0,99% (total ${formatarReais(d.pix.total)}) ou cartão 4,98% (total ${formatarReais(d.cartao.total)}).
    </p>
    <p class="vh-taxa-simulado"><i class="fa-solid fa-circle-info" aria-hidden="true"></i> Pagamento simulado</p>`;
}

/** Valor da taxa formatado ("Pago - R$ 20,00"), aceitando "20", "20,00" etc. */
export function textoTaxaTorneio(torneio) {
  if (String(torneio?.taxaTipo || '').toLowerCase() !== 'pago') return 'Gratuito';
  const centavos = centavosDaTaxa(torneio.taxaValor);
  return centavos === null ? 'Pago' : `Pago - ${formatarReais(centavos)}`;
}

/**
 * Checkout simulado da inscrição paga. Resolve true se a pessoa confirmou
 * (ou se o torneio é gratuito) e false se cancelou.
 */
export async function confirmarPagamentoInscricao(torneio) {
  if (!torneioEhPago(torneio)) return true;
  const d = divisaoDaInscricao(centavosDaTaxa(torneio.taxaValor));
  const { confirmado } = await abrirCheckoutSimulado({
    titulo: 'Inscrição paga',
    descricao: `${torneio.nome || 'Torneio'}: ${formatarReais(d.organizador)} vão para o organizador e ${formatarReais(d.plataforma)} (8%) para a plataforma.`,
    meios: ['pix', 'cartao'],
    linhas: meio => [
      { rotulo: 'Inscrição', valor: d.inscricao },
      { rotulo: `Tarifa ${MEIOS_PAGAMENTO[meio]?.nome || ''} (${MEIOS_PAGAMENTO[meio]?.rotulo || ''})`, valor: d[meio].tarifa, discreta: true }
    ],
    total: meio => d[meio].total,
    aviso: 'Pagamento simulado: nenhuma cobrança é feita.',
    textoConfirmar: (meio, valor) => `Pagar ${formatarReais(valor)} (simulado)`
  });
  return confirmado;
}
