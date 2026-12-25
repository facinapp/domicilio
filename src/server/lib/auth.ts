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
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, hashLegado, isValidPin, isValidPinNovo, generateJwtSecret } from "../core/cripto.ts";
import { tenantId, DEFAULT_TENANT } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  iss?: string;
}

export { isValidPin, isValidPinNovo };

const PIN_NOVO_INVALIDO = "PIN inválido. Use de 6 a 8 dígitos.";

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

/** Comparação em tempo constante para o segredo do suporte. */
function segredoConfere(esperado: string, recebido: string): boolean {
  const a = new TextEncoder().encode(esperado);
  const b = new TextEncoder().encode(recebido);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/**
 * O pedido traz o segredo do suporte (`x-facin-suporte` igual a
 * FACIN_SUPORTE_TOKEN do Worker)? Sem o segredo configurado, nunca.
 */
export function pedidoDoSuporte(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): boolean {
  const segredo = c.env?.FACIN_SUPORTE_TOKEN;
  const esperado = typeof segredo === "string" ? segredo : "";
  if (!esperado) return false;
  return segredoConfere(esperado, c.req?.header?.("x-facin-suporte") ?? "");
}

/**
 * Cria o PIN de uma empresa SEM token: só o suporte (header `x-facin-suporte`
 * com FACIN_SUPORTE_TOKEN). Antes, numa instalação sem nenhuma linha em
 * `owner_auth`, o primeiro visitante criava o PIN do piloto `default` e lia
 * os clientes dele; e, com outra empresa já cadastrada, o piloto ficava sem
 * acesso. Sem o segredo, 404 (nem diz se a empresa existe). Com o segredo:
 * o piloto ou uma empresa que existe, e só se ela ainda não tem PIN (nunca
 * sobrescreve um PIN; o segredo do token é trocado). `status` 409 quando já
 * há PIN, 400 quando o PIN é inválido.
 */
export async function setupOwnerPin(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 404 | 409; error?: string }> {
  const naoEncontrada = { ok: false, status: 404 as const, error: "Empresa não encontrada. Para criar a sua, faça o cadastro com e-mail e senha." };
  if (!pedidoDoSuporte(c)) return naoEncontrada;
  if (tenant !== DEFAULT_TENANT) {
    const existe = await get<{ n: number }>("SELECT 1 AS n FROM tenants WHERE tenant_id = ?", [tenant]).catch(() => null);
    if (!existe) return naoEncontrada;
  }
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: PIN_NOVO_INVALIDO };
  const jaTem = { ok: false, status: 409 as const, error: "O PIN desta empresa já está criado: entre com o PIN ou com a conta." };
  const hash = await hashPin(pin);
  const existente = await getOwnerAuth(tenant);
  if (existente) {
    const res = await run(
      "UPDATE owner_auth SET pin_hash = ?, jwt_secret = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ''",
      [hash, generateJwtSecret(), tenant],
    );
    return res.changes ? { ok: true } : jaTem;
  }
  const res = await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)",
    [tenant, hash, generateJwtSecret()],
  );
  return res.changes ? { ok: true } : jaTem;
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
 * A conta do dono: a mais antiga da empresa (a do cadastro). As outras são
 * da equipe: entram no painel, mas não provam quem é o dono.
 */
export async function contaDoDono(tenant: string): Promise<{ id: number; email: string; senha_hash: string } | null> {
  const row = await get<{ id: number; email: string; senha_hash: string }>(
    "SELECT id, email, senha_hash FROM tenant_contas WHERE tenant_id = ? ORDER BY id LIMIT 1", [tenant],
  ).catch(() => null);
  return row ?? null;
}

/**
 * Prova de que quem tem o token é o dono, para o que um token roubado (ou
 * de alguém da equipe) não pode fazer sozinho: criar ou trocar o PIN, pôr
 * ou tirar gente da equipe. Vale a senha da conta do dono (`contaDoDono`)
 * ou, quando `aceitaPin`, o PIN atual. Empresa sem nenhuma conta (só PIN,
 * como o piloto) prova com o PIN atual.
 */
export async function provarDono(
  tenant: string,
  prova: { senha?: string; email?: string; pinAtual?: string },
  aceitaPin: boolean,
): Promise<boolean> {
  const dono = await contaDoDono(tenant);
  const senha = String(prova.senha ?? "");
  const email = String(prova.email ?? "").trim().toLowerCase();
  if (dono && senha && dono.senha_hash && (!email || email === dono.email.toLowerCase())) {
    if (await verifyPin(senha, dono.senha_hash)) return true;
  }
  const pinAtual = String(prova.pinAtual ?? "");
  if (pinAtual && (aceitaPin || !dono)) {
    const row = await getOwnerAuth(tenant);
    if (row?.pin_hash && (await verifyPin(pinAtual, row.pin_hash))) return true;
  }
  return false;
}

/**
 * Primeiro PIN de uma empresa que entra pela conta (e-mail/Google): token do
 * dono E a senha da conta do dono, e só quando ainda não há PIN. Um token
 * sozinho (roubado, ou de alguém da equipe) não cria um PIN, que viraria um
 * acesso duradouro. PIN novo: 6 a 8 dígitos.
 */
export async function criarPinDaConta(
  tenant: string,
  pin: string,
  prova: { senha?: string; email?: string } = {},
): Promise<{ ok: boolean; status?: 400 | 401 | 409; error?: string; token?: string }> {
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: PIN_NOVO_INVALIDO };
  if (!(await provarDono(tenant, prova, false))) {
    return { ok: false, status: 401, error: "Confirme com a senha da conta do dono para criar o PIN." };
  }
  const res = await run(
    "UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ''",
    [await hashPin(pin), tenant],
  );
  if (!res.changes) return { ok: false, status: 409, error: "PIN já criado para esta empresa." };
  return { ok: true, token: await trocarSegredo(tenant) };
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
 * passa pela guarda) E a prova de quem é: o PIN atual, ou a senha da conta
 * do dono (a conta mais antiga; a de alguém da equipe não serve). Com a
 * senha, o dono tira um PIN que outra pessoa criou (o setup aberto antigo)
 * sem precisar saber qual é. `pinNovo` vazio tira o PIN; PIN novo tem 6 a 8
 * dígitos. Sempre troca o segredo do token: os tokens antigos caem.
 */
export async function trocarPin(
  tenant: string,
  opts: { pinNovo: string; pinAtual?: string; email?: string; senha?: string },
): Promise<{ ok: boolean; status?: 400 | 401 | 409; error?: string; token?: string }> {
  const pinNovo = String(opts.pinNovo ?? "");
  if (pinNovo !== "" && !isValidPinNovo(pinNovo)) return { ok: false, status: 400, error: PIN_NOVO_INVALIDO };
  const row = await getOwnerAuth(tenant);
  if (!row) return { ok: false, status: 401, error: "Login necessário." };
  if (!row.pin_hash) {
    if (pinNovo === "") return { ok: false, status: 400, error: "Esta empresa não tem PIN." };
    return criarPinDaConta(tenant, pinNovo, { senha: opts.senha, email: opts.email });
  }
  if (!(await provarDono(tenant, opts, true))) {
    return { ok: false, status: 401, error: "Confirme com o PIN atual ou com a senha da conta do dono." };
  }
  await run(
    "UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ?",
    [pinNovo ? await hashPin(pinNovo) : "", tenant],
  );
  return { ok: true, token: await trocarSegredo(tenant) };
}
