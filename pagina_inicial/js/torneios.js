// /pagina_inicial/js/torneios.js
// Pesquisa e filtros assíncronos diretamente integrados com o Supabase

import { supabase, preencherOrganizadoresCards } from '/supabaseClient.js';

// Limpeza preventiva total de torneios estáticos




document.addEventListener('DOMContentLoaded', () => {
  const listaTorneios     = document.getElementById('listaTorneios');
  const filtroBusca       = document.getElementById('filtroBusca');
  const filtroCategoria   = document.getElementById('filtroCategoria');
  const filtroJogo        = document.getElementById('filtroJogo');
  const filtroJogoTexto   = document.getElementById('filtroJogoTexto');
  const filtroPlataforma  = document.getElementById('filtroPlataforma');
  const filtroStatus      = document.getElementById('filtroStatus');

  let debounceTimer = null;

  // Dicionário de jogos padrão para mapeamento amigável
  const mapaJogosPadrao = {
    csgo: 'CS:GO',
    valorant: 'Valorant',
    freefire: 'Free Fire',
    fifa: 'FIFA',
    lol: 'League of Legends',
    fortnite: 'Fortnite',
    rocketleague: 'Rocket League',
    minecraft: 'Minecraft',
    apex: 'Apex Legends',
    efootball: 'eFootball',
    kof: 'King of Fighters',
    godofwar: 'God of War',
    pokemon: 'Pokemon',
    bomberman: 'Bomberman'
  };

  // Paginação: 12 torneios por vez. A consulta pede 13 linhas; a 13ª só diz
  // se existe outra página (ela não é mostrada).
  const POR_PAGINA = 12;
  const COLUNAS_CARD = 'id, nome, jogo, status, statusClass, data, banner, criadorEmail, categoria, plataforma';
  let offsetAtual = 0;
  let totalExibido = 0;
  let requisicaoAtual = 0;

  const carregarMaisWrap = document.getElementById('torneiosCarregarMaisWrap');
  const btnCarregarMais = document.getElementById('btnCarregarMaisTorneios');
  const carregarMaisErro = document.getElementById('torneiosCarregarMaisErro');

  const SKELETON_CARD = `
    <div class="card-torneio skeleton-card" aria-hidden="true">
      <div class="skeleton-shimmer skeleton-card-img"></div>
      <div class="card-info">
        <div class="skeleton-shimmer skeleton-card-line title"></div>
        <div class="skeleton-shimmer skeleton-card-line"></div>
        <div class="skeleton-shimmer skeleton-card-line short"></div>
        <div class="skeleton-shimmer skeleton-card-btn"></div>
      </div>
    </div>`;

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // Escapa % e _ (como no supabaseClient.js) para o ilike comparar o texto
  // digitado. O * (curinga do Supabase) vira _, que vale por um caractere
  // qualquer: "a*b" ainda acha "a*b" sem virar curinga.
  function padraoIlike(texto) {
    return String(texto || '')
      .trim()
      .replace(/[\\%_]/g, c => '\\' + c)
      .replace(/\*/g, '_');
  }

  // Para filtros dentro de .or(): vírgula, parênteses e aspas quebram a
  // sintaxe do filtro, então também viram _ ("Copa (Sul)" continua achando).
  function padraoOr(texto) {
    return padraoIlike(texto).replace(/[,()"]/g, '_');
  }

  function estadoCarregarMais(estado) {
    if (!carregarMaisWrap || !btnCarregarMais) return;
    if (estado === 'oculto') {
      carregarMaisWrap.hidden = true;
      return;
    }
    carregarMaisWrap.hidden = false;
    const carregando = estado === 'carregando';
    btnCarregarMais.disabled = carregando;
    btnCarregarMais.setAttribute('aria-busy', carregando ? 'true' : 'false');
    btnCarregarMais.innerHTML = carregando
      ? '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Carregando...'
      : (estado === 'erro' ? 'Tentar novamente' : 'Carregar mais');
    if (carregarMaisErro) carregarMaisErro.hidden = estado !== 'erro';
  }

  function htmlCard(t) {
    const banner = t.banner || (window.getCachedImage && window.getCachedImage(`torneio_banner_${t.id}`)) || '/images/logo_versushub.png';
    if (window.setCachedImage && t.banner) {
      window.setCachedImage(`torneio_banner_${t.id}`, t.banner);
    }
    const idValido = t.id || t.id_torneio || (t.nome ? encodeURIComponent(t.nome) : '');
    const link = '/torneio/custom.html?id=' + encodeURIComponent(idValido);
    let statusClass = t.statusClass || (
      t.status && t.status.toLowerCase().includes('andamento') ? 'status-andamento' :
      t.status && t.status.toLowerCase().includes('encerrado') ? 'status-encerrado' : 'status-aberto'
    );
    let statusTexto = escapeHtml(t.status || 'Inscrições abertas');

    const aoVivo =
      t.ao_vivo === true ||
      t.transmissao_status === 'ao_vivo' ||
      (t.status && t.status.toLowerCase().includes('ao vivo'));
    if (aoVivo) {
      statusTexto = '<span class="vh-card-ponto vh-status-ponto" aria-hidden="true"></span>Ao Vivo';
      statusClass = 'status-andamento is-ao-vivo';
    }

    const nome = escapeHtml(t.nome || 'Torneio');
    // "Jogo • Categoria • Plataforma • Data" (função de script.js, carregado antes)
    const meta = typeof window.vhMetaCardTorneio === 'function'
      ? window.vhMetaCardTorneio(t)
      : [t.jogo || 'Geral', String(t.data || '').replace(/^\s*início:\s*/i, '').trim() || 'Em breve'].map(escapeHtml).join(' • ');
    // Organizador preenchido depois por preencherOrganizadoresCards; sem ele, a
    // linha fica reservada (invisível) para os cards terem a mesma altura
    const organizador = t.criadorEmail
      ? `<p class="vh-card-org card-organizador" data-email="${escapeHtml(t.criadorEmail)}" hidden></p>`
      : '<p class="vh-card-org" aria-hidden="true" hidden></p>';
    // Card inteiro clicável: o link do título cobre o card (::after em estilos.css)
    return `
      <article class="card-torneio vh-card"
        data-id="${escapeHtml(t.id)}"
        data-nome="${nome}"
        data-jogo="${escapeHtml(t.jogo || '')}"
        data-categoria="${escapeHtml(t.categoria || '')}"
        data-plataforma="${escapeHtml(t.plataforma || '')}"
        data-status="${escapeHtml(t.status || '')}">

        <div class="vh-card-midia">
          <img referrerpolicy="no-referrer" src="${escapeHtml(banner)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='/images/logo_versushub.png';">
          <span class="status vh-card-status ${escapeHtml(statusClass)} ${typeof window.vhClasseStatusTorneio === 'function' ? window.vhClasseStatusTorneio(t.status, statusClass, aoVivo) : ''}">${statusTexto}</span>
        </div>
        <div class="card-info">
          <h2><a class="vh-card-link" href="${escapeHtml(link)}">${nome}</a></h2>
          <p class="vh-card-meta">${meta}</p>
          ${organizador}
        </div>
      </article>
    `;
  }

  // Renderiza os cards. anexar: true quando é a página seguinte.
  function renderCards(torneios, { anexar = false, temMais = false } = {}) {
    if (!listaTorneios) return;

    listaTorneios.setAttribute('aria-busy', 'false');
    const lista = (Array.isArray(torneios) ? torneios : []).filter(t => t);
    totalExibido = (anexar ? totalExibido : 0) + lista.length;

    if (totalExibido === 0) {
      estadoCarregarMais('oculto');
      listaTorneios.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 48px 20px; color: #9ca3af; background: #0e0d16; border-radius: 16px; border: 1px dashed #28283a; margin: 20px 0;">
          <i class="fa-solid fa-trophy" style="font-size: 32px; color: #4b5563; margin-bottom: 14px; display: block;"></i>
          <p style="font-size: 16px; font-weight: 600; color: #e5e7eb; margin-bottom: 6px;">Nenhum torneio encontrado</p>
          <p style="font-size: 14px; color: #6b7280;">Tente buscar por outro termo ou ajuste os filtros acima.</p>
        </div>
      `;
      return;
    }

    const html = lista.map(htmlCard).join('');
    if (anexar) listaTorneios.insertAdjacentHTML('beforeend', html);
    else listaTorneios.innerHTML = html;

    estadoCarregarMais(temMais ? 'pronto' : 'oculto');

    // Organizador (com selo Pro/Pro+) preenchido depois, numa consulta só
    // por página (só os cards novos)
    preencherOrganizadoresCards(listaTorneios).catch(() => {});
  }

  function renderErro() {
    estadoCarregarMais('oculto');
    if (!listaTorneios) return;
    listaTorneios.setAttribute('aria-busy', 'false');
    listaTorneios.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 48px 20px; color: #9ca3af; background: #0e0d16; border-radius: 16px; border: 1px dashed #28283a; margin: 20px 0;">
        <i class="fa-solid fa-circle-exclamation" style="font-size: 32px; color: #f59e0b; margin-bottom: 14px; display: block;"></i>
        <p style="font-size: 16px; font-weight: 600; color: #e5e7eb; margin-bottom: 6px;">Não foi possível carregar os torneios</p>
        <p style="font-size: 14px; color: #6b7280;">Houve uma instabilidade na conexão com o servidor. Tente novamente mais tarde.</p>
      </div>
    `;
  }

  // Monta a consulta com todos os filtros (nada é filtrado depois, em
  // memória, para a paginação contar certo)
  function montarConsulta(offset) {
    const termo  = (filtroBusca ? filtroBusca.value : '').trim();
    const cat    = filtroCategoria ? filtroCategoria.value : 'todos';
    const plat   = filtroPlataforma ? filtroPlataforma.value : 'todas';
    const status = filtroStatus ? filtroStatus.value : 'todos';

    // Determina o termo de jogo vindo do input de texto ou do select
    let termoJogo = '';
    if (filtroJogoTexto && filtroJogoTexto.value.trim() !== '') {
      termoJogo = filtroJogoTexto.value.trim();
    } else if (filtroJogo && filtroJogo.value !== 'todos' && filtroJogo.value !== 'outro') {
      termoJogo = mapaJogosPadrao[filtroJogo.value] || filtroJogo.value;
    }

    let query = supabase.from('torneios').select(COLUNAS_CARD);

    // 1. Pesquisa por nome ou jogo
    const padraoTermo = padraoOr(termo);
    if (padraoTermo) {
      query = query.or(`nome.ilike.%${padraoTermo}%,jogo.ilike.%${padraoTermo}%`);
    }

    // 2. Categoria ("Outros": sem categoria ou marcada como outros)
    if (cat !== 'todos') {
      if (cat === 'outros') {
        query = query.or('categoria.ilike.%outros%,categoria.is.null,categoria.eq.');
      } else {
        query = query.ilike('categoria', `%${padraoIlike(cat)}%`);
      }
    }

    // 3. Jogo, aceitando os nomes alternativos mais comuns
    if (termoJogo) {
      const tjClean = termoJogo.toLowerCase().trim();
      if (tjClean === 'csgo' || tjClean === 'cs:go' || tjClean.includes('counter-strike') || tjClean === 'cs') {
        query = query.or('jogo.ilike.%CS:GO%,jogo.ilike.%Counter-Strike%,jogo.ilike.%CS%');
      } else if (tjClean === 'lol' || tjClean.includes('league of legends')) {
        query = query.or('jogo.ilike.%League of Legends%,jogo.ilike.%LoL%');
      } else if (tjClean.includes('fifa') || tjClean.includes('fc') || tjClean.includes('efootball')) {
        query = query.or('jogo.ilike.%FIFA%,jogo.ilike.%FC%,jogo.ilike.%Efootball%');
      } else if (tjClean.includes('free fire') || tjClean === 'freefire' || tjClean === 'ff') {
        query = query.or('jogo.ilike.%Free Fire%,jogo.ilike.%FreeFire%');
      } else if (tjClean.includes('kof') || tjClean.includes('king of fighters')) {
        query = query.or('jogo.ilike.%King of Fighters%,jogo.ilike.%KOF%');
      } else {
        const padraoJogo = padraoIlike(termoJogo);
        if (padraoJogo) query = query.ilike('jogo', `%${padraoJogo}%`);
      }
    }

    // 4. Plataforma (torneios "Multi" valem para qualquer plataforma)
    if (plat !== 'todas') {
      const padraoPlat = padraoOr(plat);
      query = query.or(`plataforma.ilike.%${padraoPlat}%,plataforma.ilike.%multi%`);
    }

    // 5. Status
    if (status !== 'todos') {
      if (status === 'aberto') {
        query = query.ilike('status', '%abert%');
      } else if (status === 'andamento') {
        query = query.or('status.ilike.%andamento%,status.ilike.%ao vivo%,statusClass.eq.status-andamento');
      } else if (status === 'encerrado') {
        query = query.ilike('status', '%encerrado%');
      }
    }

    // Mais recentes primeiro; o id desempata para a paginação não repetir
    // nem pular torneios
    return query
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + POR_PAGINA);
  }

  // Busca uma página. Respostas antigas (de filtros trocados no meio do
  // caminho) são ignoradas.
  async function buscarPagina({ anexar }) {
    const minhaRequisicao = anexar ? requisicaoAtual : ++requisicaoAtual;
    const offset = anexar ? offsetAtual : 0;

    try {
      const res = await montarConsulta(offset);
      if (minhaRequisicao !== requisicaoAtual) return;

      if (res.error) {
        console.warn('Erro ao consultar torneios no Supabase:', res.error);
        if (anexar) estadoCarregarMais('erro');
        else renderErro();
        return;
      }

      const linhas = Array.isArray(res.data) ? res.data : [];
      const pagina = linhas.slice(0, POR_PAGINA);
      offsetAtual = offset + pagina.length;
      renderCards(pagina, { anexar, temMais: linhas.length > POR_PAGINA });
    } catch (err) {
      if (minhaRequisicao !== requisicaoAtual) return;
      console.error('Falha na requisição de busca de torneios:', err);
      if (anexar) estadoCarregarMais('erro');
      else renderErro();
    }
  }

  // Nova busca (filtros mudaram): volta para a primeira página
  async function buscarTorneios() {
    offsetAtual = 0;
    estadoCarregarMais('oculto');
    if (listaTorneios) {
      listaTorneios.setAttribute('aria-busy', 'true');
      listaTorneios.innerHTML = SKELETON_CARD + SKELETON_CARD + SKELETON_CARD;
    }
    await buscarPagina({ anexar: false });
  }

  // "Carregar mais": próxima página, anexada ao fim da lista
  async function carregarMaisTorneios() {
    if (!btnCarregarMais || btnCarregarMais.disabled) return;
    estadoCarregarMais('carregando');
    if (listaTorneios) listaTorneios.setAttribute('aria-busy', 'true');
    await buscarPagina({ anexar: true });
    if (listaTorneios) listaTorneios.setAttribute('aria-busy', 'false');
  }

  if (btnCarregarMais) btnCarregarMais.addEventListener('click', carregarMaisTorneios);

  function dispararBuscaComDebounce() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      buscarTorneios();
    }, 250);
  }

  // Evento ao alterar o select de Jogo padrão
  if (filtroJogo) {
    filtroJogo.addEventListener('change', () => {
      const val = filtroJogo.value;
      if (val === 'todos') {
        if (filtroJogoTexto) filtroJogoTexto.value = '';
      } else if (val === 'outro') {
        if (filtroJogoTexto) {
          filtroJogoTexto.value = '';
          filtroJogoTexto.focus();
        }
      } else {
        if (filtroJogoTexto) {
          filtroJogoTexto.value = mapaJogosPadrao[val] || val;
        }
      }
      buscarTorneios();
    });
  }

  // Evento ao digitar no campo de texto de Jogo
  if (filtroJogoTexto) {
    filtroJogoTexto.addEventListener('input', () => {
      const texto = filtroJogoTexto.value.trim().toLowerCase();
      if (!texto) {
        if (filtroJogo) filtroJogo.value = 'todos';
      } else {
        let encontrouChave = null;
        for (const [chave, nomeAmigavel] of Object.entries(mapaJogosPadrao)) {
          if (nomeAmigavel.toLowerCase() === texto || chave === texto) {
            encontrouChave = chave;
            break;
          }
        }
        if (filtroJogo) {
          filtroJogo.value = encontrouChave || 'outro';
        }
      }
      dispararBuscaComDebounce();
    });
  }

  // Eventos dos outros filtros
  if (filtroBusca) {
    filtroBusca.addEventListener('input', dispararBuscaComDebounce);
  }
  if (filtroCategoria) {
    filtroCategoria.addEventListener('change', buscarTorneios);
  }
  if (filtroPlataforma) {
    filtroPlataforma.addEventListener('change', buscarTorneios);
  }
  if (filtroStatus) {
    filtroStatus.addEventListener('change', buscarTorneios);
  }

  // Se veio parâmetro na URL (?busca=...)
  const urlParams = new URLSearchParams(window.location.search);
  const termoInicial = urlParams.get('busca');
  if (termoInicial && filtroBusca) {
    filtroBusca.value = termoInicial;
  }

  // Carga inicial dos torneios diretamente do Supabase
  buscarTorneios();
});
