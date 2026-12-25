# domicilio.facin.app

App facin (@facinapp/domicilio): Hono + Cloudflare Worker + D1 + Preact.

## Plano pago pelo thelinkpays

O plano pago deste app é vendido como assinatura no [thelinkpays](https://thelinkpays.com).
O app conta o uso no plano grátis e, quando o dono quer mais, o botão
"Assinar o plano pago" abre o checkout no thelinkpays. Ao voltar, o app
confere o plano e libera o pago.

- `THELINKPAYS_URL` fica em `wrangler.toml` (`[vars]`).
- `THELINKPAYS_SECRET` (chave `tlp_sk_…`) é segredo do Worker: no painel da
  Cloudflare, em Settings › Variables and secrets, tipo Secret. A chave sai do
  Studio do thelinkpays, em Apps, e aparece uma vez só.
- Sem a chave, o plano pago só é ativado pelo suporte (`POST /api/suporte/plano`
  com o segredo `FACIN_SUPORTE_TOKEN` no header `x-facin-suporte`).
- Publicação: cada merge no branch principal publica pelo Workers Builds.

## Segurança

O que o app garante, para que uma empresa que se cadastra nunca alcance os dados de outra, e para que o endereço da casa do cliente nunca saia por uma rota pública:

- **Painel só com token da própria empresa.** Toda rota do dono exige o token assinado com o segredo da empresa (`owner_auth.jwt_secret`) e com a empresa do pedido no token. Não existe modo piloto aberto, Cloudflare Access nem PIN/segredo global (`FACIN_OWNER_PIN`, `FACIN_JWT_SECRET`, `CF_ACCESS_*` foram removidos).
- **PIN.** PIN novo tem 6 a 8 dígitos (os antigos de 4 continuam entrando). `/api/owner/setup` sem login só funciona para o suporte (header `x-facin-suporte` igual a `FACIN_SUPORTE_TOKEN`): cria o PIN do piloto (`default`) ou de uma empresa sem PIN; sem o segredo, 404. Uma empresa cadastrada cria o PIN em Ajustes, logada e com a senha da conta do dono. Nenhum PIN existente é sobrescrito, e ninguém reserva o acesso de um endereço que ainda não existe.
- **Login com Google** confere o ID token no Google (`aud`, `iss`, `exp`, e-mail verificado). Sem `GOOGLE_CLIENT_ID`, a rota responde 503. A conta é achada pelo `google_sub` e só abre se o e-mail verificado do Google for o da conta (um id plantado pelo código antigo não abre a conta de outro: 409); um e-mail que já tem conta com senha não é ligado nem aberto pelo Google (409: entre com e-mail e senha), porque o cadastro não confirma o e-mail.
- **Trocar senha ou PIN** (`POST /api/auth/senha`, `POST /api/owner/pin`) exige o token e a senha atual (ou, para o PIN, o PIN atual ou a senha da conta do dono), e troca o segredo do token: os tokens antigos param de valer. As telas ficam em Ajustes › Acesso. Pôr ou tirar alguém da equipe (`POST`/`DELETE /api/owner/usuarios`) pede a senha da conta do dono (a mais antiga da empresa), e a conta do dono nunca sai: um token de equipe não expulsa o dono.
- **Limite de tentativas** (`core/limite.ts`, `tentar`): a tentativa é contada antes de conferir, numa instrução só do D1, então pedidos em paralelo não passam do limite. PIN e senha bloqueiam depois de 5 tentativas por empresa/e-mail ou 20 por IP em 15 minutos, e cada bloqueio seguido dobra (até 24 h); cadastro (e-mail ou Google), no máximo 5 por IP por hora; pedido público, 30 por hora por IP em cada empresa, contado só depois de o pedido passar na validação; consultar, aprovar ou cancelar pelo código e telefone, 20 em 15 minutos por IP em cada empresa (esses dois não dobram). Login por PIN e senha também tem teto por dia. PIN e senha usam PBKDF2 (o hash antigo é refeito no próximo login certo).
- **Empresa que não existe**: rota pública com `?tenant=` inventado (ou o endereço antigo de quem trocou) responde 404, sem criar linha nenhuma.
- **Plano pago** só vem do thelinkpays ou do suporte; o dono não marca o pago, o mês avulso nem o usuário extra pelo painel. O pago que veio do thelinkpays é conferido lá a cada pedido do dono (resposta guardada 1 min): quem cancela a assinatura volta ao grátis sem abrir a tela Plano.
- **Isolamento**: todo id que chega no pedido (serviço, prestador, cliente) é conferido na empresa do pedido, e todo JOIN entre tabelas da empresa compara o `tenant_id`.
- **Endereço do cliente**: nenhuma rota pública devolve endereço, observações, nome ou telefone de cliente. A consulta, a aprovação e o cancelamento do pedido exigem o código (`SOL-N-XXXXXXX`, com final aleatório de cerca de 34 bits) e o telefone juntos; código antigo, só com o número, não abre nada pela rota pública (o dono continua vendo no painel). Um pedido público com o telefone de um cliente já cadastrado não troca o nome nem o endereço da ficha.
- **Pix por empresa**: cada empresa cadastra a própria chave em Ajustes. `FACIN_PIX_*` e `FACIN_SHOP_NAME` do Worker só valem para o piloto `default`.
- **Código do pedido**: o número vem de um contador único e atômico, sem repetir, e o final é aleatório (`crypto.getRandomValues`).
- **Troca de endereço** (slug) uma vez só, antes do plano pago (conferido no thelinkpays na hora), levando todas as tabelas da empresa (plano e uso do mês inclusive). O endereço novo tem de estar livre em todas as tabelas, não só em `tenants`: uma empresa antiga sem linha em `tenants` nunca é apagada nem tomada (409). O cadastro também nunca recebe o endereço ou o segredo de uma empresa que já existe. A troca é atômica (duas ao mesmo tempo: só uma passa), e o endereço antigo fica reservado para sempre em `slugs_antigos`.

Bancos que já existem precisam da migração `migrations/0002_seguranca.sql` antes do deploy (ela também cria a linha em `tenants` das empresas antigas que não tinham):

```sh
npx wrangler d1 migrations apply db-domicilio --remote
```

O núcleo comum (`src/server/core/`) é igual nos apps facin; não edite aqui (veja `src/server/core/README.md`).
