-- ==============================================================================
-- VERSUSHUB - ATUALIZAÇÃO DE SEGURANÇA (RLS)
-- Cole este script inteiro no SQL Editor do Supabase e execute UMA vez.
-- Pode ser executado de novo sem problemas (é idempotente).
--
-- O que ele faz:
--   1. Cria a tabela de notificações (se ainda não existir).
--   2. Cria o perfil em public.usuarios automaticamente quando alguém se cadastra
--      (assim o cadastro não precisa mais gravar como visitante anônimo).
--   3. Remove a coluna antiga "senha" (o Supabase Auth já guarda a senha com hash).
--   4. Apaga TODAS as políticas antigas e recria regras que exigem login:
--      - visitante (anon) só pode LER dados públicos;
--      - cada usuário só altera o que é dele;
--      - só o organizador mexe nas partidas/chaveamento do próprio torneio;
--      - cada usuário só lê/altera as próprias notificações.
--   5. Cria a função vh_encerrar_torneio, que grava a pontuação final de
--      todos os participantes (o organizador não pode alterar o perfil dos
--      outros diretamente, então o banco faz isso depois de conferir tudo).
--   6. Cria o bucket 'imagens' no Storage, onde ficam avatares, logos e
--      banners (o banco guarda só o endereço da imagem).
--   7. Cria a tabela de comentários dos torneios, com regras e limite anti-spam.
--   8. Avisa o organizador sobre comentários com uma notificação agrupada
--      ("fulano e mais 3 pessoas comentaram no torneio X").
--   9. Liga o tempo real (placar, comentários, notificações) nas tabelas usadas.
--  10. Remove inscrições repetidas e impede que voltem a acontecer.
--  11. Impede escalação de equipe maior que o limite de jogadores do torneio.
--  12. Nome de equipe com pelo menos 3 caracteres e sem repetir outra equipe.
--  13. Cria colunas de torneio que faltavam (limite por equipe, vagas, formato).
--  14. Planos de assinatura (valores simulados): o plano só muda pela função
--      vh_assinar_plano, e o plano Grátis tem no máximo 2 torneios ativos.
--  15. Extras dos planos: cor do nome (Pro e Pro+), banner animado (só Pro+)
--      e nome com no máximo 20 caracteres (só nomes novos ou editados).
--  16. Imagens só no Storage: recusa Base64 (data:) novo em avatar/banner de
--      usuários, logo/leaderAvatar de equipes e banner de torneios.
--  17. Enquadramento do banner do perfil (banner_posicao, de 0 a 100%).
--  18. View vw_torneios_destaque (Home): torneios com plano e cor do nome do
--      organizador, para mostrar Pro+ e Pro primeiro.
--  19. Anúncios (simulado): "Aceito anúncios" no perfil e nos torneios e a
--      tabela de campanhas, com regras de acesso e sorteio de uma campanha.
--  20. Trailer do torneio (YouTube), só para organizadores Pro e Pro+.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 0. Colunas usadas pelas políticas (caso ainda não existam)
-- ------------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.equipes ADD COLUMN IF NOT EXISTS "leaderId" UUID;
ALTER TABLE IF EXISTS public.membros_equipe ADD COLUMN IF NOT EXISTS user_id UUID;
-- Colunas de pontuação usadas no encerramento de torneios
ALTER TABLE IF EXISTS public.usuarios ADD COLUMN IF NOT EXISTS pontos INTEGER DEFAULT 0;
ALTER TABLE IF EXISTS public.usuarios ADD COLUMN IF NOT EXISTS vitorias INTEGER DEFAULT 0;
ALTER TABLE IF EXISTS public.usuarios ADD COLUMN IF NOT EXISTS derrotas INTEGER DEFAULT 0;
ALTER TABLE IF EXISTS public.usuarios ADD COLUMN IF NOT EXISTS torneios_disputados INTEGER DEFAULT 0;
ALTER TABLE IF EXISTS public.equipes ADD COLUMN IF NOT EXISTS stats JSONB DEFAULT '{}'::jsonb;
ALTER TABLE IF EXISTS public.torneios ADD COLUMN IF NOT EXISTS pontos_consolidados BOOLEAN DEFAULT false;

-- ------------------------------------------------------------------------------
-- 1. Tabela de notificações
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notificacoes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_email TEXT NOT NULL,
    titulo TEXT NOT NULL DEFAULT 'Notificação',
    mensagem TEXT DEFAULT '',
    tipo TEXT DEFAULT 'geral',
    link TEXT DEFAULT '#',
    lida BOOLEAN DEFAULT false,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notificacoes_user ON public.notificacoes(user_email);

-- ------------------------------------------------------------------------------
-- 2. Perfil criado automaticamente no cadastro (Supabase Auth -> public.usuarios)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.vh_criar_perfil_usuario()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_email TEXT := lower(trim(NEW.email));
    v_nome  TEXT := coalesce(
        nullif(trim(NEW.raw_user_meta_data ->> 'nome'), ''),
        nullif(trim(NEW.raw_user_meta_data ->> 'display_name'), ''),
        nullif(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
        split_part(v_email, '@', 1)
    );
BEGIN
    -- Nome com no máximo 20 caracteres (regra da seção 15)
    v_nome := left(v_nome, 20);
    IF v_email IS NULL OR v_email = '' THEN
        RETURN NEW;
    END IF;
    BEGIN
        INSERT INTO public.usuarios (id, email, nome)
        VALUES (NEW.id, v_email, v_nome)
        ON CONFLICT (email) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
        -- Nunca bloqueia o cadastro: o site recria o perfil no primeiro login.
        RAISE WARNING 'vh_criar_perfil_usuario: %', SQLERRM;
    END;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vh_on_auth_user_created ON auth.users;
CREATE TRIGGER vh_on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.vh_criar_perfil_usuario();

-- ------------------------------------------------------------------------------
-- 3. Remove a coluna antiga de senha em texto puro
-- ------------------------------------------------------------------------------
DO $$
BEGIN
    ALTER TABLE public.usuarios DROP COLUMN IF EXISTS senha;
EXCEPTION WHEN OTHERS THEN
    -- Se algum objeto ainda depender da coluna, ao menos garante que ela fique vazia.
    RAISE WARNING 'Não foi possível remover usuarios.senha (%). Limpando os valores.', SQLERRM;
    EXECUTE 'UPDATE public.usuarios SET senha = '''' WHERE senha IS NOT NULL AND senha <> ''''';
END;
$$;

-- ------------------------------------------------------------------------------
-- 4. Liga o RLS e apaga todas as políticas antigas destas tabelas
--    (inclusive políticas criadas pelo painel com outros nomes)
-- ------------------------------------------------------------------------------
ALTER TABLE public.usuarios       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.torneios       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.equipes        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.curtidas       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inscricoes     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.membros_equipe ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partidas       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notificacoes   ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN
        SELECT policyname, tablename
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename IN ('usuarios', 'torneios', 'equipes', 'curtidas', 'inscricoes',
                            'membros_equipe', 'partidas', 'notificacoes')
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, pol.tablename);
    END LOOP;
END;
$$;

-- Função auxiliar: e-mail do usuário logado (minúsculo, sem espaços)
CREATE OR REPLACE FUNCTION public.vh_email_logado()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
    SELECT lower(trim(coalesce(auth.jwt() ->> 'email', '')));
$$;

-- ------------------------------------------------------------------------------
-- 4.1 usuarios: leitura pública; cada um cria/altera/exclui só o próprio perfil
-- ------------------------------------------------------------------------------
CREATE POLICY "usuarios_select_publico" ON public.usuarios
    FOR SELECT USING (true);

CREATE POLICY "usuarios_insert_proprio" ON public.usuarios
    FOR INSERT TO authenticated WITH CHECK (
        id = auth.uid() OR lower(trim(email)) = public.vh_email_logado()
    );

CREATE POLICY "usuarios_update_proprio" ON public.usuarios
    FOR UPDATE TO authenticated
    USING (id = auth.uid() OR lower(trim(email)) = public.vh_email_logado())
    WITH CHECK (id = auth.uid() OR lower(trim(email)) = public.vh_email_logado());

CREATE POLICY "usuarios_delete_proprio" ON public.usuarios
    FOR DELETE TO authenticated
    USING (id = auth.uid() OR lower(trim(email)) = public.vh_email_logado());

-- ------------------------------------------------------------------------------
-- 4.2 equipes: leitura pública; só o líder logado cria/altera/exclui
-- ------------------------------------------------------------------------------
CREATE POLICY "equipes_select_publico" ON public.equipes
    FOR SELECT USING (true);

CREATE POLICY "equipes_insert_lider" ON public.equipes
    FOR INSERT TO authenticated WITH CHECK (
        lower(trim("leaderEmail")) = public.vh_email_logado() OR "leaderId" = auth.uid()
    );

CREATE POLICY "equipes_update_lider" ON public.equipes
    FOR UPDATE TO authenticated
    USING (lower(trim("leaderEmail")) = public.vh_email_logado() OR "leaderId" = auth.uid())
    WITH CHECK (lower(trim("leaderEmail")) = public.vh_email_logado() OR "leaderId" = auth.uid());

CREATE POLICY "equipes_delete_lider" ON public.equipes
    FOR DELETE TO authenticated
    USING (lower(trim("leaderEmail")) = public.vh_email_logado() OR "leaderId" = auth.uid());

-- ------------------------------------------------------------------------------
-- 4.3 membros_equipe: leitura pública; o próprio membro ou o líder da equipe
--     (convites, solicitações, aceitar/recusar, sair/remover)
-- ------------------------------------------------------------------------------
CREATE POLICY "membros_select_publico" ON public.membros_equipe
    FOR SELECT USING (true);

CREATE POLICY "membros_insert_membro_ou_lider" ON public.membros_equipe
    FOR INSERT TO authenticated WITH CHECK (
        lower(trim(user_email)) = public.vh_email_logado()
        OR user_id = auth.uid()
        OR equipe_id IN (
            SELECT eq.id FROM public.equipes eq
            WHERE lower(trim(eq."leaderEmail")) = public.vh_email_logado() OR eq."leaderId" = auth.uid()
        )
    );

CREATE POLICY "membros_update_membro_ou_lider" ON public.membros_equipe
    FOR UPDATE TO authenticated
    USING (
        lower(trim(user_email)) = public.vh_email_logado()
        OR user_id = auth.uid()
        OR equipe_id IN (
            SELECT eq.id FROM public.equipes eq
            WHERE lower(trim(eq."leaderEmail")) = public.vh_email_logado() OR eq."leaderId" = auth.uid()
        )
    )
    WITH CHECK (
        lower(trim(user_email)) = public.vh_email_logado()
        OR user_id = auth.uid()
        OR equipe_id IN (
            SELECT eq.id FROM public.equipes eq
            WHERE lower(trim(eq."leaderEmail")) = public.vh_email_logado() OR eq."leaderId" = auth.uid()
        )
    );

CREATE POLICY "membros_delete_membro_ou_lider" ON public.membros_equipe
    FOR DELETE TO authenticated
    USING (
        lower(trim(user_email)) = public.vh_email_logado()
        OR user_id = auth.uid()
        OR equipe_id IN (
            SELECT eq.id FROM public.equipes eq
            WHERE lower(trim(eq."leaderEmail")) = public.vh_email_logado() OR eq."leaderId" = auth.uid()
        )
    );

-- ------------------------------------------------------------------------------
-- 4.4 torneios: leitura pública; só o criador logado cria/altera/exclui
-- ------------------------------------------------------------------------------
CREATE POLICY "torneios_select_publico" ON public.torneios
    FOR SELECT USING (true);

CREATE POLICY "torneios_insert_criador" ON public.torneios
    FOR INSERT TO authenticated WITH CHECK (
        lower(trim("criadorEmail")) = public.vh_email_logado()
    );

CREATE POLICY "torneios_update_criador" ON public.torneios
    FOR UPDATE TO authenticated
    USING (lower(trim("criadorEmail")) = public.vh_email_logado())
    WITH CHECK (lower(trim("criadorEmail")) = public.vh_email_logado());

CREATE POLICY "torneios_delete_criador" ON public.torneios
    FOR DELETE TO authenticated
    USING (lower(trim("criadorEmail")) = public.vh_email_logado());

-- ------------------------------------------------------------------------------
-- 4.5 curtidas: leitura pública; cada usuário logado curte/descurte por si
-- ------------------------------------------------------------------------------
CREATE POLICY "curtidas_select_publico" ON public.curtidas
    FOR SELECT USING (true);

CREATE POLICY "curtidas_insert_propria" ON public.curtidas
    FOR INSERT TO authenticated WITH CHECK (
        lower(trim(user_email)) = public.vh_email_logado()
    );

CREATE POLICY "curtidas_delete_propria" ON public.curtidas
    FOR DELETE TO authenticated
    USING (lower(trim(user_email)) = public.vh_email_logado());

-- ------------------------------------------------------------------------------
-- 4.6 inscricoes: leitura pública.
--     Criar: o próprio jogador, o organizador do torneio (convites) ou um
--     membro/líder da equipe que está sendo inscrita.
--     Alterar/excluir: o próprio inscrito ou o organizador do torneio.
-- ------------------------------------------------------------------------------
CREATE POLICY "inscricoes_select_publico" ON public.inscricoes
    FOR SELECT USING (true);

CREATE POLICY "inscricoes_insert_permitido" ON public.inscricoes
    FOR INSERT TO authenticated WITH CHECK (
        lower(trim(user_email)) = public.vh_email_logado()
        OR torneio_id IN (
            SELECT t.id FROM public.torneios t
            WHERE lower(trim(t."criadorEmail")) = public.vh_email_logado()
        )
        OR id_participante IN (
            SELECT eq.id FROM public.equipes eq
            WHERE lower(trim(eq."leaderEmail")) = public.vh_email_logado() OR eq."leaderId" = auth.uid()
        )
        OR id_participante IN (
            SELECT m.equipe_id FROM public.membros_equipe m
            WHERE lower(trim(m.user_email)) = public.vh_email_logado() AND m.status = 'Aceito'
        )
    );

CREATE POLICY "inscricoes_update_inscrito_ou_organizador" ON public.inscricoes
    FOR UPDATE TO authenticated
    USING (
        lower(trim(user_email)) = public.vh_email_logado()
        OR torneio_id IN (
            SELECT t.id FROM public.torneios t
            WHERE lower(trim(t."criadorEmail")) = public.vh_email_logado()
        )
    )
    WITH CHECK (
        lower(trim(user_email)) = public.vh_email_logado()
        OR torneio_id IN (
            SELECT t.id FROM public.torneios t
            WHERE lower(trim(t."criadorEmail")) = public.vh_email_logado()
        )
    );

CREATE POLICY "inscricoes_delete_inscrito_ou_organizador" ON public.inscricoes
    FOR DELETE TO authenticated
    USING (
        lower(trim(user_email)) = public.vh_email_logado()
        OR torneio_id IN (
            SELECT t.id FROM public.torneios t
            WHERE lower(trim(t."criadorEmail")) = public.vh_email_logado()
        )
    );

-- ------------------------------------------------------------------------------
-- 4.7 partidas (chaveamento): leitura pública; só o organizador do torneio altera
-- ------------------------------------------------------------------------------
CREATE POLICY "partidas_select_publico" ON public.partidas
    FOR SELECT USING (true);

CREATE POLICY "partidas_insert_organizador" ON public.partidas
    FOR INSERT TO authenticated WITH CHECK (
        torneio_id IN (
            SELECT t.id FROM public.torneios t
            WHERE lower(trim(t."criadorEmail")) = public.vh_email_logado()
        )
    );

CREATE POLICY "partidas_update_organizador" ON public.partidas
    FOR UPDATE TO authenticated
    USING (
        torneio_id IN (
            SELECT t.id FROM public.torneios t
            WHERE lower(trim(t."criadorEmail")) = public.vh_email_logado()
        )
    )
    WITH CHECK (
        torneio_id IN (
            SELECT t.id FROM public.torneios t
            WHERE lower(trim(t."criadorEmail")) = public.vh_email_logado()
        )
    );

CREATE POLICY "partidas_delete_organizador" ON public.partidas
    FOR DELETE TO authenticated
    USING (
        torneio_id IN (
            SELECT t.id FROM public.torneios t
            WHERE lower(trim(t."criadorEmail")) = public.vh_email_logado()
        )
    );

-- ------------------------------------------------------------------------------
-- 4.8 notificacoes: cada usuário só vê, marca como lida e apaga as próprias.
--     Qualquer usuário logado pode ENVIAR notificação (convites, avisos de torneio).
-- ------------------------------------------------------------------------------
CREATE POLICY "notificacoes_select_proprias" ON public.notificacoes
    FOR SELECT TO authenticated
    USING (lower(trim(user_email)) = public.vh_email_logado());

CREATE POLICY "notificacoes_insert_logado" ON public.notificacoes
    FOR INSERT TO authenticated WITH CHECK (true);

CREATE POLICY "notificacoes_update_proprias" ON public.notificacoes
    FOR UPDATE TO authenticated
    USING (lower(trim(user_email)) = public.vh_email_logado())
    WITH CHECK (lower(trim(user_email)) = public.vh_email_logado());

CREATE POLICY "notificacoes_delete_proprias" ON public.notificacoes
    FOR DELETE TO authenticated
    USING (lower(trim(user_email)) = public.vh_email_logado());

-- ------------------------------------------------------------------------------
-- 5. ENCERRAMENTO DE TORNEIO E PONTUAÇÃO (função chamada pelo site)
--    O site calcula a classificação e envia para cá. O banco confere que:
--      - quem chamou é o organizador do torneio;
--      - a pontuação do torneio ainda não foi computada (evita pontuar duas vezes);
--      - cada participante realmente está no torneio;
--      - vitórias/derrotas não passam do número de partidas;
--      - há no máximo 2 campeões (empate) e 1 vice.
--    Pontuação: campeão +500, vice +250; em empate perfeito, 375 para cada
--    co-campeão (igual ao pódio exibido no site).
-- ------------------------------------------------------------------------------

-- Converte texto em número sem dar erro (valor inválido vira NULL)
CREATE OR REPLACE FUNCTION public.vh_num(p TEXT)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT CASE WHEN trim(coalesce(p, '')) ~ '^-?[0-9]+(\.[0-9]+)?$'
                THEN round(trim(p)::numeric)::int END;
$$;

-- Soma estatísticas no perfil de um usuário (uso interno)
CREATE OR REPLACE FUNCTION public.vh_somar_stats_usuario(
    p_email TEXT, p_pontos INT, p_vitorias INT, p_derrotas INT, p_titulos INT
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_rows INT;
BEGIN
    UPDATE public.usuarios u SET
        pontos = c.pts + p_pontos,
        vitorias = c.vit + p_vitorias,
        derrotas = c.der + p_derrotas,
        torneios_disputados = c.disp + 1,
        stats = c.st || jsonb_build_object(
            'points', c.pts + p_pontos,
            'wins', c.vit + p_vitorias,
            'losses', c.der + p_derrotas,
            'disputed', c.disp + 1,
            'won', c.won + p_titulos
        )
    FROM (
        SELECT x.id,
               x.st,
               coalesce(public.vh_num(x.st ->> 'points'), x.pontos, 0) AS pts,
               coalesce(public.vh_num(x.st ->> 'wins'), x.vitorias, 0) AS vit,
               coalesce(public.vh_num(x.st ->> 'losses'), x.derrotas, 0) AS der,
               coalesce(public.vh_num(x.st ->> 'disputed'), x.torneios_disputados, 0) AS disp,
               coalesce(public.vh_num(x.st ->> 'won'), 0) AS won
        FROM (
            SELECT id, pontos, vitorias, derrotas, torneios_disputados,
                   CASE WHEN jsonb_typeof(stats) = 'object' THEN stats ELSE '{}'::jsonb END AS st
            FROM public.usuarios
            WHERE lower(trim(email)) = lower(trim(p_email))
        ) x
    ) c
    WHERE u.id = c.id;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RETURN v_rows;
END;
$$;

CREATE OR REPLACE FUNCTION public.vh_encerrar_torneio(p_torneio_id TEXT, p_resultados JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_email      TEXT := public.vh_email_logado();
    v_torneio    public.torneios%ROWTYPE;
    v_equipe     public.equipes%ROWTYPE;
    v_partidas   INT;
    r            JSONB;
    v_tipo       TEXT;
    v_alvo       TEXT;
    v_vit        INT;
    v_der        INT;
    v_col        INT;
    v_pts        INT;
    v_campeoes   INT := 0;
    v_vices      INT := 0;
    v_alvos      TEXT[] := ARRAY[]::TEXT[];
    v_membro     TEXT;
    v_eq_st      JSONB;
    v_ganhos     JSONB;
    v_atualizados INT := 0;
    v_tem_escalacao BOOLEAN;
BEGIN
    IF v_email = '' THEN
        RAISE EXCEPTION 'É preciso estar logado para encerrar o torneio.' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_torneio FROM public.torneios WHERE id = p_torneio_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Torneio não encontrado.';
    END IF;
    IF lower(trim(coalesce(v_torneio."criadorEmail", ''))) <> v_email THEN
        RAISE EXCEPTION 'Apenas o organizador pode encerrar este torneio.' USING ERRCODE = '42501';
    END IF;
    IF coalesce(v_torneio.pontos_consolidados, false) THEN
        RAISE EXCEPTION 'A pontuação deste torneio já foi computada.';
    END IF;
    IF p_resultados IS NULL OR jsonb_typeof(p_resultados) <> 'array' THEN
        RAISE EXCEPTION 'Resultados inválidos.';
    END IF;

    SELECT count(*) INTO v_partidas FROM public.partidas WHERE torneio_id = p_torneio_id;

    -- 1ª passada: só valida (nada é gravado se algo estiver errado)
    FOR r IN SELECT value FROM jsonb_array_elements(p_resultados) LOOP
        v_tipo := coalesce(r ->> 'tipo', '');
        v_vit  := coalesce(public.vh_num(r ->> 'vitorias'), 0);
        v_der  := coalesce(public.vh_num(r ->> 'derrotas'), 0);
        v_col  := coalesce(public.vh_num(r ->> 'colocacao'), 0);

        IF v_vit < 0 OR v_der < 0 OR v_vit > v_partidas OR v_der > v_partidas THEN
            RAISE EXCEPTION 'Número de vitórias/derrotas inválido.';
        END IF;
        IF v_col = 1 THEN v_campeoes := v_campeoes + 1;
        ELSIF v_col = 2 THEN v_vices := v_vices + 1;
        ELSIF v_col <> 0 THEN RAISE EXCEPTION 'Colocação inválida.';
        END IF;

        IF v_tipo = 'equipe' THEN
            v_alvo := trim(coalesce(r ->> 'equipe_id', ''));
            IF NOT EXISTS (SELECT 1 FROM public.equipes WHERE id = v_alvo) THEN
                RAISE EXCEPTION 'Equipe % não encontrada.', v_alvo;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM public.inscricoes i
                           WHERE i.torneio_id = p_torneio_id AND i.id_participante = v_alvo)
               AND NOT EXISTS (SELECT 1 FROM public.partidas pa
                               WHERE pa.torneio_id = p_torneio_id AND v_alvo IN (pa.p1_id, pa.p2_id)) THEN
                RAISE EXCEPTION 'A equipe % não participa deste torneio.', v_alvo;
            END IF;
            v_alvo := 'equipe:' || v_alvo;
        ELSIF v_tipo = 'usuario' THEN
            v_alvo := lower(trim(coalesce(r ->> 'email', '')));
            IF NOT EXISTS (
                SELECT 1 FROM public.usuarios u
                WHERE lower(trim(u.email)) = v_alvo
                  AND (
                    EXISTS (SELECT 1 FROM public.inscricoes i
                            WHERE i.torneio_id = p_torneio_id
                              AND (lower(trim(i.user_email)) = v_alvo
                                   OR lower(trim(i.id_participante)) = v_alvo
                                   OR i.id_participante = u.id::text))
                    OR EXISTS (SELECT 1 FROM public.partidas pa
                               WHERE pa.torneio_id = p_torneio_id
                                 AND (lower(trim(pa.p1_id)) IN (v_alvo, u.id::text)
                                      OR lower(trim(pa.p2_id)) IN (v_alvo, u.id::text)))
                  )
            ) THEN
                RAISE EXCEPTION 'O jogador % não participa deste torneio.', v_alvo;
            END IF;
        ELSE
            RAISE EXCEPTION 'Tipo de participante inválido.';
        END IF;

        IF v_alvo = ANY (v_alvos) THEN
            RAISE EXCEPTION 'Participante repetido na classificação.';
        END IF;
        v_alvos := v_alvos || v_alvo;
    END LOOP;

    IF v_campeoes > 2 OR v_vices > 1 OR (v_campeoes = 2 AND v_vices > 0) THEN
        RAISE EXCEPTION 'Classificação inválida: campeões/vice em excesso.';
    END IF;

    -- 2ª passada: grava a pontuação
    FOR r IN SELECT value FROM jsonb_array_elements(p_resultados) LOOP
        v_tipo := r ->> 'tipo';
        v_vit  := coalesce(public.vh_num(r ->> 'vitorias'), 0);
        v_der  := coalesce(public.vh_num(r ->> 'derrotas'), 0);
        v_col  := coalesce(public.vh_num(r ->> 'colocacao'), 0);
        -- Empate perfeito (2 co-campeões): o bônus de 1º + 2º é dividido (375 cada),
        -- como mostra o pódio do site.
        v_pts  := CASE
                    WHEN v_col = 1 AND v_campeoes = 2 THEN 375
                    WHEN v_col = 1 THEN 500
                    WHEN v_col = 2 THEN 250
                    ELSE 0
                  END;

        IF v_tipo = 'usuario' THEN
            v_atualizados := v_atualizados + public.vh_somar_stats_usuario(
                r ->> 'email', v_pts, v_vit, v_der, CASE WHEN v_col = 1 THEN 1 ELSE 0 END);
        ELSE
            SELECT * INTO v_equipe FROM public.equipes WHERE id = trim(r ->> 'equipe_id') FOR UPDATE;

            v_eq_st := CASE WHEN jsonb_typeof(v_equipe.stats) = 'object' THEN v_equipe.stats ELSE '{}'::jsonb END;
            v_ganhos := CASE WHEN jsonb_typeof(v_equipe."torneiosGanhos") = 'array'
                             THEN v_equipe."torneiosGanhos" ELSE '[]'::jsonb END;
            IF v_col IN (1, 2) THEN
                v_ganhos := v_ganhos || jsonb_build_array(jsonb_build_object(
                    'id', v_torneio.id,
                    'nome', coalesce(v_torneio.nome, 'Torneio #' || v_torneio.id),
                    'data', coalesce(v_torneio.data, to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
                    'colocacao', CASE v_col WHEN 1 THEN '1º Lugar' ELSE '2º Lugar' END,
                    'banner', coalesce(v_torneio.banner, '')
                ));
            END IF;

            UPDATE public.equipes SET
                "torneiosGanhos" = v_ganhos,
                stats = v_eq_st || jsonb_build_object(
                    'points', coalesce(public.vh_num(v_eq_st ->> 'points'), 0) + v_pts,
                    'wins', coalesce(public.vh_num(v_eq_st ->> 'wins'), 0) + v_vit,
                    'losses', coalesce(public.vh_num(v_eq_st ->> 'losses'), 0) + v_der,
                    'disputed', coalesce(public.vh_num(v_eq_st ->> 'disputed'), 0) + 1,
                    'won', coalesce(public.vh_num(v_eq_st ->> 'won'), 0) + CASE WHEN v_col = 1 THEN 1 ELSE 0 END
                )
            WHERE id = v_equipe.id;
            v_atualizados := v_atualizados + 1;

            -- Integrantes que somam vitórias, derrotas e torneio disputado (os pontos de
            -- pódio ficam com a equipe): só a escalação inscrita, quando houver;
            -- senão, líder + membros aceitos.
            SELECT EXISTS (
                SELECT 1 FROM public.inscricoes i
                 WHERE i.torneio_id = p_torneio_id AND i.id_participante = v_equipe.id
                   AND jsonb_typeof(i.lineup) = 'array' AND jsonb_array_length(i.lineup) > 0
            ) INTO v_tem_escalacao;

            FOR v_membro IN
                SELECT DISTINCT lower(trim(e)) FROM (
                    SELECT v_equipe."leaderEmail" AS e
                     WHERE NOT v_tem_escalacao
                    UNION ALL
                    SELECT m.user_email FROM public.membros_equipe m
                    WHERE m.equipe_id = v_equipe.id AND m.status = 'Aceito'
                      AND NOT v_tem_escalacao
                    UNION ALL
                    SELECT CASE jsonb_typeof(l.item)
                               WHEN 'string' THEN l.item #>> '{}'
                               WHEN 'object' THEN coalesce(l.item ->> 'email', l.item ->> 'user_email')
                           END
                    FROM public.inscricoes i
                    CROSS JOIN LATERAL jsonb_array_elements(
                        CASE WHEN jsonb_typeof(i.lineup) = 'array' THEN i.lineup ELSE '[]'::jsonb END
                    ) AS l(item)
                    WHERE i.torneio_id = p_torneio_id AND i.id_participante = v_equipe.id
                ) emails
                WHERE e IS NOT NULL AND position('@' IN e) > 0
            LOOP
                v_atualizados := v_atualizados + public.vh_somar_stats_usuario(v_membro, 0, v_vit, v_der, 0);
            END LOOP;
        END IF;
    END LOOP;

    UPDATE public.torneios
    SET status = 'Encerrado', "statusClass" = 'status-encerrado', pontos_consolidados = true
    WHERE id = p_torneio_id;

    RETURN jsonb_build_object('ok', true, 'atualizados', v_atualizados);
END;
$$;

-- Só usuários logados podem chamar o encerramento; as funções internas ficam fechadas.
REVOKE ALL ON FUNCTION public.vh_encerrar_torneio(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vh_encerrar_torneio(TEXT, JSONB) TO authenticated;
REVOKE ALL ON FUNCTION public.vh_somar_stats_usuario(TEXT, INT, INT, INT, INT) FROM PUBLIC, anon, authenticated;

-- A marcação pontos_consolidados só pode ser alterada pela função acima.
-- Pelo site (usuários anon/authenticated) ela é sempre mantida como estava.
CREATE OR REPLACE FUNCTION public.vh_proteger_pontos_consolidados()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF current_user IN ('anon', 'authenticated') THEN
        IF TG_OP = 'INSERT' THEN
            NEW.pontos_consolidados := false;
        ELSE
            NEW.pontos_consolidados := OLD.pontos_consolidados;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vh_proteger_pontos_consolidados ON public.torneios;
CREATE TRIGGER vh_proteger_pontos_consolidados
    BEFORE INSERT OR UPDATE ON public.torneios
    FOR EACH ROW EXECUTE FUNCTION public.vh_proteger_pontos_consolidados();

-- ------------------------------------------------------------------------------
-- 6. ARMAZENAMENTO DE IMAGENS (Supabase Storage)
--    Bucket público 'imagens': qualquer pessoa vê as imagens pelo link, mas só
--    usuários logados enviam, e cada um só mexe nos próprios arquivos.
--    Caminho dos arquivos: <pasta>/<id do usuário>/<arquivo>
--    (pastas: avatares, banners-perfil, logos, banners-torneio, banners-anuncio)
--    Limite: 2 MB por arquivo, apenas JPEG, PNG, WebP e GIF.
-- ------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('imagens', 'imagens', true, 2097152,
        ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
ON CONFLICT (id) DO UPDATE SET
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "imagens_insert_propria_pasta" ON storage.objects;
CREATE POLICY "imagens_insert_propria_pasta" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'imagens'
        AND (storage.foldername(name))[2] = auth.uid()::text
    );

DROP POLICY IF EXISTS "imagens_update_proprias" ON storage.objects;
CREATE POLICY "imagens_update_proprias" ON storage.objects
    FOR UPDATE TO authenticated
    USING (bucket_id = 'imagens' AND (storage.foldername(name))[2] = auth.uid()::text)
    WITH CHECK (bucket_id = 'imagens' AND (storage.foldername(name))[2] = auth.uid()::text);

DROP POLICY IF EXISTS "imagens_delete_proprias" ON storage.objects;
CREATE POLICY "imagens_delete_proprias" ON storage.objects
    FOR DELETE TO authenticated
    USING (bucket_id = 'imagens' AND (storage.foldername(name))[2] = auth.uid()::text);

-- ------------------------------------------------------------------------------
-- 7. COMENTÁRIOS NOS TORNEIOS
--    Qualquer pessoa lê; só usuários logados comentam, sempre em nome próprio.
--    Apagar: o autor do comentário ou o organizador do torneio.
--    Limites: 1 a 500 caracteres e no máximo 5 comentários por minuto por pessoa.
--    Ao apagar um torneio, os comentários dele são apagados junto.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.comentarios (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    torneio_id TEXT NOT NULL REFERENCES public.torneios(id) ON DELETE CASCADE,
    user_email TEXT NOT NULL,
    texto TEXT NOT NULL CHECK (char_length(btrim(texto)) BETWEEN 1 AND 500),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comentarios_torneio ON public.comentarios(torneio_id, created_at DESC);
ALTER TABLE public.comentarios ENABLE ROW LEVEL SECURITY;

-- Normaliza os dados e bloqueia excesso de comentários em pouco tempo
CREATE OR REPLACE FUNCTION public.vh_validar_comentario()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    NEW.user_email := lower(btrim(NEW.user_email));
    NEW.texto := btrim(NEW.texto);
    NEW.created_at := timezone('utc'::text, now());
    IF (SELECT count(*) FROM public.comentarios c
        WHERE c.user_email = NEW.user_email
          AND c.created_at > timezone('utc'::text, now()) - interval '1 minute') >= 5 THEN
        RAISE EXCEPTION 'Muitos comentários em pouco tempo. Aguarde um instante e tente de novo.';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vh_validar_comentario ON public.comentarios;
CREATE TRIGGER vh_validar_comentario
    BEFORE INSERT ON public.comentarios
    FOR EACH ROW EXECUTE FUNCTION public.vh_validar_comentario();

DROP POLICY IF EXISTS "comentarios_select_publico" ON public.comentarios;
CREATE POLICY "comentarios_select_publico" ON public.comentarios
    FOR SELECT USING (true);

DROP POLICY IF EXISTS "comentarios_insert_proprio" ON public.comentarios;
CREATE POLICY "comentarios_insert_proprio" ON public.comentarios
    FOR INSERT TO authenticated
    WITH CHECK (lower(btrim(user_email)) = public.vh_email_logado());

DROP POLICY IF EXISTS "comentarios_delete_autor_ou_organizador" ON public.comentarios;
CREATE POLICY "comentarios_delete_autor_ou_organizador" ON public.comentarios
    FOR DELETE TO authenticated
    USING (
        lower(btrim(user_email)) = public.vh_email_logado()
        OR torneio_id IN (
            SELECT t.id FROM public.torneios t
            WHERE lower(trim(t."criadorEmail")) = public.vh_email_logado()
        )
    );

-- ------------------------------------------------------------------------------
-- 8. NOTIFICAÇÃO AGRUPADA DE COMENTÁRIOS PARA O ORGANIZADOR
--    Estilo Instagram: enquanto a notificação não for lida, novos comentários
--    atualizam a MESMA notificação em vez de criar outra:
--      "fered comentou no torneio "Copa X"."
--      "fered e gabriel comentaram no torneio "Copa X"."
--      "fered e mais 3 pessoas comentaram no torneio "Copa X"."
--    Depois que o organizador lê (ou apaga), o próximo comentário abre um novo
--    grupo. Comentários do próprio organizador não geram notificação.
-- ------------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.notificacoes ADD COLUMN IF NOT EXISTS chave_grupo TEXT;
ALTER TABLE IF EXISTS public.notificacoes ADD COLUMN IF NOT EXISTS agrupado_desde TIMESTAMP WITH TIME ZONE;
CREATE INDEX IF NOT EXISTS idx_notificacoes_grupo ON public.notificacoes(user_email, chave_grupo) WHERE lida = false;

CREATE OR REPLACE FUNCTION public.vh_notificar_comentario()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_org      TEXT;
    v_nome_t   TEXT;
    v_chave    TEXT := 'comentarios:' || NEW.torneio_id;
    v_notif    public.notificacoes%ROWTYPE;
    v_desde    TIMESTAMP WITH TIME ZONE;
    v_emails   TEXT[];
    v_qtd      INT;
    v_nome1    TEXT;
    v_nome2    TEXT;
    v_msg      TEXT;
    v_titulo   TEXT;
BEGIN
    SELECT lower(btrim(coalesce("criadorEmail", ''))), coalesce(nome, 'seu torneio')
      INTO v_org, v_nome_t
      FROM public.torneios WHERE id = NEW.torneio_id;

    IF v_org IS NULL OR v_org = '' OR v_org = NEW.user_email THEN
        RETURN NEW;
    END IF;

    SELECT * INTO v_notif
      FROM public.notificacoes
     WHERE lower(btrim(user_email)) = v_org AND chave_grupo = v_chave AND lida = false
     ORDER BY created_at DESC
     LIMIT 1
     FOR UPDATE;

    v_desde := CASE WHEN FOUND THEN coalesce(v_notif.agrupado_desde, v_notif.created_at) ELSE NEW.created_at END;

    -- Pessoas diferentes que comentaram desde o início do grupo (a mais recente primeiro)
    SELECT array_agg(x.email ORDER BY x.ultimo DESC), count(*)
      INTO v_emails, v_qtd
      FROM (
        SELECT c.user_email AS email, max(c.created_at) AS ultimo
          FROM public.comentarios c
         WHERE c.torneio_id = NEW.torneio_id
           AND c.created_at >= v_desde
           AND c.user_email <> v_org
         GROUP BY c.user_email
      ) x;

    IF coalesce(v_qtd, 0) = 0 THEN
        RETURN NEW;
    END IF;

    SELECT coalesce(nullif(btrim(u.nome), ''), split_part(v_emails[1], '@', 1)) INTO v_nome1
      FROM (SELECT 1) s LEFT JOIN public.usuarios u ON lower(btrim(u.email)) = v_emails[1];
    IF v_qtd >= 2 THEN
        SELECT coalesce(nullif(btrim(u.nome), ''), split_part(v_emails[2], '@', 1)) INTO v_nome2
          FROM (SELECT 1) s LEFT JOIN public.usuarios u ON lower(btrim(u.email)) = v_emails[2];
    END IF;

    v_msg := CASE
        WHEN v_qtd = 1 THEN v_nome1 || ' comentou no torneio "' || v_nome_t || '".'
        WHEN v_qtd = 2 THEN v_nome1 || ' e ' || v_nome2 || ' comentaram no torneio "' || v_nome_t || '".'
        ELSE v_nome1 || ' e mais ' || (v_qtd - 1) || ' pessoas comentaram no torneio "' || v_nome_t || '".'
    END;
    v_titulo := CASE WHEN v_qtd = 1 THEN 'Novo comentário' ELSE 'Novos comentários' END;

    IF v_notif.id IS NOT NULL THEN
        -- Atualiza o grupo e sobe a notificação para o topo da lista
        UPDATE public.notificacoes
           SET titulo = v_titulo, mensagem = v_msg, created_at = NEW.created_at
         WHERE id = v_notif.id;
    ELSE
        INSERT INTO public.notificacoes
            (user_email, titulo, mensagem, tipo, link, lida, chave_grupo, agrupado_desde)
        VALUES
            (v_org, v_titulo, v_msg, 'comentario',
             '/torneio/custom.html?id=' || NEW.torneio_id || '#comentarios',
             false, v_chave, NEW.created_at);
    END IF;

    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    -- Um erro na notificação nunca impede o comentário de ser publicado
    RAISE WARNING 'vh_notificar_comentario: %', SQLERRM;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vh_notificar_comentario ON public.comentarios;
CREATE TRIGGER vh_notificar_comentario
    AFTER INSERT ON public.comentarios
    FOR EACH ROW EXECUTE FUNCTION public.vh_notificar_comentario();

-- ------------------------------------------------------------------------------
-- 9. TEMPO REAL (Supabase Realtime)
--    Liga o envio de mudanças em tempo real para as tabelas que o site escuta:
--    placar/partidas, status do torneio, inscrições, comentários e notificações.
--    As regras de leitura (RLS) continuam valendo: cada pessoa só recebe as
--    mudanças que ela poderia ler (ex.: notificações, só as próprias).
-- ------------------------------------------------------------------------------
DO $$
DECLARE
    v_tabela TEXT;
    v_todas  BOOLEAN;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        CREATE PUBLICATION supabase_realtime;
    END IF;

    -- Tabela publicada sem chave primária não aceita UPDATE/DELETE ("does not have a
    -- replica identity"). Nesses casos o Postgres passa a identificar a linha pelo
    -- conteúdo inteiro (REPLICA IDENTITY FULL). Tabelas com chave primária ficam como estão.
    FOREACH v_tabela IN ARRAY ARRAY['partidas', 'torneios', 'inscricoes', 'comentarios', 'notificacoes'] LOOP
        IF EXISTS (
            SELECT 1
              FROM pg_class c
              JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public'
               AND c.relname = v_tabela
               AND c.relreplident IN ('d', 'n')
               AND NOT EXISTS (
                   SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary
               )
        ) THEN
            EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', v_tabela);
        END IF;
    END LOOP;

    SELECT puballtables INTO v_todas FROM pg_publication WHERE pubname = 'supabase_realtime';
    IF v_todas THEN
        RETURN; -- a publicação já inclui todas as tabelas
    END IF;

    FOREACH v_tabela IN ARRAY ARRAY['partidas', 'torneios', 'inscricoes', 'comentarios', 'notificacoes'] LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = v_tabela
        ) THEN
            EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tabela);
        END IF;
    END LOOP;
END;
$$;

-- ------------------------------------------------------------------------------
-- 10. INSCRIÇÕES SEM REPETIÇÃO
--     O convite do organizador gravava o código do usuário (UUID) como
--     id_participante, enquanto a inscrição feita pela própria pessoa grava o
--     e-mail. Assim a mesma pessoa podia ficar com duas inscrições no torneio.
--     1) padroniza inscrições individuais para usar o e-mail;
--     2) apaga as repetidas, mantendo a melhor de cada pessoa/equipe
--        (Aceito > Pendente > Rejeitado; em empate, a mais antiga);
--     3) cria travas: uma inscrição por jogador e uma por equipe em cada torneio.
-- ------------------------------------------------------------------------------
-- Garante as colunas usadas abaixo e pelo site (bancos antigos podem não ter "id")
ALTER TABLE public.inscricoes ADD COLUMN IF NOT EXISTS id UUID DEFAULT gen_random_uuid();
UPDATE public.inscricoes SET id = gen_random_uuid() WHERE id IS NULL;
ALTER TABLE public.inscricoes ALTER COLUMN id SET NOT NULL;
ALTER TABLE public.inscricoes ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now());

UPDATE public.inscricoes
   SET id_participante = lower(btrim(user_email))
 WHERE coalesce(lower(tipo), 'individual') <> 'equipe'
   AND id_participante ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   AND coalesce(btrim(user_email), '') <> '';

-- Usa o identificador interno da linha (ctid), que existe em qualquer tabela
WITH ordenadas AS (
    SELECT ctid AS linha,
           row_number() OVER (
               PARTITION BY torneio_id,
                            CASE WHEN coalesce(lower(tipo), 'individual') = 'equipe'
                                 THEN 'equipe:' || coalesce(id_participante, '')
                                 ELSE 'jogador:' || lower(btrim(user_email)) END
               ORDER BY CASE status WHEN 'Aceito' THEN 0 WHEN 'Rejeitado' THEN 2 ELSE 1 END,
                        created_at NULLS LAST,
                        id
           ) AS posicao
      FROM public.inscricoes
)
DELETE FROM public.inscricoes i
 USING ordenadas o
 WHERE i.ctid = o.linha
   AND o.posicao > 1;

-- Chave primária em "id" (se a tabela ainda não tiver nenhuma)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_index i
         WHERE i.indrelid = 'public.inscricoes'::regclass AND i.indisprimary
    ) THEN
        ALTER TABLE public.inscricoes ADD CONSTRAINT inscricoes_pkey PRIMARY KEY (id);
    END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS inscricoes_unica_por_jogador
    ON public.inscricoes (torneio_id, lower(btrim(user_email)))
 WHERE coalesce(lower(tipo), 'individual') <> 'equipe';

CREATE UNIQUE INDEX IF NOT EXISTS inscricoes_unica_por_equipe
    ON public.inscricoes (torneio_id, id_participante)
 WHERE coalesce(lower(tipo), 'individual') = 'equipe';

-- ------------------------------------------------------------------------------
-- 11. LIMITE DE JOGADORES POR EQUIPE
--     Uma equipe não pode se inscrever com mais jogadores do que o torneio
--     permite ("maxIntegrantes"). Conta a escalação enviada (lineup); se ela vier
--     vazia, conta o líder + membros aceitos da equipe.
--     Vale só ao criar a inscrição ou ao mudar a escalação: inscrições antigas
--     continuam podendo ser aprovadas/rejeitadas normalmente.
-- ------------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.inscricoes ADD COLUMN IF NOT EXISTS lineup JSONB DEFAULT '[]'::jsonb;

CREATE OR REPLACE FUNCTION public.vh_validar_escalacao()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_torneio JSONB;
    v_limite  INT;
    v_total   INT;
    v_lider   TEXT;
BEGIN
    IF coalesce(lower(NEW.tipo), 'individual') <> 'equipe' THEN
        RETURN NEW;
    END IF;

    -- Lido como JSON para funcionar com "maxIntegrantes" ou "max_integrantes"
    SELECT to_jsonb(t) INTO v_torneio FROM public.torneios t WHERE t.id = NEW.torneio_id;
    v_limite := coalesce(
        public.vh_num(v_torneio ->> 'maxIntegrantes'),
        public.vh_num(v_torneio ->> 'max_integrantes')
    );
    IF v_limite IS NULL OR v_limite <= 0 THEN
        RETURN NEW; -- torneio sem limite definido
    END IF;

    IF jsonb_typeof(NEW.lineup) = 'array' AND jsonb_array_length(NEW.lineup) > 0 THEN
        v_total := jsonb_array_length(NEW.lineup);
    ELSE
        SELECT lower(btrim(coalesce("leaderEmail", ''))) INTO v_lider
          FROM public.equipes WHERE id = NEW.id_participante;
        SELECT count(DISTINCT e) INTO v_total FROM (
            SELECT v_lider AS e WHERE coalesce(v_lider, '') <> ''
            UNION
            SELECT lower(btrim(m.user_email)) FROM public.membros_equipe m
             WHERE m.equipe_id = NEW.id_participante AND m.status = 'Aceito'
        ) membros;
    END IF;

    IF v_total > v_limite THEN
        RAISE EXCEPTION 'A escalação tem % jogadores, mas este torneio aceita no máximo % por equipe.', v_total, v_limite;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vh_validar_escalacao ON public.inscricoes;
CREATE TRIGGER vh_validar_escalacao
    BEFORE INSERT OR UPDATE OF lineup ON public.inscricoes
    FOR EACH ROW EXECUTE FUNCTION public.vh_validar_escalacao();

-- ------------------------------------------------------------------------------
-- 12. NOME DE EQUIPE
--     Pelo menos 3 caracteres e nenhuma outra equipe com o mesmo nome (sem
--     diferenciar maiúsculas). Vale ao criar a equipe ou ao trocar o nome:
--     equipes antigas que já fogem da regra continuam podendo ser editadas
--     enquanto o nome não mudar.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.vh_validar_nome_equipe()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    NEW.nome := regexp_replace(btrim(coalesce(NEW.nome, '')), '\s+', ' ', 'g');

    IF TG_OP = 'UPDATE' AND lower(NEW.nome) = lower(btrim(coalesce(OLD.nome, ''))) THEN
        RETURN NEW; -- nome não mudou
    END IF;

    IF char_length(NEW.nome) < 3 THEN
        RAISE EXCEPTION 'O nome da equipe precisa ter pelo menos 3 caracteres.';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.equipes e
         WHERE lower(btrim(e.nome)) = lower(NEW.nome)
           AND e.id IS DISTINCT FROM NEW.id
    ) THEN
        RAISE EXCEPTION 'Já existe uma equipe chamada "%". Escolha outro nome.', NEW.nome;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vh_validar_nome_equipe ON public.equipes;
CREATE TRIGGER vh_validar_nome_equipe
    BEFORE INSERT OR UPDATE OF nome ON public.equipes
    FOR EACH ROW EXECUTE FUNCTION public.vh_validar_nome_equipe();

-- ------------------------------------------------------------------------------
-- 13. COLUNAS DE TORNEIO QUE FALTAVAM
--     Alguns bancos não têm estas colunas, e o site não conseguia guardar o
--     limite de jogadores por equipe, o número de vagas e o formato.
--     Sem valor padrão: torneios antigos continuam sem limite (como estavam na
--     prática) e só os novos guardam o que o organizador escolher.
-- ------------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.torneios ADD COLUMN IF NOT EXISTS "maxIntegrantes" INTEGER;
ALTER TABLE IF EXISTS public.torneios ADD COLUMN IF NOT EXISTS "maxParticipantes" INTEGER;
ALTER TABLE IF EXISTS public.torneios ADD COLUMN IF NOT EXISTS "tipoInscricao" TEXT;
ALTER TABLE IF EXISTS public.torneios ADD COLUMN IF NOT EXISTS formato TEXT;

-- ------------------------------------------------------------------------------
-- 14. PLANOS DE ASSINATURA (valores simulados)
--     Colunas plano e plano_desde em public.usuarios (criadas no
--     supabase_schema.sql; repetidas aqui para este script funcionar sozinho).
--     - Pelo site (anon/authenticated) o plano nunca é alterado direto na tabela:
--       o gatilho abaixo mantém o valor antigo (no cadastro, 'gratis' e NULL).
--     - A troca de plano passa pela função vh_assinar_plano, que só altera a
--       linha do usuário logado.
--     - O plano Grátis tem no máximo 2 torneios com status diferente de
--       "Encerrado". Vale só ao criar um torneio: os que já existem não mudam.
-- ------------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.usuarios ADD COLUMN IF NOT EXISTS plano TEXT NOT NULL DEFAULT 'gratis' CHECK (plano IN ('gratis','pro','pro_plus'));
ALTER TABLE IF EXISTS public.usuarios ADD COLUMN IF NOT EXISTS plano_desde TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION public.vh_proteger_plano()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF current_user IN ('anon', 'authenticated') THEN
        IF TG_OP = 'INSERT' THEN
            NEW.plano := 'gratis';
            NEW.plano_desde := NULL;
        ELSE
            NEW.plano := OLD.plano;
            NEW.plano_desde := OLD.plano_desde;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vh_proteger_plano ON public.usuarios;
CREATE TRIGGER vh_proteger_plano
    BEFORE INSERT OR UPDATE ON public.usuarios
    FOR EACH ROW EXECUTE FUNCTION public.vh_proteger_plano();

-- Troca o plano do usuário logado ('gratis', 'pro' ou 'pro_plus').
-- Roda como dono da função, por isso o gatilho acima deixa a troca passar.
CREATE OR REPLACE FUNCTION public.vh_assinar_plano(p_plano TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_plano  TEXT := lower(btrim(coalesce(p_plano, '')));
    v_uid    UUID := auth.uid();
    v_email  TEXT := public.vh_email_logado();
    v_linhas INT;
BEGIN
    IF v_uid IS NULL AND v_email = '' THEN
        RAISE EXCEPTION 'Faça login para escolher um plano.';
    END IF;

    IF v_plano NOT IN ('gratis', 'pro', 'pro_plus') THEN
        RAISE EXCEPTION 'Plano inválido: escolha gratis, pro ou pro_plus.';
    END IF;

    UPDATE public.usuarios
       SET plano_desde = CASE
                             WHEN v_plano = 'gratis' THEN NULL
                             WHEN plano = v_plano THEN coalesce(plano_desde, now())
                             ELSE now()
                         END,
           plano = v_plano
     WHERE id = v_uid OR lower(trim(email)) = v_email;

    GET DIAGNOSTICS v_linhas = ROW_COUNT;
    IF v_linhas = 0 THEN
        RAISE EXCEPTION 'Perfil não encontrado. Entre de novo na sua conta e tente outra vez.';
    END IF;

    RETURN jsonb_build_object('ok', true, 'plano', v_plano);
END;
$$;

REVOKE ALL ON FUNCTION public.vh_assinar_plano(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vh_assinar_plano(TEXT) TO authenticated;

-- Limite do plano Grátis: até 2 torneios ativos (status diferente de "Encerrado").
-- O criador é encontrado pelo e-mail; sem perfil, conta como Grátis.
-- Sem SECURITY DEFINER de propósito: current_user precisa ser quem está criando
-- (anon/authenticated); usuarios e torneios já têm leitura pública.
CREATE OR REPLACE FUNCTION public.vh_limitar_torneios_gratis()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_email  TEXT := lower(trim(coalesce(NEW."criadorEmail", '')));
    v_plano  TEXT;
    v_ativos INT;
BEGIN
    IF current_user NOT IN ('anon', 'authenticated') OR v_email = '' THEN
        RETURN NEW;
    END IF;
    IF lower(btrim(coalesce(NEW.status, ''))) = 'encerrado' THEN
        RETURN NEW; -- um torneio já encerrado não ocupa vaga
    END IF;

    SELECT u.plano INTO v_plano
      FROM public.usuarios u
     WHERE lower(trim(u.email)) = v_email
     LIMIT 1;

    IF coalesce(v_plano, 'gratis') <> 'gratis' THEN
        RETURN NEW;
    END IF;

    SELECT count(*) INTO v_ativos
      FROM public.torneios t
     WHERE lower(trim(t."criadorEmail")) = v_email
       AND lower(btrim(coalesce(t.status, ''))) <> 'encerrado';

    IF v_ativos >= 2 THEN
        RAISE EXCEPTION 'No plano Grátis você pode ter até 2 torneios ativos. Encerre um torneio ou assine o Pro para criar mais.'
            USING HINT = 'vh_limite_plano_gratis';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vh_limitar_torneios_gratis ON public.torneios;
CREATE TRIGGER vh_limitar_torneios_gratis
    BEFORE INSERT ON public.torneios
    FOR EACH ROW EXECUTE FUNCTION public.vh_limitar_torneios_gratis();

-- ------------------------------------------------------------------------------
-- 15. EXTRAS DOS PLANOS E LIMITE DO NOME
--     - cor_nome: só uma das 6 cores da paleta (todas com contraste de pelo
--       menos 4,5:1 sobre #141419) e só para 'pro' ou 'pro_plus'. Em qualquer
--       outro plano a cor é gravada como NULL (inclusive quando o plano cai).
--     - banner_animado: URL do GIF no Storage. Só pode ser gravado (criado ou
--       trocado) por quem é 'pro_plus'; remover (NULL) é sempre permitido.
--       Se o plano cair, o valor fica guardado e o site mostra o banner estático.
--     - nome: no máximo 20 caracteres, conferido só ao criar o perfil ou ao
--       trocar o nome. Nomes antigos maiores continuam como estão.
--     Os gatilhos rodam depois de vh_proteger_plano (ordem alfabética), então
--     enxergam o plano verdadeiro do usuário.
-- ------------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.usuarios ADD COLUMN IF NOT EXISTS cor_nome TEXT;
ALTER TABLE IF EXISTS public.usuarios ADD COLUMN IF NOT EXISTS banner_animado TEXT;

CREATE OR REPLACE FUNCTION public.vh_validar_extras_plano()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_plano TEXT := coalesce(NEW.plano, 'gratis');
BEGIN
    -- Cor do nome
    NEW.cor_nome := nullif(upper(btrim(coalesce(NEW.cor_nome, ''))), '');
    IF v_plano NOT IN ('pro', 'pro_plus') THEN
        NEW.cor_nome := NULL;
    ELSIF NEW.cor_nome IS NOT NULL
      AND NEW.cor_nome NOT IN ('#FF5C5C', '#FF9F43', '#FFD43B', '#51CF66', '#3BC9DB', '#B197FC') THEN
        RAISE EXCEPTION 'Cor do nome inválida. Escolha uma das 6 cores da paleta.'
            USING HINT = 'vh_cor_nome_invalida';
    END IF;

    -- Banner animado
    NEW.banner_animado := nullif(btrim(coalesce(NEW.banner_animado, '')), '');
    IF NEW.banner_animado IS NOT NULL
       AND (TG_OP = 'INSERT' OR NEW.banner_animado IS DISTINCT FROM OLD.banner_animado) THEN
        IF v_plano <> 'pro_plus' THEN
            RAISE EXCEPTION 'O banner animado é exclusivo do plano Pro+.'
                USING HINT = 'vh_banner_animado_pro_plus';
        END IF;
        IF NEW.banner_animado !~* '^https://[^/]+/storage/v1/object/public/' THEN
            RAISE EXCEPTION 'O banner animado precisa ser um arquivo enviado ao Storage.'
                USING HINT = 'vh_banner_animado_storage';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vh_validar_extras_plano ON public.usuarios;
CREATE TRIGGER vh_validar_extras_plano
    BEFORE INSERT OR UPDATE ON public.usuarios
    FOR EACH ROW EXECUTE FUNCTION public.vh_validar_extras_plano();

CREATE OR REPLACE FUNCTION public.vh_validar_nome_usuario()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.nome IS NOT DISTINCT FROM OLD.nome THEN
        RETURN NEW; -- nome não mudou (nomes antigos ficam como estão)
    END IF;
    -- Upsert (INSERT ... ON CONFLICT) de um perfil que já existe com o mesmo
    -- nome: o gatilho de INSERT roda antes do conflito, então confere aqui.
    IF TG_OP = 'INSERT' AND EXISTS (
        SELECT 1 FROM public.usuarios u
         WHERE (u.id = NEW.id OR lower(trim(u.email)) = lower(trim(NEW.email)))
           AND u.nome = NEW.nome
    ) THEN
        RETURN NEW;
    END IF;
    IF char_length(btrim(coalesce(NEW.nome, ''))) > 20 THEN
        RAISE EXCEPTION 'O nome pode ter no máximo 20 caracteres.'
            USING HINT = 'vh_nome_muito_longo';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vh_validar_nome_usuario ON public.usuarios;
CREATE TRIGGER vh_validar_nome_usuario
    BEFORE INSERT OR UPDATE OF nome ON public.usuarios
    FOR EACH ROW EXECUTE FUNCTION public.vh_validar_nome_usuario();

-- ------------------------------------------------------------------------------
-- 16. IMAGENS SÓ NO STORAGE (NUNCA EM BASE64 NO BANCO)
--     Recusa "data:..." em usuarios.avatar/banner, equipes.logo/"leaderAvatar"
--     e torneios.banner. Só recusa quando o valor novo é "data:" E é diferente
--     do valor antigo: imagens antigas ainda em Base64 não bloqueiam o
--     salvamento dos outros campos. Num INSERT que vira upsert (ON CONFLICT),
--     o "valor antigo" é o da linha que já existe (mesmo id, ou mesmo e-mail
--     em usuarios).
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.vh_recusar_imagem_base64()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_novo   jsonb := to_jsonb(NEW);
    v_antigo jsonb := '{}'::jsonb;
    v_coluna TEXT;
    v_valor  TEXT;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        v_antigo := to_jsonb(OLD);
    ELSE
        -- INSERT: só precisa da linha existente se alguma coluna vier em Base64
        IF EXISTS (
            SELECT 1 FROM unnest(TG_ARGV) AS c(nome)
            WHERE lower(btrim(coalesce(v_novo ->> c.nome, ''))) LIKE 'data:%'
        ) THEN
            EXECUTE format('SELECT to_jsonb(t) FROM %I.%I t WHERE t.id::text = $1 LIMIT 1',
                           TG_TABLE_SCHEMA, TG_TABLE_NAME)
               INTO v_antigo USING (v_novo ->> 'id');
            IF v_antigo IS NULL AND TG_TABLE_NAME = 'usuarios' THEN
                EXECUTE format('SELECT to_jsonb(t) FROM %I.%I t WHERE lower(btrim(t.email)) = lower(btrim($1)) LIMIT 1',
                               TG_TABLE_SCHEMA, TG_TABLE_NAME)
                   INTO v_antigo USING (v_novo ->> 'email');
            END IF;
            v_antigo := coalesce(v_antigo, '{}'::jsonb);
        END IF;
    END IF;

    FOREACH v_coluna IN ARRAY TG_ARGV LOOP
        v_valor := v_novo ->> v_coluna;
        IF lower(btrim(coalesce(v_valor, ''))) LIKE 'data:%'
           AND v_valor IS DISTINCT FROM (v_antigo ->> v_coluna) THEN
            RAISE EXCEPTION 'Imagens precisam ser enviadas ao Storage, não em Base64 (coluna %).', v_coluna
                USING HINT = 'vh_imagem_base64', ERRCODE = 'check_violation';
        END IF;
    END LOOP;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vh_recusar_imagem_base64 ON public.usuarios;
CREATE TRIGGER vh_recusar_imagem_base64
    BEFORE INSERT OR UPDATE ON public.usuarios
    FOR EACH ROW EXECUTE FUNCTION public.vh_recusar_imagem_base64('avatar', 'banner');

DROP TRIGGER IF EXISTS vh_recusar_imagem_base64 ON public.equipes;
CREATE TRIGGER vh_recusar_imagem_base64
    BEFORE INSERT OR UPDATE ON public.equipes
    FOR EACH ROW EXECUTE FUNCTION public.vh_recusar_imagem_base64('logo', 'leaderAvatar');

DROP TRIGGER IF EXISTS vh_recusar_imagem_base64 ON public.torneios;
CREATE TRIGGER vh_recusar_imagem_base64
    BEFORE INSERT OR UPDATE ON public.torneios
    FOR EACH ROW EXECUTE FUNCTION public.vh_recusar_imagem_base64('banner');

-- ------------------------------------------------------------------------------
-- 17. ENQUADRAMENTO DO BANNER DO PERFIL
--     banner_posicao: posição vertical do banner (object-position: center N%),
--     de 0 (topo) a 100 (base). Vale para todos os planos e para o banner
--     estático e o animado. A view usuarios_publicos (supabase_schema.sql)
--     também expõe a coluna.
-- ------------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.usuarios ADD COLUMN IF NOT EXISTS banner_posicao SMALLINT DEFAULT 50
    CONSTRAINT usuarios_banner_posicao_check CHECK (banner_posicao BETWEEN 0 AND 100);

-- ------------------------------------------------------------------------------
-- 18. TORNEIOS EM DESTAQUE (HOME)
--     Mesma view de supabase_schema.sql (seção 5.1). Junta o organizador pelo
--     e-mail sem diferenciar maiúsculas nem espaços. O índice deixa essa
--     junção rápida.
-- ------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_usuarios_email_normalizado ON public.usuarios (lower(trim(email)));

CREATE OR REPLACE VIEW public.vw_torneios_destaque
WITH (security_invoker = on) AS
SELECT
    t.id,
    t.nome,
    t.jogo,
    t.status,
    t."statusClass",
    t.data,
    t.banner,
    t."criadorEmail",
    t.categoria,
    t.plataforma,
    t.created_at,
    org.nome AS organizador_nome,
    COALESCE(org.plano, 'gratis') AS plano,
    CASE WHEN org.plano IN ('pro', 'pro_plus') THEN org.cor_nome END AS cor_nome,
    CASE org.plano WHEN 'pro_plus' THEN 0 WHEN 'pro' THEN 1 ELSE 2 END AS ordem_plano
FROM public.torneios t
LEFT JOIN LATERAL (
    SELECT u.nome, u.plano, u.cor_nome
    FROM public.usuarios u
    WHERE lower(trim(u.email)) = lower(trim(t."criadorEmail"))
    ORDER BY u.created_at
    LIMIT 1
) org ON true;

GRANT SELECT ON public.vw_torneios_destaque TO anon, authenticated;

-- ------------------------------------------------------------------------------
-- 19. ANÚNCIOS (simulado)
--     aceita_anuncios: padrão do perfil (usuarios) e escolha de cada torneio.
--     campanhas_anuncio: qualquer pessoa lê só as campanhas ativas e dentro do
--     período; o anunciante cria, edita, pausa e exclui só as próprias. O link
--     e o banner precisam começar com https:// (nada de Base64).
--     vh_sortear_campanha: devolve UMA campanha vigente compatível com o jogo
--     (sorteada no banco), só com as colunas que a página do torneio usa.
-- ------------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.usuarios ADD COLUMN IF NOT EXISTS aceita_anuncios BOOLEAN DEFAULT false;
ALTER TABLE IF EXISTS public.torneios ADD COLUMN IF NOT EXISTS aceita_anuncios BOOLEAN DEFAULT false;

CREATE TABLE IF NOT EXISTS public.campanhas_anuncio (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    anunciante_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
    titulo TEXT NOT NULL
        CONSTRAINT campanhas_anuncio_titulo_check CHECK (char_length(btrim(titulo)) BETWEEN 3 AND 60),
    banner_url TEXT NOT NULL
        CONSTRAINT campanhas_anuncio_banner_check CHECK (banner_url ~ '^https://[^[:space:]]+$' AND char_length(banner_url) <= 500),
    link TEXT NOT NULL
        CONSTRAINT campanhas_anuncio_link_check CHECK (link ~ '^https://[^[:space:]/]+[^[:space:]]*$' AND char_length(link) <= 500),
    jogos JSONB NOT NULL DEFAULT '[]'::jsonb
        CONSTRAINT campanhas_anuncio_jogos_check CHECK (jsonb_typeof(jogos) = 'array' AND jsonb_array_length(jogos) <= 20),
    inicio TIMESTAMPTZ NOT NULL DEFAULT now(),
    fim TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL DEFAULT 'ativa'
        CONSTRAINT campanhas_anuncio_status_check CHECK (status IN ('ativa', 'pausada')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT campanhas_anuncio_periodo_check CHECK (fim > inicio)
);

CREATE INDEX IF NOT EXISTS idx_campanhas_anuncio_vigentes ON public.campanhas_anuncio (status, fim, inicio);
CREATE INDEX IF NOT EXISTS idx_campanhas_anuncio_anunciante ON public.campanhas_anuncio (anunciante_id, created_at DESC);

-- Jogos sempre em minúsculas, sem espaços nas pontas e sem repetir
CREATE OR REPLACE FUNCTION public.vh_normalizar_campanha_anuncio()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.titulo := btrim(NEW.titulo);
    NEW.link := btrim(NEW.link);
    IF NEW.jogos IS NULL OR jsonb_typeof(NEW.jogos) <> 'array' THEN
        NEW.jogos := '[]'::jsonb;
    ELSE
        SELECT coalesce(jsonb_agg(DISTINCT j), '[]'::jsonb) INTO NEW.jogos
        FROM (
            SELECT lower(btrim(x)) AS j
            FROM jsonb_array_elements_text(NEW.jogos) AS x
            WHERE btrim(x) <> ''
        ) s;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vh_normalizar_campanha_anuncio ON public.campanhas_anuncio;
CREATE TRIGGER vh_normalizar_campanha_anuncio
    BEFORE INSERT OR UPDATE ON public.campanhas_anuncio
    FOR EACH ROW EXECUTE FUNCTION public.vh_normalizar_campanha_anuncio();

ALTER TABLE public.campanhas_anuncio ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "campanhas_select_vigentes" ON public.campanhas_anuncio;
CREATE POLICY "campanhas_select_vigentes" ON public.campanhas_anuncio
    FOR SELECT USING (status = 'ativa' AND inicio <= now() AND fim >= now());

DROP POLICY IF EXISTS "campanhas_select_proprias" ON public.campanhas_anuncio;
CREATE POLICY "campanhas_select_proprias" ON public.campanhas_anuncio
    FOR SELECT TO authenticated USING (anunciante_id = auth.uid());

DROP POLICY IF EXISTS "campanhas_insert_proprias" ON public.campanhas_anuncio;
CREATE POLICY "campanhas_insert_proprias" ON public.campanhas_anuncio
    FOR INSERT TO authenticated WITH CHECK (anunciante_id = auth.uid());

DROP POLICY IF EXISTS "campanhas_update_proprias" ON public.campanhas_anuncio;
CREATE POLICY "campanhas_update_proprias" ON public.campanhas_anuncio
    FOR UPDATE TO authenticated
    USING (anunciante_id = auth.uid())
    WITH CHECK (anunciante_id = auth.uid());

DROP POLICY IF EXISTS "campanhas_delete_proprias" ON public.campanhas_anuncio;
CREATE POLICY "campanhas_delete_proprias" ON public.campanhas_anuncio
    FOR DELETE TO authenticated USING (anunciante_id = auth.uid());

GRANT SELECT ON public.campanhas_anuncio TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.campanhas_anuncio TO authenticated;

-- Sorteia uma campanha vigente para o jogo do torneio. Lista de jogos vazia =
-- vale para todos; senão, o jogo do torneio precisa conter um dos jogos da
-- campanha (ex.: "fifa" combina com "FIFA 25"). Roda com as regras (RLS) de
-- quem consulta.
CREATE OR REPLACE FUNCTION public.vh_sortear_campanha(p_jogo TEXT DEFAULT '')
RETURNS TABLE (id UUID, titulo TEXT, banner_url TEXT, link TEXT)
LANGUAGE sql
VOLATILE
SECURITY INVOKER
SET search_path = public
AS $$
    SELECT c.id, c.titulo, c.banner_url, c.link
    FROM public.campanhas_anuncio c
    WHERE c.status = 'ativa'
      AND c.inicio <= now()
      AND c.fim >= now()
      AND (
          c.jogos = '[]'::jsonb
          OR EXISTS (
              SELECT 1
              FROM jsonb_array_elements_text(c.jogos) AS j(nome)
              WHERE strpos(lower(btrim(coalesce(p_jogo, ''))), j.nome) > 0
          )
      )
    ORDER BY random()
    LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.vh_sortear_campanha(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vh_sortear_campanha(TEXT) TO anon, authenticated;

-- ------------------------------------------------------------------------------
-- 20. TRAILER DO TORNEIO (Pro e Pro+)
--     trailer_url: link do YouTube (youtube.com/watch?v=..., youtu.be/... ou
--     youtube.com/shorts/...), sempre com https://. O formato é conferido pela
--     restrição torneios_trailer_url_check.
--     Só organizadores 'pro' ou 'pro_plus' gravam (criam ou trocam) o link;
--     remover (NULL) é sempre permitido. Se o plano cair, o link fica guardado
--     e o site deixa de mostrar o trailer.
-- ------------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.torneios ADD COLUMN IF NOT EXISTS trailer_url TEXT;

ALTER TABLE public.torneios DROP CONSTRAINT IF EXISTS torneios_trailer_url_check;
ALTER TABLE public.torneios ADD CONSTRAINT torneios_trailer_url_check CHECK (
    trailer_url IS NULL OR (
        char_length(trailer_url) <= 300 AND (
            trailer_url ~ '^https://(www\.|m\.)?youtube\.com/watch\?([^#[:space:]]*&)?v=[A-Za-z0-9_-]{11}([&#][^[:space:]]*)?$'
            OR trailer_url ~ '^https://youtu\.be/[A-Za-z0-9_-]{11}([?#][^[:space:]]*)?$'
            OR trailer_url ~ '^https://(www\.|m\.)?youtube\.com/shorts/[A-Za-z0-9_-]{11}([?#][^[:space:]]*)?$'
        )
    )
);

-- Sem SECURITY DEFINER de propósito (como vh_limitar_torneios_gratis):
-- current_user precisa ser quem está gravando; usuarios tem leitura pública.
CREATE OR REPLACE FUNCTION public.vh_validar_trailer_torneio()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_plano TEXT;
BEGIN
    NEW.trailer_url := nullif(btrim(coalesce(NEW.trailer_url, '')), '');
    IF NEW.trailer_url IS NULL THEN
        RETURN NEW; -- sem trailer ou removendo: sempre permitido
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.trailer_url IS NOT DISTINCT FROM OLD.trailer_url THEN
        RETURN NEW; -- não mudou: o link antigo fica guardado mesmo se o plano cair
    END IF;
    IF current_user NOT IN ('anon', 'authenticated') THEN
        RETURN NEW; -- painel do Supabase / service role
    END IF;

    SELECT u.plano INTO v_plano
      FROM public.usuarios u
     WHERE lower(trim(u.email)) = lower(trim(coalesce(NEW."criadorEmail", '')))
     LIMIT 1;

    IF coalesce(v_plano, 'gratis') NOT IN ('pro', 'pro_plus') THEN
        RAISE EXCEPTION 'O trailer do torneio é exclusivo dos planos Pro e Pro+.'
            USING HINT = 'vh_trailer_pro';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vh_validar_trailer_torneio ON public.torneios;
CREATE TRIGGER vh_validar_trailer_torneio
    BEFORE INSERT OR UPDATE ON public.torneios
    FOR EACH ROW EXECUTE FUNCTION public.vh_validar_trailer_torneio();

-- Avisa a API do Supabase para enxergar as colunas novas na hora
NOTIFY pgrst, 'reload schema';
