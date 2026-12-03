// /ranking.js
import { supabase, carregarPlanosPagos, nomeComPlanoHTML } from '/supabaseClient.js';

export function safeNum(val) {
  if (val === null || val === undefined || val === '') return 0;
  const n = Number(val);
  return isNaN(n) ? 0 : n;
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function normalizeText(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .toString()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim();
}

function resolvePlayerAvatar(u) {
  const customAvatar = (u.avatar || '').trim();
  if (customAvatar && customAvatar !== '/image/boneco_logo_ofc.png') {
    return customAvatar;
  }
  return '/image/boneco_logo_ofc.png';
}

// Estado global do Ranking
let currentTab = 'jogadores'; // 'jogadores' | 'equipes'
let sortedPlayers = [];
let sortedTeams = [];
let currentSortedList = [];
let currentLoggedUser = null;
let planosPagos = new Map(); // e-mail/id -> { plano, cor } (selo e cor do nome)

// Elementos do DOM
let podiumContainer = null;
let tableContainer = null;
let tableHeaderRow = null;
let searchInput = null;
let tabJogadoresBtn = null;
let tabEquipesBtn = null;

// ==============================================================================
// RENDERIZAÇÃO DO PODIUM (TOP 3) DIRETO DOS DADOS DA VIEW
// ==============================================================================
/**
 * Só entra no pódio quem já tem pontos. Antes, com todos zerados, alguém
 * aparecia como "Líder Supremo" com 0 pts.
 */
function quantidadeNoPodio(items) {
  return Math.min(3, (items || []).filter(i => Number(i.points) > 0).length);
}

function renderPodium(items) {
  if (!podiumContainer) return;
  podiumContainer.innerHTML = '';

  const top3 = items.slice(0, quantidadeNoPodio(items));
  if (!top3.length) {
    podiumContainer.setAttribute('aria-busy', 'false');
    if (!items.length) {
      podiumContainer.style.display = 'none';
      return;
    }
    const isTeam = currentTab === 'equipes';
    podiumContainer.style.display = 'flex';
    const aviso = document.createElement('div');
    aviso.className = 'ranking-podio-vazio';
    aviso.innerHTML = `
      <i class="fa-solid fa-trophy" aria-hidden="true"></i>
      <strong>O pódio ainda está vazio</strong>
      <span>Nenhum${isTeam ? 'a equipe' : ' jogador'} pontuou ainda. Os três primeiros aparecem aqui assim que um torneio for encerrado. Que tal disputar um?</span>
      <a href="/pagina_inicial/torneios.html">Ver torneios abertos</a>
    `;
    podiumContainer.appendChild(aviso);
    return;
  }
  podiumContainer.style.display = 'flex';
  podiumContainer.setAttribute('aria-busy', 'false');

  // Mapeamento visual das 3 posições: 2º (esquerda), 1º (centro/destaque), 3º (direita)
  const orderConfig = [
    { pos: 2, cssClass: 'second', title: 'Vice-Campeão' },
    { pos: 1, cssClass: 'first', title: 'Líder Supremo' },
    { pos: 3, cssClass: 'third', title: 'Terceiro Lugar' }
  ];

  orderConfig.forEach(cfg => {
    const itemIndex = cfg.pos - 1;
    const item = top3[itemIndex];
    if (!item) return;

    const card = document.createElement('div');
    card.className = `podium-card ${cfg.cssClass}`;

    const isTeam = currentTab === 'equipes';
    const avatarImg = escapeHtml(isTeam ? (item.logo || '/image/logo.png') : item.avatar);
    const fallbackImg = escapeHtml(isTeam ? '/image/logo.png' : '/image/boneco_logo_ofc.png');
    const escapedNome = escapeHtml(item.nome);
    const nomeHtml = nomeComPlanoHTML(item.nome, isTeam ? {} : infoDoJogador(item));
    const escapedTag = item.tag ? `[${escapeHtml(item.tag)}] ` : '';
    const escapedTitle = escapeHtml(cfg.title);
    const escapedPoints = escapeHtml(item.points);
    const escapedDisputed = escapeHtml(item.stats.disputed);

    const middleStatLabel = isTeam ? 'Títulos' : 'Vitórias';
    const middleStatValue = escapeHtml(isTeam ? item.stats.won : item.stats.wins);
    const winRate = item.winRate !== undefined ? item.winRate : 0;

    card.innerHTML = `
      <div class="podium-rank-badge">
        ${cfg.cssClass === 'first' ? '<i class="fa-solid fa-crown" style="color: inherit;"></i>' : cfg.pos}
      </div>
      <div class="podium-avatar-wrapper">
        <img referrerpolicy="no-referrer" src="${avatarImg}" alt="${escapedNome}" class="podium-avatar" onerror="this.onerror=null; this.src='${fallbackImg}';" />
      </div>
      <h3 class="podium-name">${nomeHtml}</h3>
      <p class="podium-title">${escapedTag}${escapedTitle}</p>
      <div class="podium-score">${escapedPoints} pts</div>
      
      <div class="podium-stats-micro">
        <div class="podium-stat-item">
          <span class="podium-stat-label">Torneios</span>
          <span class="podium-stat-value">${escapedDisputed}</span>
        </div>
        <div class="podium-stat-item">
          <span class="podium-stat-label">${middleStatLabel}</span>
          <span class="podium-stat-value" style="color: #4ade80;">${middleStatValue}</span>
        </div>
        <div class="podium-stat-item">
          <span class="podium-stat-label">Aprov.</span>
          <span class="podium-stat-value">${winRate}%</span>
        </div>
      </div>
    `;

    card.addEventListener('click', () => {
      window.location.href = item.link;
    });

    podiumContainer.appendChild(card);
  });
}

// ==============================================================================
// RENDERIZAÇÃO DA TABELA (4º EM DIANTE OU RESULTADOS BUSCADOS)
// ==============================================================================
function renderTableList(items, isFiltered = false) {
  if (!tableContainer) return;
  tableContainer.setAttribute('aria-busy', 'false');
  tableContainer.innerHTML = '';

  const isTeam = currentTab === 'equipes';
  const startIndex = isFiltered ? 0 : quantidadeNoPodio(items);
  const listToShow = items.slice(startIndex);

  if (listToShow.length === 0) {
    if (isFiltered) {
      tableContainer.innerHTML = `
        <div class="ranking-no-results">
          <i class="fa-solid fa-magnifying-glass" style="font-size: 32px; color: #ff7300; margin-bottom: 12px; display: block;"></i>
          Nenhum ${isTeam ? 'time' : 'jogador'} encontrado com este termo de busca.
        </div>
      `;
    } else if (items.length === 0) {
      tableContainer.innerHTML = `
        <div class="ranking-no-results" style="color: #9cb1cf; padding: 24px;">
          <i class="fa-solid fa-users-slash" style="font-size: 32px; color: #ff7300; margin-bottom: 12px; display: block;"></i>
          Nenhum ${isTeam ? 'time registrado' : 'jogador com inscrições confirmadas'} no momento.
        </div>
      `;
    } else {
      tableContainer.innerHTML = `
        <div class="ranking-no-results" style="color: #9cb1cf; padding: 24px;">
          <i class="fa-solid fa-trophy" style="font-size: 28px; color: #ff7300; margin-bottom: 12px; display: block;"></i>
          Todos os participantes classificados estão atualmente no pódio acima.
        </div>
      `;
    }
    return;
  }

  listToShow.forEach((item, index) => {
    const originalRank = currentSortedList.findIndex(x => x.id === item.id) + 1 || (index + 1);

    const isCurrentUser = Boolean(
      !isTeam && currentLoggedUser && (
        (currentLoggedUser.id && item.id === currentLoggedUser.id) ||
        (currentLoggedUser.email && item.email && normalizeText(item.email) === normalizeText(currentLoggedUser.email))
      )
    );

    const row = document.createElement('div');
    row.className = 'leaderboard-row' + (isCurrentUser ? ' current-user' : '');

    const winRate = item.winRate !== undefined ? item.winRate : 0;
    let winRateClass = 'mid';
    if (winRate >= 70) winRateClass = 'high';
    else if (winRate < 50) winRateClass = 'low';

    const avatarSrc = escapeHtml(isTeam ? (item.logo || '/image/logo.png') : item.avatar);
    const fallbackSrc = escapeHtml(isTeam ? '/image/logo.png' : '/image/boneco_logo_ofc.png');

    // Jogadores: mostra a região, nunca o e-mail (dado pessoal, não deve ficar público)
    const rawSubTitle = isTeam ? (item.tag ? `[${item.tag}] ${item.jogos || 'E-Sports'}` : (item.jogos || 'E-Sports')) : (item.regiao || 'Brasil');
    const subTitle = escapeHtml(rawSubTitle);
    const escapedNome = escapeHtml(item.nome);
    const nomeHtml = nomeComPlanoHTML(item.nome, isTeam ? {} : infoDoJogador(item));
    const escapedPoints = escapeHtml(item.points);
    const escapedDisputed = escapeHtml(item.stats.disputed);
    const escapedLeader = escapeHtml(item.leaderName || 'Líder');
    const escapedWon = escapeHtml(item.stats.won);
    const escapedWins = escapeHtml(item.stats.wins);
    const escapedLosses = escapeHtml(item.stats.losses);

    const col5 = isTeam ? `<div class="player-stat" style="color: #4ade80;">${escapedWon}</div>` : `<div class="player-stat" style="color: #4ade80;">${escapedWins}</div>`;
    const col6 = isTeam ? `<div class="player-stat" style="color: #9cb1cf; font-size: 13px;">${escapedLeader}</div>` : `<div class="player-stat" style="color: #f97373;">${escapedLosses}</div>`;

    row.innerHTML = `
      <div class="player-rank">#${originalRank}</div>
      <div class="player-identity">
        <img referrerpolicy="no-referrer" src="${avatarSrc}" alt="${escapedNome}" class="player-img" onerror="this.onerror=null; this.src='${fallbackSrc}';" />
        <div class="player-name-wrapper">
          <span class="player-name">
            ${nomeHtml}
            ${isCurrentUser ? '<span class="player-badge">VOCÊ</span>' : ''}
          </span>
          <span style="font-size: 11px; color: #6b7280; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 180px;">${subTitle}</span>
        </div>
      </div>
      <div class="player-points" style="color: #ff7300;">${escapedPoints} pts</div>
      <div class="player-stat">${escapedDisputed}</div>
      ${col5}
      ${col6}
      <div class="player-winrate ${winRateClass}">${winRate}%</div>
      <div class="player-action">
        <button type="button" aria-label="${isTeam ? 'Ver equipe completa' : 'Ver perfil completo'}" title="${isTeam ? 'Ver equipe completa' : 'Ver perfil completo'}">
          <i class="fa-solid fa-arrow-right"></i>
        </button>
      </div>
    `;

    row.addEventListener('click', () => {
      window.location.href = item.link;
    });

    tableContainer.appendChild(row);
  });
}

// ==============================================================================
// FILTRAGEM E BUSCA DINÂMICA
// ==============================================================================
function matchesSearch(item, rawTerm) {
  if (!rawTerm) return true;
  const term = normalizeText(rawTerm);
  if (!term) return true;

  const nome = normalizeText(item.nome);
  const tag = normalizeText(item.tag || '');
  const leader = normalizeText(item.leaderName || '');
  const jogos = normalizeText(item.jogos || '');

  // A busca não usa o e-mail: não deve dar para descobrir quem é quem pelo e-mail
  if (nome.includes(term) || tag.includes(term) || leader.includes(term) || jogos.includes(term)) {
    return true;
  }

  const words = term.split(/\s+/).filter(Boolean);
  if (words.length > 1) {
    const combined = `${nome} ${tag} ${leader} ${jogos}`;
    return words.every(w => combined.includes(w));
  }

  return false;
}

function applySearchFilter(term) {
  const trimmed = (term || '').trim();

  if (trimmed === '') {
    if (podiumContainer) podiumContainer.style.display = 'flex';
    renderPodium(currentSortedList);
    renderTableList(currentSortedList, false);
  } else {
    const filtered = currentSortedList.filter(item => matchesSearch(item, trimmed));
    if (podiumContainer) podiumContainer.style.display = 'none';
    renderTableList(filtered, true);
  }
}

// ==============================================================================
// ALTERNÂNCIA DE ABAS: JOGADORES VS EQUIPES
// ==============================================================================
function updateTableHeader() {
  if (!tableHeaderRow) return;
  if (currentTab === 'jogadores') {
    tableHeaderRow.innerHTML = `
      <div>Rank</div>
      <div>Jogador</div>
      <div>Pontos</div>
      <div>Torneios</div>
      <div>Vitórias</div>
      <div>Derrotas</div>
      <div>Aprov.</div>
      <div>Perfil</div>
    `;
  } else {
    tableHeaderRow.innerHTML = `
      <div>Rank</div>
      <div>Equipe</div>
      <div>Pontos</div>
      <div>Torneios</div>
      <div>Títulos</div>
      <div>Líder</div>
      <div>Aprov.</div>
      <div>Ver Equipe</div>
    `;
  }
}

function switchTab(newTab) {
  if (currentTab === newTab) return;
  currentTab = newTab;

  if (tabJogadoresBtn && tabEquipesBtn) {
    if (currentTab === 'jogadores') {
      tabJogadoresBtn.classList.add('active');
      tabEquipesBtn.classList.remove('active');
      if (searchInput) searchInput.placeholder = 'Buscar player pelo nome ou tag...';
      currentSortedList = [...sortedPlayers];
    } else {
      tabEquipesBtn.classList.add('active');
      tabJogadoresBtn.classList.remove('active');
      if (searchInput) searchInput.placeholder = 'Buscar equipe por nome, tag ou líder...';
      currentSortedList = [...sortedTeams];
    }
  }

  updateTableHeader();
  const currentSearch = searchInput ? searchInput.value : '';
  applySearchFilter(currentSearch);
}



// ==============================================================================
// ==============================================================================
// CONSULTA COMPLETA DOS JOGADORES E EQUIPES NO SUPABASE (LEITURA UNIFICADA)
// ==============================================================================
// Plano e cor do nome do jogador ({} no Grátis: sem selo e sem cor)
function infoDoJogador(item) {
  return (item.email && planosPagos.get(String(item.email).toLowerCase().trim())) || planosPagos.get(String(item.id || '')) || {};
}

async function loadRealRankingData() {
  // Planos pagos (selo ao lado do nome) carregam junto com o resto
  const planosPromise = carregarPlanosPagos();

  // 1. Recupera usuário logado no navegador
  try {
    const rawLogged = localStorage.getItem('vh_loggedUser');
    if (rawLogged) {
      currentLoggedUser = JSON.parse(rawLogged);
    }
  } catch (e) {}

  // 2. Busca lista de jogadores diretamente da tabela 'usuarios' (unificado com perfil.js)
  let playersList = [];
  try {
    const { data: dbUsers, error: usersErr } = await supabase
      .from('usuarios')
      .select('id, nome, email, avatar, stats, regiao');

    if (usersErr) {
      console.warn('Aviso ao consultar usuarios para o ranking:', usersErr?.message || usersErr);
    }

    playersList = (dbUsers || []).map(usuario => {
      let statsObj = usuario.stats || {};
      if (typeof statsObj === 'string') {
        try { statsObj = JSON.parse(statsObj); } catch { statsObj = {}; }
      }

      // Leitura unificada (idêntica ao perfil.js)
      const points = safeNum(statsObj?.points ?? statsObj?.pontos ?? usuario.pontos ?? usuario.pontuacao_total ?? 0);
      const v = safeNum(statsObj?.wins ?? statsObj?.vitorias ?? usuario.vitorias ?? 0);
      const d = safeNum(statsObj?.losses ?? statsObj?.derrotas ?? usuario.derrotas ?? 0);
      const disputed = safeNum(statsObj?.disputed ?? statsObj?.torneios_disputados ?? usuario.torneios_disputados ?? 0);
      const won = safeNum(statsObj?.won ?? statsObj?.primeiro_lugar ?? 0);
      const totalPartidas = v + d;
      const winRate = totalPartidas > 0 ? Math.round((v / totalPartidas) * 100) : (disputed > 0 ? 100 : 0);

      return {
        id: String(usuario.id || ''),
        nome: usuario.nome || (usuario.email ? usuario.email.split('@')[0] : 'Jogador'),
        email: usuario.email || '',
        regiao: usuario.regiao || 'Brasil',
        avatar: resolvePlayerAvatar(usuario),
        logo: '/image/logo.png',
        tag: usuario.tag || '',
        link: `/perfil/perfil-publico.html?id=${encodeURIComponent(usuario.id || usuario.email || '')}`,
        points,
        winRate,
        stats: { disputed, won, wins: v, losses: d }
      };
    });
  } catch (err) {
    console.warn('Erro ao processar dados de jogadores:', err);
  }

  // Ordenação idêntica ao perfil.js: por pontos e vitórias
  playersList.sort((a, b) => b.points - a.points || b.stats.wins - a.stats.wins || (a.nome || '').localeCompare(b.nome || ''));
  sortedPlayers = playersList;

  // 3. Busca lista de equipes diretamente da tabela 'equipes' (unificado com campos reais)
  let teamsList = [];
  try {
    const { data: dbTeams, error: teamsErr } = await supabase
      .from('equipes')
      .select('id, nome, tag, logo, leaderName, leaderEmail, torneiosGanhos, jogos');

    if (teamsErr) {
      console.warn('Aviso ao consultar equipes para o ranking:', teamsErr?.message || teamsErr);
    }

    if (Array.isArray(dbTeams) && dbTeams.length > 0) {
      teamsList = dbTeams.filter(Boolean).map(eq => {
        let torneiosGanhosArr = eq.torneiosGanhos || [];
        if (typeof torneiosGanhosArr === 'string') {
          try { torneiosGanhosArr = JSON.parse(torneiosGanhosArr); } catch { torneiosGanhosArr = []; }
        }
        if (!Array.isArray(torneiosGanhosArr)) {
          const rawWon = safeNum(eq.torneiosGanhos);
          torneiosGanhosArr = [];
          for (let i = 0; i < rawWon; i++) {
            torneiosGanhosArr.push({ colocacao: '1º Lugar' });
          }
        }

        let titulos = 0;
        let vices = 0;
        let pontos = 0;

        torneiosGanhosArr.forEach(t => {
          const coloc = String(t.colocacao || t.posicao || '').toLowerCase();
          if (coloc.includes('1') || coloc.includes('campe') || !coloc) {
            titulos++;
            pontos += 500;
          } else if (coloc.includes('2') || coloc.includes('vice')) {
            vices++;
            pontos += 250;
          } else {
            pontos += 100;
          }
        });

        const disputed = Math.max(torneiosGanhosArr.length, titulos + vices);
        const winRate = disputed > 0 ? Math.round((titulos / disputed) * 100) : 0;
        const leader = eq.leaderName || eq.leader_name || (eq.leaderEmail ? eq.leaderEmail.split('@')[0] : 'Líder');

        return {
          id: String(eq.id || ''),
          nome: eq.nome || 'Equipe',
          tag: eq.tag || '',
          avatar: eq.logo || '/image/logo.png',
          logo: eq.logo || '/image/logo.png',
          jogos: eq.jogos || 'Geral',
          leaderName: leader,
          leaderEmail: eq.leaderEmail || '',
          link: `/equipes/template_equipe.html?id=${encodeURIComponent(eq.id || '')}`,
          points: pontos,
          winRate,
          stats: {
            disputed,
            won: titulos,
            wins: titulos,
            losses: Math.max(0, disputed - titulos)
          }
        };
      });
    }
  } catch (teamsErr) {
    console.warn('Erro ao processar dados de equipes:', teamsErr);
  }

  // Ordena lista de equipes por pontos e títulos/vitórias
  teamsList.sort((a, b) => b.points - a.points || b.stats.won - a.stats.won || b.stats.wins - a.stats.wins || (a.nome || '').localeCompare(b.nome || ''));
  sortedTeams = teamsList;

  // 4. Fallback resiliente e seguro com cache local (vh_loggedUser e vh_createdTeams) para nunca deixar a tela em branco
  if (!sortedPlayers || sortedPlayers.length === 0) {
    try {
      const rawLogged = localStorage.getItem('vh_loggedUser');
      if (rawLogged) {
        const u = JSON.parse(rawLogged);
        if (u && (u.nome || u.email)) {
          const statsObj = u.stats || {};
          const pts = safeNum(statsObj?.points ?? statsObj?.pontos ?? u.pontos ?? 0);
          const v = safeNum(statsObj?.wins ?? statsObj?.vitorias ?? u.vitorias ?? 0);
          const d = safeNum(statsObj?.losses ?? statsObj?.derrotas ?? u.derrotas ?? 0);
          const disp = safeNum(statsObj?.disputed ?? u.torneios_disputados ?? 0);
          const won = safeNum(statsObj?.won ?? u.primeiro_lugar ?? 0);
          const totalPartidas = v + d;
          const taxa = totalPartidas > 0 ? Math.round((v / totalPartidas) * 100) : 0;

          sortedPlayers.push({
            id: String(u.id || u.email || '1'),
            nome: u.nome || (u.email ? u.email.split('@')[0] : 'Jogador'),
            email: u.email || '',
            avatar: resolvePlayerAvatar(u),
            tag: u.tag || '',
            link: `/perfil/perfil-publico.html?id=${encodeURIComponent(u.id || u.email || '')}`,
            points: pts,
            winRate: taxa,
            stats: { disputed: disp, won, wins: v, losses: d }
          });
        }
      }
    } catch (eFb) {
      console.warn('Aviso no fallback local de jogadores:', eFb);
    }
  }

  if (!sortedTeams || sortedTeams.length === 0) {
    try {
      const localTeams = JSON.parse(localStorage.getItem('vh_createdTeams') || '[]');
      if (Array.isArray(localTeams) && localTeams.length > 0) {
        localTeams.forEach(eq => {
          sortedTeams.push({
            id: String(eq.id || ''),
            nome: eq.nome || 'Equipe',
            tag: eq.tag || '',
            logo: eq.logo || '/image/logo.png',
            jogos: eq.jogos || 'Geral',
            leaderName: eq.leaderName || 'Líder',
            leaderEmail: eq.leaderEmail || '',
            link: `/equipes/template_equipe.html?id=${encodeURIComponent(eq.id || '')}`,
            points: safeNum(eq.points ?? eq.pontos ?? 0),
            winRate: safeNum(eq.winRate ?? eq.aproveitamento ?? 0),
            stats: { disputed: 0, won: 0, wins: 0, losses: 0 }
          });
        });
      }
    } catch (eFbEq) {
      console.warn('Aviso no fallback local de equipes:', eFbEq);
    }
  }

  // Sincroniza usuário autenticado atual se não constar na lista remota
  if (currentLoggedUser && (currentLoggedUser.email || currentLoggedUser.id) && sortedPlayers.length > 0) {
    const exists = sortedPlayers.some(p => 
      (currentLoggedUser.id && p.id === String(currentLoggedUser.id)) ||
      (currentLoggedUser.email && p.email && normalizeText(p.email) === normalizeText(currentLoggedUser.email))
    );
    if (!exists && currentLoggedUser.nome) {
      const sObj = currentLoggedUser.stats || {};
      const pts = safeNum(sObj?.points ?? sObj?.pontos ?? currentLoggedUser.pontos ?? 0);
      const v = safeNum(sObj?.wins ?? sObj?.vitorias ?? currentLoggedUser.vitorias ?? 0);
      const d = safeNum(sObj?.losses ?? sObj?.derrotas ?? currentLoggedUser.derrotas ?? 0);
      const disp = safeNum(sObj?.disputed ?? currentLoggedUser.torneios_disputados ?? 0);
      const won = safeNum(sObj?.won ?? currentLoggedUser.primeiro_lugar ?? 0);
      const tot = v + d;
      const wr = tot > 0 ? Math.round((v / tot) * 100) : 0;

      sortedPlayers.push({
        id: String(currentLoggedUser.id || currentLoggedUser.email || ''),
        nome: currentLoggedUser.nome,
        email: currentLoggedUser.email || '',
        avatar: resolvePlayerAvatar(currentLoggedUser),
        tag: currentLoggedUser.tag || '',
        link: `/perfil/perfil-publico.html?id=${encodeURIComponent(currentLoggedUser.id || currentLoggedUser.email || '')}`,
        points: pts,
        winRate: wr,
        stats: { disputed: disp, won, wins: v, losses: d }
      });
      sortedPlayers.sort((a, b) => b.points - a.points || b.stats.wins - a.stats.wins || b.stats.disputed - a.stats.disputed || (a.nome || '').localeCompare(b.nome || ''));
    }
  }

  planosPagos = await planosPromise;

  currentSortedList = currentTab === 'jogadores' ? [...sortedPlayers] : [...sortedTeams];
}

// ==============================================================================
// INICIALIZAÇÃO DA PÁGINA
// ==============================================================================
async function initRanking() {
  podiumContainer = document.getElementById('podiumContainer');
  tableContainer  = document.getElementById('leaderboardTableBody');
  tableHeaderRow  = document.getElementById('leaderboardHeaderRow');
  searchInput     = document.getElementById('rankingSearch');
  tabJogadoresBtn = document.getElementById('tabJogadores');
  tabEquipesBtn   = document.getElementById('tabEquipes');

  if (tableContainer) {
    tableContainer.innerHTML = `
      <div class="ranking-no-results" style="color: #9cb1cf; padding: 32px 16px;">
        <i class="fa-solid fa-circle-notch fa-spin" style="font-size: 32px; color: #ff7300; margin-bottom: 14px; display: block;"></i>
        Carregando Ranking...
      </div>
    `;
  }

  // Configura botões de alternância de abas
  if (tabJogadoresBtn) {
    tabJogadoresBtn.addEventListener('click', () => switchTab('jogadores'));
  }
  if (tabEquipesBtn) {
    tabEquipesBtn.addEventListener('click', () => switchTab('equipes'));
  }

  // Executa o carregamento das estatísticas diretas das views no banco
  await loadRealRankingData();

  // Configura ouvintes do input de pesquisa
  const handleSearchEvent = (val) => {
    applySearchFilter(val);
  };

  if (searchInput) {
    ['input', 'keyup', 'change', 'search'].forEach(evtType => {
      searchInput.addEventListener(evtType, () => handleSearchEvent(searchInput.value));
    });
  }

  // Trata parâmetros de URL caso haja busca prévia
  const urlParams = new URLSearchParams(window.location.search);
  const tipoParam = urlParams.get('tipo');
  if (tipoParam === 'equipes') {
    switchTab('equipes');
  } else {
    updateTableHeader();
  }

  const buscaUrl = urlParams.get('busca');
  const initialTerm = (searchInput && searchInput.value) ? searchInput.value : (buscaUrl || '');
  if (searchInput && initialTerm) {
    searchInput.value = initialTerm;
  }

  if (initialTerm) {
    applySearchFilter(initialTerm);
  } else {
    renderPodium(currentSortedList);
    renderTableList(currentSortedList, false);
  }
}

// Inicializa quando o DOM estiver pronto
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initRanking);
} else {
  initRanking();
}
