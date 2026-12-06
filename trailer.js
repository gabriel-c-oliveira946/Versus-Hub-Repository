// /trailer.js
// Trailer do torneio (planos Pro e Pro+): campo "Link do trailer (YouTube)" na
// criação e na edição, e o botão "Assistir trailer" sobre o banner, que abre
// um modal com o player do youtube-nocookie.com.
//
// O banco confere de novo o formato do link (restrição torneios_trailer_url_check)
// e o plano de quem grava (gatilho vh_validar_trailer_torneio), na seção 20 do
// supabase_seguranca.sql. Se o plano do organizador cair, o link fica guardado
// e o trailer só deixa de aparecer.

import { infoPlanoDoUsuario } from '/supabaseClient.js';

const PLANOS_COM_TRAILER = ['pro', 'pro_plus'];
const ID_YOUTUBE = /^[A-Za-z0-9_-]{11}$/;

function escapar(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function planoTemTrailer(plano) {
  return PLANOS_COM_TRAILER.includes(String(plano || '').toLowerCase());
}

/**
 * Lê um link do YouTube (com ou sem https://) e devolve { id, tipo, url }, com
 * a url no formato que o banco aceita, ou null se não for um link aceito.
 * Aceita youtube.com/watch?v=, youtu.be/ e youtube.com/shorts/.
 * Com { aceitarLive: true } também aceita youtube.com/live/ID (usado pelo player
 * de transmissão da página do torneio; o campo do trailer não passa a opção,
 * porque o banco não aceita esse formato em trailer_url).
 */
export function lerLinkTrailer(texto, { aceitarLive = false } = {}) {
  let s = String(texto ?? '').trim();
  if (!s || /\s/.test(s) || s.length > 300) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch (err) { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password || (u.port && u.port !== '443')) return null;
  const host = u.hostname.toLowerCase();
  const partes = u.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be') {
    const id = partes[0] || '';
    return partes.length === 1 && ID_YOUTUBE.test(id) ? { id, tipo: 'video', url: `https://youtu.be/${id}` } : null;
  }
  if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com') {
    if (partes.length === 1 && partes[0] === 'watch') {
      const id = u.searchParams.get('v') || '';
      return ID_YOUTUBE.test(id) ? { id, tipo: 'video', url: `https://www.youtube.com/watch?v=${id}` } : null;
    }
    if (partes.length === 2 && partes[0] === 'shorts' && ID_YOUTUBE.test(partes[1])) {
      return { id: partes[1], tipo: 'shorts', url: `https://www.youtube.com/shorts/${partes[1]}` };
    }
    if (aceitarLive && partes.length === 2 && partes[0] === 'live' && ID_YOUTUBE.test(partes[1])) {
      return { id: partes[1], tipo: 'live', url: `https://www.youtube.com/live/${partes[1]}` };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Campo "Link do trailer (YouTube)" (criação e edição)
// ---------------------------------------------------------------------------

let contadorCampos = 0;

/**
 * Cria o bloco do campo e o insere no lugar indicado:
 *  - antesDe: elemento antes do qual o bloco entra; ou
 *  - dentro: elemento ao qual o bloco é acrescentado no fim.
 * valor: link atual do torneio. emailOrganizador: para conferir o plano.
 * No Grátis o campo fica bloqueado, com link para os planos.
 * Devolve o bloco (use valorCampoTrailer para ler o valor).
 */
export function prepararCampoTrailer({ antesDe = null, dentro = null, valor = '', emailOrganizador = '', classeExtra = '' } = {}) {
  const pai = antesDe ? antesDe.parentNode : dentro;
  if (!pai) return null;
  pai.querySelectorAll(':scope > .vh-trailer-campo').forEach(el => el.remove());

  const id = `vhTrailerLink${++contadorCampos}`;
  const bloco = document.createElement('div');
  bloco.className = `vh-trailer-campo ${classeExtra}`.trim();
  bloco.dataset.estado = 'carregando';
  bloco.innerHTML = `
    <label for="${id}" class="vh-trailer-rotulo">
      Link do trailer (YouTube)
      <span class="vh-trailer-selo">Pro e Pro+</span>
    </label>
    <input type="url" id="${id}" class="vh-trailer-input" inputmode="url" maxlength="300" autocomplete="off"
      placeholder="https://www.youtube.com/watch?v=..." aria-describedby="${id}Ajuda ${id}Erro" disabled>
    <span class="vh-trailer-ajuda" id="${id}Ajuda">Verificando seu plano...</span>
    <span class="vh-trailer-erro" id="${id}Erro" role="alert" hidden></span>`;
  if (antesDe) pai.insertBefore(bloco, antesDe);
  else pai.appendChild(bloco);

  const input = bloco.querySelector('input');
  const ajuda = bloco.querySelector('.vh-trailer-ajuda');
  const erro = bloco.querySelector('.vh-trailer-erro');
  input.value = valor || '';
  bloco.dataset.original = valor || '';

  const validar = () => {
    const texto = input.value.trim();
    const ok = !texto || lerLinkTrailer(texto);
    const msg = ok ? '' : 'Use um link do YouTube: youtube.com/watch?v=..., youtu.be/... ou youtube.com/shorts/...';
    erro.textContent = msg;
    erro.hidden = !msg;
    input.toggleAttribute('aria-invalid', !!msg);
    return !msg;
  };
  input.addEventListener('input', validar);
  input.addEventListener('blur', validar);

  infoPlanoDoUsuario({ email: emailOrganizador })
    .catch(() => ({ plano: 'gratis' }))
    .then(info => {
      if (!bloco.isConnected) return;
      if (planoTemTrailer(info?.plano)) {
        bloco.dataset.estado = 'liberado';
        input.disabled = false;
        ajuda.textContent = 'Aparece como "Assistir trailer" sobre o banner do torneio. Deixe em branco para não mostrar.';
        if (input.value) validar();
      } else {
        bloco.dataset.estado = 'bloqueado';
        input.disabled = true;
        ajuda.innerHTML = '<i class="fa-solid fa-lock" aria-hidden="true"></i> Disponível nos planos Pro e Pro+. <a href="/planos/planos.html" class="vh-trailer-link-planos">Conheça os planos</a>'
          + (valor ? ' O trailer salvo fica guardado e volta a aparecer se você assinar de novo.' : '');
      }
    });
  return bloco;
}

/**
 * Lê o campo. Devolve { liberado, mudou, valor (url normalizada ou null), erro }.
 * liberado = false quando o plano não permite (ou ainda está carregando).
 */
export function valorCampoTrailer(bloco) {
  const input = bloco ? bloco.querySelector('.vh-trailer-input') : null;
  if (!input || bloco.dataset.estado !== 'liberado') return { liberado: false, mudou: false, valor: null, erro: '' };
  const texto = input.value.trim();
  if (!texto) return { liberado: true, mudou: !!bloco.dataset.original, valor: null, erro: '' };
  const lido = lerLinkTrailer(texto);
  if (!lido) {
    return { liberado: true, mudou: true, valor: null, erro: 'O link do trailer precisa ser do YouTube (youtube.com/watch?v=..., youtu.be/... ou youtube.com/shorts/...).' };
  }
  return { liberado: true, mudou: lido.url !== (bloco.dataset.original || ''), valor: lido.url, erro: '' };
}

/**
 * Confere o campo antes de salvar. Se o link for inválido, mostra o erro,
 * chama antesDeFocar (ex.: abrir a aba do campo), foca o campo e devolve false.
 */
export function conferirCampoTrailer(bloco, antesDeFocar) {
  const v = valorCampoTrailer(bloco);
  if (!v.erro) return true;
  const input = bloco.querySelector('.vh-trailer-input');
  const erro = bloco.querySelector('.vh-trailer-erro');
  erro.textContent = v.erro;
  erro.hidden = false;
  input.setAttribute('aria-invalid', 'true');
  if (typeof antesDeFocar === 'function') antesDeFocar();
  input.focus();
  return false;
}

/**
 * Salva o trailer numa atualização própria, só se mudou. Fica separada do
 * resto da edição: se o banco recusar o trailer, as outras alterações já
 * foram salvas. Devolve { mudou, error }.
 */
export async function salvarTrailerTorneio(supabase, torneio, bloco) {
  const v = valorCampoTrailer(bloco);
  if (!v.liberado || !v.mudou || !torneio?.id) return { mudou: false, error: null };
  if (v.erro) return { mudou: false, error: { message: v.erro } };
  const { error } = await supabase.from('torneios').update({ trailer_url: v.valor }).eq('id', torneio.id);
  if (!error) {
    torneio.trailer_url = v.valor;
    bloco.dataset.original = v.valor || '';
  }
  return { mudou: !error, error: error || null };
}

/** Mensagem amigável para um erro do banco ao gravar o trailer. */
export function mensagemErroTrailer(error) {
  const msg = String(error?.message || '');
  if (error?.hint === 'vh_trailer_pro' || /exclusivo dos planos Pro/i.test(msg)) return 'O trailer é exclusivo dos planos Pro e Pro+.';
  if (/trailer_url_check/i.test(msg)) return 'O link do trailer precisa ser do YouTube.';
  if (/trailer_url/i.test(msg)) return 'Não foi possível salvar o trailer agora.';
  return msg || 'Não foi possível salvar o trailer.';
}

// ---------------------------------------------------------------------------
// Botão "Assistir trailer" e modal do player
// ---------------------------------------------------------------------------

/**
 * Mostra o botão sobre o banner, se o torneio tiver trailer válido e o
 * organizador for Pro ou Pro+. Chamar de novo atualiza (ou remove) o botão.
 */
export async function exibirTrailerTorneio({ torneio, banner }) {
  if (!banner) return;
  banner.querySelectorAll('.vh-trailer-btn').forEach(b => b.remove());
  const lido = lerLinkTrailer(torneio?.trailer_url);
  if (!lido) return;
  let plano = 'gratis';
  try {
    plano = (await infoPlanoDoUsuario({ email: torneio.criadorEmail || '' }))?.plano;
  } catch (err) {
    return;
  }
  if (!planoTemTrailer(plano)) return; // plano caiu: o link fica salvo, mas não aparece
  if (banner.querySelector('.vh-trailer-btn')) return;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'vh-trailer-btn';
  btn.setAttribute('aria-haspopup', 'dialog');
  btn.innerHTML = '<i class="fa-solid fa-play" aria-hidden="true"></i><span>Assistir trailer</span>';
  btn.addEventListener('click', () => abrirModalTrailer({ id: lido.id, tipo: lido.tipo, titulo: torneio.nome || 'Torneio', origem: btn }));
  banner.appendChild(btn);
}

/** Abre o modal; o iframe só é criado aqui e some ao fechar (o vídeo para). */
export function abrirModalTrailer({ id, tipo = 'video', titulo = 'Torneio', origem = null }) {
  if (!ID_YOUTUBE.test(String(id || ''))) return;
  document.querySelectorAll('.vh-trailer-overlay').forEach(el => el.remove());

  const overlay = document.createElement('div');
  overlay.className = 'vh-trailer-overlay';
  overlay.innerHTML = `
    <div class="vh-trailer-modal${tipo === 'shorts' ? ' vertical' : ''}" role="dialog" aria-modal="true" aria-labelledby="vhTrailerTitulo">
      <div class="vh-trailer-topo">
        <h2 class="vh-trailer-titulo" id="vhTrailerTitulo">Trailer: ${escapar(titulo)}</h2>
        <button type="button" class="vh-trailer-fechar" aria-label="Fechar trailer">
          <i class="fa-solid fa-xmark" aria-hidden="true"></i>
        </button>
      </div>
      <div class="vh-trailer-player"></div>
    </div>`;

  const iframe = document.createElement('iframe');
  iframe.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`;
  iframe.title = `Trailer do torneio ${titulo}`;
  iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
  iframe.allowFullscreen = true;
  iframe.referrerPolicy = 'strict-origin-when-cross-origin';
  overlay.querySelector('.vh-trailer-player').appendChild(iframe);

  const btnFechar = overlay.querySelector('.vh-trailer-fechar');
  const fechar = () => {
    document.removeEventListener('keydown', teclado, true);
    overlay.remove(); // remove o iframe junto: o vídeo para
    document.documentElement.classList.remove('vh-trailer-aberto');
    if (origem && origem.isConnected) origem.focus();
  };
  const teclado = (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      fechar();
    } else if (ev.key === 'Tab') {
      // Mantém o foco no modal (botão fechar e player)
      const focaveis = [btnFechar, iframe];
      const i = focaveis.indexOf(document.activeElement);
      if (ev.shiftKey && i <= 0) { ev.preventDefault(); focaveis[focaveis.length - 1].focus(); }
      else if (!ev.shiftKey && i === focaveis.length - 1) { ev.preventDefault(); focaveis[0].focus(); }
    }
  };
  btnFechar.addEventListener('click', fechar);
  overlay.addEventListener('click', (ev) => { if (ev.target === overlay) fechar(); });

  document.body.appendChild(overlay);
  document.documentElement.classList.add('vh-trailer-aberto');
  document.addEventListener('keydown', teclado, true);
  btnFechar.focus();
}
