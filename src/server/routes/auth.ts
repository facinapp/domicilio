/**
 * Auth de tenants — cadastro de empresas, login e Google.
 *
 * Fluxos:
 *   - POST /api/auth/cadastro: cria a conta da empresa (e-mail + senha),
 *     o tenant com slug único e o seed próprio. Devolve token + tenant.
 *   - POST /api/auth/login: e-mail + senha -> token + tenant.
 *   - POST /api/auth/google: id_token do Google (GIS), conferido no Google
 *     (core/google.ts: assinatura, aud, iss, exp, e-mail verificado) ->
 *     conta pelo google_sub, e só se o e-mail verificado for o da conta
 *     (um id plantado pelo código antigo não abre a conta de outro). E-mail que já tem conta com senha não é ligado
 *     nem aberto pelo Google (409): o cadastro não confirma o e-mail. Cria o
 *     tenant quando é a primeira vez. Sem GOOGLE_CLIENT_ID, 503.
 *   - POST /api/auth/senha: troca a senha (token + senha atual) e troca o
 *     segredo do token, derrubando os tokens antigos.
 *   - POST /api/auth/slug: troca o endereço do tenant uma vez só, antes do
 *     plano pago, movendo TODAS as tabelas do tenant.
 *
 * Limites (core/limite.ts, `tentar` conta antes de conferir): login com 5
 * tentativas por e-mail ou 20 por IP em 15 min bloqueia, e cada bloqueio
 * seguido dobra; cadastro (e-mail ou Google) no máximo 5 por IP por hora.
 *
 * O token é um JWT HMAC com o segredo do tenant (`owner_auth.jwt_secret`),
 * criado junto com a conta. O login por conta nunca depende do PIN.
 */
import { Hono } from "hono";
import { get, run } from "../db.ts";
import { tenantId, slugifyTenant, isValidTenantSlug } from "../lib/tenancy.ts";
import { signOwnerToken, hashPin, verifyPin, hashLegado, generateJwtSecret } from "../core/cripto.ts";
import { verificarIdTokenGoogle } from "../core/google.ts";
import {
  LIMITE_CONTA, LIMITE_IP, LIMITE_CADASTRO, ipDoPedido, tentar, devolverTentativa,
  limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { requireOwner, trocarSegredo } from "../lib/auth.ts";
import { TABELAS_TENANT, slugEmUso, limparLinhaSolta } from "../lib/empresa.ts";
import { estadoPlano } from "../lib/plg.ts";
import { confirmarPlanoNoThelinkpays } from "../lib/thelinkpays.ts";
import { seedTenant } from "../seed.ts";
import { getSettings, nomeVisivel } from "../lib/settings.ts";

export const authRoutes = new Hono();

export { TABELAS_TENANT };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function tenantSecret(tenant: string): Promise<string> {
  const row = await get<{ jwt_secret: string }>(
    "SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  if (row?.jwt_secret) return row.jwt_secret;
  await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [tenant, generateJwtSecret()],
  );
  const criado = await get<{ jwt_secret: string }>(
    "SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?", [tenant],
  );
  return criado!.jwt_secret;
}

/** Token de uma empresa que JÁ é da conta (login). Nunca use no cadastro. */
async function issueToken(tenant: string): Promise<string> {
  const secret = await tenantSecret(tenant);
  return signOwnerToken(secret, tenant, 24 * 60 * 60);
}

/**
 * Cria a empresa nova da conta: endereço livre (lib/empresa.ts, que olha
 * todas as tabelas, não só `tenants`) e segredo NOVO do token. Nunca assina
 * com o `jwt_secret` de uma empresa que já existe: as inserções são simples
 * (sem OR IGNORE), então um endereço tomado no meio do caminho dá erro e o
 * cadastro responde 409, em vez de entregar a empresa de outra pessoa.
 */
async function criarEmpresaDaConta(
  email: string, nomeEmpresa: string, senhaHash: string, googleSub: string,
): Promise<{ tenant: string; token: string } | null> {
  let slug = slugifyTenant(nomeEmpresa) || slugifyTenant(email.split("@")[0]);
  if (!isValidTenantSlug(slug)) slug = `empresa-${Date.now().toString(36)}`;
  let candidate = slug;
  let n = 2;
  while (await slugEmUso(candidate)) {
    candidate = `${slug}-${n++}`;
  }
  await limparLinhaSolta(candidate);
  try {
    await run("INSERT INTO tenants (tenant_id, nome, whatsapp) VALUES (?, ?, '')", [candidate, nomeEmpresa]);
  } catch {
    return null;
  }
  const segredo = generateJwtSecret();
  try {
    await run(
      "INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES (?, ?, ?, ?, ?)",
      [candidate, email, nomeEmpresa, senhaHash, googleSub],
    );
    await run("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)", [candidate, segredo]);
  } catch {
    // E-mail ou endereço tomado ao mesmo tempo: desfaz só o que este cadastro criou.
    await run("DELETE FROM tenant_contas WHERE tenant_id = ? AND email = ?", [candidate, email]).catch(() => undefined);
    await run("DELETE FROM tenants WHERE tenant_id = ? AND slug_trocado_em = '' AND nome = ?", [candidate, nomeEmpresa]).catch(() => undefined);
    return null;
  }
  await run("INSERT OR IGNORE INTO configuracoes (tenant_id, nome) VALUES (?, ?)", [candidate, nomeEmpresa]);
  await seedTenant(candidate);
  return { tenant: candidate, token: await signOwnerToken(segredo, candidate, 24 * 60 * 60) };
}

authRoutes.post("/api/auth/cadastro", async (c) => {
  const chaveIp = `comecar:${ipDoPedido(c)}`;
  const espera = await tentar([[chaveIp, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const body = await c.req.json().catch(() => null) as {
    email?: string; senha?: string; nome?: string; nome_empresa?: string;
  } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  const nome = String(body?.nome_empresa ?? body?.nome ?? "").trim();
  const invalido = !EMAIL_RE.test(email) ? "E-mail inválido."
    : senha.length < 6 ? "A senha precisa de pelo menos 6 caracteres."
    : nome.length < 2 ? "Informe o nome da empresa." : "";
  if (invalido) {
    // Erro de digitação não gasta o limite de cadastros do IP.
    await devolverTentativa(chaveIp);
    return c.json({ error: invalido }, 400);
  }
  const dupe = await get<{ email: string }>(
    "SELECT email FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (dupe) return c.json({ error: "Este e-mail já tem conta." }, 409);
  const criada = await criarEmpresaDaConta(email, nome, await hashPin(senha), "");
  if (!criada) return c.json({ error: "Não consegui criar a empresa agora. Tente de novo." }, 409);
  return c.json({ ok: true, token: criada.token, tenant: criada.tenant }, 201);
});

authRoutes.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => null) as { email?: string; senha?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  if (!EMAIL_RE.test(email) || !senha) return c.json({ error: "E-mail ou senha inválidos." }, 400);
  const chaveConta = `senha:${email}`;
  // Conta a tentativa ANTES de conferir: uma rajada em paralelo não passa do limite.
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const conta = await get<{ tenant_id: string; senha_hash: string }>(
    "SELECT tenant_id, senha_hash FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (!conta || !conta.senha_hash || !(await verifyPin(senha, conta.senha_hash))) {
    return c.json({ error: "E-mail ou senha incorretos." }, 401);
  }
  await limparTentativas(chaveConta);
  if (hashLegado(conta.senha_hash)) {
    await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [await hashPin(senha), email]);
  }
  const token = await issueToken(conta.tenant_id);
  return c.json({ ok: true, token, tenant: conta.tenant_id });
});

/**
 * Troca a senha de uma conta da empresa. Exige o token E a senha atual. Depois
 * da troca, o segredo do token da empresa muda: todo token antigo (de quem
 * talvez soubesse a senha velha) para de valer, e esta resposta traz um novo.
 */
authRoutes.post("/api/auth/senha", async (c) => {
  const tenant = tenantId(c);
  if (!(await requireOwner(c as never))) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as { email?: string; senha_atual?: string; senha_nova?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const atual = String(body?.senha_atual ?? "");
  const nova = String(body?.senha_nova ?? "");
  if (!EMAIL_RE.test(email) || !atual) return c.json({ error: "Informe o e-mail e a senha atual." }, 400);
  if (nova.length < 6) return c.json({ error: "A senha nova precisa de pelo menos 6 caracteres." }, 400);
  // Chave da troca, por empresa: um dono logado de outra empresa não trava
  // o login por senha (`senha:<email>`) de ninguém.
  const chaveConta = `trocasenha:${tenant}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const conta = await get<{ senha_hash: string }>(
    "SELECT senha_hash FROM tenant_contas WHERE email = ? AND tenant_id = ?", [email, tenant],
  ).catch(() => null);
  if (!conta || !conta.senha_hash || !(await verifyPin(atual, conta.senha_hash))) {
    return c.json({ error: "E-mail ou senha atual incorretos." }, 401);
  }
  await limparTentativas(chaveConta);
  await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ? AND tenant_id = ?", [await hashPin(nova), email, tenant]);
  return c.json({ ok: true, token: await trocarSegredo(tenant) });
});

authRoutes.post("/api/auth/google", async (c) => {
  const clientId = (c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID;
  if (typeof clientId !== "string" || !clientId) {
    return c.json({ error: "O login com Google ainda não foi configurado — entre com e-mail e senha." }, 503);
  }
  const body = await c.req.json().catch(() => null) as { id_token?: string; nome_empresa?: string } | null;
  const claims = await verificarIdTokenGoogle(clientId, String(body?.id_token ?? ""));
  if (!claims) return c.json({ error: "Não consegui confirmar sua conta Google — tente de novo." }, 401);
  // 1) Conta já ligada a este Google: entra.
  const ligada = await get<{ tenant_id: string; email: string }>(
    "SELECT tenant_id, email FROM tenant_contas WHERE google_sub = ? AND google_sub <> ''", [claims.sub],
  ).catch(() => null);
  if (ligada) {
    // O código antigo gravava o `google_sub` de um token sem assinatura em
    // qualquer conta: alguém pode ter plantado o próprio Google na conta de
    // outra pessoa. Só entra se o e-mail verificado do Google for o da conta.
    if (ligada.email.trim().toLowerCase() !== claims.email.trim().toLowerCase()) {
      return c.json({ error: "Esta conta Google não é a da conta da empresa. Entre com e-mail e senha." }, 409);
    }
    return c.json({ ok: true, token: await issueToken(ligada.tenant_id), tenant: ligada.tenant_id });
  }
  // 2) O e-mail já tem conta e não é deste Google. O cadastro não confirma o
  // e-mail: quem cadastrou `vitima@gmail.com` com senha não pode receber a
  // vítima quando ela entrar com o Google. Conta com senha (ou ligada a outro
  // Google) não é ligada nem aberta aqui. Só a conta antiga sem senha nem
  // Google (criada pelo Access, que conferia o e-mail) é ligada.
  const porEmail = await get<{ tenant_id: string; senha_hash: string; google_sub: string | null }>(
    "SELECT tenant_id, senha_hash, google_sub FROM tenant_contas WHERE email = ?", [claims.email],
  ).catch(() => null);
  if (porEmail) {
    if (porEmail.senha_hash || (porEmail.google_sub ?? "") !== "") {
      return c.json({ error: "Este e-mail já tem conta com senha. Entre com e-mail e senha." }, 409);
    }
    const res = await run(
      "UPDATE tenant_contas SET google_sub = ? WHERE email = ? AND senha_hash = '' AND COALESCE(google_sub, '') = ''",
      [claims.sub, claims.email],
    );
    if (!res.changes) return c.json({ error: "Este e-mail já tem conta com senha. Entre com e-mail e senha." }, 409);
    return c.json({ ok: true, token: await issueToken(porEmail.tenant_id), tenant: porEmail.tenant_id });
  }
  // 3) Primeira entrada pelo Google cria a empresa: conta como cadastro.
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const nome = String(body?.nome_empresa ?? claims.nome ?? "").trim() || "Minha empresa";
  const criada = await criarEmpresaDaConta(claims.email, nome, "", claims.sub);
  if (!criada) return c.json({ error: "Não consegui criar a empresa agora. Tente de novo." }, 409);
  return c.json({ ok: true, token: criada.token, tenant: criada.tenant, created: true }, 201);
});

/**
 * Troca o endereço (slug) da empresa. Uma vez só, e antes do plano pago:
 * depois disso o endereço já está em cartão, anúncio e na conta do
 * thelinkpays (que é o tenant_id), e quem troca é o suporte.
 *
 * O endereço novo tem de estar livre em TODAS as tabelas (lib/empresa.ts),
 * não só em `tenants`: uma empresa antiga sem linha em `tenants` tem dono,
 * clientes e pedidos, e a troca nunca apaga nada dela (409). Só a linha
 * solta de plano grátis de um endereço livre é apagada antes de mover.
 * O endereço antigo fica em `slugs_antigos`: ninguém mais o pega, e a
 * vitrine nele responde 404 com o endereço novo.
 */
authRoutes.post("/api/auth/slug", async (c) => {
  const tenant = tenantId(c);
  if (!(await requireOwner(c as never))) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as { slug?: string } | null;
  const slug = String(body?.slug ?? "").trim().toLowerCase();
  if (!isValidTenantSlug(slug)) return c.json({ error: "Endereço inválido. Use letras minúsculas, números e hífen." }, 400);
  if (slug === tenant) return c.json({ error: "Este já é o endereço da empresa." }, 400);
  const atual = await get<{ slug_trocado_em: string }>(
    "SELECT slug_trocado_em FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  if (!atual || atual.slug_trocado_em) {
    return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 403);
  }
  // Pagou no thelinkpays e ainda não voltou ao painel? Confere lá antes: a
  // assinatura fica na conta do endereço antigo, e o próximo a pegar esse
  // endereço herdaria o plano pago.
  const conferido = await confirmarPlanoNoThelinkpays(tenant);
  if (conferido === "indisponivel") {
    return c.json({ error: "Não consegui conferir o plano agora. Tente de novo em alguns minutos." }, 503);
  }
  if (conferido === "pago" || (await estadoPlano(tenant)).plano === "pago") {
    return c.json({ error: "Com o plano pago ativo, a troca de endereço é feita pelo suporte." }, 403);
  }
  if (await slugEmUso(slug)) return c.json({ error: "Este endereço já está em uso." }, 409);
  await limparLinhaSolta(slug);
  // Atômico: só uma troca passa. O UPDATE confere que a empresa ainda está no
  // endereço atual e ainda não trocou; duas trocas ao mesmo tempo (dois
  // toques, duas abas) não partem a empresa em dois endereços.
  let mudou = 0;
  try {
    const res = await run(
      "UPDATE tenants SET tenant_id = ?, slug_trocado_em = datetime('now') WHERE tenant_id = ? AND slug_trocado_em = ''",
      [slug, tenant],
    );
    mudou = Number(res.changes ?? 0);
  } catch {
    return c.json({ error: "Este endereço já está em uso." }, 409);
  }
  if (!mudou) return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 403);
  // O endereço antigo fica reservado para sempre, apontando para o novo.
  await run("UPDATE slugs_antigos SET tenant_id = ? WHERE tenant_id = ?", [slug, tenant]);
  await run("INSERT OR REPLACE INTO slugs_antigos (slug, tenant_id) VALUES (?, ?)", [tenant, slug]);
  for (const table of TABELAS_TENANT) {
    await run(`UPDATE ${table} SET tenant_id = ? WHERE tenant_id = ?`, [slug, tenant]);
  }
  const token = await issueToken(slug);
  return c.json({ ok: true, tenant: slug, token });
});

authRoutes.get("/api/auth/me", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({ tenant, shopName: await nomeVisivel(tenant, c.env as Record<string, unknown>, settings) });
});
