-- Segurança antes da venda no thelinkpays (24/12/2026).
--
-- Para bancos NOVOS, src/server/schema.sql já cria tudo. Para o D1 que já
-- existe: wrangler d1 migrations apply db-domicilio --remote
--
-- O que muda:
--  - Pix por empresa (antes vinha de FACIN_PIX_* do Worker, igual para todas
--    as empresas). O tenant piloto `default` continua com o Pix do Worker até
--    cadastrar o próprio; as outras empresas cadastram o delas em Ajustes.
--  - Troca de endereço registrada (só uma vez, antes do plano pago).
--  - Tabela de tentativas para o limite de login, cadastro e rotas públicas.
--  - Empresa antiga sem linha em `tenants` (criada pelo setup de PIN antigo,
--    antes do cadastro por e-mail) ganha a linha. Sem ela, a rota pública
--    responde 404 para a vitrine dela. O piloto `default` fica de fora (ele
--    não tem linha de propósito: não troca de endereço).
--  - Endereço antigo de quem troca fica reservado (`slugs_antigos`).
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS tentativas_login (chave TEXT PRIMARY KEY, tentativas INTEGER NOT NULL DEFAULT 0, janela_inicio INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT o.tenant_id, COALESCE((SELECT c.nome FROM configuracoes c WHERE c.tenant_id = o.tenant_id), ''), '' FROM owner_auth o WHERE o.tenant_id <> 'default' AND o.tenant_id NOT IN (SELECT tenant_id FROM tenants);
CREATE TABLE IF NOT EXISTS slugs_antigos (slug TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')));
