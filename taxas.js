// /taxas.js
// Taxa da plataforma e tarifas dos meios de pagamento (só exibição: o
// pagamento ainda é simulado). As contas são feitas em centavos para não
// acumular erro de arredondamento.

export const TAXA_PLATAFORMA = 0.08;   // 8% da inscrição, descontado do organizador
export const TARIFA_PIX = 0.0099;      // 0,99%, paga por quem se inscreve
export const TARIFA_CARTAO = 0.0498;   // 4,98%, paga por quem se inscreve

export const MEIOS_PAGAMENTO = {
  pix: { nome: 'Pix', tarifa: TARIFA_PIX, rotulo: '0,99%' },
  cartao: { nome: 'Cartão de crédito', tarifa: TARIFA_CARTAO, rotulo: '4,98%' }
};

/**
 * Converte o valor da inscrição (a coluna taxaValor é texto) em centavos.
 * Aceita "15", "15.5", "15,50", "R$ 1.234,56" e "1,234.56".
 * Devolve null quando não há um valor positivo.
 */
export function centavosDaTaxa(texto) {
  if (texto === null || texto === undefined) return null;
  if (typeof texto === 'number') {
    return Number.isFinite(texto) && texto > 0 ? Math.round(texto * 100) : null;
  }
  let s = String(texto).replace(/[^\d.,]/g, '');
  if (!s) return null;

  const ultVirgula = s.lastIndexOf(',');
  const ultPonto = s.lastIndexOf('.');
  if (ultVirgula >= 0 && ultPonto >= 0) {
    // O separador que aparece por último é o dos centavos
    const decimal = ultVirgula > ultPonto ? ',' : '.';
    const milhar = decimal === ',' ? '.' : ',';
    s = s.split(milhar).join('').replace(decimal, '.');
  } else if (ultVirgula >= 0) {
    const partes = s.split(',');
    s = partes.length === 2 ? partes.join('.') : partes.join('');
  } else if (ultPonto >= 0) {
    const partes = s.split('.');
    // "1.234.567" é milhar; "15.5" e "1.234" (um ponto só) contam como decimal,
    // que é como o campo numérico da criação do torneio grava
    if (partes.length > 2) s = partes.join('');
  }

  const valor = Number(s);
  if (!Number.isFinite(valor) || valor <= 0) return null;
  return Math.round(valor * 100);
}

export function formatarReais(centavos) {
  const v = (Number(centavos) || 0) / 100;
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/**
 * Divisão de uma inscrição:
 * - organizador recebe a inscrição menos 8% da plataforma;
 * - quem se inscreve paga a inscrição mais a tarifa do meio de pagamento.
 */
export function divisaoDaInscricao(centavos) {
  const inscricao = Math.max(0, Math.round(Number(centavos) || 0));
  const plataforma = Math.round(inscricao * TAXA_PLATAFORMA);
  const organizador = inscricao - plataforma;
  const tarifaPix = Math.round(inscricao * TARIFA_PIX);
  const tarifaCartao = Math.round(inscricao * TARIFA_CARTAO);
  return {
    inscricao,
    plataforma,
    organizador,
    pix: { tarifa: tarifaPix, total: inscricao + tarifaPix },
    cartao: { tarifa: tarifaCartao, total: inscricao + tarifaCartao }
  };
}

export function torneioEhPago(torneio) {
  return String(torneio?.taxaTipo || '').toLowerCase() === 'pago' && centavosDaTaxa(torneio?.taxaValor) !== null;
}
