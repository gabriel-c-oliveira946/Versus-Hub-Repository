// ===================================
//  AUTENTICAÇÃO & ELEMENTOS DO HEADER
// ===================================

// Link de "esqueci minha senha" que chegou fora da página de login (por exemplo,
// quando o Supabase usa o Site URL, que aponta para a página inicial): leva para
// o login mantendo o token, para a tela de nova senha abrir.
(function encaminharRecuperacaoDeSenha() {
  try {
    const { pathname, search, hash } = window.location;
    const ehRecuperacao = /(^|[#&?])type=recovery(&|$)/.test(hash) || /(^|[?&])type=recovery(&|$)/.test(search);
    if (ehRecuperacao && !pathname.startsWith('/login/')) {
      window.location.replace('/login/login.html' + search + hash);
    }
  } catch (e) {}
})();

// Limpeza preventiva total de torneios e equipes estáticos






const btEntrar = document.getElementById("btentrar");
const btCadastrar = document.getElementById("btcadastrar");
const userBtn = document.getElementById("userBtn");
const menuUser = document.getElementById("menuUser");
const userIconDiv = document.querySelector(".user-icon");

// Precarrega o cliente Supabase assim que o script for lido
let _supabaseClientPromise = null;
function getSupabase() {
  if (!_supabaseClientPromise) {
    _supabaseClientPromise = import('/supabaseClient.js').then(m => m.supabase);
  }
  return _supabaseClientPromise;
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Linha de informações do card de torneio: "Jogo • Categoria • Plataforma • Data",
// com a data no formato curto "22/02/2027 · 22h02" (o banco guarda o texto
// "Início: 22/02/2027 às 22h02"; outros formatos aparecem como estão).
const VH_CATEGORIAS_CARD = { fps: 'FPS / Tiro', moba: 'MOBA', 'battle-royale': 'Battle Royale', esportes: 'Esportes', luta: 'Luta', cartas: 'Card Game', outros: 'Outros' };

function dataCurtaTorneio(texto) {
  const s = String(texto || '').replace(/^\s*início:\s*/i, '').trim();
  const d = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!d) return s;
  const data = `${d[1].padStart(2, '0')}/${d[2].padStart(2, '0')}/${d[3]}`;
  const h = s.slice(d.index + d[0].length).match(/(\d{1,2})\s*(?:h|:)\s*(\d{2})?/i);
  return h ? `${data} · ${h[1].padStart(2, '0')}h${h[2] || '00'}` : data;
}

function metaCardTorneio(t) {
  // "jogo" às vezes já vem como "Valorant • FPS / Tiro • PC": não repete
  const partes = String(t.jogo || 'Geral').split('•').map(p => p.trim()).filter(Boolean);
  const categoria = String(t.categoria || '').trim();
  [VH_CATEGORIAS_CARD[categoria.toLowerCase()] || categoria, String(t.plataforma || '').trim()].forEach(extra => {
    if (extra && !partes.some(p => p.toLowerCase() === extra.toLowerCase())) partes.push(extra);
  });
  partes.push(dataCurtaTorneio(t.data) || 'Em breve');
  return partes.map(escapeHtml).join(' • ');
}

if (typeof window !== 'undefined') window.vhMetaCardTorneio = metaCardTorneio;

// Cor do status por significado: Ao Vivo (vermelho), Inscrições abertas
// (verde), Em andamento (âmbar), Encerrado (cinza). Só define a classe visual.
function vhClasseStatusTorneio(status, classe, aoVivo) {
  const s = String(status || '').toLowerCase();
  const c = String(classe || '').toLowerCase();
  let tipo = 'aberto';
  if (aoVivo || s.includes('vivo')) tipo = 'aovivo';
  else if (s.includes('encerrad') || c.includes('encerrado')) tipo = 'encerrado';
  else if (s.includes('andamento') || c.includes('andamento')) tipo = 'andamento';
  return 'vh-status-pill vh-st-' + tipo;
}
if (typeof window !== 'undefined') window.vhClasseStatusTorneio = vhClasseStatusTorneio;

// =========================================================
//  CARROSSEL DE TORNEIOS: RENDERIZADOR E CONTROLES (EXCLUSIVO SUPABASE)
// =========================================================
let autoPlayInterval = null;

function renderizarCarrossel(data) {
  const carouselEl = document.getElementById("carousel");
  const slidesContainer = document.getElementById("carouselSlidesContainer") || carouselEl;
  const nextBtn = document.getElementById("nextBtn");
  const prevBtn = document.getElementById("prevBtn");
  const indicatorsContainer = document.getElementById("carouselIndicators");
  const loadingEl = document.getElementById('carouselLoading');

  if (!carouselEl || !slidesContainer) return;

  if (loadingEl) loadingEl.style.display = 'none';

  if (autoPlayInterval) {
    clearInterval(autoPlayInterval);
    autoPlayInterval = null;
  }

  const listaCarrossel = (Array.isArray(data) ? data : []).filter(
    t => t 
  );

  // Se a lista estiver vazia
  if (listaCarrossel.length === 0) {
    slidesContainer.innerHTML = `
      <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 320px; width: 100%; color: #9ca3af; text-align: center; background: rgba(14, 13, 22, 0.7); border-radius: 16px;">
        <i class="fa-solid fa-trophy" style="font-size: 36px; color: #4b5563; margin-bottom: 12px;"></i>
        <h4 style="font-size: 16px; color: #f3f4f6; margin-bottom: 4px;">Nenhum torneio cadastrado no momento</h4>
        <p style="font-size: 13px; color: #6b7280;">Novos campeonatos aparecerão aqui em breve.</p>
      </div>
    `;
    if (indicatorsContainer) indicatorsContainer.innerHTML = '';
    return;
  }

  // Limpar slides anteriores e indicadores
  slidesContainer.innerHTML = '';
  if (indicatorsContainer) indicatorsContainer.innerHTML = '';

  // Utiliza os torneios cadastrados (exibe até 8 em destaque no carrossel)
  const torneiosDestaque = listaCarrossel.slice(0, 8);

  torneiosDestaque.forEach((t, i) => {
    const banner = t.banner || '/images/logo_versushub.png';
    const idValido = t.id || t.id_torneio || (t.nome ? encodeURIComponent(t.nome) : '');
    const link = (t.link && t.link.startsWith('/') && !t.link.includes('?'))
      ? t.link
      : ('/torneio/custom.html?id=' + encodeURIComponent(idValido));
    const nomeSeguro = escapeHtml(t.nome || 'Torneio');
    const tagSegura = escapeHtml(t.jogo ? t.jogo.split('•')[0].trim() : (t.categoria || 'Torneio')).toUpperCase();

    const slideDiv = document.createElement('div');
    slideDiv.className = `carousel-slide ${i === 0 ? 'active' : ''}`;
    slideDiv.innerHTML = `
      <a href="${link}" class="carousel-link">
        <img referrerpolicy="no-referrer" src="${banner}" alt="${nomeSeguro}" onerror="this.onerror=null;this.src='/images/logo_versushub.png';">
        <div class="carousel-caption">
          <span class="carousel-tag">${tagSegura}</span>
          <h3 class="carousel-slide-title">${nomeSeguro}</h3>
          <span class="carousel-action-btn">Ver Torneio <i class="fa-solid fa-arrow-right" style="margin-left: 6px;"></i></span>
        </div>
      </a>
    `;
    slidesContainer.appendChild(slideDiv);

    // Cria a bolinha indicadora
    if (indicatorsContainer) {
      const dot = document.createElement('span');
      if (i === 0) dot.classList.add('active');
      dot.addEventListener('click', () => {
        goToSlide(i);
        resetAutoPlay();
      });
      indicatorsContainer.appendChild(dot);
    }
  });

  const slidesList = slidesContainer.querySelectorAll('.carousel-slide');
  const dotsList = indicatorsContainer ? indicatorsContainer.querySelectorAll('span') : [];
  let currentIndex = 0;
  const SLIDE_DURATION = 500;

  function updateIndicators() {
    dotsList.forEach((d, idx) => {
      if (idx === currentIndex) d.classList.add('active');
      else d.classList.remove('active');
    });
  }

  function runPulseEffect() {
    carouselEl.classList.add('shadow-off');
    setTimeout(() => {
      carouselEl.classList.remove('shadow-off');
      carouselEl.classList.remove('pulse');
      void carouselEl.offsetWidth; // força reflow
      carouselEl.classList.add('pulse');
      setTimeout(() => carouselEl.classList.remove('pulse'), 800);
    }, SLIDE_DURATION);
  }

  function showSlide() {
    slidesList.forEach((s, idx) => {
      if (idx === currentIndex) s.classList.add('active');
      else s.classList.remove('active');
    });
    updateIndicators();
    runPulseEffect();
  }

  function goToSlide(idx) {
    if (currentIndex === idx) return;
    currentIndex = idx;
    showSlide();
  }

  function nextSlide() {
    if (slidesList.length <= 1) return;
    currentIndex = (currentIndex + 1) % slidesList.length;
    showSlide();
  }

  function prevSlide() {
    if (slidesList.length <= 1) return;
    currentIndex = (currentIndex - 1 + slidesList.length) % slidesList.length;
    showSlide();
  }

  if (nextBtn) {
    nextBtn.onclick = () => {
      nextSlide();
      resetAutoPlay();
    };
  }

  if (prevBtn) {
    prevBtn.onclick = () => {
      prevSlide();
      resetAutoPlay();
    };
  }

  function startAutoPlay() {
    if (!autoPlayInterval && slidesList.length > 1) {
      autoPlayInterval = setInterval(nextSlide, 5000);
    }
  }

  function stopAutoPlay() {
    if (autoPlayInterval) {
      clearInterval(autoPlayInterval);
      autoPlayInterval = null;
    }
  }

  function resetAutoPlay() {
    stopAutoPlay();
    startAutoPlay();
  }

  carouselEl.removeEventListener('mouseenter', stopAutoPlay);
  carouselEl.removeEventListener('mouseleave', startAutoPlay);
  carouselEl.addEventListener('mouseenter', stopAutoPlay);
  carouselEl.addEventListener('mouseleave', startAutoPlay);

  // Inicia rotação automática
  startAutoPlay();
}

async function inicializarCarrosselTorneios() {
  const carouselEl = document.getElementById("carousel");
  const slidesContainer = document.getElementById("carouselSlidesContainer") || carouselEl;
  const loadingEl = document.getElementById('carouselLoading');
  if (!carouselEl) return;

  try {
    const supabase = await getSupabase();
    const { data, error } = await supabase
      .from('torneios')
      .select('id, nome, jogo, status, statusClass, data, banner')
      .order('created_at', { ascending: false })
      .limit(6);

    if (error) {
      console.warn('Aviso ao carregar carrossel do Supabase:', error);
      if (loadingEl) loadingEl.style.display = 'none';
      if (slidesContainer) {
        slidesContainer.innerHTML = `
          <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 320px; width: 100%; color: #9ca3af; text-align: center; background: rgba(14, 13, 22, 0.7); border-radius: 16px; padding: 20px;">
            <i class="fa-solid fa-triangle-exclamation" style="font-size: 32px; color: #f59e0b; margin-bottom: 12px;"></i>
            <h4 style="font-size: 16px; color: #f3f4f6; margin-bottom: 4px;">Não foi possível carregar os torneios em destaque</h4>
            <p style="font-size: 13px; color: #6b7280;">Houve uma instabilidade na conexão com o servidor.</p>
          </div>
        `;
      }
      return;
    }

    renderizarCarrossel(data);
  } catch (err) {
    console.warn('Falha na consulta de carrossel de torneios:', err);
    if (loadingEl) loadingEl.style.display = 'none';
    if (slidesContainer) {
      slidesContainer.innerHTML = `
        <div style="display: flex; flex-direction: column; align-items: center; justify-content: center; height: 320px; width: 100%; color: #9ca3af; text-align: center; background: rgba(14, 13, 22, 0.7); border-radius: 16px; padding: 20px;">
          <i class="fa-solid fa-triangle-exclamation" style="font-size: 32px; color: #f59e0b; margin-bottom: 12px;"></i>
          <h4 style="font-size: 16px; color: #f3f4f6; margin-bottom: 4px;">Não foi possível carregar os torneios em destaque</h4>
          <p style="font-size: 13px; color: #6b7280;">Verifique sua conexão e tente novamente.</p>
        </div>
      `;
    }
  }
}
window.recarregarCarrosselTorneios = inicializarCarrosselTorneios;

// =========================
//  SIDEBAR (menu lateral)
// =========================

const menuToggle = document.getElementById("menuToggle"); // botão hamburguer
const sidebar = document.getElementById("sidebar"); // aside da sidebar
const sidebarOverlay = document.getElementById("sidebarOverlay"); // fundo escuro

if (menuToggle && sidebar && sidebarOverlay) {
  // abre/fecha sidebar
  menuToggle.addEventListener("click", () => {
    sidebar.classList.toggle("open");
    sidebarOverlay.classList.toggle("open");
  });

  // fecha clicando no fundo escuro
  sidebarOverlay.addEventListener("click", () => {
    sidebar.classList.remove("open");
    sidebarOverlay.classList.remove("open");
  });
}

// =========================================
//  LOGIN FAKE + MENU DO USUARIO NO HEADER
// =========================================

document.addEventListener("DOMContentLoaded", () => {
  const btEntrar = document.getElementById("btentrar");
  const btCadastrar = document.getElementById("btcadastrar");
  const userBtn = document.getElementById("userBtn"); // ícone (imagem)
  const menuUser = document.getElementById("menuUser"); // UL do menu
  const userIconDiv = document.querySelector(".user-icon");

  // se não tiver esses elementos, não faz nada :

  if (!userBtn || !menuUser || !userIconDiv) return;

  // Garante menu escondido no início
  menuUser.style.display = "none";

  // Abre/fecha menu ao clicar no ícone
  userBtn.addEventListener("click", (e) => {

    e.stopPropagation(); // evita fechar pelo clique global

    menuUser.style.display =

      menuUser.style.display === "block" ? "none" : "block";
  });

  // Fecha menu ao clicar fora
  document.addEventListener("click", (e) => {
    if (!userIconDiv.contains(e.target)) {
      menuUser.style.display = "none";
    }
  });

  // ==============================================================================
  //  AUTENTICAÇÃO NATIVA SUPABASE (getSession, onAuthStateChange e signOut)
  // ==============================================================================
  let loggedUser = null;
  const raw = localStorage.getItem("vh_loggedUser");

  if (raw) {
    try {
      loggedUser = JSON.parse(raw); // { nome, email, ... }
    } catch (err) {
      console.error("Erro ao ler vh_loggedUser:", err);
    }
  }

  // Menu do usuário: selo à esquerda do nome (com a cor do nome no Pro/Pro+)
  // e, abaixo, "Plano Pro", "Plano Pro+" ou "Plano Grátis · Conheça os planos".
  // infoForcada vem da página de planos logo depois de trocar de plano.
  function desenharPlanoMenu(user, info) {
    // "Seja Pro" (header, menu lateral e faixa da home) só no plano Grátis
    if (user && typeof window.vhAplicarOfertaPro === "function") {
      window.vhAplicarOfertaPro((info?.plano || "gratis") === "gratis");
    }
    const nomeEl = document.getElementById("vhMenuNome");
    const planoEl = document.getElementById("vhMenuPlano");
    if (!nomeEl || !planoEl || !user) return;
    const plano = info?.plano || "gratis";
    if (typeof window.nomeComPlanoHTML === "function") {
      nomeEl.innerHTML = window.nomeComPlanoHTML(user.nome, info || {}, { cortar: true, seloAntes: true });
    }
    if (plano === "pro_plus") {
      planoEl.textContent = "Plano Pro+";
    } else if (plano === "pro") {
      planoEl.textContent = "Plano Pro";
    } else {
      planoEl.innerHTML = 'Plano Grátis · <a href="/planos/planos.html" class="vh-plano-link">Conheça os planos</a>';
    }
  }

  function atualizarPlanoMenu(user, infoForcada) {
    if (!user) return;
    if (infoForcada) {
      import("/supabaseClient.js").then(() => desenharPlanoMenu(user, infoForcada)).catch(() => {});
      return;
    }
    import("/supabaseClient.js")
      .then(m => m.infoPlanoDoUsuario({ email: user.email, id: user.id }))
      .then(info => desenharPlanoMenu(user, info))
      .catch(err => console.warn("[VersusHub Planos] Plano do menu indisponível:", err?.message || err));
  }

  window.vhAtualizarPlanoMenu = (info) => {
    try {
      const u = JSON.parse(localStorage.getItem("vh_loggedUser") || "null");
      atualizarPlanoMenu(u, info);
    } catch (e) {}
  };

  // Função para aplicar o estado visual do header
  function aplicarEstadoHeader(user) {
    if (user && user.nome) {
      // ---------- USUÁRIO LOGADO ----------
      // "Seja Pro" fica escondido até o plano ser lido do banco
      if (typeof window.vhAplicarOfertaPro === "function") window.vhAplicarOfertaPro(false);
      if (btEntrar) btEntrar.style.display = "none";
      if (btCadastrar) btCadastrar.style.display = "none";

      // cria/atualiza span com o nome à ESQUERDA do ícone
      let nomeSpan = document.getElementById("vhUserName");
      if (!nomeSpan) {
        nomeSpan = document.createElement("span");
        nomeSpan.id = "vhUserName";
        nomeSpan.className = "username-header";
        userIconDiv.insertBefore(nomeSpan, userBtn);
      }
      nomeSpan.textContent = user.nome;
      if (user.email) { iniciarEscutaNotificacoes(user.email); }

      // atualiza avatar nos botões de usuário
      if (user.avatar) {
        const userImgs = document.querySelectorAll('#userBtn, .user-icon img');
        userImgs.forEach(img => {
          img.src = user.avatar;
        });
      }

      // monta menu do usuário logado
      const publicProfileLink = user.id ? `/perfil/perfil-publico.html?id=${encodeURIComponent(user.id)}` : '/perfil/perfil-publico.html';

      menuUser.innerHTML = `
        <li class="vh-user-name">
          <strong id="vhMenuNome"><span class="vh-nome-plano vh-nome-cortar"><span class="vh-nome-texto" title="${escapeHtml(user.nome)}">${escapeHtml(user.nome)}</span></span></strong>
          <span class="vh-plano-linha" id="vhMenuPlano"></span>
        </li>
        <hr>
        <li><a href="${publicProfileLink}" id="linkPerfilPublico"><i class="fa-solid fa-user" style="margin-right: 8px;"></i>Ver Perfil Público</a></li>
        <li><a href="/perfil/perfil.html" id="linkPerfil"><i class="fa-solid fa-pen-to-square" style="margin-right: 8px;"></i>Editar Perfil</a></li>
        <li><a href="/gerenciartorneios/gerentornindex.html"><i class="fa-solid fa-file-invoice" style="margin-right: 8px;"></i>Gerenciar Torneios</a></li>
        <li><a href="/equipes/gerenciar_equipes.html"><i class="fa-solid fa-list-check" style="margin-right: 8px;"></i>Gerenciar Equipes</a></li>
        <li><a href="/planos/planos.html"><i class="fa-solid fa-gem" style="margin-right: 8px;"></i>Planos</a></li>
        <li><a href="/anunciar/anunciar.html"><i class="fa-solid fa-bullhorn" style="margin-right: 8px;"></i>Anunciar</a></li>
        <hr>
        <li><a href="#" id="trocarConta"><i class="fa-solid fa-arrow-right-arrow-left" style="margin-right: 8px;"></i>Mudar de conta</a></li>
        <li><a href="#" id="sairConta"><i class="fa-solid fa-right-from-bracket" style="margin-right: 8px;"></i>Sair da conta</a></li>
      `;

      // Selo à esquerda do nome e a linha do plano, com o plano lido do banco
      atualizarPlanoMenu(user);

      const linkSair = document.getElementById("sairConta");
      const linkTrocar = document.getElementById("trocarConta");

      // Logout nativo com supabase.auth.signOut()
      if (linkSair) {
        linkSair.addEventListener("click", async (e) => {
          e.preventDefault();
          linkSair.innerHTML = '<i class="fa-solid fa-spinner fa-spin" style="margin-right: 8px;"></i>Saindo...';
          try {
            const supabase = await getSupabase();
            await supabase.auth.signOut();
          } catch (err) {
            console.warn("Erro ao fazer signOut no Supabase:", err);
          } finally {
            localStorage.removeItem("vh_loggedUser");
            window.location.reload();
          }
        });
      }

      // Mudar de conta com supabase.auth.signOut() e redirect para login
      if (linkTrocar) {
        linkTrocar.addEventListener("click", async (e) => {
          e.preventDefault();
          linkTrocar.innerHTML = '<i class="fa-solid fa-spinner fa-spin" style="margin-right: 8px;"></i>Desconectando...';
          try {
            const supabase = await getSupabase();
            await supabase.auth.signOut();
          } catch (err) {
            console.warn("Erro ao fazer signOut no Supabase:", err);
          } finally {
            localStorage.removeItem("vh_loggedUser");
            window.location.href = "/login/login.html";
          }
        });
      }
    } else {
      // ---------- NINGUÉM LOGADO ----------
      if (typeof window.vhAplicarOfertaPro === "function") window.vhAplicarOfertaPro(true);
      desativarEscutaNotificacoes();
      if (btEntrar) btEntrar.style.display = "";
      if (btCadastrar) btCadastrar.style.display = "";

      const nomeSpan = document.getElementById("vhUserName");
      if (nomeSpan) nomeSpan.remove();

      const userImgs = document.querySelectorAll('#userBtn, .user-icon img');
      userImgs.forEach(img => {
        img.src = '/image/boneco_logo_ofc.png';
      });

      menuUser.innerHTML = `
        <li><a href="/login/login.html"><i class="fa-solid fa-right-to-bracket" style="margin-right: 8px;"></i>Login</a></li>
        <hr>
        <li><a href="/cadastro/cadastro.html"><i class="fa-solid fa-user-plus" style="margin-right: 8px;"></i>Cadastro</a></li>
        <hr>
        <li><a href="/gerenciartorneios/gerentornindex.html"><i class="fa-solid fa-file-invoice" style="margin-right: 8px;"></i>Gerenciar Torneios</a></li>
        <li><a href="/equipes/gerenciar_equipes.html"><i class="fa-solid fa-list-check" style="margin-right: 8px;"></i>Gerenciar Equipes</a></li>
        <li><a href="/planos/planos.html"><i class="fa-solid fa-gem" style="margin-right: 8px;"></i>Planos</a></li>
      `;
    }
  }

  // Aplicação inicial otimista com cache local
  aplicarEstadoHeader(loggedUser);

  // Validação assíncrona oficial de sessão e escuta em tempo real no Supabase Auth
  getSupabase().then(async (supabase) => {
    if (!supabase || !supabase.auth) return;

    try {
      const { data: { session }, error: sessError } = await supabase.auth.getSession();
      if (sessError) {
        console.warn("Aviso ao validar sessão Supabase Auth:", sessError);
      }

      if (session && session.user) {
        // Usuário autenticado via Supabase Auth: sincroniza perfil atualizado
        const email = session.user.email;
        let profile = null;
        try {
          const { data: dbUser } = await supabase
            .from('usuarios')
            .select('id, nome, email, "dataNasc", bio, avatar, regiao, "jogosFavoritos", plataformas, banner, stats, conquistas')
            .eq('email', email)
            .maybeSingle();
          if (dbUser) profile = dbUser;
        } catch (dbErr) {
          console.warn("Aviso ao buscar perfil atualizado:", dbErr);
        }

        const freshUser = {
          id: profile?.id || session.user.id,
          nome: profile?.nome || session.user.user_metadata?.nome || email.split('@')[0],
          email: email,
          avatar: profile?.avatar || session.user.user_metadata?.avatar_url || '/image/boneco_logo_ofc.png',
          banner: profile?.banner || '',
          bio: profile?.bio || '',
          regiao: profile?.regiao || 'Brasil',
          plataformas: profile?.plataformas || [],
          jogosFavoritos: profile?.jogosFavoritos || [],
          stats: profile?.stats || { disputed: 0, won: 0, wins: 0, losses: 0 },
          conquistas: profile?.conquistas || [],
          auth_id: session.user.id
        };

        localStorage.setItem("vh_loggedUser", JSON.stringify(freshUser));
        aplicarEstadoHeader(freshUser);
      } else {
        // Se a sessão GoTrue não estiver ativa no momento, verifica se há usuário em vh_loggedUser
        const rawLocal = localStorage.getItem("vh_loggedUser");
        if (rawLocal) {
          try {
            const localUser = JSON.parse(rawLocal);
            if (localUser && localUser.email) {
              const { data: dbUser } = await supabase
                .from('usuarios')
                .select('id, nome, email, "dataNasc", bio, avatar, regiao, "jogosFavoritos", plataformas, banner, stats, conquistas')
                .eq('email', localUser.email.toLowerCase().trim())
                .maybeSingle();

              if (dbUser) {
                const synchronizedUser = { ...localUser, ...dbUser };
                localStorage.setItem("vh_loggedUser", JSON.stringify(synchronizedUser));
                aplicarEstadoHeader(synchronizedUser);
                return;
              } else {
                aplicarEstadoHeader(localUser);
                return;
              }
            }
          } catch (e) {}
        }
        aplicarEstadoHeader(null);
      }

      // Escuta alterações de estado de autenticação em tempo real
      supabase.auth.onAuthStateChange(async (event, session) => {
        if (event === 'SIGNED_OUT') {
          localStorage.removeItem("vh_loggedUser");
          aplicarEstadoHeader(null);
        } else if (session && session.user) {
          const email = session.user.email;
          let profile = null;
          try {
            const { data: dbUser } = await supabase
              .from('usuarios')
              .select('id, nome, email, "dataNasc", bio, avatar, regiao, "jogosFavoritos", plataformas, banner, stats, conquistas')
              .eq('email', email)
              .maybeSingle();
            if (dbUser) profile = dbUser;
          } catch (e) {}

          const freshUser = {
            id: profile?.id || session.user.id,
            nome: profile?.nome || session.user.user_metadata?.nome || email.split('@')[0],
            email: email,
            avatar: profile?.avatar || session.user.user_metadata?.avatar_url || '/image/boneco_logo_ofc.png',
            banner: profile?.banner || '',
            bio: profile?.bio || '',
            regiao: profile?.regiao || 'Brasil',
            plataformas: profile?.plataformas || [],
            jogosFavoritos: profile?.jogosFavoritos || [],
            stats: profile?.stats || { disputed: 0, won: 0, wins: 0, losses: 0 },
            conquistas: profile?.conquistas || [],
            auth_id: session.user.id
          };

          localStorage.setItem("vh_loggedUser", JSON.stringify(freshUser));
          aplicarEstadoHeader(freshUser);
        }
      });
    } catch (errAuth) {
      console.warn("Erro ao configurar validação de sessão Supabase:", errAuth);
    }
  });
});

document.addEventListener('DOMContentLoaded', () => {
  try {
    const raw = localStorage.getItem('vh_loggedUser');
    if (!raw) return;

    const user = JSON.parse(raw);
    if (!user || !user.avatar) return;

    const userImgs = document.querySelectorAll('#userBtn, .user-icon img');
    userImgs.forEach(img => {
      img.src = user.avatar;
    });
  } catch (err) {
    console.error('Erro ao aplicar avatar no header:', err);
  }
});

// =================================================================
//  HOMEPAGE: CONSULTA EXCLUSIVA E FILTRAGEM DE CATEGORIAS
// =================================================================
document.addEventListener('DOMContentLoaded', () => {
  const gridTorneiosHome = document.getElementById('gridTorneiosHome');
  const carouselEl = document.getElementById('carousel');
  const categoryButtons = document.querySelectorAll('.btn-filtro-categoria');
  
  if (!gridTorneiosHome && !carouselEl) return;

  const homeLoading = document.getElementById('homeLoading');
  const noTournamentsMsg = document.getElementById('no-tournaments-msg');
  const noTournamentsTitle = document.getElementById('no-tournaments-title');
  const noTournamentsDesc = document.getElementById('no-tournaments-desc');
  const btnLimparFiltrosHome = document.getElementById('btnLimparFiltrosHome');
  const tituloSecao = document.getElementById('tituloSecaoTorneios');
  const statusFiltro = document.getElementById('statusFiltroAtivo');
  const searchInput = document.getElementById('searchInput');

  let categoriaAtiva = null;
  let termoBuscaAtivo = '';

  const nomesCategorias = {
    luta: 'Jogos de Luta',
    esportes: 'Futebol e Esportes',
    futebol: 'Futebol e Esportes',
    fps: 'FPS / Tiro',
    tiro: 'FPS / Tiro',
    cartas: 'Card Games',
    card: 'Card Games',
    moba: 'Jogos MOBA'
  };

  // Paginação do grid: 12 cards por vez. A consulta pede 13 linhas; a 13ª só
  // diz se ainda existe outra página (ela não é mostrada).
  const TORNEIOS_POR_PAGINA = 12;
  // Colunas do card. A view vw_torneios_destaque já traz o plano, a cor e o
  // nome do organizador; a tabela torneios é só a reserva enquanto a view não
  // existir no banco.
  const COLUNAS_VIEW_DESTAQUE = 'id, nome, jogo, status, statusClass, data, banner, criadorEmail, categoria, plataforma, organizador_nome, plano, cor_nome';
  const COLUNAS_TORNEIOS_RESERVA = 'id, nome, jogo, status, statusClass, data, banner, criadorEmail, categoria, plataforma';
  let origemGrid = 'view';
  let offsetGrid = 0;
  let totalExibidoGrid = 0;
  let requisicaoGrid = 0;

  const carregarMaisWrap = document.getElementById('homeCarregarMaisWrap');
  const btnCarregarMais = document.getElementById('btnCarregarMaisHome');
  const carregarMaisErro = document.getElementById('homeCarregarMaisErro');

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

  function atualizarBadgeFiltro(termo, categoria) {
    if (!statusFiltro) return;
    if (categoria || termo) {
      statusFiltro.style.display = 'inline-block';
      statusFiltro.innerHTML = `Exibindo <strong>${totalExibidoGrid}</strong> torneio(s) • <button type="button" id="btnResetarFiltrosBadge" style="background: none; border: none; color: #ff3e3e; text-decoration: underline; cursor: pointer; font-size: 13px; font-weight: 600; padding: 0 4px;">Limpar filtros</button>`;
      const btnResetBadge = document.getElementById('btnResetarFiltrosBadge');
      if (btnResetBadge) {
        btnResetBadge.onclick = (e) => {
          e.preventDefault();
          limparTodosFiltros();
        };
      }
    } else {
      statusFiltro.style.display = 'none';
    }
  }

  function htmlCardTorneio(t) {
    const banner = t.banner || '/images/logo_versushub.png';
    const idValido = t.id || t.id_torneio || (t.nome ? encodeURIComponent(t.nome) : '');
    const link = (t.link && t.link.startsWith('/') && !t.link.includes('?')) ? t.link : ('/torneio/custom.html?id=' + encodeURIComponent(idValido));
    let statusClass = t.statusClass || (
      t.status && t.status.toLowerCase().includes('andamento') ? 'status-andamento' :
      t.status && t.status.toLowerCase().includes('encerrado') ? 'status-encerrado' : 'status-aberto'
    );
    let statusTexto = escapeHtml(t.status || 'Inscrições abertas');

    const aoVivo = t.ao_vivo === true || t.transmissao_status === 'ao_vivo' || (t.status && t.status.toLowerCase().includes('ao vivo'));
    if (aoVivo) {
      statusTexto = '<span class="vh-card-ponto vh-status-ponto" aria-hidden="true"></span>Ao Vivo';
      statusClass = 'status-andamento is-ao-vivo';
    }

    const nomeSeguro = escapeHtml(t.nome || 'Torneio');
    const jogoSeguro = escapeHtml(t.jogo || 'Geral');

    if (window.setCachedImage && t.banner) {
      window.setCachedImage(`torneio_banner_${t.id}`, t.banner);
    }

    // Organizador: a view já traz nome, plano e cor; na reserva (tabela
    // torneios) a linha é preenchida depois por preencherOrganizadoresCards.
    // Sem organizador, a linha fica reservada (invisível) para os cards terem a mesma altura.
    let organizador = '<p class="vh-card-org" aria-hidden="true" hidden></p>';
    if (t.organizador_nome && typeof window.nomeComPlanoHTML === 'function') {
      // A view não traz o id do organizador: o link do perfil usa o e-mail
      const infoOrg = { plano: t.plano, cor: t.cor_nome };
      const nomeOrg = typeof window.nomeOrganizadorLinkHTML === 'function'
        ? window.nomeOrganizadorLinkHTML(t.organizador_nome, infoOrg, { email: t.criadorEmail })
        : window.nomeComPlanoHTML(t.organizador_nome, infoOrg);
      organizador = `<p class="vh-card-org card-organizador vh-linha-nome">Organizador: <strong>${nomeOrg}</strong></p>`;
    } else if (t.criadorEmail && origemGrid !== 'view') {
      organizador = `<p class="vh-card-org card-organizador" data-email="${escapeHtml(t.criadorEmail)}" hidden></p>`;
    }

    // Card inteiro clicável: o link do título cobre o card (::after em estilos.css)
    return `
      <article class="card-torneio vh-card"
        data-id="${escapeHtml(t.id)}"
        data-nome="${nomeSeguro}"
        data-jogo="${jogoSeguro}"
        data-categoria="${escapeHtml(t.categoria || '')}"
        data-plataforma="${escapeHtml(t.plataforma || '')}"
        data-status="${escapeHtml(t.status || '')}">

        <div class="vh-card-midia">
          <img referrerpolicy="no-referrer" src="${escapeHtml(banner)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='/images/logo_versushub.png';">
          <span class="status vh-card-status ${escapeHtml(statusClass)} ${vhClasseStatusTorneio(t.status, statusClass, aoVivo)}">${statusTexto}</span>
        </div>
        <div class="card-info">
          <h2><a class="vh-card-link" href="${escapeHtml(link)}">${nomeSeguro}</a></h2>
          <p class="vh-card-meta">${metaCardTorneio(t)}</p>
          ${organizador}
        </div>
      </article>
    `;
  }

  // Renderiza a lista de cards no grid da homepage.
  // anexar: true quando é a página seguinte ("Carregar mais").
  function renderizarGridTorneios(data, error, termo, categoria, { anexar = false, temMais = false } = {}) {
    if (homeLoading) homeLoading.style.display = 'none';
    if (gridTorneiosHome) gridTorneiosHome.setAttribute('aria-busy', 'false');

    if (error) {
      console.warn('Erro ao carregar torneios no grid:', error);
      if (anexar) {
        // Os cards já mostrados continuam; só o botão vira "Tentar novamente"
        estadoCarregarMais('erro');
        return;
      }
      estadoCarregarMais('oculto');
      if (gridTorneiosHome) gridTorneiosHome.style.display = 'none';
      if (statusFiltro) statusFiltro.style.display = 'none';
      if (noTournamentsMsg) {
        noTournamentsMsg.style.display = 'block';
        if (noTournamentsTitle) noTournamentsTitle.textContent = 'Erro ao Carregar Torneios';
        if (noTournamentsDesc) noTournamentsDesc.textContent = 'Não foi possível carregar os torneios do banco de dados no momento. Tente recarregar a página.';
      }
      return;
    }

    const listaParaExibir = (Array.isArray(data) ? data : []).filter(t => t);
    totalExibidoGrid = (anexar ? totalExibidoGrid : 0) + listaParaExibir.length;

    // Atualiza Título da seção
    if (termo && categoria) {
      if (tituloSecao) tituloSecao.textContent = `Busca: "${termo}" em ${nomesCategorias[categoria] || categoria}`;
    } else if (termo) {
      if (tituloSecao) tituloSecao.textContent = `Resultados da busca: "${termo}"`;
    } else if (categoria) {
      if (tituloSecao) tituloSecao.textContent = `Torneios de ${nomesCategorias[categoria] || categoria}`;
    } else {
      if (tituloSecao) tituloSecao.textContent = 'Torneios em Destaque';
    }

    atualizarBadgeFiltro(termo, categoria);

    if (totalExibidoGrid === 0) {
      estadoCarregarMais('oculto');
      if (gridTorneiosHome) gridTorneiosHome.style.display = 'none';
      if (noTournamentsMsg) {
        noTournamentsMsg.style.display = 'block';
        if (categoria && termo) {
          if (noTournamentsTitle) noTournamentsTitle.textContent = 'Nenhum Torneio Encontrado';
          if (noTournamentsDesc) noTournamentsDesc.textContent = `Não encontramos torneios de ${nomesCategorias[categoria] || categoria} correspondentes a "${termo}".`;
        } else if (categoria) {
          if (noTournamentsTitle) noTournamentsTitle.textContent = `Nenhum Torneio em ${nomesCategorias[categoria] || categoria}`;
          if (noTournamentsDesc) noTournamentsDesc.textContent = `Não existem torneios cadastrados para esta modalidade no momento. Seja o primeiro a criar um campeonato!`;
        } else if (termo) {
          if (noTournamentsTitle) noTournamentsTitle.textContent = 'Nenhum Torneio Encontrado';
          if (noTournamentsDesc) noTournamentsDesc.textContent = `Não encontramos torneios cadastrados correspondentes à sua pesquisa por "${termo}".`;
        } else {
          if (noTournamentsTitle) noTournamentsTitle.textContent = 'Nenhum Torneio Cadastrado';
          if (noTournamentsDesc) noTournamentsDesc.textContent = 'Ainda não há torneios registrados no momento.';
        }
      }
      return;
    }

    if (noTournamentsMsg) noTournamentsMsg.style.display = 'none';

    if (gridTorneiosHome) {
      const html = listaParaExibir.map(htmlCardTorneio).join('');
      if (anexar) {
        gridTorneiosHome.insertAdjacentHTML('beforeend', html);
      } else {
        gridTorneiosHome.innerHTML = html;
      }

      if (origemGrid !== 'view') {
        // Organizador (com selo Pro/Pro+) preenchido depois, numa consulta só
        import('/supabaseClient.js')
          .then(m => m.preencherOrganizadoresCards(gridTorneiosHome))
          .catch(err => console.warn('[VersusHub Planos] Organizadores dos cards indisponíveis:', err?.message || err));
      }

      gridTorneiosHome.style.display = 'grid';
      gridTorneiosHome.style.gridTemplateColumns = 'repeat(3, minmax(0, 1fr))';
    }

    estadoCarregarMais(temMais ? 'pronto' : 'oculto');
  }

  // Texto da busca seguro para o .or() do Supabase: escapa % e _ (mesmo
  // escape do supabaseClient.js) e troca o que quebra o filtro (vírgula,
  // parênteses, aspas e *) por _, que no ilike vale por um caractere qualquer.
  function padraoBuscaGrid(termo) {
    return String(termo || '')
      .trim()
      .replace(/[\\%_]/g, c => '\\' + c)
      .replace(/[,()"*]/g, '_');
  }

  // Monta a query com filtros para o Supabase (uma página por vez)
  function construirQueryGrid(supabaseClient, categoria, termo, offset = 0) {
    const daView = origemGrid === 'view';
    let query = supabaseClient
      .from(daView ? 'vw_torneios_destaque' : 'torneios')
      .select(daView ? COLUNAS_VIEW_DESTAQUE : COLUNAS_TORNEIOS_RESERVA);

    // 1. Filtragem por categoria no Supabase
    if (categoria) {
      const cat = categoria.toLowerCase();
      if (cat === 'luta') {
        query = query.or('categoria.eq.luta,categoria.ilike.%luta%');
      } else if (cat === 'esportes' || cat === 'futebol') {
        query = query.or('categoria.eq.esportes,categoria.eq.futebol,categoria.ilike.%esporte%,categoria.ilike.%futebol%');
      } else if (cat === 'fps' || cat === 'tiro') {
        query = query.or('categoria.eq.fps,categoria.eq.tiro,categoria.eq.battle-royale,categoria.ilike.%fps%,categoria.ilike.%tiro%');
      } else if (cat === 'cartas' || cat === 'card' || cat === 'card_game') {
        query = query.or('categoria.eq.cartas,categoria.eq.card,categoria.eq.card_game,categoria.ilike.%carta%,categoria.ilike.%card%,jogo.ilike.%tcg%,nome.ilike.%tcg%');
      } else if (cat === 'moba') {
        query = query.or('categoria.eq.moba,categoria.ilike.%moba%');
      } else {
        query = query.eq('categoria', cat);
      }
    }

    // 2. Filtragem por busca no Supabase
    const t = padraoBuscaGrid(termo);
    if (t) {
      query = query.or(`nome.ilike.%${t}%,jogo.ilike.%${t}%,categoria.ilike.%${t}%`);
    }

    // 3. Ordem: Pro+ e Pro primeiro, depois o mais recente (id desempata,
    //    para a paginação não repetir nem pular cards)
    if (daView) query = query.order('ordem_plano', { ascending: true });
    return query
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + TORNEIOS_POR_PAGINA);
  }

  // A view ainda não existe no banco (SQL não rodado): usa a tabela torneios
  function viewDestaqueAusente(error) {
    if (!error) return false;
    const texto = `${error.code || ''} ${error.message || ''}`;
    return /PGRST205|42P01|vw_torneios_destaque/i.test(texto);
  }

  // Busca uma página do grid. Respostas antigas (de um filtro trocado no meio
  // do caminho) são ignoradas.
  async function buscarPaginaGrid(supabaseClient, offset) {
    let res = await construirQueryGrid(supabaseClient, categoriaAtiva, termoBuscaAtivo, offset);
    if (res?.error && origemGrid === 'view' && viewDestaqueAusente(res.error)) {
      console.warn('[VersusHub] View vw_torneios_destaque indisponível; usando a tabela torneios.');
      origemGrid = 'torneios';
      res = await construirQueryGrid(supabaseClient, categoriaAtiva, termoBuscaAtivo, offset);
    }
    const linhas = Array.isArray(res?.data) ? res.data : [];
    return {
      data: linhas.slice(0, TORNEIOS_POR_PAGINA),
      error: res?.error || null,
      temMais: linhas.length > TORNEIOS_POR_PAGINA
    };
  }

  function mostrarCarregandoGrid() {
    if (homeLoading) homeLoading.style.display = 'flex';
    if (gridTorneiosHome) {
      gridTorneiosHome.style.display = 'none';
      gridTorneiosHome.setAttribute('aria-busy', 'true');
    }
    if (noTournamentsMsg) noTournamentsMsg.style.display = 'none';
    estadoCarregarMais('oculto');
  }

  // ===================================================================
  // CARREGAMENTO INICIAL PARALELO DA HOMEPAGE COM PROMISE.ALL
  // ===================================================================
  async function carregarDadosIniciaisHomepage() {
    const minhaRequisicao = ++requisicaoGrid;
    offsetGrid = 0;
    mostrarCarregandoGrid();

    const carouselLoading = document.getElementById('carouselLoading');
    if (carouselLoading) carouselLoading.style.display = 'flex';

    try {
      const supabase = await getSupabase();

      // Monta as promessas diretamente para o Supabase
      const promessaCarrossel = carouselEl
        ? supabase.from('torneios').select('id, nome, jogo, status, statusClass, data, banner').order('created_at', { ascending: false }).limit(6)
        : Promise.resolve({ data: null, error: null });

      const promessaGrid = gridTorneiosHome
        ? buscarPaginaGrid(supabase, 0)
        : Promise.resolve({ data: null, error: null, temMais: false });

      const [resCarrossel, resGrid] = await Promise.all([
        promessaCarrossel,
        promessaGrid
      ]);

      if (carouselEl) {
        renderizarCarrossel(resCarrossel?.data || []);
      }

      if (gridTorneiosHome && minhaRequisicao === requisicaoGrid) {
        offsetGrid = resGrid.data.length;
        renderizarGridTorneios(resGrid.data, resGrid.error, termoBuscaAtivo, categoriaAtiva, { temMais: resGrid.temMais });
      }

    } catch (err) {
      console.warn('Falha na consulta ao banco Supabase:', err);
      if (carouselEl) renderizarCarrossel([]);
      if (gridTorneiosHome && minhaRequisicao === requisicaoGrid) renderizarGridTorneios([], err, termoBuscaAtivo, categoriaAtiva);
    }
  }

  // Filtragem posterior dinâmica (quando o usuário clica em categoria ou pesquisa)
  async function carregarTorneiosSupabase() {
    const minhaRequisicao = ++requisicaoGrid;
    offsetGrid = 0;
    mostrarCarregandoGrid();

    try {
      const supabase = await getSupabase();
      const res = await buscarPaginaGrid(supabase, 0);
      if (minhaRequisicao !== requisicaoGrid) return;
      offsetGrid = res.data.length;
      renderizarGridTorneios(res.data, res.error, termoBuscaAtivo, categoriaAtiva, { temMais: res.temMais });
    } catch (err) {
      if (minhaRequisicao !== requisicaoGrid) return;
      console.warn('Erro ao filtrar torneios do Supabase:', err);
      renderizarGridTorneios([], err, termoBuscaAtivo, categoriaAtiva);
    }
  }

  // "Carregar mais": próxima página, anexada ao fim do grid
  async function carregarMaisTorneios() {
    if (btnCarregarMais && btnCarregarMais.disabled) return;
    const minhaRequisicao = requisicaoGrid;
    estadoCarregarMais('carregando');
    if (gridTorneiosHome) gridTorneiosHome.setAttribute('aria-busy', 'true');

    try {
      const supabase = await getSupabase();
      const res = await buscarPaginaGrid(supabase, offsetGrid);
      if (minhaRequisicao !== requisicaoGrid) return;
      if (!res.error) offsetGrid += res.data.length;
      renderizarGridTorneios(res.data, res.error, termoBuscaAtivo, categoriaAtiva, { anexar: true, temMais: res.temMais });
    } catch (err) {
      if (minhaRequisicao !== requisicaoGrid) return;
      renderizarGridTorneios([], err, termoBuscaAtivo, categoriaAtiva, { anexar: true });
    }
  }

  if (btnCarregarMais) btnCarregarMais.addEventListener('click', carregarMaisTorneios);

  function limparTodosFiltros() {
    categoriaAtiva = null;
    termoBuscaAtivo = '';
    categoryButtons.forEach(b => b.classList.remove('active'));
    if (searchInput) searchInput.value = '';
    carregarTorneiosSupabase();
  }

  // Interação com botões de categoria
  categoryButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      const selectedCategory = btn.getAttribute('data-categoria-filtro');
      const isAlreadyActive = btn.classList.contains('active');

      categoryButtons.forEach(b => b.classList.remove('active'));

      if (isAlreadyActive) {
        categoriaAtiva = null;
      } else {
        btn.classList.add('active');
        categoriaAtiva = selectedCategory;
      }

      if (searchInput) termoBuscaAtivo = searchInput.value.trim();
      carregarTorneiosSupabase();

      const targetAnchor = document.getElementById('categorias');
      if (targetAnchor) {
        targetAnchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });

  // Botão de limpar filtros no estado vazio
  if (btnLimparFiltrosHome) {
    btnLimparFiltrosHome.addEventListener('click', () => {
      limparTodosFiltros();
    });
  }

  // Expor busca da Home para ser invocada pelo Header
  window.executarBuscaHomeSupabase = function(termo, rolarAteSecao = false) {
    termoBuscaAtivo = termo || '';
    carregarTorneiosSupabase();
    if (rolarAteSecao) {
      const targetAnchor = document.getElementById('categorias');
      if (targetAnchor) {
        targetAnchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  // Se a URL já trouxer um parâmetro de busca (?busca=...)
  const urlParams = new URLSearchParams(window.location.search);
  const buscaUrl = urlParams.get('busca');
  if (buscaUrl) {
    termoBuscaAtivo = buscaUrl;
    if (searchInput) searchInput.value = buscaUrl;
  }

  // Dispara o carregamento inicial em paralelo via Promise.all
  carregarDadosIniciaisHomepage();
  window.recarregarHomepage = carregarDadosIniciaisHomepage;
});

// =========================================================
//  GLOBAL EMOJI TO PREMIUM FONTAWESOME ICON REPLACER
// =========================================================
function replaceEmojisWithIcons() {
  // Dynamically load Font Awesome on all pages if not present
  if (!document.querySelector('link[href*="font-awesome"]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.0/css/all.min.css';
    document.head.appendChild(link);
  }

  const emojiToIconMap = {
    "🏠": '<i class="fa-solid fa-house" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "🏆": '<i class="fa-solid fa-trophy" style="color: #ffd700; margin-right: 8px;"></i>',
    "🎖️": '<i class="fa-solid fa-medal" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "👥": '<i class="fa-solid fa-users" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "📊": '<i class="fa-solid fa-chart-simple" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "📄": '<i class="fa-solid fa-file-invoice" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "💼": '<i class="fa-solid fa-briefcase" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "⭐": '<i class="fa-solid fa-star" style="color: #ffd700; margin-right: 8px;"></i>',
    "🎮": '<i class="fa-solid fa-gamepad" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "📅": '<i class="fa-solid fa-calendar-days" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "🎯": '<i class="fa-solid fa-crosshairs" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "⚔️": '<i class="fa-solid fa-hand-fist" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "⚽": '<i class="fa-solid fa-futbol" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "🖥️": '<i class="fa-solid fa-desktop" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "💻": '<i class="fa-solid fa-desktop" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "📱": '<i class="fa-solid fa-mobile-screen-button" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "☁️": '<i class="fa-solid fa-cloud" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "🛡️": '<i class="fa-solid fa-shield-halved" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "👑": '<i class="fa-solid fa-crown" style="color: #ffd700; margin-right: 8px;"></i>',
    "✉️": '<i class="fa-solid fa-envelope" style="color: #ff3e3e; margin-left: 6px;"></i>',
    "✅": '<i class="fa-solid fa-circle-check" style="color: #22c55e; margin-right: 6px;"></i>',
    "ℹ️": '<i class="fa-solid fa-circle-info" style="color: #ff3e3e; margin-right: 6px;"></i>',
    "🪂": '<i class="fa-solid fa-parachute-box" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "📸": '<i class="fa-solid fa-camera" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "📷": '<i class="fa-solid fa-camera" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "🏢": '<i class="fa-solid fa-building" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "🌐": '<i class="fa-solid fa-earth-americas" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "🎁": '<i class="fa-solid fa-gift" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "💳": '<i class="fa-solid fa-credit-card" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "💵": '<i class="fa-solid fa-money-bill-1-wave" style="color: #ff3e3e; margin-right: 8px;"></i>',
    "❌": '<i class="fa-solid fa-circle-xmark" style="color: #ef4444; margin-right: 8px;"></i>'
  };

  const elements = document.querySelectorAll("a, span, h2, h3, button, label, .badge, .tile-icon");
  elements.forEach(el => {
    if (el.querySelector("input")) {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null, false);
      let node;
      const nodesToReplace = [];
      while (node = walk.nextNode()) {
        nodesToReplace.push(node);
      }
      nodesToReplace.forEach(textNode => {
        let text = textNode.nodeValue;
        for (const [emoji, replacement] of Object.entries(emojiToIconMap)) {
          if (text.includes(emoji)) {
            const span = document.createElement("span");
            span.innerHTML = text.split(emoji).join(replacement);
            textNode.parentNode.replaceChild(span, textNode);
            break;
          }
        }
      });
    } else {
      let html = el.innerHTML;
      let modified = false;
      for (const [emoji, replacement] of Object.entries(emojiToIconMap)) {
        if (html.includes(emoji)) {
          html = html.split(emoji).join(replacement);
          modified = true;
        }
      }
      if (modified) {
        el.innerHTML = html;
      }
    }
  });
}

// Inicializações seguras do Replacer
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    replaceEmojisWithIcons();
    startMutationObserver();
  });
} else {
  replaceEmojisWithIcons();
  startMutationObserver();
}

function startMutationObserver() {
  if (window.emojiObserverStarted) return;
  window.emojiObserverStarted = true;

  const observer = new MutationObserver((mutations) => {
    observer.disconnect();
    replaceEmojisWithIcons();
    observer.observe(document.body, { childList: true, subtree: true });
  });
  
  observer.observe(document.body, { childList: true, subtree: true });
}



// =========================================================
// SISTEMA DE NOTIFICAÇÕES EM TEMPO REAL VIA SUPABASE
// =========================================================
let currentNotifUserEmail = '';
let notifInterval = null;
let realtimeChannel = null;
// Intervalos da consulta de reserva (o normal é receber os avisos pelo Realtime)
const NOTIF_RESERVA_COM_REALTIME_MS = 120000; // Realtime conectado: só um "seguro" a cada 2 min
const NOTIF_RESERVA_SEM_REALTIME_MS = 15000;  // Realtime fora do ar: consulta a cada 15 s
let notifIntervaloAtual = NOTIF_RESERVA_SEM_REALTIME_MS;
let notifVisibilidadeConfigurada = false;

function timeAgo(dateString) {
  if (!dateString) return '';
  const date = new Date(dateString);
  const now = new Date();
  const seconds = Math.floor((now - date) / 1000);
  if (isNaN(seconds) || seconds < 30) return 'agora mesmo';
  if (seconds < 60) return `há ${seconds} seg`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `há ${days}d`;
  const months = Math.floor(days / 30);
  return `há ${months} mes${months > 1 ? 'es' : ''}`;
}

function renderNotifBellUI() {
  if (document.getElementById('vhNotifBellWrapper')) return;
  const userIconDiv = document.querySelector('.user-icon');
  if (!userIconDiv) return;

  if (!document.getElementById('vhNotifStyles')) {
    const styleEl = document.createElement('style');
    styleEl.id = 'vhNotifStyles';
    styleEl.textContent = `
      .vh-notif-wrapper {
        position: relative;
        display: inline-flex;
        align-items: center;
        margin-right: 12px;
      }
      .vh-notif-btn {
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.12);
        color: #e5e7eb;
        width: 38px;
        height: 38px;
        border-radius: 50%;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        font-size: 15px;
        position: relative;
        transition: all 0.2s ease;
      }
      .vh-notif-btn:hover {
        background: rgba(255, 255, 255, 0.14);
        color: #ffffff;
        border-color: rgba(255, 255, 255, 0.3);
      }
      .vh-notif-badge {
        position: absolute;
        top: -3px;
        right: -3px;
        background: #ef4444;
        color: #ffffff;
        font-size: 10px;
        font-weight: 700;
        height: 18px;
        min-width: 18px;
        padding: 0 4px;
        border-radius: 9px;
        display: none;
        align-items: center;
        justify-content: center;
        border: 2px solid #0c0a13;
        box-shadow: 0 0 8px rgba(239, 68, 68, 0.6);
      }
      .vh-notif-dropdown {
        position: absolute;
        top: calc(100% + 12px);
        right: 0;
        width: 360px;
        max-width: calc(100vw - 32px);
        background: #111118;
        border: 1px solid #2a2a38;
        border-radius: 14px;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65);
        z-index: 9999;
        display: none;
        flex-direction: column;
        overflow: hidden;
      }
      .vh-notif-dropdown.show {
        display: flex;
      }
      .vh-notif-header {
        padding: 12px 16px;
        border-bottom: 1px solid #2a2a38;
        display: flex;
        align-items: center;
        justify-content: space-between;
        background: #161622;
        gap: 8px;
      }
      .vh-notif-header h4 {
        margin: 0;
        font-size: 14px;
        font-weight: 700;
        color: #ffffff;
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }
      .vh-notif-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .vh-notif-mark-all {
        background: transparent;
        border: none;
        color: #3b82f6;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
        padding: 2px 4px;
        transition: color 0.15s;
      }
      .vh-notif-mark-all:hover {
        color: #60a5fa;
        text-decoration: underline;
      }
      .vh-notif-clear-all {
        background: transparent;
        border: none;
        color: #9ca3af;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
        padding: 2px 4px;
        transition: color 0.15s;
      }
      .vh-notif-clear-all:hover {
        color: #ef4444;
        text-decoration: underline;
      }
      .vh-notif-list {
        max-height: 360px;
        overflow-y: auto;
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .vh-notif-item {
        padding: 12px 14px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.05);
        display: flex;
        gap: 10px;
        align-items: flex-start;
        transition: background 0.15s;
        text-decoration: none;
        color: inherit;
        cursor: pointer;
        position: relative;
      }
      .vh-notif-item:hover {
        background: rgba(255, 255, 255, 0.04);
      }
      .vh-notif-item.unread {
        background: rgba(239, 68, 68, 0.06);
      }
      .vh-notif-item.unread:hover {
        background: rgba(239, 68, 68, 0.12);
      }
      .vh-notif-icon {
        width: 32px;
        height: 32px;
        border-radius: 8px;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 14px;
        flex-shrink: 0;
      }
      .vh-notif-icon.equipe { background: rgba(59, 130, 246, 0.15); color: #60a5fa; }
      .vh-notif-icon.torneio { background: rgba(234, 179, 8, 0.15); color: #facc15; }
      .vh-notif-icon.sucesso { background: rgba(34, 197, 94, 0.15); color: #4ade80; }
      .vh-notif-icon.sistema { background: rgba(239, 68, 68, 0.15); color: #f87171; }
      .vh-notif-icon.default { background: rgba(168, 85, 247, 0.15); color: #c084fc; }
      .vh-notif-content {
        flex: 1;
        min-width: 0;
      }
      .vh-notif-title {
        font-size: 13px;
        font-weight: 600;
        color: #f3f4f6;
        margin: 0 0 2px 0;
        line-height: 1.3;
        /* nomes longos: reticências, nome completo no title */
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        overflow-wrap: anywhere;
      }
      .vh-notif-msg {
        font-size: 12px;
        color: #9ca3af;
        margin: 0 0 4px 0;
        line-height: 1.35;
        word-break: break-word;
        overflow-wrap: anywhere;
        display: -webkit-box;
        -webkit-line-clamp: 3;
        -webkit-box-orient: vertical;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .vh-notif-time {
        font-size: 11px;
        color: #6b7280;
      }
      .vh-notif-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #ef4444;
        flex-shrink: 0;
        margin-top: 6px;
      }
      .vh-notif-delete-btn {
        background: transparent;
        border: none;
        color: #6b7280;
        cursor: pointer;
        padding: 6px;
        border-radius: 6px;
        font-size: 12.5px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: all 0.15s ease;
        margin-left: 2px;
        flex-shrink: 0;
      }
      .vh-notif-delete-btn:hover {
        color: #ef4444;
        background: rgba(239, 68, 68, 0.15);
      }
      .vh-notif-empty {
        padding: 32px 16px;
        text-align: center;
        color: #6b7280;
        font-size: 13px;
      }
      .vh-notif-empty i {
        font-size: 28px;
        display: block;
        margin-bottom: 8px;
        color: #4b5563;
      }

      @media (max-width: 768px) {
        .vh-notif-wrapper,
        #vhNotifBellWrapper {
          position: static !important;
        }
        .vh-notif-dropdown,
        #notifDropdown {
          position: fixed !important;
          top: 60px !important;
          left: 12px !important;
          right: 12px !important;
          width: auto !important;
          max-width: calc(100vw - 24px) !important;
          max-height: 80vh !important;
          margin: 0 auto !important;
          box-sizing: border-box !important;
          border-radius: 14px !important;
          z-index: 999999 !important;
          box-shadow: 0 16px 40px rgba(0, 0, 0, 0.85) !important;
        }
        .vh-notif-header {
          padding: 10px 14px !important;
          flex-wrap: wrap !important;
        }
        .vh-notif-actions {
          gap: 6px !important;
        }
        .vh-notif-mark-all,
        .vh-notif-clear-all {
          font-size: 11px !important;
        }
        .vh-notif-list,
        #notifList {
          max-height: 60vh !important;
          overflow-y: auto !important;
          -webkit-overflow-scrolling: touch !important;
          box-sizing: border-box !important;
        }
        .vh-notif-item {
          padding: 10px 12px !important;
          box-sizing: border-box !important;
          width: 100% !important;
          max-width: 100% !important;
        }
        .vh-notif-content {
          min-width: 0 !important;
          flex: 1 !important;
          word-break: break-word !important;
          overflow-wrap: anywhere !important;
        }
        .vh-notif-title {
          font-size: 12.5px !important;
          line-height: 1.3 !important;
        }
        .vh-notif-msg {
          font-size: 11.5px !important;
          line-height: 1.35 !important;
          word-break: break-word !important;
          overflow-wrap: anywhere !important;
        }
      }
    `;
    document.head.appendChild(styleEl);
  }

  const wrapper = document.createElement('div');
  wrapper.id = 'vhNotifBellWrapper';
  wrapper.className = 'vh-notif-wrapper';
  wrapper.innerHTML = `
    <button type="button" id="notifBtn" class="vh-notif-btn" title="Notificações" aria-label="Notificações">
      <i class="fa-solid fa-bell"></i>
      <span id="notifBadge" class="vh-notif-badge">0</span>
    </button>
    <div id="notifDropdown" class="vh-notif-dropdown">
      <div class="vh-notif-header">
        <h4><i class="fa-solid fa-bell" style="color:#ef4444;"></i> Notificações</h4>
        <div class="vh-notif-actions">
          <button type="button" id="btnNotifMarkAllRead" class="vh-notif-mark-all" title="Marcar todas como lidas">Marcar lidas</button>
          <button type="button" id="btnClearNotifs" class="vh-notif-clear-all" title="Limpar todas as notificações">Limpar todas</button>
        </div>
      </div>
      <div id="notifList" class="vh-notif-list">
        <div class="vh-notif-empty">
          <i class="fa-solid fa-bell-slash"></i>
          Nenhuma notificação por enquanto
        </div>
      </div>
    </div>
  `;

  userIconDiv.parentNode.insertBefore(wrapper, userIconDiv);

  const notifBtn = document.getElementById('notifBtn');
  const notifDropdown = document.getElementById('notifDropdown');
  const btnMarkAll = document.getElementById('btnNotifMarkAllRead');
  const btnClearAll = document.getElementById('btnClearNotifs');

  if (notifBtn && notifDropdown) {
    notifBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const menuUser = document.getElementById('menuUser');
      if (menuUser) menuUser.style.display = 'none';
      notifDropdown.classList.toggle('show');
    });

    document.addEventListener('click', (e) => {
      if (!wrapper.contains(e.target)) {
        notifDropdown.classList.remove('show');
      }
    });
  }

  if (btnMarkAll) {
    btnMarkAll.addEventListener('click', async (e) => {
      e.stopPropagation();
      await marcarTodasComoLidas();
    });
  }

  if (btnClearAll) {
    btnClearAll.addEventListener('click', async (e) => {
      e.stopPropagation();
      await limparTodasNotificacoes();
    });
  }
}

async function carregarNotificacoesUsuario(email) {
  const target = email || currentNotifUserEmail;
  if (!target) return;
  return await carregarNotificacoes(target);
}

if (typeof window !== 'undefined') {
  window.carregarNotificacoesUsuario = carregarNotificacoesUsuario;
  window.carregarNotificacoes = carregarNotificacoes;
}

async function carregarNotificacoes(userEmail) {
  if (!userEmail) return;
  currentNotifUserEmail = userEmail.toLowerCase().trim();

  // 1. Exibição imediata via cache local se disponível
  try {
    const cachedRaw = localStorage.getItem(`vh_cached_notif_${currentNotifUserEmail}`);
    if (cachedRaw) {
      const cached = JSON.parse(cachedRaw);
      if (Array.isArray(cached) && cached.length > 0) {
        atualizarInterfaceNotificacoes(cached);
      }
    }
  } catch (eCache) {}

  let notificacoes = null;

  // 2. Consulta via Supabase JS Client com timeout de segurança
  try {
    const supabase = await getSupabase();
    if (supabase) {
      const { data, error } = await supabase
        .from('notificacoes')
        .select('id, titulo, mensagem, tipo, lida, link, created_at')
        .ilike('user_email', currentNotifUserEmail)
        .order('created_at', { ascending: false })
        .limit(30);

      if (!error && Array.isArray(data)) {
        notificacoes = data;
      } else if (error) {
        console.warn('[VersusHub Notificações] Aviso ao consultar via client:', error?.message || error);
      }
    }
  } catch (eClient) {
    console.warn('[VersusHub Notificações] Exceção via client:', eClient?.message || eClient);
  }

  // 4. Se obteve com sucesso, atualiza o cache local e a interface
  if (notificacoes) {
    try {
      localStorage.setItem(`vh_cached_notif_${currentNotifUserEmail}`, JSON.stringify(notificacoes));
    } catch (eSave) {}
    atualizarInterfaceNotificacoes(notificacoes);
  } else {
    // 5. Se falhou tudo (offline total), mantém o cache ou exibe estado vazio
    try {
      const fallbackCache = JSON.parse(localStorage.getItem(`vh_cached_notif_${currentNotifUserEmail}`) || '[]');
      atualizarInterfaceNotificacoes(fallbackCache);
    } catch (e) {
      atualizarInterfaceNotificacoes([]);
    }
  }
}

function atualizarInterfaceNotificacoes(notificacoes) {
  const notifBadge = document.getElementById('notifBadge');
  const notifList = document.getElementById('notifList');
  if (!notifList) return;

  const naoLidas = (notificacoes || []).filter(n => !n.lida);
  const totalNaoLidas = naoLidas.length;

  if (notifBadge) {
    if (totalNaoLidas > 0) {
      notifBadge.textContent = totalNaoLidas > 9 ? '9+' : String(totalNaoLidas);
      notifBadge.style.display = 'flex';
    } else {
      notifBadge.style.display = 'none';
    }
  }

  if (!notificacoes || notificacoes.length === 0) {
    notifList.innerHTML = `
      <div class="vh-notif-empty">
        <i class="fa-solid fa-bell-slash"></i>
        Nenhuma notificação por enquanto
      </div>
    `;
    return;
  }

  notifList.innerHTML = notificacoes.map(n => {
    let iconClass = 'fa-solid fa-bell';
    let typeClass = 'default';
    if (n.tipo === 'equipe') {
      iconClass = 'fa-solid fa-users';
      typeClass = 'equipe';
    } else if (n.tipo === 'torneio') {
      iconClass = 'fa-solid fa-trophy';
      typeClass = 'torneio';
    } else if (n.tipo === 'sucesso') {
      iconClass = 'fa-solid fa-circle-check';
      typeClass = 'sucesso';
    } else if (n.tipo === 'sistema') {
      iconClass = 'fa-solid fa-shield-halved';
      typeClass = 'sistema';
    } else if (n.tipo === 'comentario') {
      iconClass = 'fa-solid fa-comments';
      typeClass = 'torneio';
    }

    const unreadClass = !n.lida ? 'unread' : '';
    const href = n.link || '#';

    return `
      <div class="vh-notif-item ${unreadClass}" data-id="${n.id}" data-link="${escapeHtml(href)}">
        <div class="vh-notif-icon ${typeClass}">
          <i class="${iconClass}"></i>
        </div>
        <div class="vh-notif-content">
          <div class="vh-notif-title" title="${escapeHtml(n.titulo || 'Notificação')}">${escapeHtml(n.titulo || 'Notificação')}</div>
          <div class="vh-notif-msg" title="${escapeHtml(n.mensagem || '')}">${escapeHtml(n.mensagem || '')}</div>
          ${(n.tipo === 'equipe' || (n.titulo && n.titulo.includes('Convite de Equipe'))) ? `
            <div class="vh-notif-actions" style="margin-top: 8px; display: flex; gap: 8px; flex-wrap: wrap;">
              <button type="button" class="btn-notif-aceitar-eq" data-id="${n.id}" data-link="${escapeHtml(href)}" style="background: #059669; border: none; color: #ffffff; padding: 5px 12px; border-radius: 6px; font-size: 12px; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; box-shadow: 0 2px 8px rgba(5,150,105,0.3);">
                <i class="fa-solid fa-check"></i> Aceitar Convite
              </button>
              <button type="button" class="btn-notif-recusar-eq" data-id="${n.id}" data-link="${escapeHtml(href)}" style="background: rgba(239, 68, 68, 0.2); border: 1px solid #ef4444; color: #fca5a5; padding: 5px 12px; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;">
                <i class="fa-solid fa-xmark"></i> Recusar
              </button>
            </div>
          ` : ''}
          <div class="vh-notif-time">${timeAgo(n.created_at)}</div>
        </div>
        ${!n.lida ? '<div class="vh-notif-dot" title="Não lida"></div>' : ''}
        <button type="button" class="vh-notif-delete-btn" data-id="${n.id}" title="Excluir notificação" aria-label="Excluir notificação">
          <i class="fa-solid fa-trash-can"></i>
        </button>
      </div>
    `;
  }).join('');

  // Cliques nos botões de Aceitar/Recusar convite de equipe direto
  notifList.querySelectorAll('.btn-notif-aceitar-eq').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      e.preventDefault();
      const notifId = btn.dataset.id;
      const link = btn.dataset.link || '';
      const match = link.match(/id=([^&]+)/);
      const eqId = match ? decodeURIComponent(match[1]) : '';

      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Aceitando...';

      try {
        const sb = await getSupabase();
        if (eqId && currentNotifUserEmail) {
          await sb.from('membros_equipe')
            .update({ status: 'Aceito' })
            .eq('equipe_id', String(eqId))
            .ilike('user_email', currentNotifUserEmail);
        }
        if (notifId) {
          await sb.from('notificacoes').delete().eq('id', notifId);
        }

        if (typeof showToast === 'function') {
          showToast('Você agora faz parte da equipe!');
        } else if (typeof window.showToast === 'function') {
          window.showToast('Você agora faz parte da equipe!');
        } else {
          alert('Você agora faz parte da equipe!');
        }

        await carregarNotificacoesUsuario();
      } catch (err) {
        console.error('Erro ao aceitar convite pela notificação:', err);
      }
    });
  });

  notifList.querySelectorAll('.btn-notif-recusar-eq').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      e.preventDefault();
      const notifId = btn.dataset.id;
      const link = btn.dataset.link || '';
      const match = link.match(/id=([^&]+)/);
      const eqId = match ? decodeURIComponent(match[1]) : '';

      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Recusando...';

      try {
        const sb = await getSupabase();
        if (eqId && currentNotifUserEmail) {
          await sb.from('membros_equipe')
            .delete()
            .eq('equipe_id', String(eqId))
            .ilike('user_email', currentNotifUserEmail);
        }
        if (notifId) {
          await sb.from('notificacoes').delete().eq('id', notifId);
        }

        if (typeof showToast === 'function') {
          showToast('Convite recusado.');
        } else if (typeof window.showToast === 'function') {
          window.showToast('Convite recusado.');
        } else {
          alert('Convite recusado.');
        }

        await carregarNotificacoesUsuario();
      } catch (err) {
        console.error('Erro ao recusar convite pela notificação:', err);
      }
    });
  });

  // Cliques nos itens para marcar lida e navegar
  notifList.querySelectorAll('.vh-notif-item').forEach(item => {
    item.addEventListener('click', async (e) => {
      if (e.target.closest('.vh-notif-delete-btn')) return;
      if (e.target.closest('.vh-notif-actions')) return;

      const notifId = item.getAttribute('data-id');
      const targetLink = item.getAttribute('data-link');
      if (notifId) {
        await marcarComoLida(notifId);
      }
      if (targetLink && targetLink !== '#' && targetLink !== 'null' && targetLink !== 'undefined') {
        window.location.href = targetLink;
      }
    });
  });

  // Cliques no botão de excluir notificação individual
  notifList.querySelectorAll('.vh-notif-delete-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      e.preventDefault();
      const notifId = btn.getAttribute('data-id');
      if (notifId) {
        const itemEl = btn.closest('.vh-notif-item');
        if (itemEl) {
          itemEl.style.transition = 'all 0.18s ease';
          itemEl.style.opacity = '0';
          itemEl.style.transform = 'translateX(20px)';
        }
        await excluirNotificacao(notifId);
      }
    });
  });
}

async function excluirNotificacao(id) {
  if (!id) return;
  try {
    const supabase = await getSupabase();
    if (supabase) {
      const { error } = await supabase
        .from('notificacoes')
        .delete()
        .eq('id', id);

      if (error) console.warn('[VersusHub Notificações] Aviso ao excluir via client:', error?.message || error);
    }
  } catch (err) {
    console.warn('[VersusHub Notificações] Aviso ao excluir notificação:', err?.message || err);
  }

  // Atualiza cache local imediatamente
  if (currentNotifUserEmail) {
    try {
      const cached = JSON.parse(localStorage.getItem(`vh_cached_notif_${currentNotifUserEmail}`) || '[]');
      const filtrado = cached.filter(n => String(n.id) !== String(id));
      localStorage.setItem(`vh_cached_notif_${currentNotifUserEmail}`, JSON.stringify(filtrado));
      atualizarInterfaceNotificacoes(filtrado);
    } catch (e) {}
    await carregarNotificacoes(currentNotifUserEmail);
  }
}

async function limparTodasNotificacoes() {
  if (!currentNotifUserEmail) return;
  try {
    const supabase = await getSupabase();
    if (supabase) {
      const { error } = await supabase
        .from('notificacoes')
        .delete()
        .ilike('user_email', currentNotifUserEmail);

      if (error) console.warn('[VersusHub Notificações] Aviso ao limpar via client:', error?.message || error);
    }
  } catch (err) {
    console.warn('[VersusHub Notificações] Aviso ao limpar notificações:', err?.message || err);
  }

  try {
    localStorage.setItem(`vh_cached_notif_${currentNotifUserEmail}`, '[]');
  } catch (e) {}
  atualizarInterfaceNotificacoes([]);
  if (currentNotifUserEmail) {
    await carregarNotificacoes(currentNotifUserEmail);
  }
}

async function marcarComoLida(id) {
  if (!id) return;
  try {
    const supabase = await getSupabase();
    if (supabase) {
      const { error } = await supabase
        .from('notificacoes')
        .update({ lida: true })
        .eq('id', id);
      if (error) console.warn('[VersusHub Notificações] Aviso ao marcar como lida via client:', error?.message || error);
    }
  } catch (e) {
    console.warn('[VersusHub Notificações] Aviso ao marcar como lida:', e?.message || e);
  }
  if (currentNotifUserEmail) {
    try {
      const cached = JSON.parse(localStorage.getItem(`vh_cached_notif_${currentNotifUserEmail}`) || '[]');
      const mod = cached.map(n => String(n.id) === String(id) ? { ...n, lida: true } : n);
      localStorage.setItem(`vh_cached_notif_${currentNotifUserEmail}`, JSON.stringify(mod));
      atualizarInterfaceNotificacoes(mod);
    } catch (e) {}
    await carregarNotificacoes(currentNotifUserEmail);
  }
}

async function marcarTodasComoLidas() {
  if (!currentNotifUserEmail) return;
  try {
    const supabase = await getSupabase();
    if (supabase) {
      const { error } = await supabase
        .from('notificacoes')
        .update({ lida: true })
        .ilike('user_email', currentNotifUserEmail)
        .eq('lida', false);
      if (error) console.warn('[VersusHub Notificações] Aviso ao marcar todas como lidas via client:', error?.message || error);
    }
  } catch (e) {
    console.warn('[VersusHub Notificações] Aviso ao marcar todas como lidas:', e?.message || e);
  }
  if (currentNotifUserEmail) {
    try {
      const cached = JSON.parse(localStorage.getItem(`vh_cached_notif_${currentNotifUserEmail}`) || '[]');
      const mod = cached.map(n => ({ ...n, lida: true }));
      localStorage.setItem(`vh_cached_notif_${currentNotifUserEmail}`, JSON.stringify(mod));
      atualizarInterfaceNotificacoes(mod);
    } catch (e) {}
    await carregarNotificacoes(currentNotifUserEmail);
  }
}

function agendarConsultaNotificacoes(emailClean, intervalo) {
  notifIntervaloAtual = intervalo;
  if (notifInterval) clearInterval(notifInterval);
  notifInterval = setInterval(() => {
    // Aba em segundo plano: não consulta (atualiza ao voltar)
    if (document.hidden) return;
    carregarNotificacoes(emailClean);
  }, intervalo);
}

function iniciarEscutaNotificacoes(userEmail) {
  if (!userEmail) return;
  const emailClean = userEmail.toLowerCase().trim();
  currentNotifUserEmail = emailClean;

  renderNotifBellUI();
  carregarNotificacoes(emailClean);
  agendarConsultaNotificacoes(emailClean, NOTIF_RESERVA_SEM_REALTIME_MS);

  if (!notifVisibilidadeConfigurada) {
    notifVisibilidadeConfigurada = true;
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && currentNotifUserEmail) carregarNotificacoes(currentNotifUserEmail);
    });
  }

  getSupabase().then(supabase => {
    if (!supabase || typeof supabase.channel !== 'function') return;
    try {
      if (realtimeChannel) supabase.removeChannel(realtimeChannel);
      realtimeChannel = supabase
        .channel(`notif-${emailClean}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'notificacoes',
            filter: `user_email=eq.${emailClean}`
          },
          () => {
            carregarNotificacoes(emailClean);
          }
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            agendarConsultaNotificacoes(emailClean, NOTIF_RESERVA_COM_REALTIME_MS);
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            if (notifIntervaloAtual !== NOTIF_RESERVA_SEM_REALTIME_MS) {
              agendarConsultaNotificacoes(emailClean, NOTIF_RESERVA_SEM_REALTIME_MS);
            }
          }
        });
    } catch (e) {
      console.warn('[VersusHub Notificações] Erro ao subscrever canal realtime:', e);
    }
  });
}

function desativarEscutaNotificacoes() {
  if (notifInterval) clearInterval(notifInterval);
  const bellWrapper = document.getElementById('vhNotifBellWrapper');
  if (bellWrapper) bellWrapper.remove();
}

window.excluirNotificacao = excluirNotificacao;
window.limparTodasNotificacoes = limparTodasNotificacoes;
window.marcarComoLida = marcarComoLida;
window.marcarTodasComoLidas = marcarTodasComoLidas;
window.carregarNotificacoes = carregarNotificacoes;

// =========================================================
//  BANNERS SEM CORTE (fundo desfocado da própria imagem)
//  Os banners de torneio eram cortados (object-fit: cover) ou esticados
//  (object-fit: fill), conforme a página. Aqui eles passam a aparecer
//  inteiros, e o espaço que sobra é preenchido com uma versão desfocada da
//  própria imagem, como no YouTube/Twitch. Vale em todas as páginas que
//  carregam este script, inclusive para cartões criados depois (observer).
// =========================================================
(function iniciarBannersSemCorte() {
  const SELETORES_BANNER = [
    '.carousel-slide img',
    '.card-torneio img',
    '.manage-card-banner-wrapper img',
    '.torneio-banner img'
  ].join(',');

  const ESCURECER = 'linear-gradient(rgba(10, 10, 15, 0.35), rgba(10, 10, 15, 0.35))';

  function aplicarFundo(img) {
    const src = img.currentSrc || img.src;
    if (!src || img.dataset.semCorteSrc === src) return;
    img.dataset.semCorteSrc = src;

    img.style.setProperty('object-fit', 'contain', 'important');
    img.style.setProperty('background-color', '#0f0f14', 'important');
    img.style.setProperty('background-size', 'cover', 'important');
    img.style.setProperty('background-position', 'center', 'important');
    img.style.setProperty('background-repeat', 'no-repeat', 'important');

    // Miniatura de 24px: ampliada como fundo, fica naturalmente desfocada
    const miniatura = new Image();
    miniatura.crossOrigin = 'anonymous';
    miniatura.onload = () => {
      try {
        const largura = 24;
        const altura = Math.max(1, Math.round(largura * (miniatura.naturalHeight / Math.max(1, miniatura.naturalWidth))));
        const canvas = document.createElement('canvas');
        canvas.width = largura;
        canvas.height = altura;
        canvas.getContext('2d').drawImage(miniatura, 0, 0, largura, altura);
        const dados = canvas.toDataURL('image/jpeg', 0.7);
        if (img.dataset.semCorteSrc === src) {
          img.style.setProperty('background-image', `${ESCURECER}, url("${dados}")`, 'important');
        }
      } catch (e) {
        usarImagemEscurecida();
      }
    };
    // Servidor que não permite ler a imagem: usa a própria imagem bem escurecida
    const usarImagemEscurecida = () => {
      if (img.dataset.semCorteSrc !== src) return;
      img.style.setProperty('background-image',
        `linear-gradient(rgba(10, 10, 15, 0.78), rgba(10, 10, 15, 0.78)), url("${src.replace(/"/g, '%22')}")`, 'important');
    };
    miniatura.onerror = usarImagemEscurecida;
    miniatura.src = src;
  }

  function preparar(img) {
    if (!(img instanceof HTMLImageElement) || !img.matches(SELETORES_BANNER)) return;
    if (img.complete && img.naturalWidth > 0) aplicarFundo(img);
    if (!img.dataset.semCorteOuvindo) {
      img.dataset.semCorteOuvindo = '1';
      img.addEventListener('load', () => aplicarFundo(img));
    }
  }

  function varrer(raiz) {
    if (!raiz || !raiz.querySelectorAll) return;
    if (raiz.matches && raiz.matches(SELETORES_BANNER)) preparar(raiz);
    raiz.querySelectorAll(SELETORES_BANNER).forEach(preparar);
  }

  const iniciar = () => {
    varrer(document.body);
    new MutationObserver(mudancas => {
      mudancas.forEach(m => {
        m.addedNodes.forEach(varrer);
        if (m.type === 'attributes' && m.target instanceof HTMLImageElement) preparar(m.target);
      });
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();

// =========================================================
// BUSCA DO HEADER (sugestões de torneios, equipes e usuários)
// =========================================================
(function iniciarBuscaDoHeader() {
  const iniciar = () => {
    import('/pagina_inicial/js/busca-header.js')
      .then(m => m.iniciarBuscaHeader())
      .catch(err => console.warn('[VersusHub Busca] Busca do header indisponível:', err?.message || err));
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar);
  } else {
    iniciar();
  }
})();

// =========================================================
// "SEJA PRO" (só para quem está deslogado ou no plano Grátis)
// - header: botão dourado; onde o header fica apertado vira só o selo, ou
//   sai do header e aparece no topo do menu lateral (regras em estilos.css);
// - menu lateral: item "Seja Pro";
// - home: faixa "Organize sem limites", que pode ser fechada (fica lembrado).
// =========================================================
(function iniciarOfertaPro() {
  const CHAVE_FAIXA_FECHADA = 'vh_faixa_pro_fechada';
  // Selo dourado (o mesmo desenho do selo Pro+ de supabaseClient.js)
  const SELO_DOURADO = '<svg class="vh-seja-pro-selo" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M12 1.6 20.6 5v6.4c0 5.3-3.6 9.4-8.6 10.9-5-1.5-8.6-5.6-8.6-10.9V5Z" fill="#f59e0b" stroke="#fbbf24" stroke-width="1.2" stroke-linejoin="round"/><path d="M7.6 7.8 12 16.6l4.4-8.8" fill="none" stroke="#1a1a24" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  let mostrarOferta = null;

  function faixaFechada() {
    try { return localStorage.getItem(CHAVE_FAIXA_FECHADA) === '1'; } catch (e) { return false; }
  }

  function garantirBotaoHeader() {
    let btn = document.getElementById('vhSejaPro');
    if (btn) return btn;
    const headerRight = document.querySelector('.navbar .header-right') || document.querySelector('.header-right');
    if (!headerRight) return null;
    btn = document.createElement('a');
    btn.id = 'vhSejaPro';
    btn.className = 'vh-seja-pro';
    btn.href = '/planos/planos.html';
    btn.title = 'Seja Pro: conheça os planos';
    btn.innerHTML = SELO_DOURADO + '<span class="vh-seja-pro-texto">Seja Pro</span>';
    const antes = headerRight.querySelector(':scope > #btentrar')
      || headerRight.querySelector(':scope > #vhNotifBellWrapper')
      || headerRight.querySelector(':scope > .user-icon');
    headerRight.insertBefore(btn, antes || null);
    return btn;
  }

  function garantirItemLateral() {
    let item = document.getElementById('vhSidebarSejaPro');
    if (item) return item;
    const nav = document.querySelector('#sidebar .sidebar-nav');
    if (!nav) return null;
    item = document.createElement('a');
    item.id = 'vhSidebarSejaPro';
    item.className = 'vh-sidebar-seja-pro';
    item.href = '/planos/planos.html';
    item.innerHTML = SELO_DOURADO + '<span>Seja Pro</span>';
    nav.insertBefore(item, nav.firstChild);
    return item;
  }

  function ligarFaixa() {
    const faixa = document.getElementById('vhFaixaPro');
    if (!faixa || faixa.dataset.ligada) return faixa;
    faixa.dataset.ligada = '1';
    const fechar = faixa.querySelector('.vh-faixa-pro-fechar');
    if (fechar) {
      fechar.addEventListener('click', () => {
        try { localStorage.setItem(CHAVE_FAIXA_FECHADA, '1'); } catch (e) {}
        faixa.hidden = true;
      });
    }
    return faixa;
  }

  function aplicar(mostrar) {
    mostrarOferta = !!mostrar;
    const btn = garantirBotaoHeader();
    const item = garantirItemLateral();
    const faixa = ligarFaixa();
    if (btn) btn.hidden = !mostrarOferta;
    if (item) item.hidden = !mostrarOferta;
    if (faixa) faixa.hidden = !mostrarOferta || faixaFechada();
  }

  window.vhAplicarOfertaPro = function (mostrar) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => aplicar(mostrar), { once: true });
    } else {
      aplicar(mostrar);
    }
  };
})();
