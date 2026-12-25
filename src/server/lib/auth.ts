/**
 * Auth do dono — token por tenant, segredo guardado no D1 (`owner_auth`).
 *
 * Cada tenant tem uma linha em `owner_auth` com o segredo que assina o token
 * dele e, quando o dono usa PIN, o hash do PIN (PBKDF2, core/cripto.ts).
 * Contas de e-mail/senha ou Google têm a linha com `pin_hash` vazio.
 *
 * Não existe modo aberto: sem token válido do próprio tenant, as rotas do
 * dono respondem 401, mesmo que a empresa ainda não tenha PIN. Também não
 * existe mais Cloudflare Access nem PIN/segredo global por variável de
 * ambiente (FACIN_OWNER_PIN/FACIN_JWT_SECRET): um PIN do Worker valeria para
 * todas as empresas, e o Access aceitava o tenant de qualquer header.
 *
 * O token só vale se foi assinado com o `jwt_secret` deste tenant e traz
 * este tenant no claim.
 */
import { get, run } from "../db.ts";
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, hashLegado, isValidPin, generateJwtSecret } from "../core/cripto.ts";
import { tenantId, DEFAULT_TENANT } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  iss?: string;
}

export { isValidPin };

interface OwnerAuthRow {
  pin_hash: string;
  jwt_secret: string;
}

async function getOwnerAuth(tenant: string): Promise<OwnerAuthRow | null> {
  const row = await get<OwnerAuthRow>(
    "SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return row ?? null;
}

/** O tenant já tem PIN? Uma linha de owner_auth com pin_hash vazio (conta
 * de e-mail/Google) NÃO conta como PIN. */
export async function ownerHasPin(_c: unknown, tenant: string): Promise<boolean> {
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

/**
 * Primeiro PIN do tenant piloto (`default`), só numa instalação nova, quando
 * ainda não existe nenhuma linha em `owner_auth`. Empresas de verdade nascem no
 * cadastro já com a linha criada, então nunca passam por aqui, e ninguém
 * "reserva" ou toma uma empresa criando um PIN para ele.
 */
export async function podeCriarPrimeiroPin(tenant: string): Promise<boolean> {
  if (tenant !== DEFAULT_TENANT) return false;
  const any = await get<{ count: number }>("SELECT COUNT(*) as count FROM owner_auth").catch(() => null);
  return (any?.count ?? 0) === 0;
}

/**
 * Cria o PIN do dono do piloto. `status` 404 quando o tenant não pode criar
 * PIN por aqui, 409 quando já existe acesso, 400 quando o PIN é inválido.
 * Nunca sobrescreve uma linha existente de `owner_auth`.
 */
export async function setupOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 404 | 409; error?: string }> {
  if (await getOwnerAuth(tenant)) return { ok: false, status: 409, error: "O acesso desta empresa já está criado — entre com o PIN ou com a conta." };
  if (!(await podeCriarPrimeiroPin(tenant))) {
    return { ok: false, status: 404, error: "Empresa não encontrada. Para criar o seu, faça o cadastro com e-mail e senha." };
  }
  if (!isValidPin(pin)) return { ok: false, status: 400, error: "PIN inválido. Use de 4 a 8 dígitos." };
  const res = await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)",
    [tenant, await hashPin(pin), generateJwtSecret()],
  );
  if (!res.changes) return { ok: false, status: 409, error: "O acesso desta empresa já está criado — entre com o PIN ou com a conta." };
  return { ok: true };
}

/** Valida o PIN e devolve o token de sessão (24h). Hash antigo é refeito em PBKDF2. */
export async function loginOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para esta empresa." };
  if (!(await verifyPin(pin, row.pin_hash))) {
    return { ok: false, error: "PIN incorreto." };
  }
  if (hashLegado(row.pin_hash)) {
    await run("UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ?", [await hashPin(pin), tenant])
      .catch(() => undefined);
  }
  return { ok: true, token: await signOwnerToken(row.jwt_secret, tenant, 24 * 60 * 60) };
}

/**
 * Valida o token do dono de um pedido. Devolve os claims ou null.
 * Só o Bearer assinado com o segredo do tenant do pedido passa.
 */
export async function verifyOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const auth = c.req?.header?.("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return null;
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) return null;
  if (!(await verifyOwnerToken(token, row.jwt_secret, tenant))) return null;
  return { tenant, iss: "facin" };
}

/** Guarda de rota do dono: sem login válido, null (a rota responde 401). */
export async function requireOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/** Guarda das rotas `/api/owner/*`. Mesma regra de `requireOwner`. */
export async function requireOwnerStrict(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/**
 * PIN de uma empresa que entrou pela conta (e-mail/Google): só com o token do
 * dono, e só quando ainda não há PIN. Trocar um PIN existente fica com o
 * suporte.
 */
export async function criarPinDaConta(
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 409; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, status: 400, error: "PIN inválido. Use de 4 a 8 dígitos." };
  const res = await run(
    "UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ''",
    [await hashPin(pin), tenant],
  );
  if (!res.changes) return { ok: false, status: 409, error: "PIN já criado para esta empresa." };
  return { ok: true };
}

/**
 * Troca o segredo que assina os tokens da empresa e devolve um token novo.
 * Usado depois de trocar a senha, o PIN ou tirar alguém da equipe: todo
 * token emitido antes para de valer.
 */
export async function trocarSegredo(tenant: string): Promise<string> {
  const segredo = generateJwtSecret();
  await run("UPDATE owner_auth SET jwt_secret = ?, updated_at = datetime('now') WHERE tenant_id = ?", [segredo, tenant]);
  return signOwnerToken(segredo, tenant, 24 * 60 * 60);
}

/**
 * Troca ou tira o PIN de uma empresa que já tem PIN. Só com o token (a rota
 * passa pela guarda) E a prova de quem é: o PIN atual, ou o e-mail e a senha
 * de uma conta desta empresa. Com a senha, o dono tira um PIN que outra pessoa
 * criou (o setup aberto antigo) sem precisar saber qual é. `pinNovo` vazio
 * tira o PIN. Sempre troca o segredo do token: os tokens antigos caem.
 */
export async function trocarPin(
  tenant: string,
  opts: { pinNovo: string; pinAtual?: string; email?: string; senha?: string },
): Promise<{ ok: boolean; status?: 400 | 401; error?: string; token?: string }> {
  const pinNovo = String(opts.pinNovo ?? "");
  if (pinNovo !== "" && !isValidPin(pinNovo)) return { ok: false, status: 400, error: "PIN inválido. Use de 4 a 8 dígitos." };
  const row = await getOwnerAuth(tenant);
  if (!row) return { ok: false, status: 401, error: "Login necessário." };
  let provado = false;
  const pinAtual = String(opts.pinAtual ?? "");
  if (pinAtual && row.pin_hash && (await verifyPin(pinAtual, row.pin_hash))) provado = true;
  const email = String(opts.email ?? "").trim().toLowerCase();
  const senha = String(opts.senha ?? "");
  if (!provado && email && senha) {
    const conta = await get<{ senha_hash: string }>(
      "SELECT senha_hash FROM tenant_contas WHERE email = ? AND tenant_id = ?", [email, tenant],
    ).catch(() => null);
    if (conta?.senha_hash && (await verifyPin(senha, conta.senha_hash))) provado = true;
  }
  if (!provado) return { ok: false, status: 401, error: "Confirme com o PIN atual ou com o e-mail e a senha da conta." };
  await run(
    "UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ?",
    [pinNovo ? await hashPin(pinNovo) : "", tenant],
  );
  return { ok: true, token: await trocarSegredo(tenant) };
}
