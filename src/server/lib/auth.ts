/**
 * Auth do dono — PIN + Cloudflare Access (plano A do login com Google,
 * mesmo padrão dos outros produtos do facin).
 *
 * O PIN vive SÓ como hash (sal + SHA-256) na tabela `owner_auth` do D1.
 * O token de sessão é um JWT HMAC assinado com o segredo da mesma linha
 * (ou FACIN_JWT_SECRET, quando configurado). Sem PIN criado, o painel
 * fica em modo piloto ABERTO (sem token). Com PIN criado, as rotas do
 * dono exigem o token — exceto o login e o setup.
 *
 * O JWT do Access válido vale como login do dono (plano A): quando
 * CF_ACCESS_TEAM_DOMAIN + CF_ACCESS_AUD estão configurados e o header
 * `CF-Access-JWT-Assertion` é válido, `requireOwner` aceita sem PIN.
 * Com CF_ACCESS_AUD="PREENCHER_APOS_ACCESS" (placeholder, aplicação
 * ainda não criada), o Access conta como não configurado.
 *
 * `requireOwnerStrict` é a guarda das rotas do dono (`/api/owner/*`).
 * Com o Access configurado, entra qualquer credencial válida: o JWT do
 * Access OU o token da conta/PIN, conferido com o `jwt_secret` da linha
 * `owner_auth` do tenant resolvido. Sem credencial válida, 401. Nunca
 * abre mão da credencial só porque o Access está ligado. Sem Access
 * configurado, segue o piloto: token do PIN quando há PIN, aberto só
 * enquanto não há PIN.
 */
import { get, run } from "../db.ts";
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, isValidPin } from "./owner-crypto.ts";
import { verifyAccessRequest } from "./access.ts";
import { tenantId } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  email?: string;
  iss?: string;
}

export interface OwnerAuth {
  token: string;
  tenant: string;
  email?: string;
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

function envSecret(c: { env?: Record<string, unknown> }): string | null {
  const env = c.env?.FACIN_JWT_SECRET;
  return typeof env === "string" && env.length >= 16 ? env : null;
}

function envPin(c: { env?: Record<string, unknown> }): string | null {
  const env = c.env?.FACIN_OWNER_PIN;
  return typeof env === "string" && isValidPin(env) ? env : null;
}

/** O tenant já tem PIN (no D1 ou na env)? Uma linha de owner_auth com
 * pin_hash vazio (criada só para guardar o segredo da conta do tenant)
 * NÃO conta como PIN. */
export async function ownerHasPin(c: { env?: Record<string, unknown> }, tenant: string): Promise<boolean> {
  if (envPin(c)) return true;
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

export function accessConfigured(c: { env?: Record<string, unknown> }): boolean {
  const team = c.env?.CF_ACCESS_TEAM_DOMAIN;
  const aud = c.env?.CF_ACCESS_AUD;
  return (
    typeof team === "string" && team.length > 0 &&
    typeof aud === "string" && aud.length > 0 && !aud.startsWith("PREENCHER_")
  );
}

/** Cria o PIN do dono (só a primeira vez; segunda tentativa dá 409). */
export async function setupOwnerPin(
  c: { env?: Record<string, unknown> },
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido. Use de 4 a 8 dígitos." };
  const existing = await getOwnerAuth(tenant);
  if (existing?.pin_hash) return { ok: false, error: "PIN já criado para esta empresa." };
  if (envPin(c)) return { ok: false, error: "PIN já criado para esta empresa." };
  const secret = crypto.randomUUID() + crypto.randomUUID();
  await run(
    `INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET pin_hash = excluded.pin_hash, updated_at = datetime('now')`,
    [tenant, await hashPin(pin), secret],
  );
  return { ok: true };
}

/** Valida o PIN e devolve o token de sessão (24h). */
export async function loginOwnerPin(
  c: { env?: Record<string, unknown> },
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const env = envPin(c);
  if (env) {
    if (pin !== env) return { ok: false, error: "PIN incorreto." };
    const secret = envSecret(c) ?? `facin:${tenant}:${env}`;
    return { ok: true, token: await signOwnerToken(secret, tenant, 24 * 60 * 60) };
  }
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para esta empresa." };
  if (!(await verifyPin(pin, row.pin_hash))) {
    return { ok: false, error: "PIN incorreto." };
  }
  const secret = envSecret(c) ?? row.jwt_secret;
  return { ok: true, token: await signOwnerToken(secret, tenant, 24 * 60 * 60) };
}

type OwnerCtx = { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } };

function bearerToken(c: OwnerCtx): string {
  const auth = c.req?.header?.("authorization") ?? "";
  return auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
}

/**
 * Token da conta (e-mail/senha) ou da sessão por PIN.
 * O segredo é o `jwt_secret` da linha `owner_auth` do tenant resolvido.
 * O `FACIN_JWT_SECRET`, quando existe, também vale: o login por PIN
 * assina com ele. O tenant dentro do token tem de ser o tenant do pedido.
 */
async function claimsFromOwnerToken(c: OwnerCtx, tenant: string, token: string): Promise<OwnerClaims | null> {
  if (!token) return null;
  const row = await getOwnerAuth(tenant);
  const secrets: string[] = [];
  if (row?.jwt_secret) secrets.push(row.jwt_secret);
  const env = envSecret(c);
  if (env && !secrets.includes(env)) secrets.push(env);
  for (const secret of secrets) {
    if (await verifyOwnerToken(token, secret, tenant)) return { tenant, iss: "owner" };
  }
  return null;
}

/**
 * Valida o token do dono de um pedido. Devolve os claims ou null.
 * Ordem: JWT do Access (plano A) -> token da conta ou do PIN -> modo
 * piloto aberto (só quando não há PIN nem Access configurado).
 */
export async function verifyOwner(c: OwnerCtx): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const access = await verifyAccessRequest(c);
  if (access) return { tenant, email: access.email, iss: access.iss };
  const token = bearerToken(c);
  if (!token) {
    if (accessConfigured(c)) return null;
    if (await ownerHasPin(c, tenant)) return null;
    return { tenant };
  }
  return claimsFromOwnerToken(c, tenant, token);
}

/** Guarda de rota do dono: sem login válido, 401. */
export async function requireOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/**
 * Guarda das rotas do dono (`/api/owner/*`).
 *
 * Credencial válida, qualquer uma:
 *   - JWT do Access, quando o header confere com o time e a audiência;
 *   - token da conta ou do PIN, conferido com o `jwt_secret` da linha
 *     `owner_auth` do tenant resolvido (o tenant do token tem de ser esse).
 *
 * Com o Access configurado, a falta de credencial é 401. Não há modo
 * aberto nesse caso: o portão do Access cobre as páginas, e a API segue
 * exigindo login do produto. Sem Access configurado, vale o piloto
 * (token quando há PIN; aberto só enquanto o PIN não existe).
 */
export async function requireOwnerStrict(c: OwnerCtx): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const access = await verifyAccessRequest(c);
  if (access) return { tenant, email: access.email, iss: access.iss };
  const token = bearerToken(c);
  if (token) return claimsFromOwnerToken(c, tenant, token);
  if (accessConfigured(c)) return null;
  return verifyOwner(c);
}

/** Decodifica o token (sem verificar) para ler o tenant — usado no login Google. */
export function parseOwnerToken(token: string): { tenant?: string; email?: string } | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(
      new TextDecoder().decode(
        Uint8Array.from(atob(padded + "=".repeat((4 - (padded.length % 4)) % 4)), (ch) => ch.charCodeAt(0)),
      ),
    ) as { tenant?: string; email?: string };
    return payload;
  } catch {
    return null;
  }
}
