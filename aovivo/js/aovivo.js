// ==============================================================================
// VERSUSHUB - PÁGINA DE TORNEIOS AO VIVO
// Sincronização dinâmica via Supabase e interrupção do carregamento infinito
// ==============================================================================

import { supabase } from '/supabaseClient.js';

let cacheTorneiosAoVivo = [];

/**
 * Escapa strings HTML para segurança contra XSS
 */
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Interrompe a tela de carregamento imediatamente
 */
function fecharLoader() {
  const loader = document.getElementById('aovivoLoader');
  if (loader) {
    loader.style.display = 'none';
  }
}

/**
 * Renderiza os cards de torneios ao vivo ou o estado neutro/vazio
 */
function renderizarTorneiosAoVivo(torneios, termoBusca = '') {
  const container = document.getElementById('listaAoVivo');
  if (!container) return;

  const termo = termoBusca.trim().toLowerCase();
  const filtrados = torneios.filter(t => {
    if (!termo) return true;
    const nome = (t.nome || '').toLowerCase();
    const jogo = (t.jogo || '').toLowerCase();
    return nome.includes(termo) || jogo.includes(termo);
  });

  container.innerHTML = '';

  if (filtrados.length === 0) {
    container.innerHTML = `
      <div class="empty-aovivo-container" style="grid-column: 1 / -1;">
        <i class="fa-solid fa-tower-broadcast main-icon"></i>
        <h2>Nenhuma transmissão ao vivo no momento</h2>
        <p>${termo ? 'Nenhuma transmissão corresponde aos termos da sua pesquisa.' : 'Não há torneios com transmissão ao vivo ativa neste instante. Acompanhe os próximos campeonatos ou explore todos os torneios disponíveis.'}</p>
        <div class="empty-aovivo-actions">
          <a href="/pagina_inicial/torneios.html" class="btn-aovivo-action-primary">
            <i class="fa-solid fa-trophy"></i> Ver Todos os Torneios
          </a>
          <a href="/gerenciartorneios/gerentornindex.html" class="btn-aovivo-action-secondary">
            <i class="fa-solid fa-file-invoice"></i> Gerenciar Meus Torneios
          </a>
        </div>
      </div>
    `;
    return;
  }

  filtrados.forEach(torneio => {
    const card = document.createElement('article');
    card.className = 'card-torneio ao-vivo';
    card.setAttribute('data-nome', torneio.nome || '');

    const banner = torneio.banner || torneio.imagem || '/images/cerradocup.jpg';
    const nome = torneio.nome || 'Torneio Ao Vivo';
    // O campo "jogo" já costuma vir como "Valorant • FPS / Tiro • PC"; só acrescenta
    // categoria e plataforma quando ainda não estão no texto (evita repetir)
    const partesJogo = String(torneio.jogo || 'Competitivo').split('•').map(t => t.trim()).filter(Boolean);
    [torneio.categoria, torneio.plataforma].forEach(extra => {
      const valor = String(extra || '').trim();
      if (valor && !partesJogo.some(p => p.toLowerCase().includes(valor.toLowerCase()))) partesJogo.push(valor);
    });
    const jogoInfo = partesJogo.join(' • ');

    // A data já pode vir como "Início: 25/01/2027 às 12h"
    const dataLimpa = String(torneio.data || '').replace(/^\s*início:\s*/i, '').trim();
    const dataInfo = dataLimpa ? `Início: ${dataLimpa}` : 'Transmissão em andamento';

    // Link da live da partida e página do torneio
    const linkExterno = isLinkExterno(torneio.transmissao_url);
    const streamUrl = linkExterno ? torneio.transmissao_url.trim() : '';
    const detalhesUrl = `/torneio/custom.html?id=${encodeURIComponent(torneio.id)}`;

    card.innerHTML = `
      <div class="badge-ao-vivo">
        <span class="dot"></span> Ao vivo
      </div>
      <img referrerpolicy="no-referrer" src="${escapeHtml(banner)}" alt="${escapeHtml(nome)}">
      <div class="card-info">
        <h2>${escapeHtml(nome)}</h2>
        <p class="jogo">Jogo: ${escapeHtml(jogoInfo)}</p>
        <p class="data">${escapeHtml(dataInfo)}</p>
        <div class="aovivo-acoes">
          ${linkExterno ? `
            <a href="${escapeHtml(streamUrl)}" target="_blank" rel="noopener noreferrer" class="btn-assistir">
              <i class="fa-solid fa-play"></i> Assistir agora
            </a>
          ` : ''}
          <a href="${escapeHtml(detalhesUrl)}" class="btn-ver-detalhes-aovivo">
            <i class="fa-solid fa-trophy"></i> Ver detalhes
          </a>
        </div>
      </div>
    `;

    container.appendChild(card);
  });
}

/**
 * Um torneio está ao vivo quando alguma partida dele tem link de transmissão e
 * ainda não tem vencedor. Quem calcula isso é recalcularEAtualizarStatusTorneio
 * (torneio/js/brackets.js), que grava status = 'Ao Vivo' no torneio.
 * Obs.: 'Em Andamento' usa a mesma classe visual, mas NÃO significa ao vivo.
 */
function isTorneioAoVivo(t) {
  if (!t) return false;
  const status = (t.status || '').toLowerCase();
  if (status.includes('encerrad') || status.includes('finalizado')) return false;
  return status.includes('ao vivo') || t.ao_vivo === true || t.ao_vivo === 'true' || t.transmissao_status === 'ao_vivo';
}

function isLinkExterno(url) {
  return /^https?:\/\//i.test(String(url || '').trim());
}

/**
 * Busca no Supabase os torneios ao vivo e o link da partida que está sendo transmitida
 */
async function buscarTorneiosAoVivo() {
  let listaDb = [];
  let falhou = false;

  try {
    // select('*'): pedir colunas específicas falhava quando alguma não existia no banco
    const { data, error } = await supabase
      .from('torneios')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      falhou = true;
      console.warn('Aviso ao consultar torneios no Supabase:', error);
    } else if (Array.isArray(data)) {
      listaDb = data.filter(isTorneioAoVivo);
    }

    // Link da transmissão: o da partida com link e ainda sem vencedor
    if (listaDb.length > 0) {
      const { data: partidas, error: errP } = await supabase
        .from('partidas')
        .select('torneio_id, link_transmissao, vencedor_id, rodada, numero_partida')
        .in('torneio_id', listaDb.map(t => String(t.id)));

      if (errP) {
        console.warn('Aviso ao consultar partidas ao vivo:', errP);
      } else {
        (partidas || [])
          .filter(p => isLinkExterno(p.link_transmissao) && !String(p.vencedor_id || '').trim())
          .sort((x, y) => (x.rodada || 0) - (y.rodada || 0) || (x.numero_partida || 0) - (y.numero_partida || 0))
          .forEach(p => {
            const t = listaDb.find(tt => String(tt.id) === String(p.torneio_id));
            if (t && !t.transmissao_url) t.transmissao_url = p.link_transmissao.trim();
          });
      }
    }
  } catch (err) {
    falhou = true;
    console.error('Falha ao conectar com Supabase em buscarTorneiosAoVivo:', err);
  } finally {
    fecharLoader();
  }

  // Cópia do navegador só quando o banco não respondeu (senão mostraria dados antigos)
  if (falhou) {
    try {
      const locais = JSON.parse(localStorage.getItem('vh_createdTournaments') || '[]');
      locais.forEach(loc => {
        if (isTorneioAoVivo(loc) && !listaDb.some(t => String(t.id) === String(loc.id))) {
          listaDb.unshift(loc);
        }
      });
    } catch (err) {
      console.warn('Erro ao ler torneios locais:', err);
    }
  }

  cacheTorneiosAoVivo = listaDb;
  renderizarTorneiosAoVivo(cacheTorneiosAoVivo);
}

// Configura busca no input do Header
function configurarBuscaHeader() {
  const searchInput = document.getElementById('searchInput');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      renderizarTorneiosAoVivo(cacheTorneiosAoVivo, searchInput.value);
    });
  }
}

/**
 * Tempo real: quando um torneio entra ou sai do ar (status muda, ou uma partida
 * ganha link/vencedor), a lista se atualiza sozinha. O Supabase só envia algo
 * quando esses dados mudam.
 */
function iniciarTempoRealAoVivo() {
  if (typeof supabase.channel !== 'function') return;
  let timer = null;
  const atualizar = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      await buscarTorneiosAoVivo();
      const busca = document.getElementById('searchInput');
      if (busca && busca.value) renderizarTorneiosAoVivo(cacheTorneiosAoVivo, busca.value);
    }, 800);
  };
  try {
    const canal = supabase
      .channel('aovivo-lista')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'torneios' }, atualizar)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'partidas' }, atualizar)
      .subscribe();
    window.addEventListener('pagehide', () => {
      try { supabase.removeChannel(canal); } catch (e) {}
    });
  } catch (err) {
    console.warn('[VersusHub Ao Vivo] Tempo real indisponível:', err);
  }
}

function iniciarPaginaAoVivo() {
  configurarBuscaHeader();
  buscarTorneiosAoVivo();
  iniciarTempoRealAoVivo();
}

// Inicialização segura após o carregamento do DOM
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', iniciarPaginaAoVivo);
} else {
  iniciarPaginaAoVivo();
}
