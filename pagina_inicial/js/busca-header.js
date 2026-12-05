// /pagina_inicial/js/busca-header.js
// Busca do header (todas as páginas com header). Carregado pelo script.js.
//
// - Sugestões a partir de 2 caracteres, 300 ms depois da última tecla.
// - Até 5 resultados por grupo: Torneios (nome, jogo), Equipes (nome, tag)
//   e Usuários (nome), com assinantes (Pro+ e Pro) primeiro em cada grupo.
// - Enter (sem item selecionado) abre /pagina_inicial/torneios.html?busca=...
// - Setas navegam, Esc ou clique fora fecham. No celular a busca abre em tela
//   cheia.
//
// Tráfego: cada consulta pede só as colunas mostradas, com limite de linhas,
// e o resultado de cada termo fica guardado enquanto a página estiver aberta.

const MIN_CARACTERES = 2;
const ESPERA_MS = 300;
const POR_GRUPO = 5;
// Equipes não têm o plano na tabela (ele é do líder): pedimos algumas a mais
// para conseguir pôr as de líder assinante primeiro.
const EQUIPES_CANDIDATAS = 15;
const MAX_CARACTERES = 60;
const LARGURA_CELULAR = 768;

const IMG_TORNEIO = '/images/logo_versushub.png';
const IMG_EQUIPE = '/image/logo.png';
const IMG_USUARIO = '/image/boneco_logo_ofc.png';

let _modulo = null;
function carregarSupabase() {
  if (!_modulo) {
    // Se falhar (rede), a próxima busca tenta carregar de novo
    _modulo = import('/supabaseClient.js').catch(err => { _modulo = null; throw err; });
  }
  return _modulo;
}

function escapar(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Texto seguro para os filtros .or()/.ilike() do Supabase: escapa % e _ como
// no supabaseClient.js e troca o que quebra o filtro (vírgula, parênteses,
// aspas e *) por _, que no ilike vale por um caractere qualquer.
function padraoBusca(termo) {
  return String(termo || '')
    .trim()
    .replace(/[\\%_]/g, c => '\\' + c)
    .replace(/[,()"*]/g, '_');
}

function urlImagem(valor, reserva) {
  const v = String(valor || '').trim();
  // Base64 não é usado na busca (só endereços do Storage ou do site)
  if (!v || v.startsWith('data:')) return reserva;
  return v;
}

function ordemPlano(plano) {
  return plano === 'pro_plus' ? 0 : plano === 'pro' ? 1 : 2;
}

function ehCelular() {
  return window.matchMedia(`(max-width: ${LARGURA_CELULAR}px)`).matches;
}

// ------------------------------------------------------------------
// Consultas
// ------------------------------------------------------------------
let usarViewTorneios = true;

async function buscarTorneios(m, padrao, sinal) {
  if (usarViewTorneios) {
    const { data, error } = await m.supabase
      .from('vw_torneios_destaque')
      .select('id, nome, jogo, banner, "criadorEmail", organizador_nome, plano, cor_nome')
      .or(`nome.ilike.%${padrao}%,jogo.ilike.%${padrao}%`)
      .order('ordem_plano', { ascending: true })
      .order('created_at', { ascending: false })
      .limit(POR_GRUPO)
      .abortSignal(sinal);
    if (!error) return data || [];
    if (!/PGRST205|42P01|vw_torneios_destaque/i.test(`${error.code || ''} ${error.message || ''}`)) throw error;
    usarViewTorneios = false; // SQL da view ainda não rodado
  }
  const { data, error } = await m.supabase
    .from('torneios')
    .select('id, nome, jogo, banner')
    .or(`nome.ilike.%${padrao}%,jogo.ilike.%${padrao}%`)
    .order('created_at', { ascending: false })
    .limit(POR_GRUPO)
    .abortSignal(sinal);
  if (error) throw error;
  return data || [];
}

async function buscarEquipes(m, padrao, sinal) {
  const [{ data, error }, planos] = await Promise.all([
    m.supabase
      .from('equipes')
      .select('id, nome, tag, logo, leaderName, leaderEmail')
      .or(`nome.ilike.%${padrao}%,tag.ilike.%${padrao}%`)
      .order('nome', { ascending: true })
      .limit(EQUIPES_CANDIDATAS)
      .abortSignal(sinal),
    m.carregarPlanosPagos()
  ]);
  if (error) throw error;
  return (data || [])
    .map((e, i) => {
      const info = planos.get(String(e.leaderEmail || '').toLowerCase().trim()) || { plano: 'gratis', cor: null };
      return { ...e, _info: info, _pos: i };
    })
    .sort((a, b) => ordemPlano(a._info.plano) - ordemPlano(b._info.plano) || a._pos - b._pos)
    .slice(0, POR_GRUPO);
}

async function buscarUsuarios(m, padrao, sinal) {
  // plano em ordem decrescente: pro_plus, pro, gratis (assinantes primeiro)
  const consulta = colunas => m.supabase
    .from('usuarios_publicos')
    .select(colunas)
    .ilike('nome', `%${padrao}%`)
    .order('plano', { ascending: false, nullsFirst: false })
    .order('nome', { ascending: true })
    .limit(POR_GRUPO)
    .abortSignal(sinal);
  let { data, error } = await consulta('id, nome, avatar, plano, cor_nome');
  if (error && error.name !== 'AbortError' && !/abort/i.test(error.message || '')) {
    // Banco sem as colunas de plano: busca sem selo
    ({ data, error } = await m.supabase
      .from('usuarios_publicos')
      .select('id, nome, avatar')
      .ilike('nome', `%${padrao}%`)
      .order('nome', { ascending: true })
      .limit(POR_GRUPO)
      .abortSignal(sinal));
  }
  if (error) throw error;
  return data || [];
}

// ------------------------------------------------------------------
// Interface
// ------------------------------------------------------------------
export function iniciarBuscaHeader() {
  if (document.getElementById('vhBusca')) return;
  const headerRight = document.querySelector('.navbar .header-right') || document.querySelector('.header-right');
  if (!headerRight) return;

  const raiz = document.createElement('div');
  raiz.className = 'vh-busca';
  raiz.id = 'vhBusca';
  raiz.innerHTML = `
    <button type="button" class="vh-busca-abrir" id="vhBuscaAbrir" aria-label="Abrir busca" aria-expanded="false" aria-controls="vhBuscaPainel">
      <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
    </button>
    <div class="vh-busca-painel" id="vhBuscaPainel" role="search">
      <div class="vh-busca-campo">
        <i class="fa-solid fa-magnifying-glass vh-busca-lupa" aria-hidden="true"></i>
        <label for="vhBuscaHeader" class="sr-only">Buscar torneios, equipes e jogadores</label>
        <input type="search" id="vhBuscaHeader" class="vh-busca-input" placeholder="Buscar torneios, equipes..."
          autocomplete="off" spellcheck="false" maxlength="${MAX_CARACTERES}" enterkeyhint="search"
          role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="vhBuscaLista">
        <button type="button" class="vh-busca-fechar" id="vhBuscaFechar" aria-label="Fechar busca">
          <i class="fa-solid fa-xmark" aria-hidden="true"></i>
        </button>
      </div>
      <div class="vh-busca-dropdown" id="vhBuscaDropdown" hidden>
        <div class="vh-busca-resultados" aria-live="polite">
          <p class="vh-busca-status" id="vhBuscaStatus"></p>
          <div class="vh-busca-lista" id="vhBuscaLista" role="listbox" aria-label="Sugestões da busca"></div>
        </div>
        <a class="vh-busca-ver-todos" id="vhBuscaVerTodos" href="/pagina_inicial/torneios.html" hidden>
          <span>Ver todos os torneios com "<span id="vhBuscaVerTodosTermo"></span>"</span>
          <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>
        </a>
      </div>
    </div>
  `;
  headerRight.insertBefore(raiz, headerRight.firstChild);

  const btnAbrir = raiz.querySelector('#vhBuscaAbrir');
  const btnFechar = raiz.querySelector('#vhBuscaFechar');
  const input = raiz.querySelector('#vhBuscaHeader');
  const dropdown = raiz.querySelector('#vhBuscaDropdown');
  const status = raiz.querySelector('#vhBuscaStatus');
  const lista = raiz.querySelector('#vhBuscaLista');
  const verTodos = raiz.querySelector('#vhBuscaVerTodos');
  const verTodosTermo = raiz.querySelector('#vhBuscaVerTodosTermo');

  // Na página de torneios, o campo já começa com a busca da URL
  const buscaUrl = new URLSearchParams(window.location.search).get('busca');
  if (buscaUrl && /\/pagina_inicial\/torneios\.html$/.test(window.location.pathname)) {
    input.value = buscaUrl.slice(0, MAX_CARACTERES);
  }

  const cache = new Map();
  let timer = null;
  let controle = null;
  let ultimoTermo = '';
  let ativo = -1;

  // Lupa visível (celular e telas médias): a busca abre num painel próprio
  const modoLupa = () => getComputedStyle(btnAbrir).display !== 'none';
  const opcoes = () => Array.from(lista.querySelectorAll('[role="option"]'));

  function urlBuscaCompleta(termo) {
    return `/pagina_inicial/torneios.html?busca=${encodeURIComponent(termo)}`;
  }

  function marcarAtivo(indice) {
    const itens = opcoes();
    itens.forEach(el => el.setAttribute('aria-selected', 'false'));
    ativo = itens.length ? Math.max(-1, Math.min(indice, itens.length - 1)) : -1;
    if (ativo >= 0) {
      const el = itens[ativo];
      el.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', el.id);
      el.scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  function abrirDropdown() {
    dropdown.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  function fecharDropdown() {
    dropdown.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    marcarAtivo(-1);
  }

  function abrirTelaCheia() {
    raiz.classList.add('vh-busca--aberta');
    btnAbrir.setAttribute('aria-expanded', 'true');
    if (ehCelular()) document.documentElement.classList.add('vh-busca-travada');
    input.focus();
    if (input.value.trim().length >= MIN_CARACTERES) agendarBusca(true);
  }

  function fecharTudo({ devolverFoco = false } = {}) {
    clearTimeout(timer);
    fecharDropdown();
    const estavaAberta = raiz.classList.contains('vh-busca--aberta');
    raiz.classList.remove('vh-busca--aberta');
    btnAbrir.setAttribute('aria-expanded', 'false');
    document.documentElement.classList.remove('vh-busca-travada');
    if (devolverFoco) {
      if (estavaAberta && modoLupa()) {
        btnAbrir.focus();
      } else {
        ignorarFoco = document.activeElement !== input;
        input.focus();
      }
    }
  }

  function linhaHTML(id, href, img, imgReserva, titulo, subtitulo, redonda) {
    return `
      <a class="vh-busca-item" role="option" id="${id}" href="${escapar(href)}" aria-selected="false" tabindex="-1">
        <img class="vh-busca-miniatura${redonda ? ' vh-busca-miniatura--redonda' : ''}" src="${escapar(img)}" alt="" loading="lazy" decoding="async"
          referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='${imgReserva}'">
        <span class="vh-busca-textos">
          <span class="vh-busca-titulo">${titulo}</span>
          ${subtitulo ? `<span class="vh-busca-sub">${subtitulo}</span>` : ''}
        </span>
      </a>`;
  }

  // Torneio com organizador: o item vira um <div role="option"> com o link do
  // torneio cobrindo o item inteiro e o link do organizador por cima dele
  // (um <a> não pode ficar dentro de outro <a>)
  function linhaCompostaHTML(id, href, img, imgReserva, titulo, subtitulo) {
    return `
      <div class="vh-busca-item vh-busca-item--composto" role="option" id="${id}" data-href="${escapar(href)}" aria-selected="false">
        <img class="vh-busca-miniatura" src="${escapar(img)}" alt="" loading="lazy" decoding="async"
          referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='${imgReserva}'">
        <span class="vh-busca-textos">
          <a class="vh-busca-titulo vh-busca-item-link" href="${escapar(href)}" tabindex="-1">${titulo}</a>
          <span class="vh-busca-sub">${subtitulo}</span>
        </span>
      </div>`;
  }

  function renderizar(termo, res, nomeComPlanoHTML, nomeOrganizadorLinkHTML) {
    const grupos = [];
    let n = 0;

    if (res.torneios.length) {
      grupos.push(`<div class="vh-busca-grupo" role="group" aria-labelledby="vhBuscaGT"><p class="vh-busca-grupo-titulo" id="vhBuscaGT">Torneios</p>` +
        res.torneios.map(t => {
          const href = `/torneio/custom.html?id=${encodeURIComponent(t.id)}`;
          const titulo = `<span class="vh-busca-nome-simples">${escapar(t.nome || 'Torneio')}</span>`;
          const jogo = escapar(t.jogo || 'Jogo');
          const infoOrg = { plano: t.plano, cor: t.cor_nome };
          // A view não traz o id do organizador: o link do perfil usa o e-mail
          if (t.organizador_nome && t.criadorEmail && nomeOrganizadorLinkHTML) {
            const org = nomeOrganizadorLinkHTML(t.organizador_nome, infoOrg, { email: t.criadorEmail }, { tabindex: -1 });
            return linhaCompostaHTML(`vhBuscaOp${n++}`, href, urlImagem(t.banner, IMG_TORNEIO), IMG_TORNEIO, titulo, `${jogo} · ${org}`);
          }
          const org = t.organizador_nome ? ` · ${nomeComPlanoHTML(t.organizador_nome, infoOrg)}` : '';
          return linhaHTML(`vhBuscaOp${n++}`, href, urlImagem(t.banner, IMG_TORNEIO), IMG_TORNEIO, titulo, `${jogo}${org}`, false);
        }).join('') + '</div>');
    }

    if (res.equipes.length) {
      grupos.push(`<div class="vh-busca-grupo" role="group" aria-labelledby="vhBuscaGE"><p class="vh-busca-grupo-titulo" id="vhBuscaGE">Equipes</p>` +
        res.equipes.map(e => {
          const tag = e.tag ? `[${escapar(e.tag)}]` : '';
          const lider = e.leaderName ? `Líder: ${nomeComPlanoHTML(e.leaderName, e._info)}` : '';
          return linhaHTML(`vhBuscaOp${n++}`, `/equipes/template_equipe.html?id=${encodeURIComponent(e.id)}`,
            urlImagem(e.logo, IMG_EQUIPE), IMG_EQUIPE,
            `<span class="vh-busca-nome-simples">${escapar(e.nome || 'Equipe')}</span>`,
            [tag, lider].filter(Boolean).join(' · '), true);
        }).join('') + '</div>');
    }

    if (res.usuarios.length) {
      grupos.push(`<div class="vh-busca-grupo" role="group" aria-labelledby="vhBuscaGU"><p class="vh-busca-grupo-titulo" id="vhBuscaGU">Usuários</p>` +
        res.usuarios.map(u => linhaHTML(`vhBuscaOp${n++}`, `/perfil/perfil-publico.html?id=${encodeURIComponent(u.id)}`,
          urlImagem(u.avatar, IMG_USUARIO), IMG_USUARIO,
          nomeComPlanoHTML(u.nome || 'Jogador', { plano: u.plano, cor: u.cor_nome }), '', true)
        ).join('') + '</div>');
    }

    lista.innerHTML = grupos.join('');
    ativo = -1;
    input.removeAttribute('aria-activedescendant');

    if (res.erros === 3) {
      status.textContent = 'Não foi possível buscar agora. Tente de novo em instantes.';
      status.className = 'vh-busca-status vh-busca-status--erro';
    } else if (!n) {
      status.textContent = `Nenhum resultado para "${termo}".`;
      status.className = 'vh-busca-status';
    } else {
      status.textContent = `${n} resultado${n > 1 ? 's' : ''}${res.erros ? ' (parte da busca falhou)' : ''}`;
      status.className = 'vh-busca-status vh-busca-status--discreto';
    }

    verTodosTermo.textContent = termo;
    verTodos.href = urlBuscaCompleta(termo);
    verTodos.hidden = false;
    abrirDropdown();
  }

  async function executarBusca(termo) {
    const chave = termo.toLowerCase();
    if (controle) controle.abort();
    controle = new AbortController();
    const sinal = controle.signal;

    status.textContent = 'Buscando...';
    status.className = 'vh-busca-status';
    if (!cache.has(chave)) {
      lista.innerHTML = '';
      verTodos.hidden = true;
    }
    abrirDropdown();

    let m;
    try {
      m = await carregarSupabase();
    } catch (err) {
      if (termo !== ultimoTermo) return;
      renderizar(termo, { torneios: [], equipes: [], usuarios: [], erros: 3 }, escapar);
      return;
    }

    let res = cache.get(chave);
    if (!res) {
      const padrao = padraoBusca(termo);
      const tentar = p => p.then(v => ({ ok: true, v }), err => ({ ok: false, err }));
      const [t, e, u] = await Promise.all([
        tentar(buscarTorneios(m, padrao, sinal)),
        tentar(buscarEquipes(m, padrao, sinal)),
        tentar(buscarUsuarios(m, padrao, sinal))
      ]);
      if (sinal.aborted || termo !== ultimoTermo) return; // chegou outra busca
      [t, e, u].forEach(r => { if (!r.ok) console.warn('[VersusHub Busca]', r.err?.message || r.err); });
      res = {
        torneios: t.ok ? t.v : [],
        equipes: e.ok ? e.v : [],
        usuarios: u.ok ? u.v : [],
        erros: [t, e, u].filter(r => !r.ok).length
      };
      if (!res.erros) cache.set(chave, res); // só guarda buscas completas
    }
    if (termo !== ultimoTermo) return;
    renderizar(termo, res, m.nomeComPlanoHTML, m.nomeOrganizadorLinkHTML);
  }

  function agendarBusca(imediata = false) {
    clearTimeout(timer);
    const termo = input.value.trim().slice(0, MAX_CARACTERES);
    if (termo.length < MIN_CARACTERES) {
      ultimoTermo = '';
      if (controle) controle.abort();
      lista.innerHTML = '';
      verTodos.hidden = true;
      if (termo.length && raiz.classList.contains('vh-busca--aberta')) {
        status.textContent = `Digite pelo menos ${MIN_CARACTERES} caracteres.`;
        status.className = 'vh-busca-status vh-busca-status--discreto';
        abrirDropdown();
      } else {
        fecharDropdown();
      }
      return;
    }
    if (termo === ultimoTermo && !imediata && !dropdown.hidden) return;
    ultimoTermo = termo;
    timer = setTimeout(() => executarBusca(termo), imediata ? 0 : ESPERA_MS);
  }

  // Eventos
  input.addEventListener('input', () => agendarBusca());
  // Ao voltar para o campo (Tab ou clique), mostra de novo as sugestões
  let ignorarFoco = false;
  input.addEventListener('focus', () => {
    if (ignorarFoco) { ignorarFoco = false; return; }
    if (input.value.trim().length >= MIN_CARACTERES && dropdown.hidden) agendarBusca(true);
  });
  input.addEventListener('click', () => {
    if (input.value.trim().length >= MIN_CARACTERES && dropdown.hidden) agendarBusca(true);
  });

  input.addEventListener('keydown', ev => {
    const itens = opcoes();
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      if (dropdown.hidden && input.value.trim().length >= MIN_CARACTERES) { agendarBusca(true); return; }
      marcarAtivo(ativo + 1 >= itens.length ? 0 : ativo + 1);
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      marcarAtivo(ativo <= 0 ? itens.length - 1 : ativo - 1);
    } else if (ev.key === 'Home' && ativo >= 0) {
      ev.preventDefault();
      marcarAtivo(0);
    } else if (ev.key === 'End' && ativo >= 0) {
      ev.preventDefault();
      marcarAtivo(itens.length - 1);
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      if (ativo >= 0 && itens[ativo] && !dropdown.hidden) {
        window.location.href = itens[ativo].href || itens[ativo].dataset.href;
        return;
      }
      const termo = input.value.trim().slice(0, MAX_CARACTERES);
      if (termo) window.location.href = urlBuscaCompleta(termo);
    } else if (ev.key === 'Escape') {
      // Com a lupa: fecha o painel (tela cheia no celular). Campo fixo no
      // header: fecha só a lista.
      ev.preventDefault();
      if (modoLupa() && raiz.classList.contains('vh-busca--aberta')) fecharTudo({ devolverFoco: true });
      else fecharDropdown();
    }
  });

  // Esc também fecha quando o foco está num item da lista (clique do mouse)
  raiz.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && ev.target !== input) {
      ev.preventDefault();
      fecharTudo({ devolverFoco: true });
    }
  });

  lista.addEventListener('mousemove', ev => {
    const item = ev.target.closest('[role="option"]');
    if (!item) return;
    const i = opcoes().indexOf(item);
    if (i !== ativo) marcarAtivo(i);
  });

  btnAbrir.addEventListener('click', abrirTelaCheia);
  btnFechar.addEventListener('click', () => fecharTudo({ devolverFoco: true }));

  // Clique fora fecha (no celular a tela cheia só fecha pelo botão ou Esc)
  document.addEventListener('pointerdown', ev => {
    if (raiz.contains(ev.target)) return;
    if (ehCelular() && raiz.classList.contains('vh-busca--aberta')) return;
    fecharTudo();
  });

  // Ao sair do modo celular com a tela cheia aberta, destrava a página
  window.matchMedia(`(max-width: ${LARGURA_CELULAR}px)`).addEventListener?.('change', ev => {
    if (!ev.matches) document.documentElement.classList.remove('vh-busca-travada');
    else if (raiz.classList.contains('vh-busca--aberta') && document.activeElement !== input) fecharTudo();
  });
}
