// /torneio/js/exportar-chave.js
// Exportar chave (Pro e Pro+): desenha a chave atual num <canvas> a partir
// das partidas já carregadas na página (nenhuma consulta nova ao banco) e
// devolve um PNG para download. Nada é enviado ao Storage nem salvo no banco.

const CORES = {
  fundo: '#0d0d12',
  faixa1: '#9e0808',
  faixa2: '#d41111',
  caixa: '#141419',
  borda: '#2c2c3b',
  linha: '#3f3f46',
  texto: '#f4f4f5',
  textoFraco: '#9ca3af',
  vencedor: '#ff3e3e',
  vencedorFundo: 'rgba(212, 17, 17, 0.16)',
  coluna: '#ff5c5c'
};

const FONTE = '"Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif';

// Medidas (em pixels "lógicos"; o PNG sai em 2x quando cabe)
const MARGEM = 48;
const LARGURA_CAIXA = 260;
const LINHA_CAIXA = 32;              // cada competidor ocupa uma linha
const ALTURA_CAIXA = LINHA_CAIXA * 2;
const ESPACO_COLUNAS = 72;
const ESPACO_PARTIDAS = 22;
const ALTURA_CABECALHO = 124;
const ALTURA_TITULO_COLUNA = 40;
const ALTURA_RODAPE = 56;
const LIMITE_PIXELS = 40e6;          // segurança para chaves enormes

function numero(v, padrao = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : padrao;
}

function encerrada(p) {
  const s = String(p.status || '').toLowerCase();
  return s.startsWith('encerrad') || s.includes('finalizad');
}

// 1 = competidor 1 venceu, 2 = competidor 2 venceu, 0 = sem vencedor
function vencedorDaPartida(p) {
  const v = String(p.vencedor_id ?? '').trim();
  if (v) {
    if (v === String(p.p1_id ?? '').trim()) return 1;
    if (v === String(p.p2_id ?? '').trim()) return 2;
  }
  if (encerrada(p)) {
    const a = numero(p.p1_placar, NaN);
    const b = numero(p.p2_placar, NaN);
    if (Number.isFinite(a) && Number.isFinite(b) && a !== b) return a > b ? 1 : 2;
  }
  return 0;
}

function textoPlacar(v) {
  return v === null || v === undefined || v === '' ? '-' : String(v);
}

// Corta o texto com reticências para caber na largura
function cortar(ctx, texto, largura) {
  const t = String(texto || '');
  if (ctx.measureText(t).width <= largura) return t;
  let ini = 0;
  let fim = t.length;
  while (ini < fim) {
    const meio = Math.ceil((ini + fim) / 2);
    if (ctx.measureText(t.slice(0, meio) + '…').width <= largura) ini = meio;
    else fim = meio - 1;
  }
  return t.slice(0, ini).trimEnd() + '…';
}

function caminhoArredondado(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function carregarImagem(src) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * Organiza as partidas em colunas (uma por rodada; as extras numa coluna
 * no fim) e calcula a posição vertical de cada uma. Na árvore, a partida de
 * uma rodada fica na altura média das partidas que levam até ela.
 */
function montarLayout(partidas) {
  const principais = partidas.filter(p => !p.is_extra && numero(p.rodada, 1) !== 99);
  const extras = partidas.filter(p => p.is_extra || numero(p.rodada, 1) === 99);

  const porRodada = new Map();
  principais.forEach(p => {
    const r = numero(p.rodada, 1) || 1;
    if (!porRodada.has(r)) porRodada.set(r, []);
    porRodada.get(r).push(p);
  });

  const ordenar = lista => lista.sort((a, b) =>
    numero(a.numero_partida, 9999) - numero(b.numero_partida, 9999) || String(a.id).localeCompare(String(b.id)));

  const colunas = [...porRodada.keys()].sort((a, b) => a - b).map(r => {
    const lista = ordenar(porRodada.get(r));
    const nomeCustom = lista.map(p => String(p.nome_rodada || '').trim()).find(Boolean);
    return { titulo: nomeCustom || `Rodada ${r}`, partidas: lista };
  });
  if (extras.length) {
    const nomes = [...new Set(extras.map(p => String(p.nome_rodada || '').trim()).filter(Boolean))];
    colunas.push({ titulo: nomes.length === 1 ? nomes[0] : 'Partidas extras', partidas: ordenar(extras), extra: true });
  }

  // Posições verticais (centro de cada caixa)
  const passo = ALTURA_CAIXA + ESPACO_PARTIDAS;
  const centro = new Map();
  const alimentadores = new Map(); // id da partida -> partidas que levam até ela
  partidas.forEach(p => {
    const prox = String(p.proxima_partida_id ?? '').trim();
    if (!prox) return;
    if (!alimentadores.has(prox)) alimentadores.set(prox, []);
    alimentadores.get(prox).push(p);
  });

  colunas.forEach((col, i) => {
    let ultimo = -Infinity;
    col.partidas.forEach((p, j) => {
      let y = ALTURA_CAIXA / 2 + j * passo;
      if (i > 0 && !col.extra) {
        const anteriores = (alimentadores.get(String(p.id)) || []).filter(a => centro.has(String(a.id)));
        if (anteriores.length) {
          y = anteriores.reduce((s, a) => s + centro.get(String(a.id)), 0) / anteriores.length;
        }
      }
      y = Math.max(y, ultimo + passo); // nunca sobrepõe a caixa de cima
      centro.set(String(p.id), y);
      ultimo = y;
    });
  });

  const alturaChave = Math.max(ALTURA_CAIXA, ...[...centro.values()].map(y => y + ALTURA_CAIXA / 2));
  return { colunas, centro, alturaChave };
}

function desenharCaixa(ctx, p, x, yTopo) {
  const venc = vencedorDaPartida(p);
  caminhoArredondado(ctx, x, yTopo, LARGURA_CAIXA, ALTURA_CAIXA, 8);
  ctx.fillStyle = CORES.caixa;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = venc ? 'rgba(255, 62, 62, 0.55)' : CORES.borda;
  ctx.stroke();

  // divisória entre os dois competidores
  ctx.strokeStyle = CORES.borda;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x + 1, yTopo + LINHA_CAIXA);
  ctx.lineTo(x + LARGURA_CAIXA - 1, yTopo + LINHA_CAIXA);
  ctx.stroke();

  [
    { nome: p.p1_nome, placar: p.p1_placar, ganhou: venc === 1, perdeu: venc === 2 },
    { nome: p.p2_nome, placar: p.p2_placar, ganhou: venc === 2, perdeu: venc === 1 }
  ].forEach((c, i) => {
    const y = yTopo + i * LINHA_CAIXA;
    if (c.ganhou) {
      ctx.save();
      caminhoArredondado(ctx, x, yTopo, LARGURA_CAIXA, ALTURA_CAIXA, 8);
      ctx.clip();
      ctx.fillStyle = CORES.vencedorFundo;
      ctx.fillRect(x, y, LARGURA_CAIXA, LINHA_CAIXA);
      ctx.fillStyle = CORES.vencedor;
      ctx.fillRect(x, y, 4, LINHA_CAIXA);
      ctx.restore();
    }
    const nome = String(c.nome || '').trim() || 'A definir';
    ctx.textBaseline = 'middle';
    ctx.font = `${c.ganhou ? 700 : 500} 14px ${FONTE}`;
    ctx.fillStyle = c.perdeu || !c.nome ? CORES.textoFraco : CORES.texto;
    ctx.textAlign = 'left';
    ctx.fillText(cortar(ctx, nome, LARGURA_CAIXA - 64), x + 14, y + LINHA_CAIXA / 2 + 1);

    ctx.font = `700 14px ${FONTE}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = c.ganhou ? CORES.vencedor : CORES.textoFraco;
    ctx.fillText(textoPlacar(c.placar), x + LARGURA_CAIXA - 14, y + LINHA_CAIXA / 2 + 1);
  });
}

/**
 * Gera o PNG da chave. Devolve uma Promise<Blob>.
 * partidas: lista da tabela partidas (como a página já carregou).
 */
export async function gerarPngChave(partidas, { nomeTorneio = 'Torneio', jogo = '' } = {}) {
  const lista = (Array.isArray(partidas) ? partidas : []).filter(Boolean);
  if (!lista.length) throw new Error('Este torneio ainda não tem partidas para exportar.');

  const { colunas, centro, alturaChave } = montarLayout(lista);

  const larguraChave = colunas.length * LARGURA_CAIXA + (colunas.length - 1) * ESPACO_COLUNAS;
  const largura = Math.max(760, larguraChave + MARGEM * 2);
  const altura = ALTURA_CABECALHO + 28 + ALTURA_TITULO_COLUNA + alturaChave + ALTURA_RODAPE + 20;
  const escala = Math.max(1, Math.min(2, Math.sqrt(LIMITE_PIXELS / (largura * altura))));

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(largura * escala);
  canvas.height = Math.round(altura * escala);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Seu navegador não conseguiu gerar a imagem.');
  ctx.scale(escala, escala);

  // Fundo
  ctx.fillStyle = CORES.fundo;
  ctx.fillRect(0, 0, largura, altura);

  // Cabeçalho com a marca
  const grad = ctx.createLinearGradient(0, 0, largura, 0);
  grad.addColorStop(0, CORES.faixa1);
  grad.addColorStop(1, CORES.faixa2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, largura, ALTURA_CABECALHO);

  const logo = await carregarImagem('/image/logo.png');
  let xTexto = MARGEM;
  if (logo && logo.naturalWidth) {
    const h = 64;
    const w = h * (logo.naturalWidth / logo.naturalHeight);
    ctx.drawImage(logo, MARGEM, (ALTURA_CABECALHO - h) / 2, w, h);
    xTexto = MARGEM + w + 18;
  }

  const larguraTexto = largura - xTexto - MARGEM - 150;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 30px ${FONTE}`;
  ctx.fillText(cortar(ctx, nomeTorneio || 'Torneio', larguraTexto), xTexto, 58);
  ctx.font = `500 15px ${FONTE}`;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  const sub = [jogo, `${lista.length} ${lista.length === 1 ? 'partida' : 'partidas'}`].filter(Boolean).join(' • ');
  ctx.fillText(cortar(ctx, sub, larguraTexto), xTexto, 86);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 italic 26px ${FONTE}`;
  ctx.fillText('VersusHub', largura - MARGEM, 70);

  // Chave
  const topoChave = ALTURA_CABECALHO + 28;
  const topoCaixas = topoChave + ALTURA_TITULO_COLUNA;
  const xInicial = Math.round((largura - larguraChave) / 2);
  const xColuna = i => xInicial + i * (LARGURA_CAIXA + ESPACO_COLUNAS);
  const colunaDe = new Map();
  colunas.forEach((col, i) => col.partidas.forEach(p => colunaDe.set(String(p.id), i)));

  // Títulos das colunas
  colunas.forEach((col, i) => {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 13px ${FONTE}`;
    ctx.fillStyle = CORES.coluna;
    ctx.fillText(cortar(ctx, col.titulo.toUpperCase(), LARGURA_CAIXA), xColuna(i) + LARGURA_CAIXA / 2, topoChave + 14);
  });

  // Ligações entre as partidas (antes das caixas, para ficarem por baixo)
  ctx.strokeStyle = CORES.linha;
  ctx.lineWidth = 2;
  colunas.forEach((col, i) => {
    if (col.extra) return;
    col.partidas.forEach(p => {
      const prox = String(p.proxima_partida_id ?? '').trim();
      if (!prox || !centro.has(prox)) return;
      const j = colunaDe.get(prox);
      if (j === undefined || j <= i || colunas[j].extra) return;
      const x1 = xColuna(i) + LARGURA_CAIXA;
      const y1 = topoCaixas + centro.get(String(p.id));
      const x2 = xColuna(j);
      const y2 = topoCaixas + centro.get(prox);
      const xm = x1 + ESPACO_COLUNAS / 2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(xm, y1);
      ctx.lineTo(xm, y2);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    });
  });

  colunas.forEach((col, i) => {
    col.partidas.forEach(p => {
      desenharCaixa(ctx, p, xColuna(i), topoCaixas + centro.get(String(p.id)) - ALTURA_CAIXA / 2);
    });
  });

  // Rodapé
  const hoje = new Date().toLocaleDateString('pt-BR');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `500 13px ${FONTE}`;
  ctx.fillStyle = CORES.textoFraco;
  ctx.fillText(`Chave gerada no VersusHub em ${hoje}`, largura / 2, altura - ALTURA_RODAPE / 2);

  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Não foi possível gerar o PNG.'))), 'image/png');
  });
}

// Nome de arquivo seguro: "chave-nome-do-torneio.png"
export function nomeArquivoChave(nomeTorneio) {
  const base = String(nomeTorneio || 'torneio')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'torneio';
  return `chave-${base}.png`;
}

export function baixarBlob(blob, nomeArquivo) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nomeArquivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
