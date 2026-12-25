/**
 * Ligação com o thelinkpays: é lá que o plano pago deste app é vendido.
 *
 *  - A conta (account) no thelinkpays é o `tenant_id`. Nunca o e-mail.
 *  - Quem decide o que o grátis libera continua sendo o plano local
 *    (tabela tenant_plano). Este arquivo só sincroniza a linha do tenant:
 *      pago no thelinkpays  -> plano 'pago', origem 'thelinkpays';
 *      grátis no thelinkpays e a linha veio daqui -> volta a 'gratis'.
 *    A ativação manual do suporte (origem 'manual') nunca é desfeita aqui.
 *  - Sem THELINKPAYS_SECRET e THELINKPAYS_URL no Worker, nada muda.
 *  - Se o thelinkpays não responder, a linha fica como está e o erro vai
 *    para o log, sem a chave.
 *
 * O middleware do index.ts chama `configurarThelinkpays(c.env)` a cada
 * pedido, antes das rotas.
 */
import { get, run } from "../db.ts";
import { createThelinkpays, type Thelinkpays, type ThelinkpaysPlan } from "../core/thelinkpays-sdk.ts";

const TABELA = "tenant_plano";

let cliente: Thelinkpays | null = null;
let chaveAtual = "";

export function configurarThelinkpays(env: Record<string, unknown> | undefined): void {
  const secret = typeof env?.THELINKPAYS_SECRET === "string" ? env.THELINKPAYS_SECRET : "";
  const baseUrl = typeof env?.THELINKPAYS_URL === "string" ? env.THELINKPAYS_URL : "";
  const chave = secret && baseUrl ? `${baseUrl}|${secret}` : "";
  if (chave === chaveAtual) return;
  chaveAtual = chave;
  cliente = null;
  if (!chave) return;
  try {
    cliente = createThelinkpays({ secret, baseUrl });
  } catch (err) {
    console.error("thelinkpays: configuração inválida", (err as Error).message);
  }
}

export function thelinkpaysLigado(): boolean {
  return cliente !== null;
}

/** Plano do tenant no thelinkpays, ou null quando desligado ou fora do ar. */
export async function planoThelinkpays(tenant: string): Promise<ThelinkpaysPlan | null> {
  if (!cliente) return null;
  try {
    return await cliente.plan(tenant);
  } catch (err) {
    const e = err as { status?: number; code?: string; message?: string };
    console.error("thelinkpays: plano indisponível", e.status ?? 0, e.code ?? "", e.message ?? "");
    return null;
  }
}

export interface SincronizacaoPlano {
  ligado: boolean;
  /** Plano local depois da sincronização. */
  plano: "gratis" | "pago";
  /** De onde veio o plano local ('manual', 'thelinkpays'...). */
  origem: string;
}

async function linhaLocal(tenant: string): Promise<{ plano: string; origem: string }> {
  const row = await get<{ plano: string; origem: string }>(
    `SELECT plano, origem FROM ${TABELA} WHERE tenant_id = ?`,
    [tenant],
  );
  return { plano: row?.plano ?? "gratis", origem: row?.origem ?? "" };
}

/**
 * Lê o plano no thelinkpays e grava na linha local do tenant.
 * `atualizar` ignora a resposta guardada (volta do pagamento).
 */
export async function sincronizarPlano(tenant: string, atualizar = false): Promise<SincronizacaoPlano> {
  if (atualizar) cliente?.refresh(tenant);
  const remoto = await planoThelinkpays(tenant);
  try {
    if (remoto?.plan === "paid") {
      await run(`INSERT OR IGNORE INTO ${TABELA} (tenant_id) VALUES (?)`, [tenant]);
      await run(
        `UPDATE ${TABELA} SET plano = 'pago', origem = 'thelinkpays' WHERE tenant_id = ? AND plano <> 'pago'`,
        [tenant],
      );
    } else if (remoto?.plan === "free") {
      await run(
        `UPDATE ${TABELA} SET plano = 'gratis' WHERE tenant_id = ? AND plano = 'pago' AND origem = 'thelinkpays'`,
        [tenant],
      );
    }
  } catch (err) {
    console.error("thelinkpays: não consegui gravar o plano", (err as Error).message);
  }
  let local = { plano: "gratis", origem: "" };
  try {
    local = await linhaLocal(tenant);
  } catch { /* tabela ainda não criada: grátis */ }
  return {
    ligado: thelinkpaysLigado(),
    plano: local.plano === "pago" ? "pago" : "gratis",
    origem: local.origem,
  };
}

/** Link de uso único (30 min) para o tenant assinar o plano pago. */
export async function linkDeUpgrade(tenant: string, returnUrl: string): Promise<string | null> {
  if (!cliente) return null;
  return cliente.upgradeUrl(tenant, returnUrl);
}

/**
 * Confere o plano no thelinkpays agora (sem a resposta guardada) e grava a
 * linha local. "desligado": sem thelinkpays no Worker; "indisponivel": ligado
 * mas não respondeu (quem chama decide se recusa).
 */
export async function confirmarPlanoNoThelinkpays(tenant: string): Promise<"desligado" | "indisponivel" | "pago" | "gratis"> {
  if (!cliente) return "desligado";
  cliente.refresh(tenant);
  const remoto = await planoThelinkpays(tenant);
  if (!remoto) return "indisponivel";
  await sincronizarPlano(tenant);
  return remoto.plan === "paid" ? "pago" : "gratis";
}

/**
 * O plano pago que veio do thelinkpays é conferido lá a cada pedido do dono
 * (a resposta fica guardada 1 min no SDK): quem cancela a assinatura volta
 * ao grátis sem precisar abrir a tela Plano. Sem thelinkpays, ou com o pago
 * do suporte, nada muda.
 */
export async function conferirPlanoPago(tenant: string): Promise<void> {
  if (!cliente) return;
  const row = await get<{ plano: string; origem: string }>(
    `SELECT plano, origem FROM ${TABELA} WHERE tenant_id = ?`, [tenant],
  ).catch(() => null);
  if (row?.plano !== "pago" || row.origem !== "thelinkpays") return;
  await sincronizarPlano(tenant);
}
