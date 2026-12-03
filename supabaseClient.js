// supabaseClient.js
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm';

const SUPABASE_URL = 'https://qhnajddajpqzueropwul.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_UvcPG7ubk8Cf88lOt8I7nA_Jnjqyk6P';

export const USUARIO_SAFE_COLUMNS = 'id, nome, email, "dataNasc", bio, avatar, regiao, "jogosFavoritos", plataformas, banner, stats, conquistas, created_at';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storage: window.localStorage
  }
});

if (typeof window !== 'undefined') {
  window.supabase = supabase;
}

/**
 * Obtém a sessão ativa validada pelo Supabase Auth
 */
export async function getActiveSession() {
  try {
    const { data: { session }, error } = await supabase.auth.getSession();
    if (error) {
      console.warn('Aviso ao consultar sessão no Supabase Auth:', error);
      return null;
    }
    return session;
  } catch (err) {
    console.warn('Erro na conexão com Supabase Auth getSession:', err);
    return null;
  }
}

/**
 * Garante que o usuário possua sessão autenticada ativa no Supabase Auth
 */
export async function requireAuth() {
  const session = await getActiveSession();
  if (!session || !session.user) {
    throw new Error('Usuário não autenticado. Faça login na sua conta.');
  }
  return session;
}

/**
 * Garante que o registro do usuário exista na tabela public.usuarios.
 * Se não existir, cria automaticamente o registro salvando o e-mail e extraindo o nome do user_metadata.
 */
export async function ensureUserProfile(user, fallbackData = {}) {
  if (!user) return null;
  const email = (user.email || '').toLowerCase().trim();
  const isUUID = (str) => typeof str === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str);
  const userId = isUUID(user.id) ? user.id : undefined;
  if (!email && !userId) return null;

  try {
    // 1. Verifica se já existe por email ou id na tabela public.usuarios usando colunas essenciais
    let query = supabase.from('usuarios').select(USUARIO_SAFE_COLUMNS);
    if (email) {
      query = query.eq('email', email);
    } else {
      query = query.eq('id', userId);
    }

    const { data: existing, error: findError } = await query.maybeSingle();

    if (!findError && existing) {
      return existing;
    }

    // 2. Extrai nome do user_metadata do Supabase Auth
    const metaNome = user.user_metadata?.nome || user.user_metadata?.display_name || user.user_metadata?.full_name || user.user_metadata?.name;
    const nomeFinal = (metaNome && metaNome.trim()) ? metaNome.trim() : (email ? email.split('@')[0] : 'Jogador');

    const novoRegistro = {
      nome: nomeFinal,
      email: email,
      avatar: user.user_metadata?.avatar_url || '/image/boneco_logo_ofc.png',
      regiao: 'Brasil',
      stats: { disputed: 0, won: 0, wins: 0, losses: 0 }
    };
    if (userId) {
      novoRegistro.id = userId;
    }

    let created = null;
    let { data: insData, error: insertError } = await supabase
      .from('usuarios')
      .insert([novoRegistro])
      .select(USUARIO_SAFE_COLUMNS)
      .maybeSingle();

    if (insertError) {
      const basicFallback = { email, nome: nomeFinal };
      if (userId) basicFallback.id = userId;

      const { data: retryData, error: retryErr } = await supabase
        .from('usuarios')
        .insert([basicFallback])
        .select(USUARIO_SAFE_COLUMNS)
        .maybeSingle();

      if (!retryErr && retryData) {
        created = retryData;
      } else {
        // Tenta sem id para deixar o banco gerar o UUID
        const { data: noIdData } = await supabase
          .from('usuarios')
          .insert([{ email, nome: nomeFinal }])
          .select(USUARIO_SAFE_COLUMNS)
          .maybeSingle();
        if (noIdData) created = noIdData;
      }
    } else if (insData) {
      created = insData;
    }

    return created || { id: userId, email, nome: nomeFinal };
  } catch (err) {
    console.warn('Exceção ao executar ensureUserProfile:', err);
    return null;
  }
}

/**
 * Cache local de imagens em sessionStorage/localStorage para reduzir Egress do Supabase
 */
export function getCachedImage(key, fallback = '') {
  if (!key) return fallback;
  try {
    const cached = sessionStorage.getItem(`vh_img_${key}`);
    if (cached) return cached;
  } catch (e) {}
  return fallback;
}

export function setCachedImage(key, dataUrl) {
  if (!key || !dataUrl) return;
  try {
    // Guarda se for uma imagem válida e razoável
    if (typeof dataUrl === 'string' && dataUrl.length > 50 && dataUrl.length < 350000) {
      sessionStorage.setItem(`vh_img_${key}`, dataUrl);
    }
  } catch (e) {
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith('vh_img_')) sessionStorage.removeItem(k);
      }
      sessionStorage.setItem(`vh_img_${key}`, dataUrl);
    } catch (e2) {}
  }
}

/**
 * Compressão de imagens antes do insert/update via HTML5 Canvas
 * Para avatares e logos: max 200x200 pixels, JPEG 0.6.
 * Para banners de torneio: max 600x300 pixels, JPEG 0.6.
 * Garante string Base64 compacta (geralmente entre 15KB e 45KB).
 */
export function comprimirImagemCanvas(fileOrDataUrl, maxWidth = 200, maxHeight = 200, quality = 0.6) {
  return new Promise((resolve, reject) => {
    if (!fileOrDataUrl) return resolve('');

    const processImg = (src) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        let width = img.naturalWidth || img.width || maxWidth;
        let height = img.naturalHeight || img.height || maxHeight;

        if (width > maxWidth || height > maxHeight) {
          const ratio = Math.min(maxWidth / width, maxHeight / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }

        if (width <= 0) width = maxWidth;
        if (height <= 0) height = maxHeight;

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#141419';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        try {
          const compressed = canvas.toDataURL('image/jpeg', quality);
          resolve(compressed);
        } catch (err) {
          resolve(src);
        }
      };
      img.onerror = () => resolve(src);
      img.src = src;
    };

    if (fileOrDataUrl instanceof File || fileOrDataUrl instanceof Blob) {
      const reader = new FileReader();
      reader.onload = (e) => processImg(e.target.result);
      reader.onerror = () => reject(new Error('Erro ao ler arquivo da imagem'));
      reader.readAsDataURL(fileOrDataUrl);
    } else if (typeof fileOrDataUrl === 'string') {
      processImg(fileOrDataUrl);
    } else {
      resolve('');
    }
  });
}

/**
 * ARMAZENAMENTO DE IMAGENS (Supabase Storage)
 * As imagens ficam no bucket público 'imagens' e o banco guarda só o endereço.
 * Antes, avatares, logos e banners eram salvos como texto Base64 dentro das
 * tabelas, e cada listagem baixava todas as imagens de novo.
 */
export const BUCKET_IMAGENS = 'imagens';

function dataUrlParaBlob(dataUrl) {
  const [cabecalho, base64] = String(dataUrl).split(',');
  const tipo = (cabecalho.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
  const bin = atob(base64 || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: tipo });
}

/**
 * Se `valor` for uma imagem em Base64 (data:image/...), envia para o Storage e
 * devolve a URL pública. Qualquer outro valor (URL, caminho, vazio) volta igual.
 * Se o envio falhar (ex.: bucket ainda não criado), devolve o Base64 original
 * para o site continuar funcionando como antes.
 * @param {string} valor
 * @param {'avatares'|'banners-perfil'|'logos'|'banners-torneio'} pasta
 */
export async function imagemParaStorage(valor, pasta = 'geral') {
  if (typeof valor !== 'string' || !valor.startsWith('data:image/')) return valor;
  try {
    const session = await getActiveSession();
    const uid = session?.user?.id;
    if (!uid) return valor;

    const blob = dataUrlParaBlob(valor);
    const ext = blob.type === 'image/png' ? 'png' : (blob.type === 'image/webp' ? 'webp' : 'jpg');
    const aleatorio = Math.random().toString(36).slice(2, 8);
    // Caminho: <pasta>/<id do usuário>/<arquivo> (a regra do Storage exige o id na 2ª parte)
    const caminho = `${pasta}/${uid}/${Date.now()}-${aleatorio}.${ext}`;

    const { error } = await supabase.storage
      .from(BUCKET_IMAGENS)
      .upload(caminho, blob, { contentType: blob.type, cacheControl: '31536000', upsert: false });

    if (error) {
      console.warn('[VersusHub Imagens] Falha ao enviar para o Storage, mantendo Base64:', error?.message || error);
      return valor;
    }
    const { data } = supabase.storage.from(BUCKET_IMAGENS).getPublicUrl(caminho);
    return data?.publicUrl || valor;
  } catch (err) {
    console.warn('[VersusHub Imagens] Erro ao enviar imagem:', err?.message || err);
    return valor;
  }
}

if (typeof window !== 'undefined') {
  window.imagemParaStorage = imagemParaStorage;
}

/**
 * Confere o nome de uma equipe antes de criar ou renomear.
 * Devolve '' se estiver tudo certo, ou a mensagem de erro para mostrar.
 * Regras: pelo menos 3 caracteres e nenhuma outra equipe com o mesmo nome
 * (sem diferenciar maiúsculas). O banco tem a mesma trava (supabase_seguranca.sql).
 * @param {string} nome
 * @param {string} [ignorarId] id da própria equipe, ao renomear
 */
export async function verificarNomeEquipe(nome, ignorarId = '') {
  const limpo = String(nome || '').trim().replace(/\s+/g, ' ');
  if (limpo.length < 3) return 'O nome da equipe precisa ter pelo menos 3 caracteres.';
  try {
    // Escapa % e _ para o ilike comparar o texto exato (sem curingas)
    const padrao = limpo.replace(/[\\%_]/g, c => '\\' + c);
    const { data, error } = await supabase.from('equipes').select('id, nome').ilike('nome', padrao).limit(10);
    const repetida = !error && (data || []).some(e =>
      String(e.id) !== String(ignorarId) && String(e.nome || '').trim().toLowerCase() === limpo.toLowerCase()
    );
    if (repetida) return `Já existe uma equipe chamada "${limpo}". Escolha outro nome.`;
  } catch (err) {
    console.warn('[VersusHub Equipes] Não foi possível conferir o nome agora:', err?.message || err);
  }
  return '';
}

/**
 * Insere um registro tirando apenas as colunas que o banco disser que não
 * existem ("Could not find the 'x' column"). Os bancos do projeto nem sempre
 * têm todas as colunas do supabase_schema.sql; antes o site tentava versões
 * fixas do registro e acabava descartando dados que o banco aceitaria.
 * Devolve { data, error, removidas } (removidas = colunas descartadas).
 */
export async function inserirComColunasDisponiveis(tabela, registro, maxTentativas = 15) {
  const payload = { ...registro };
  const removidas = [];
  for (let i = 0; i < maxTentativas; i++) {
    const { data, error } = await supabase.from(tabela).insert([payload]).select().single();
    if (!error) {
      if (removidas.length) {
        console.warn(`[VersusHub] Colunas que não existem em "${tabela}" e não foram salvas:`, removidas.join(', '),
          '— rode o supabase_seguranca.sql atualizado para criá-las.');
      }
      return { data, error: null, removidas };
    }
    const falta = String(error.message || '').match(/Could not find the '([^']+)' column/i);
    if (!falta || !(falta[1] in payload)) return { data: null, error, removidas };
    delete payload[falta[1]];
    removidas.push(falta[1]);
  }
  return { data: null, error: { message: 'Não foi possível salvar: colunas demais faltando no banco.' }, removidas };
}

/**
 * PLANOS DE ASSINATURA (valores simulados)
 * O plano fica em public.usuarios.plano ('gratis', 'pro' ou 'pro_plus') e só
 * muda pela função vh_assinar_plano do banco (supabase_seguranca.sql).
 */
export const PLANOS_VALIDOS = ['gratis', 'pro', 'pro_plus'];
export const LIMITE_TORNEIOS_GRATIS = 2;

export function normalizarPlano(plano) {
  const p = String(plano || '').toLowerCase().trim();
  return PLANOS_VALIDOS.includes(p) ? p : 'gratis';
}

/**
 * Devolve o SVG do selo "V" para o plano (texto HTML), ou '' no Grátis.
 * Pro: cor de destaque do tema. Pro+: dourado.
 */
export function seloPlanoSVG(plano) {
  const p = normalizarPlano(plano);
  if (p === 'gratis') return '';
  const ehPlus = p === 'pro_plus';
  const rotulo = ehPlus ? 'Selo Pro+' : 'Selo Pro';
  const fundo = ehPlus ? '#f59e0b' : '#d41111';
  const borda = ehPlus ? '#fbbf24' : '#ff3b30';
  const letra = ehPlus ? '#1a1a24' : '#ffffff';
  return `<svg class="vh-selo-plano vh-selo-${p}" role="img" aria-label="${rotulo}" viewBox="0 0 24 24" width="1em" height="1em" style="display:inline-block;vertical-align:-0.15em;margin-left:0.35em;flex-shrink:0;min-width:14px;min-height:14px;"><title>${rotulo}</title><path d="M12 1.6 20.6 5v6.4c0 5.3-3.6 9.4-8.6 10.9-5-1.5-8.6-5.6-8.6-10.9V5Z" fill="${fundo}" stroke="${borda}" stroke-width="1.2" stroke-linejoin="round"/><path d="M7.6 7.8 12 16.6l4.4-8.8" fill="none" stroke="${letra}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

/**
 * Coloca (ou troca) o selo dentro do elemento, depois do texto do nome.
 * No Grátis só remove um selo antigo, se houver.
 */
export function aplicarSeloPlano(elemento, plano) {
  if (!elemento) return;
  elemento.querySelectorAll(':scope > .vh-selo-plano').forEach(el => el.remove());
  const svg = seloPlanoSVG(plano);
  if (svg) elemento.insertAdjacentHTML('beforeend', svg);
}

let _planosPagosPromise = null;

/**
 * Busca uma vez por página quem tem plano pago e devolve um Map com
 * e-mail (minúsculo) e id apontando para o plano. Se o banco ainda não tiver
 * a coluna plano, devolve um Map vazio (ninguém ganha selo, nada quebra).
 */
export function carregarPlanosPagos(forcar = false) {
  if (_planosPagosPromise && !forcar) return _planosPagosPromise;
  _planosPagosPromise = (async () => {
    const mapa = new Map();
    for (const origem of ['usuarios_publicos', 'usuarios']) {
      try {
        const { data, error } = await supabase.from(origem).select('id, email, plano').neq('plano', 'gratis');
        if (error) continue;
        (data || []).forEach(u => {
          const plano = normalizarPlano(u.plano);
          if (plano === 'gratis') return;
          if (u.email) mapa.set(String(u.email).toLowerCase().trim(), plano);
          if (u.id) mapa.set(String(u.id), plano);
        });
        return mapa;
      } catch (err) {
        console.warn('[VersusHub Planos] Não foi possível ler os planos:', err?.message || err);
      }
    }
    return mapa;
  })();
  return _planosPagosPromise;
}

/**
 * Plano de um usuário pelo e-mail e/ou id ('gratis' se não achar).
 */
export async function planoDoUsuario({ email = '', id = '' } = {}) {
  const mapa = await carregarPlanosPagos();
  const chaveEmail = String(email || '').toLowerCase().trim();
  return (chaveEmail && mapa.get(chaveEmail)) || (id && mapa.get(String(id))) || 'gratis';
}

/**
 * Preenche as linhas de organizador dos cards de torneio. Cada card deixa um
 * <p class="card-organizador" data-email="..." hidden></p>; aqui o nome é
 * buscado de uma vez para todos os cards e o selo entra ao lado do nome.
 * Se o nome não for encontrado, a linha continua escondida.
 */
export async function preencherOrganizadoresCards(container = document) {
  if (!container) return;
  const linhas = Array.from(container.querySelectorAll('.card-organizador[data-email]:not([data-preenchido])'));
  if (!linhas.length) return;
  linhas.forEach(el => el.setAttribute('data-preenchido', '1'));

  const emails = [...new Set(linhas.map(el => String(el.dataset.email || '').toLowerCase().trim()).filter(Boolean))];
  if (!emails.length) return;

  const nomes = new Map();
  try {
    const { data, error } = await supabase.from('usuarios').select('email, nome').in('email', emails);
    if (!error) (data || []).forEach(u => {
      if (u.email && u.nome) nomes.set(String(u.email).toLowerCase().trim(), u.nome);
    });
  } catch (err) {
    console.warn('[VersusHub Planos] Não foi possível buscar os organizadores:', err?.message || err);
  }
  const planos = await carregarPlanosPagos();

  linhas.forEach(el => {
    const email = String(el.dataset.email || '').toLowerCase().trim();
    const nome = nomes.get(email);
    if (!nome) return;
    el.textContent = 'Organizador: ';
    const forte = document.createElement('strong');
    forte.textContent = nome;
    el.appendChild(forte);
    aplicarSeloPlano(forte, planos.get(email));
    el.hidden = false;
  });
}

if (typeof window !== 'undefined') {
  window.seloPlanoSVG = seloPlanoSVG;
  window.aplicarSeloPlano = aplicarSeloPlano;
  window.planoDoUsuario = planoDoUsuario;
}

/**
 * Sanitiza o objeto de usuário removendo qualquer campo sensível de senha ou token
 */
export function sanitizeUserForStorage(user) {
  if (!user || typeof user !== 'object') return null;
  const safe = { ...user };
  delete safe.senha;
  delete safe.password;
  delete safe.token;
  delete safe.access_token;
  delete safe.refresh_token;
  delete safe.secret;
  return safe;
}

/**
 * Salva os dados sanitizados do usuário autenticado no localStorage
 */
export function saveLoggedUser(user) {
  if (!user) {
    try { localStorage.removeItem('vh_loggedUser'); } catch (e) {}
    return;
  }
  const safe = sanitizeUserForStorage(user);
  try {
    localStorage.setItem('vh_loggedUser', JSON.stringify(safe));
  } catch (e) {
    console.warn('Aviso ao salvar usuário localmente:', e);
  }
}

if (typeof window !== 'undefined') {
  window.ensureUserProfile = ensureUserProfile;
  window.getCachedImage = getCachedImage;
  window.setCachedImage = setCachedImage;
  window.comprimirImagemCanvas = comprimirImagemCanvas;
  window.sanitizeUserForStorage = sanitizeUserForStorage;
  window.saveLoggedUser = saveLoggedUser;
}

/**
 * Obtém o perfil completo do usuário autenticado (sem expor senha).
 * Verifica sessão ativa no Supabase Auth ou recupera e sincroniza a sessão persistida em localStorage.
 */
export async function getActiveUser() {
  const session = await getActiveSession();

  // 1. Se há sessão ativa no Supabase Auth
  if (session && session.user) {
    const profile = await ensureUserProfile(session.user);
    const email = session.user.email;
    try {
      const userObj = {
        id: profile?.id || session.user.id,
        nome: profile?.nome || session.user.user_metadata?.nome || email.split('@')[0],
        email: profile?.email || email,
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
      saveLoggedUser(userObj);
      return userObj;
    } catch (err) {
      console.warn('Aviso ao formatar dados do usuário autenticado:', err);
    }
  }

  // 2. Se a sessão GoTrue não estiver ativa no momento, valida usuário em localStorage com o banco
  const localRaw = localStorage.getItem('vh_loggedUser');
  if (localRaw) {
    try {
      const localUser = JSON.parse(localRaw);
      if (localUser && (localUser.email || localUser.id)) {
        const emailQuery = (localUser.email || '').toLowerCase().trim();
        if (emailQuery) {
          try {
            const { data: dbUser } = await supabase
              .from('usuarios')
              .select(USUARIO_SAFE_COLUMNS)
              .eq('email', emailQuery)
              .maybeSingle();

            if (dbUser) {
              const updatedUser = sanitizeUserForStorage({ ...localUser, ...dbUser });
              saveLoggedUser(updatedUser);
              return updatedUser;
            }
          } catch (dbErr) {
            console.warn('Aviso ao validar usuário local com Supabase:', dbErr);
          }
        }
        return sanitizeUserForStorage(localUser);
      }
    } catch (parseErr) {
      console.warn('Aviso ao ler vh_loggedUser:', parseErr);
    }
  }

  return null;
}

/**
 * Realiza o Logout oficial via Supabase Auth
 */
export async function logoutUser() {
  try {
    await supabase.auth.signOut();
  } catch (err) {
    console.warn('Aviso ao realizar signOut no Supabase:', err);
  } finally {
    saveLoggedUser(null);
  }
}


/**
 * Envia notificação para a tabela 'notificacoes' do Supabase.
 * Exige usuário logado (regra de segurança do banco). Não usa .select() porque
 * o remetente não tem permissão de ler a notificação de outra pessoa.
 */
export async function enviarNotificacao({ user_email, titulo, mensagem, tipo = 'geral', link = '#' }) {
  if (!user_email) return null;
  const emailDestino = user_email.toLowerCase().trim();
  const payload = {
    user_email: emailDestino,
    titulo: titulo || 'Notificação',
    mensagem: mensagem || '',
    tipo: tipo || 'geral',
    link: link || '#',
    lida: false
  };
  try {
    const { error } = await supabase.from('notificacoes').insert([payload]);
    if (error) {
      console.warn('[VersusHub Notificações] Aviso ao gravar notificação:', error?.message || error);
    }
  } catch (err) {
    console.warn('[VersusHub Notificações] Exceção ao gravar notificação:', err?.message || err);
  }
  return payload;
}

if (typeof window !== 'undefined') {
  window.enviarNotificacao = enviarNotificacao;
}

export default supabase;
