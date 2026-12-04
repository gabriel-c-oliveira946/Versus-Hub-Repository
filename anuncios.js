// /anuncios.js
// Anúncios (simulado): opção "Aceito anúncios" nos formulários de torneio e o
// banner "Patrocinado" na página do torneio.
//
// Tráfego: a página do torneio busca no máximo UMA campanha, já sorteada no
// banco (função vh_sortear_campanha), só com id, título, banner e link.

const ID_CAMPO_EDICAO = 'vhEditAceitaAnuncios';

function escapar(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// ---------------------------------------------------------------------------
// Formulários de edição do torneio
// ---------------------------------------------------------------------------

/**
 * Garante o interruptor "Aceito anúncios nos meus torneios" no formulário de
 * edição (antes dos botões) e marca o valor atual do torneio.
 */
export function prepararCampoAnunciosEdicao(form, torneio, seletorAcoes = '.modal-footer-actions, .modal-actions') {
  if (!form) return null;
  let input = form.querySelector('#' + ID_CAMPO_EDICAO);
  if (!input) {
    const bloco = document.createElement('div');
    bloco.className = 'vh-anuncios-edicao';
    bloco.innerHTML = `
      <div class="vh-switch-linha">
        <span class="vh-switch-textos">
          <label for="${ID_CAMPO_EDICAO}" class="vh-anuncios-titulo">Aceito anúncios nos meus torneios</label>
          <span class="vh-switch-ajuda" id="${ID_CAMPO_EDICAO}Ajuda">Mostra um banner discreto de patrocinador na página deste torneio. Quem tem Pro+ nunca vê anúncios.</span>
        </span>
        <input type="checkbox" id="${ID_CAMPO_EDICAO}" class="vh-switch" aria-describedby="${ID_CAMPO_EDICAO}Ajuda">
      </div>`;
    const acoes = form.querySelector(seletorAcoes);
    if (acoes && acoes.parentNode) acoes.parentNode.insertBefore(bloco, acoes);
    else form.appendChild(bloco);
    input = bloco.querySelector('input');
  }
  input.checked = torneio?.aceita_anuncios === true;
  return input;
}

/** Valor marcado no formulário de edição (null se o campo não existir). */
export function valorCampoAnunciosEdicao(form) {
  const input = form ? form.querySelector('#' + ID_CAMPO_EDICAO) : null;
  return input ? input.checked : null;
}

/**
 * Salva a opção do torneio numa atualização própria, só quando mudou. Fica
 * separada do resto da edição para que, se o banco ainda não tiver a coluna,
 * as outras alterações continuem sendo salvas.
 * Devolve { mudou, error }.
 */
export async function salvarAnunciosTorneio(supabase, torneio, valor) {
  if (valor === null || valor === undefined || !torneio?.id) return { mudou: false, error: null };
  if ((torneio.aceita_anuncios === true) === valor) return { mudou: false, error: null };
  const { error } = await supabase.from('torneios').update({ aceita_anuncios: valor }).eq('id', torneio.id);
  if (!error) torneio.aceita_anuncios = valor;
  return { mudou: !error, error: error || null };
}

// ---------------------------------------------------------------------------
// Banner "Patrocinado" na página do torneio
// ---------------------------------------------------------------------------

function linkSeguro(url) {
  try {
    const u = new URL(String(url || ''));
    return u.protocol === 'https:' ? u.href : '';
  } catch (err) {
    return '';
  }
}

/**
 * Mostra o anúncio no container, se o torneio aceitar anúncios e o visitante
 * não for Pro+. Enquanto busca, mostra um espaço reservado ("carregando");
 * sem campanha (ou com erro), o container some.
 * planoVisitante: Promise ou valor ('gratis' | 'pro' | 'pro_plus').
 */
export async function exibirAnuncioTorneio({ supabase, torneio, container, planoVisitante }) {
  if (!container) return;
  const esconder = () => {
    container.hidden = true;
    container.innerHTML = '';
    container.removeAttribute('aria-busy');
  };

  if (torneio?.aceita_anuncios !== true) { esconder(); return; }

  try {
    // Pro+ nunca vê anúncios (nem o espaço reservado)
    const plano = await Promise.resolve(planoVisitante);
    if (plano === 'pro_plus') { esconder(); return; }

    // Estado de carregando: espaço do banner com a etiqueta, sem conteúdo
    container.hidden = false;
    container.setAttribute('aria-busy', 'true');
    container.innerHTML = `
      <span class="vh-anuncio-etiqueta">Patrocinado</span>
      <div class="vh-anuncio-carregando" aria-hidden="true"></div>
      <span class="sr-only">Carregando anúncio...</span>`;

    const { data, error } = await supabase.rpc('vh_sortear_campanha', { p_jogo: String(torneio.jogo || '') });
    if (error) throw error;
    const campanha = Array.isArray(data) ? data[0] : data;
    const link = linkSeguro(campanha?.link);
    const banner = linkSeguro(campanha?.banner_url);
    if (!campanha || !link || !banner) { esconder(); return; }

    const titulo = escapar(campanha.titulo || 'Patrocinador');
    container.removeAttribute('aria-busy');
    container.innerHTML = `
      <span class="vh-anuncio-etiqueta">Patrocinado</span>
      <a class="vh-anuncio-link" href="${escapar(link)}" target="_blank" rel="noopener sponsored" title="${titulo}">
        <img class="vh-anuncio-banner" src="${escapar(banner)}" alt="${titulo}" width="970" height="250" loading="lazy" decoding="async" referrerpolicy="no-referrer">
        <span class="sr-only"> (abre em nova aba)</span>
      </a>`;
    const img = container.querySelector('img');
    if (img) img.addEventListener('error', esconder, { once: true });
  } catch (err) {
    console.warn('[VersusHub Anúncios] Anúncio indisponível:', err?.message || err);
    esconder();
  }
}
