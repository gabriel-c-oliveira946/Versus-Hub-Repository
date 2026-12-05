// /perfil/js/lista-paginada.js
// Lista de torneios em páginas de 12 com "Carregar mais" e estado de erro com
// "Tentar novamente". Usada no perfil público (torneios criados) e no Editar
// Perfil (torneios criados e favoritos). Só busca a próxima página quando o
// usuário pede, para gastar pouco tráfego do Supabase.

export const POR_PAGINA_TORNEIOS = 12;

// Colunas que existem em public.torneios e que os cards do perfil usam
export const COLUNAS_TORNEIOS_PERFIL = 'id, nome, jogo, status, "statusClass", data, banner, modalidade, formato, link, "criadorEmail", created_at';

/** Escapa % e _ para usar o e-mail num ilike sem curingas. */
export function emailParaIlike(email) {
  return String(email || '').trim().toLowerCase().replace(/[\\%_]/g, m => '\\' + m);
}

/** Link do torneio: só caminhos do próprio site ou http(s); senão a página padrão. */
export function linkSeguroTorneio(t) {
  const padrao = `/torneio/custom.html?id=${encodeURIComponent(t?.id ?? '')}`;
  const link = String(t?.link || '').trim();
  if (/^\/(?!\/)/.test(link) || /^https?:\/\//i.test(link)) return link;
  return padrao;
}

/**
 * criarListaPaginada({ grid, buscarPagina, renderItem, renderVazio, renderErro, aoTotal, porPagina })
 * - buscarPagina(offset, limite) => Promise<{ itens, total, avancar }> (lança erro se a consulta falhar)
 *   total: quantos existem (basta na primeira página); avancar: quantas posições
 *   da fonte foram consumidas, se for diferente de itens.length (ex.: favoritos
 *   de torneios que já foram apagados)
 * - renderItem(item) => HTML de um card
 * - renderVazio() => HTML quando não há nenhum item
 * - renderErro() => HTML do erro da primeira página; precisa ter um botão [data-tentar-novamente]
 * - aoTotal(total | null) => atualiza contadores (null quando deu erro)
 * Devolve { carregar() }, que (re)começa do zero e resolve true se deu certo.
 */
export function criarListaPaginada({ grid, buscarPagina, renderItem, renderVazio, renderErro, aoTotal = () => {}, porPagina = POR_PAGINA_TORNEIOS }) {
  if (!grid) return { carregar: async () => false };

  let offset = 0;
  let total = null;
  let requisicao = 0;
  let carregando = false;

  // Botão "Carregar mais" logo abaixo do grid (mesmo visual da home). Uma lista
  // nova troca o botão da anterior, para não acumular cliques.
  const antigo = grid.nextElementSibling;
  if (antigo && antigo.classList.contains('vh-carregar-mais') && antigo.dataset.listaPaginada) antigo.remove();
  const wrap = document.createElement('div');
  wrap.className = 'vh-carregar-mais';
  wrap.dataset.listaPaginada = '1';
  wrap.hidden = true;
  wrap.innerHTML = `
    <button type="button" class="vh-btn-carregar-mais">Carregar mais</button>
    <p class="vh-carregar-mais-erro" role="alert" hidden>Não foi possível carregar mais torneios. Tente novamente.</p>`;
  grid.insertAdjacentElement('afterend', wrap);
  const botao = wrap.querySelector('.vh-btn-carregar-mais');
  const erroMais = wrap.querySelector('.vh-carregar-mais-erro');

  function estadoBotao(estado) {
    botao.disabled = estado === 'carregando';
    botao.innerHTML = estado === 'carregando'
      ? '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Carregando...'
      : (estado === 'erro' ? 'Tentar novamente' : 'Carregar mais');
    erroMais.hidden = estado !== 'erro';
  }

  async function carregarPagina(primeira) {
    if (carregando && !primeira) return false;
    const minha = ++requisicao;
    carregando = true;
    if (primeira) {
      offset = 0;
      total = null;
      wrap.hidden = true;
    } else {
      estadoBotao('carregando');
    }
    grid.setAttribute('aria-busy', 'true');

    try {
      const resposta = await buscarPagina(offset, porPagina);
      if (minha !== requisicao) return false;
      const lista = Array.isArray(resposta?.itens) ? resposta.itens : [];
      const avanco = Number.isFinite(resposta?.avancar) ? resposta.avancar : lista.length;

      if (Number.isFinite(resposta?.total)) total = resposta.total;
      else if (primeira && lista.length < porPagina) total = lista.length;
      if (primeira) aoTotal(total);

      const html = lista.map(renderItem).join('');
      if (primeira) {
        grid.innerHTML = lista.length ? html : renderVazio();
      } else {
        grid.insertAdjacentHTML('beforeend', html);
      }
      offset += avanco;

      // Sem total conhecido, continua oferecendo enquanto vierem páginas cheias
      const temMais = total === null ? avanco === porPagina : offset < total;
      wrap.hidden = !temMais || (primeira && lista.length === 0);
      estadoBotao('pronto');
      return true;
    } catch (err) {
      if (minha !== requisicao) return false;
      console.warn('[VersusHub Perfil] Falha ao carregar torneios:', err?.message || err);
      if (primeira) {
        aoTotal(null);
        grid.innerHTML = renderErro();
        const tentar = grid.querySelector('[data-tentar-novamente]');
        if (tentar) tentar.addEventListener('click', () => carregarPagina(true), { once: true });
        wrap.hidden = true;
      } else {
        // Os cards já mostrados continuam; só o botão vira "Tentar novamente"
        wrap.hidden = false;
        estadoBotao('erro');
      }
      return false;
    } finally {
      if (minha === requisicao) {
        carregando = false;
        grid.setAttribute('aria-busy', 'false');
      }
    }
  }

  botao.addEventListener('click', () => carregarPagina(false));

  return { carregar: () => carregarPagina(true) };
}
