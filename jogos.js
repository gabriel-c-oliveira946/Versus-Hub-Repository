// /jogos.js
// Lista única de jogos: sugestões do campo "Jogo" na criação e na edição do
// torneio e opções de jogos das campanhas de anúncio (/anunciar). Por usarem
// a mesma lista, a campanha casa com o jogo do torneio (o banco compara sem
// diferenciar maiúsculas; ver vh_sortear_campanha em supabase_seguranca.sql).

export const JOGOS = [
  'CS:GO',
  'Counter-Strike 2',
  'Valorant',
  'Free Fire',
  'League of Legends',
  'Wild Rift',
  'FIFA 25',
  'EA SPORTS FC 25',
  'Fortnite',
  'PUBG',
  'Apex Legends',
  'Rocket League',
  'Rainbow Six Siege',
  'Dota 2',
  'Clash Royale',
  'Brawl Stars'
];

const ID_DATALIST = 'vhListaJogos';

/** Forma gravada nas campanhas: minúsculas e sem espaços nas pontas. */
export function chaveJogo(nome) {
  return String(nome ?? '').trim().toLowerCase();
}

/** Nome de exibição de um jogo gravado em minúsculas ("valorant" -> "Valorant"). */
export function nomeDoJogo(chave) {
  const c = chaveJogo(chave);
  return JOGOS.find(j => chaveJogo(j) === c) || String(chave ?? '');
}

/** Preenche um <datalist> com a lista (se ainda estiver vazio). */
export function preencherDatalistJogos(datalist) {
  if (!datalist || datalist.options.length) return datalist;
  JOGOS.forEach(jogo => {
    const opcao = document.createElement('option');
    opcao.value = jogo;
    datalist.appendChild(opcao);
  });
  return datalist;
}

/**
 * Liga um campo de texto à lista de jogos (sugestões ao digitar). Usa o
 * datalist indicado pelo atributo list do campo ou cria um compartilhado.
 */
export function ligarListaJogos(input) {
  if (!input) return;
  let datalist = input.list;
  if (!datalist) {
    datalist = document.getElementById(ID_DATALIST);
    if (!datalist) {
      datalist = document.createElement('datalist');
      datalist.id = ID_DATALIST;
      document.body.appendChild(datalist);
    }
    input.setAttribute('list', datalist.id);
  }
  preencherDatalistJogos(datalist);
}
