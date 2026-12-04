// /anunciar/js/anunciar.js
// Página "Anuncie no VersusHub" (pagamento simulado): cria campanhas de banner
// e lista as campanhas do anunciante, com pausar, retomar e excluir.
//
// Tráfego: o banner é cortado e comprimido aqui (JPEG, no máximo 970x250) e vai
// para o Storage com cache de 1 ano; o banco guarda só o endereço. A lista busca
// 10 campanhas por vez, só com as colunas usadas.

import { supabase, getActiveSession, enviarDataUrlParaStorage, BUCKET_IMAGENS } from '/supabaseClient.js';
import { abrirCheckoutSimulado } from '/checkout-simulado.js';
import { formatarReais } from '/taxas.js';
import { JOGOS, chaveJogo, nomeDoJogo } from '/jogos.js';

const PRECO_MES_CENTAVOS = 15000;   // R$ 150 por mês, por campanha
const MAX_MESES = 12;
const BANNER_LARGURA = 970;
const BANNER_ALTURA = 250;
const POR_PAGINA = 10;
const COLUNAS_LISTA = 'id, titulo, banner_url, link, jogos, inicio, fim, status';
const PASTA_BANNERS = 'banners-anuncio';

const el = {
  estado: document.getElementById('anunciarEstado'),
  conteudo: document.getElementById('anunciarConteudo'),
  form: document.getElementById('formCampanha'),
  titulo: document.getElementById('campanhaTitulo'),
  tituloContador: document.getElementById('campanhaTituloContador'),
  banner: document.getElementById('campanhaBanner'),
  previa: document.getElementById('campanhaPrevia'),
  previaImg: document.getElementById('campanhaPreviaImg'),
  previaInfo: document.getElementById('campanhaPreviaInfo'),
  link: document.getElementById('campanhaLink'),
  jogosLista: document.getElementById('campanhaJogosLista'),
  inicio: document.getElementById('campanhaInicio'),
  fim: document.getElementById('campanhaFim'),
  resumo: document.getElementById('campanhaResumo'),
  erro: document.getElementById('campanhaErro'),
  btnContratar: document.getElementById('btnContratar'),
  lista: document.getElementById('listaCampanhas'),
  listaEstado: document.getElementById('campanhasEstado'),
  maisWrap: document.getElementById('campanhasMaisWrap'),
  btnMais: document.getElementById('btnCampanhasMais')
};

const estado = {
  uid: '',
  bannerDataUrl: '',     // JPEG já cortado e comprimido (só em memória, até o envio)
  enviando: false,
  carregandoLista: false,
  proximoOffset: 0,
  campanhas: new Map()   // id -> campanha (para pausar/retomar/excluir)
};

function escapar(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// ------------------------------------------------------------------
// TOAST
// ------------------------------------------------------------------
let toastTimer = null;
function mostrarToast(mensagem, tipo = 'sucesso') {
  let toast = document.getElementById('anunciarToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'anunciarToast';
    toast.className = 'anunciar-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    document.body.appendChild(toast);
  }
  toast.textContent = mensagem;
  toast.classList.toggle('erro', tipo === 'erro');
  requestAnimationFrame(() => toast.classList.add('visivel'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visivel'), 4000);
}

// ------------------------------------------------------------------
// DATAS E PREÇO
// ------------------------------------------------------------------
function paraInputData(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function deInputData(valor) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(valor || ''));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function hoje() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Soma meses, sem pular para o mês seguinte (31/01 + 1 mês = 28 ou 29/02). */
function somarMeses(data, meses) {
  const d = new Date(data.getFullYear(), data.getMonth() + meses, 1);
  const ultimoDia = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(data.getDate(), ultimoDia));
  return d;
}

/** Quantos meses são cobrados: o menor número que cobre de início até fim. */
function mesesDoPeriodo(inicio, fim) {
  let meses = 1;
  while (somarMeses(inicio, meses) < fim && meses <= MAX_MESES) meses++;
  return meses;
}

function formatarData(valor) {
  const d = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('pt-BR');
}

function textoMeses(n) {
  return n === 1 ? '1 mês' : `${n} meses`;
}

/** Lê o período do formulário. Devolve { erro } ou { inicio, fim, meses }. */
function lerPeriodo() {
  const inicio = deInputData(el.inicio.value);
  const fim = deInputData(el.fim.value);
  if (!inicio || !fim) return { erro: 'Escolha as datas de início e de fim.' };
  if (inicio < hoje()) return { erro: 'O início não pode ser antes de hoje.' };
  if (fim <= inicio) return { erro: 'O fim precisa ser depois do início.' };
  const meses = mesesDoPeriodo(inicio, fim);
  if (meses > MAX_MESES) return { erro: `O período máximo é de ${MAX_MESES} meses.` };
  return { inicio, fim, meses };
}

function atualizarResumo() {
  const p = lerPeriodo();
  if (p.erro) {
    el.resumo.textContent = p.erro;
    el.resumo.classList.add('invalido');
    return;
  }
  el.resumo.classList.remove('invalido');
  el.resumo.innerHTML = `${escapar(formatarData(p.inicio))} a ${escapar(formatarData(p.fim))}: `
    + `<strong>${textoMeses(p.meses)}</strong> x ${formatarReais(PRECO_MES_CENTAVOS)} = `
    + `<strong>${formatarReais(p.meses * PRECO_MES_CENTAVOS)}</strong>`;
}

function definirPeriodoPadrao() {
  const inicio = hoje();
  el.inicio.min = paraInputData(inicio);
  el.inicio.max = paraInputData(somarMeses(inicio, 12));
  el.inicio.value = paraInputData(inicio);
  el.fim.value = paraInputData(somarMeses(inicio, 1));
  atualizarMinimoFim();
  atualizarResumo();
}

function atualizarMinimoFim() {
  const inicio = deInputData(el.inicio.value);
  if (!inicio) return;
  const amanha = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate() + 1);
  el.fim.min = paraInputData(amanha);
  el.fim.max = paraInputData(somarMeses(inicio, MAX_MESES));
}

// ------------------------------------------------------------------
// BANNER: corta no formato 970x250 e comprime em JPEG
// ------------------------------------------------------------------
function carregarImagem(arquivo) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(arquivo);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Não foi possível ler a imagem.')); };
    img.src = url;
  });
}

async function prepararBanner(arquivo) {
  const img = await carregarImagem(arquivo);
  const largOrig = img.naturalWidth || img.width;
  const altOrig = img.naturalHeight || img.height;
  if (!largOrig || !altOrig) throw new Error('Não foi possível ler a imagem.');

  // Recorte central na proporção do banner
  const proporcao = BANNER_LARGURA / BANNER_ALTURA;
  let sw = largOrig;
  let sh = Math.round(largOrig / proporcao);
  if (sh > altOrig) {
    sh = altOrig;
    sw = Math.round(altOrig * proporcao);
  }
  const sx = Math.round((largOrig - sw) / 2);
  const sy = Math.round((altOrig - sh) / 2);

  // Nunca aumenta: no máximo 970x250
  const largura = Math.min(BANNER_LARGURA, sw);
  const altura = Math.max(1, Math.round(largura / proporcao));

  const canvas = document.createElement('canvas');
  canvas.width = largura;
  canvas.height = altura;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#141419';
  ctx.fillRect(0, 0, largura, altura);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, largura, altura);

  let qualidade = 0.85;
  let dataUrl = canvas.toDataURL('image/jpeg', qualidade);
  // O bucket aceita até 2 MB; um JPEG 970x250 fica bem abaixo disso
  while (dataUrl.length * 0.75 > 1.5 * 1024 * 1024 && qualidade > 0.4) {
    qualidade -= 0.15;
    dataUrl = canvas.toDataURL('image/jpeg', qualidade);
  }
  if (!dataUrl.startsWith('data:image/jpeg')) throw new Error('Não foi possível converter a imagem.');
  return { dataUrl, largura, altura, recortou: sw !== largOrig || sh !== altOrig };
}

async function aoEscolherBanner() {
  estado.bannerDataUrl = '';
  el.previa.hidden = true;
  const arquivo = el.banner.files && el.banner.files[0];
  if (!arquivo) return;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(arquivo.type)) {
    mostrarErro('Use uma imagem JPEG, PNG ou WebP.');
    el.banner.value = '';
    return;
  }
  if (arquivo.size > 10 * 1024 * 1024) {
    mostrarErro('A imagem é grande demais (máximo de 10 MB antes da compressão).');
    el.banner.value = '';
    return;
  }
  try {
    const r = await prepararBanner(arquivo);
    estado.bannerDataUrl = r.dataUrl;
    el.previaImg.src = r.dataUrl;
    const kb = Math.round((r.dataUrl.length * 0.75) / 1024);
    el.previaInfo.textContent = `Prévia: ${r.largura}x${r.altura}, cerca de ${kb} KB`
      + (r.recortou ? '. As bordas foram cortadas para caber no formato do banner.' : '.');
    el.previa.hidden = false;
    esconderErro();
  } catch (err) {
    mostrarErro(err?.message || 'Não foi possível ler a imagem.');
    el.banner.value = '';
  }
}

// ------------------------------------------------------------------
// FORMULÁRIO
// ------------------------------------------------------------------
function mostrarErro(msg, campo) {
  el.erro.textContent = msg;
  el.erro.hidden = false;
  if (campo) {
    campo.setAttribute('aria-invalid', 'true');
    campo.focus();
  }
}

function esconderErro() {
  el.erro.hidden = true;
  el.erro.textContent = '';
  el.form.querySelectorAll('[aria-invalid]').forEach(c => c.removeAttribute('aria-invalid'));
}

function linkValido(valor) {
  const v = String(valor || '').trim();
  if (!/^https:\/\/[^\s/]+\S*$/i.test(v) || v.length > 500) return '';
  try {
    const u = new URL(v);
    if (u.protocol !== 'https:' || !u.hostname.includes('.')) return '';
  } catch (err) {
    return '';
  }
  return v;
}

/** Opções de jogos: a mesma lista da criação de torneio (/jogos.js). */
function montarOpcoesJogos() {
  el.jogosLista.innerHTML = JOGOS.map(jogo => `
    <label class="anunciar-jogo"><input type="checkbox" name="jogo" value="${escapar(jogo)}"><span>${escapar(jogo)}</span></label>`).join('');
}

/** Jogos marcados, no formato gravado (minúsculas); só os da lista. */
function lerJogos() {
  const validos = new Set(JOGOS.map(chaveJogo));
  const marcados = Array.from(el.form.querySelectorAll('input[name="jogo"]:checked'))
    .map(c => chaveJogo(c.value))
    .filter(j => validos.has(j));
  return [...new Set(marcados)];
}

function lerFormulario() {
  const titulo = el.titulo.value.trim();
  if (titulo.length < 3 || titulo.length > 60) return { erro: 'O título precisa ter de 3 a 60 caracteres.', campo: el.titulo };
  if (!estado.bannerDataUrl) return { erro: 'Escolha a imagem do banner.', campo: el.banner };
  const link = linkValido(el.link.value);
  if (!link) return { erro: 'O link precisa começar com https:// e ser um endereço válido.', campo: el.link };
  const jogos = lerJogos();
  const periodo = lerPeriodo();
  if (periodo.erro) return { erro: periodo.erro, campo: el.inicio };
  return { titulo, link, jogos, ...periodo };
}

function travarEnvio(travar, texto) {
  estado.enviando = travar;
  el.btnContratar.disabled = travar;
  el.btnContratar.setAttribute('aria-busy', travar ? 'true' : 'false');
  el.btnContratar.innerHTML = travar
    ? `<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> <span>${escapar(texto || 'Enviando...')}</span>`
    : '<i class="fa-solid fa-cart-shopping" aria-hidden="true"></i> <span>Ir para o pagamento</span>';
}

/** Caminho do arquivo no bucket a partir da URL pública (só os do próprio usuário). */
function caminhoNoStorage(url) {
  const marca = `/storage/v1/object/public/${BUCKET_IMAGENS}/`;
  const i = String(url || '').indexOf(marca);
  if (i < 0) return '';
  const caminho = decodeURIComponent(String(url).slice(i + marca.length).split('?')[0]);
  return caminho.startsWith(`${PASTA_BANNERS}/${estado.uid}/`) ? caminho : '';
}

async function removerBannerDoStorage(url) {
  const caminho = caminhoNoStorage(url);
  if (!caminho) return;
  const { error } = await supabase.storage.from(BUCKET_IMAGENS).remove([caminho]);
  if (error) console.warn('[VersusHub Anúncios] Banner não removido do Storage:', error.message);
}

async function aoEnviar(ev) {
  ev.preventDefault();
  if (estado.enviando) return;
  esconderErro();

  const dados = lerFormulario();
  if (dados.erro) { mostrarErro(dados.erro, dados.campo); return; }

  const totalCentavos = dados.meses * PRECO_MES_CENTAVOS;
  const { confirmado } = await abrirCheckoutSimulado({
    titulo: 'Contratar campanha',
    descricao: `${dados.titulo}: exibição de ${formatarData(dados.inicio)} a ${formatarData(dados.fim)}.`,
    meios: [],
    linhas: () => [{ rotulo: `Campanha (${textoMeses(dados.meses)} x ${formatarReais(PRECO_MES_CENTAVOS)})`, valor: totalCentavos }],
    total: () => totalCentavos,
    aviso: 'Pagamento simulado (Mercado Pago na versão final)',
    textoConfirmar: (meio, valor) => `Pagar ${formatarReais(valor)} (simulado)`
  });
  if (!confirmado) return;

  travarEnvio(true, 'Enviando o banner...');
  let bannerUrl = '';
  try {
    bannerUrl = await enviarDataUrlParaStorage(estado.bannerDataUrl, PASTA_BANNERS);

    travarEnvio(true, 'Criando a campanha...');
    const fimDoDia = new Date(dados.fim.getFullYear(), dados.fim.getMonth(), dados.fim.getDate(), 23, 59, 59);
    const { data, error } = await supabase
      .from('campanhas_anuncio')
      .insert({
        anunciante_id: estado.uid,
        titulo: dados.titulo,
        banner_url: bannerUrl,
        link: dados.link,
        jogos: dados.jogos,
        inicio: dados.inicio.toISOString(),
        fim: fimDoDia.toISOString(),
        status: 'ativa'
      })
      .select(COLUNAS_LISTA)
      .single();
    if (error) throw error;

    limparFormulario();
    estado.proximoOffset += 1;
    adicionarCampanhas([data], true);
    mostrarToast('Campanha criada (pagamento simulado).');
  } catch (err) {
    console.error('[VersusHub Anúncios] Erro ao criar campanha:', err);
    if (bannerUrl) await removerBannerDoStorage(bannerUrl);
    const msg = String(err?.message || '');
    mostrarErro(msg.includes('campanhas_anuncio') && msg.includes('check')
      ? 'Algum campo não passou na validação. Confira o título, o link e o período.'
      : 'Não foi possível criar a campanha. Verifique a conexão e tente de novo. Nenhuma cobrança foi feita.');
  } finally {
    travarEnvio(false);
  }
}

function limparFormulario() {
  el.form.reset();
  estado.bannerDataUrl = '';
  el.previa.hidden = true;
  el.previaImg.removeAttribute('src');
  el.tituloContador.textContent = '0/60';
  definirPeriodoPadrao();
}

// ------------------------------------------------------------------
// MINHAS CAMPANHAS
// ------------------------------------------------------------------
function situacaoDaCampanha(c) {
  const agora = Date.now();
  const inicio = new Date(c.inicio).getTime();
  const fim = new Date(c.fim).getTime();
  if (fim < agora) return { chave: 'encerrada', texto: 'Encerrada' };
  if (c.status === 'pausada') return { chave: 'pausada', texto: 'Pausada' };
  if (inicio > agora) return { chave: 'agendada', texto: 'Agendada' };
  return { chave: 'ativa', texto: 'Ativa' };
}

function hostDoLink(link) {
  try { return new URL(link).hostname; } catch (err) { return ''; }
}

function htmlCampanha(c) {
  const sit = situacaoDaCampanha(c);
  const jogos = Array.isArray(c.jogos) && c.jogos.length ? c.jogos.map(nomeDoJogo).join(', ') : 'Todos os jogos';
  const banner = /^https:\/\//i.test(c.banner_url || '') ? c.banner_url : '';
  const podePausar = sit.chave === 'ativa' || sit.chave === 'agendada';
  const podeRetomar = sit.chave === 'pausada';
  return `
    <li class="anunciar-item" data-id="${escapar(c.id)}">
      <div class="anunciar-item-banner">
        ${banner ? `<img src="${escapar(banner)}" alt="" width="194" height="50" loading="lazy" decoding="async">` : ''}
      </div>
      <div class="anunciar-item-info">
        <div class="anunciar-item-topo">
          <strong class="anunciar-item-titulo">${escapar(c.titulo)}</strong>
          <span class="anunciar-status ${sit.chave}">${sit.texto}</span>
        </div>
        <p class="anunciar-item-detalhe"><i class="fa-solid fa-link" aria-hidden="true"></i> ${escapar(hostDoLink(c.link))}</p>
        <p class="anunciar-item-detalhe"><i class="fa-solid fa-gamepad" aria-hidden="true"></i> ${escapar(jogos)}</p>
        <p class="anunciar-item-detalhe"><i class="fa-regular fa-calendar" aria-hidden="true"></i> ${escapar(formatarData(c.inicio))} a ${escapar(formatarData(c.fim))}</p>
      </div>
      <div class="anunciar-item-acoes">
        ${podePausar ? `<button type="button" class="anunciar-btn-secundario" data-acao="pausar"><i class="fa-solid fa-pause" aria-hidden="true"></i> Pausar</button>` : ''}
        ${podeRetomar ? `<button type="button" class="anunciar-btn-secundario" data-acao="retomar"><i class="fa-solid fa-play" aria-hidden="true"></i> Retomar</button>` : ''}
        <button type="button" class="anunciar-btn-perigo" data-acao="excluir"><i class="fa-solid fa-trash" aria-hidden="true"></i> Excluir</button>
      </div>
    </li>`;
}

function atualizarEstadoLista() {
  if (estado.campanhas.size === 0) {
    el.listaEstado.hidden = false;
    el.listaEstado.className = 'anunciar-lista-estado';
    el.listaEstado.textContent = 'Você ainda não tem campanhas.';
  } else {
    el.listaEstado.hidden = true;
    el.listaEstado.textContent = '';
  }
}

function adicionarCampanhas(lista, noInicio = false) {
  const html = lista.map(c => { estado.campanhas.set(c.id, c); return htmlCampanha(c); }).join('');
  el.lista.insertAdjacentHTML(noInicio ? 'afterbegin' : 'beforeend', html);
  atualizarEstadoLista();
}

function redesenharCampanha(id) {
  const c = estado.campanhas.get(id);
  const li = el.lista.querySelector(`li[data-id="${CSS.escape(id)}"]`);
  if (!c || !li) return;
  li.outerHTML = htmlCampanha(c);
}

async function carregarCampanhas() {
  if (estado.carregandoLista) return;
  estado.carregandoLista = true;
  el.btnMais.disabled = true;
  if (estado.proximoOffset === 0) {
    el.listaEstado.hidden = false;
    el.listaEstado.className = 'anunciar-lista-estado';
    el.listaEstado.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin" aria-hidden="true"></i> Carregando suas campanhas...';
  }
  try {
    // Pede uma a mais só para saber se existe próxima página
    const { data, error } = await supabase
      .from('campanhas_anuncio')
      .select(COLUNAS_LISTA)
      .eq('anunciante_id', estado.uid)
      .order('created_at', { ascending: false })
      .range(estado.proximoOffset, estado.proximoOffset + POR_PAGINA);
    if (error) throw error;
    const linhas = data || [];
    const temMais = linhas.length > POR_PAGINA;
    const pagina = linhas.slice(0, POR_PAGINA).filter(c => !estado.campanhas.has(c.id));
    estado.proximoOffset += Math.min(linhas.length, POR_PAGINA);
    adicionarCampanhas(pagina);
    el.maisWrap.hidden = !temMais;
  } catch (err) {
    console.error('[VersusHub Anúncios] Erro ao carregar campanhas:', err);
    el.listaEstado.hidden = false;
    el.listaEstado.className = 'anunciar-lista-estado erro';
    el.listaEstado.innerHTML = 'Não foi possível carregar suas campanhas. <button type="button" class="anunciar-btn-secundario" id="btnCampanhasTentar">Tentar novamente</button>';
    document.getElementById('btnCampanhasTentar')?.addEventListener('click', carregarCampanhas, { once: true });
  } finally {
    estado.carregandoLista = false;
    el.btnMais.disabled = false;
  }
}

function confirmarExclusao(titulo) {
  return new Promise(resolve => {
    const focoAnterior = document.activeElement;
    const overlay = document.createElement('div');
    overlay.className = 'modal-confirm-overlay';
    overlay.innerHTML = `
      <div class="modal-confirm-card" role="dialog" aria-modal="true" aria-labelledby="anunciarExcluirTitulo">
        <button type="button" class="modal-confirm-close-btn" data-r="nao" aria-label="Fechar">&times;</button>
        <div class="modal-confirm-icon-box danger"><i class="fa-solid fa-trash" aria-hidden="true"></i></div>
        <h3 id="anunciarExcluirTitulo" class="modal-confirm-title">Excluir campanha?</h3>
        <div class="modal-confirm-message">
          <p style="margin: 0;">A campanha <strong>${escapar(titulo)}</strong> e o banner serão apagados. Não dá para desfazer.</p>
        </div>
        <div class="modal-confirm-actions">
          <button type="button" class="btn-modal-cancel" data-r="nao">Cancelar</button>
          <button type="button" class="btn-modal-confirm-danger" data-r="sim"><span>Excluir</span></button>
        </div>
      </div>`;
    let feito = false;
    const fechar = (r) => {
      if (feito) return;
      feito = true;
      document.removeEventListener('keydown', teclado);
      overlay.classList.remove('active');
      setTimeout(() => {
        overlay.remove();
        if (focoAnterior && document.contains(focoAnterior)) focoAnterior.focus();
        resolve(r);
      }, 220);
    };
    const teclado = (e) => { if (e.key === 'Escape') fechar(false); };
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) return fechar(false);
      const b = e.target.closest('[data-r]');
      if (b) fechar(b.dataset.r === 'sim');
    });
    document.addEventListener('keydown', teclado);
    document.body.appendChild(overlay);
    requestAnimationFrame(() => overlay.classList.add('active'));
    overlay.querySelector('.btn-modal-cancel').focus();
  });
}

async function aoClicarNaLista(ev) {
  const btn = ev.target.closest('button[data-acao]');
  if (!btn) return;
  const li = btn.closest('li[data-id]');
  const id = li?.dataset.id;
  const c = id ? estado.campanhas.get(id) : null;
  if (!c) return;
  const acao = btn.dataset.acao;

  if (acao === 'excluir') {
    if (!(await confirmarExclusao(c.titulo))) return;
    li.querySelectorAll('button').forEach(b => { b.disabled = true; });
    const { data, error } = await supabase.from('campanhas_anuncio').delete().eq('id', id).select('id');
    if (error || !data || !data.length) {
      li.querySelectorAll('button').forEach(b => { b.disabled = false; });
      mostrarToast('Não foi possível excluir a campanha.', 'erro');
      return;
    }
    await removerBannerDoStorage(c.banner_url);
    estado.campanhas.delete(id);
    estado.proximoOffset = Math.max(0, estado.proximoOffset - 1);
    li.remove();
    atualizarEstadoLista();
    mostrarToast('Campanha excluída.');
    return;
  }

  const novoStatus = acao === 'pausar' ? 'pausada' : 'ativa';
  btn.disabled = true;
  const { data, error } = await supabase
    .from('campanhas_anuncio')
    .update({ status: novoStatus })
    .eq('id', id)
    .select('id, status');
  if (error || !data || !data.length) {
    btn.disabled = false;
    mostrarToast(acao === 'pausar' ? 'Não foi possível pausar a campanha.' : 'Não foi possível retomar a campanha.', 'erro');
    return;
  }
  c.status = data[0].status;
  redesenharCampanha(id);
  const novoBotao = el.lista.querySelector(`li[data-id="${CSS.escape(id)}"] button[data-acao]`);
  if (novoBotao) novoBotao.focus();
  mostrarToast(acao === 'pausar' ? 'Campanha pausada.' : 'Campanha retomada.');
}

// ------------------------------------------------------------------
// INÍCIO
// ------------------------------------------------------------------
async function iniciar() {
  const session = await getActiveSession();
  const uid = session?.user?.id;
  if (!uid) {
    el.estado.hidden = false;
    el.estado.classList.add('deslogado');
    el.estado.innerHTML = `
      <i class="fa-solid fa-lock" aria-hidden="true"></i>
      <span>Entre na sua conta para criar campanhas de anúncio.</span>
      <a href="/login/login.html" class="anunciar-estado-acao">Entrar</a>`;
    return;
  }
  estado.uid = uid;
  el.estado.hidden = true;
  el.conteudo.hidden = false;

  montarOpcoesJogos();
  definirPeriodoPadrao();
  el.titulo.addEventListener('input', () => { el.tituloContador.textContent = `${el.titulo.value.length}/60`; });
  el.banner.addEventListener('change', aoEscolherBanner);
  el.inicio.addEventListener('change', () => {
    // Mantém 1 mês de duração ao mudar o início, se o fim ficou para trás
    const inicio = deInputData(el.inicio.value);
    const fim = deInputData(el.fim.value);
    if (inicio && (!fim || fim <= inicio)) el.fim.value = paraInputData(somarMeses(inicio, 1));
    atualizarMinimoFim();
    atualizarResumo();
  });
  el.fim.addEventListener('change', atualizarResumo);
  el.form.addEventListener('submit', aoEnviar);
  el.form.addEventListener('input', (e) => { if (e.target.hasAttribute('aria-invalid')) e.target.removeAttribute('aria-invalid'); });
  el.lista.addEventListener('click', aoClicarNaLista);
  el.btnMais.addEventListener('click', carregarCampanhas);

  carregarCampanhas();
}

iniciar();
