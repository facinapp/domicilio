# facin.app · domicilio

Pedidos de serviço em domicílio: o cliente pede pela página, a empresa manda orçamento, marca a visita com o prestador e fecha o caixa. Um dos 20 apps da facin, vendido por assinatura no thelinkpays. Worker `facin-domicilio`, D1 `db-domicilio` (o `wrangler.toml` ainda chama o deploy de staging/piloto).

## Comandos

```bash
npm ci
npm test         # node --test com SQLite em memória; 72 testes em ~1,5 s
npm run build    # vite build, gera dist/
```

Não existe lint nem typecheck: `npx tsc --noEmit` falha no código atual (191 erros), então não serve de verificação. A prova de que uma mudança funciona é `npm test` e `npm run build` passando. O CI (`.github/workflows/ci.yml`) roda os dois em todo PR.

## Mapa

- `src/server/index.ts`: entrada do Worker. Monta o app Hono e a guarda de `/api/*`. A lista `ABERTO` e o prefixo `/api/public/` são as únicas rotas de API sem login; `/api/owner/*` passa por `requireOwnerStrict`, o resto por `requireOwner`.
- `src/server/routes/`: `public` (vitrine, pedido, aprovar e cancelar pelo cliente), `owner` (solicitações, orçamento, agenda, caixa, clientes), `auth`, `settings`, `plano`, `thelinkpays`, `lembretes`, `retencao`, `mensagens`.
- `src/server/lib/`: `tenancy.ts` resolve a empresa do pedido (`?tenant=`, header `x-facin-tenant`, `FACIN_TENANT_ID`, senão `default`); `auth.ts` valida o dono (token por tenant, PIN, Cloudflare Access); `bookings.ts` e `create-solicitacao.ts` têm o fluxo do pedido; `thelinkpays.ts`, `thelinkpays-sdk.ts` e `plg*.ts` cuidam do plano e dos limites.
- `src/server/schema.sql`: o schema inteiro. Os testes sobem este arquivo num SQLite em memória (`test-db.ts`).
- `migrations/0001_plg.sql` (raiz; é o `migrations_dir` do D1 no `wrangler.toml`): tabelas do plano. O Worker também as cria a cada pedido com `ensurePlgTables()` (`lib/plg.ts`).
- `src/client/`: painel em Preact e Tailwind 4; `src/client/public/` são as telas sem login. `src/shared/`: código dos dois lados.
- Não há código morto de outro servidor aqui (sem Express, Dockerfile ou PHP).

## Regras que não podem quebrar

1. **Toda query filtra `tenant_id`.** Cada empresa cliente é um tenant dentro do mesmo D1. Um id que chega no corpo ou na URL (`cliente_id`, `prestador_id`, `servico_id`...) é conferido contra o tenant antes de usar, e todo JOIN repete o filtro (os JOINs atuais já fazem `AND x.tenant_id = s.tenant_id`; mantenha).
   Estado atual: com Cloudflare Access, o tenant vem do header ou de `?tenant=`, sem vínculo com o e-mail do Access (`lib/auth.ts:159-160`, `192-193`).
2. **Sem credencial válida, `/api/*` responde 401.** Não existe modo aberto. Rota nova de API nasce protegida; só entra em `ABERTO` ou em `/api/public/` com motivo escrito no PR.
   Estado atual: ainda existe modo piloto aberto: sem token, sem Access e sem PIN, `verifyOwner` devolve o tenant (`lib/auth.ts:162-165`). `/api/owner/setup` está em `ABERTO` e cria o PIN de qualquer tenant sem PIN (`index.ts:47`, `routes/owner.ts:57-66`). `/api/auth/google` lê o `id_token` sem verificar assinatura, `aud` nem `exp` (`routes/auth.ts:58`, `143-158`). O caminho do PIN global `FACIN_OWNER_PIN` continua no código (`lib/auth.ts:111-116`).
3. **Rota pública não devolve dado pessoal só com o telefone** e não dispara chamada ao thelinkpays.
   Estado atual: `GET /api/public/minhas-solicitacoes?telefone=` devolve nome, endereço da visita e observações de todos os pedidos daquele telefone (`routes/public.ts:178-189`, campos em `routes/public.ts:25-47`).
4. **O plano só muda pelo thelinkpays ou pelo suporte.** O dono não se promove sozinho.
   Estado atual: `POST /api/owner/plano` só é bloqueado quando o thelinkpays está ligado (`routes/thelinkpays.ts:15-20`); sem `THELINKPAYS_SECRET` o dono ainda muda o plano sozinho (`routes/plano.ts:23-29`).
5. **Segredos nunca entram no git**: `THELINKPAYS_SECRET`, `FACIN_JWT_SECRET` e PINs são secrets do Worker. `wrangler.toml` só leva vars públicas.

Mudança que encosta em auth, tenancy, cobrança ou rota pública vem com teste que prova a regra (por exemplo, a empresa B tentando ler a empresa A e recebendo 404 ou 401).

## Testes

Não existe `makeClient`. `setup(env?)` em `src/server/test-helpers.ts` devolve `{ app, env, req, sqlite }` com um banco novo (`makeTestDb()` sobe o `schema.sql`); `req(path, init, headers)` chama o app e já devolve `{ res, body }`. O mesmo arquivo tem `criarPedido`, `ateAgendado`, `post`, `patch` e datas úteis. Sem vars de Access nem PIN o banco de teste cai no modo piloto; para testar o 401, passe `CF_ACCESS_TEAM_DOMAIN` e `CF_ACCESS_AUD` no env ou crie conta e use o token. Os testes ficam em `src/**/*.test.ts`.

## Entrega

- Branch padrão: `dev` (não existe `main` nem `master`). O README diz que **todo merge no branch principal publica** pelo Workers Builds. Por isso o trabalho termina em PR aberto contra `dev` com CI verde; merge e deploy são do Tales.
- Nunca rodar `wrangler deploy`, `wrangler d1 execute --remote`, `wrangler d1 migrations apply --remote` nem `wrangler secret` sem pedido explícito.
- Mudança de schema: `schema.sql` sozinho não altera o D1 que já tem dados. Inclua a migração em `migrations/` e diga no PR qual comando o Tales precisa rodar.
- Faça o que foi pedido. Não corrija, otimize nem estenda nada fora do pedido, a menos que o pedido não funcione sem isso; o que encontrar pelo caminho vai como nota no PR.
- Antes de dizer que terminou, rode `npm test` e `npm run build` e relate o resultado real.

## Os outros 19 apps

Os repositórios `facinapp/*` nasceram do mesmo molde e repetem `lib/auth.ts`, `lib/tenancy.ts` e a camada do thelinkpays. Uma correção nesses arquivos quase sempre vale para os outros, então avise no PR quando for o caso em vez de corrigir só aqui em silêncio.
