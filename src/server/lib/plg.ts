/**
 * PLG do domicílio.
 *
 * A métrica é o orçamento criado: a primeira vez que a empresa manda
 * descrição e valor. Pedido novo não conta. Conclusão da visita não
 * conta de novo. O mesmo orçamento conta uma vez.
 *
 * No teto do grátis abre uma folga de 72 horas, com tudo funcionando.
 * Depois da folga, só orçamento novo para. Agenda marcada, serviço em
 * andamento, caixa e leitura seguem.
 */
import { get, run } from "../db.ts";
import { MARCA_FACIN, PLG, avisoAPartirDe } from "./plg-config.ts";

export const PLG_SCHEMA = `
CREATE TABLE IF NOT EXISTS tenant_plano (
  tenant_id TEXT PRIMARY KEY,
  plano TEXT NOT NULL DEFAULT 'gratis',
  ativado_em TEXT NOT NULL DEFAULT '',
  origem TEXT NOT NULL DEFAULT '',
  pago_ate TEXT NOT NULL DEFAULT '',
  usuarios_extras INTEGER NOT NULL DEFAULT 0,
  carencia_ate TEXT NOT NULL DEFAULT '',
  carencia_mes TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS uso_mensal (
  tenant_id TEXT NOT NULL,
  mes TEXT NOT NULL,
  orcamentos INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, mes)
);
CREATE TABLE IF NOT EXISTS uso_registro (
  tenant_id TEXT NOT NULL,
  solicitacao_id INTEGER NOT NULL,
  mes TEXT NOT NULL,
  PRIMARY KEY (tenant_id, solicitacao_id)
);
`;

export async function ensurePlgTables(): Promise<void> {
  const partes = PLG_SCHEMA.split(";").map((s) => s.trim()).filter((s) => s.length > 0);
  for (const parte of partes) await run(parte);
}

export function mesSaoPaulo(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const ano = parts.find((p) => p.type === "year")?.value ?? "1970";
  const mes = parts.find((p) => p.type === "month")?.value ?? "01";
  return `${ano}-${mes}`;
}

export function formatarQuandoSP(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

interface PlanoRow {
  plano: string;
  ativado_em: string;
  origem: string;
  pago_ate: string;
  usuarios_extras: number;
  carencia_ate: string;
  carencia_mes: string;
}

export interface EstadoPlano {
  plano: "gratis" | "pago";
  origem: string;
  ativado_em: string;
  pago_ate: string;
  usuarios_extras: number;
  usuarios: number;
  usuarios_limite: number | null;
  mes: string;
  uso: number;
  teto: number | null;
  aviso: boolean;
  carencia: boolean;
  carencia_ate: string;
  carencia_ate_label: string;
  bloqueado: boolean;
  marca: boolean;
  marca_texto: string;
  proposta: {
    plano_mensal_centavos: number;
    plano_anual_mensal_centavos: number;
    usuario_extra_centavos: number;
    mes_avulso_centavos: number;
    nota: string;
  };
}

async function garantirPlano(tenant: string): Promise<void> {
  await run(
    "INSERT OR IGNORE INTO tenant_plano (tenant_id, plano) VALUES (?, 'gratis')",
    [tenant],
  );
}

async function lerRow(tenant: string): Promise<PlanoRow> {
  await garantirPlano(tenant);
  const row = await get<PlanoRow>(
    `SELECT plano, ativado_em, origem, pago_ate, usuarios_extras, carencia_ate, carencia_mes
     FROM tenant_plano WHERE tenant_id = ?`,
    [tenant],
  );
  return row ?? {
    plano: "gratis", ativado_em: "", origem: "", pago_ate: "",
    usuarios_extras: 0, carencia_ate: "", carencia_mes: "",
  };
}

function pagoVigente(row: PlanoRow, now: Date): boolean {
  if (row.plano !== "pago") return false;
  if (row.origem === "mes_avulso" && row.pago_ate) {
    return new Date(row.pago_ate).getTime() > now.getTime();
  }
  return true;
}

async function usoDoMes(tenant: string, mes: string): Promise<number> {
  const row = await get<{ orcamentos: number }>(
    "SELECT orcamentos FROM uso_mensal WHERE tenant_id = ? AND mes = ?",
    [tenant, mes],
  );
  return row?.orcamentos ?? 0;
}

async function contarUsuarios(tenant: string): Promise<number> {
  const row = await get<{ n: number }>(
    "SELECT COUNT(*) as n FROM tenant_contas WHERE tenant_id = ?",
    [tenant],
  );
  return row?.n ?? 0;
}

export async function estadoPlano(tenant: string, now = new Date()): Promise<EstadoPlano> {
  const row = await lerRow(tenant);
  if (row.plano === "pago" && row.origem === "mes_avulso" && row.pago_ate && new Date(row.pago_ate).getTime() <= now.getTime()) {
    await run(
      `UPDATE tenant_plano SET plano = 'gratis', origem = 'manual', pago_ate = '', updated_at = datetime('now')
       WHERE tenant_id = ?`,
      [tenant],
    );
    row.plano = "gratis";
    row.origem = "manual";
    row.pago_ate = "";
  }
  const mes = mesSaoPaulo(now);
  const pago = pagoVigente(row, now);
  const uso = await usoDoMes(tenant, mes);
  const teto = pago ? null : PLG.tetoOrcamentosMes;
  const emCarencia = !pago
    && row.carencia_mes === mes
    && !!row.carencia_ate
    && new Date(row.carencia_ate).getTime() > now.getTime();
  const noTeto = teto !== null && uso >= teto;
  const usuarios = await contarUsuarios(tenant);
  const extras = Math.max(0, Number(row.usuarios_extras) || 0);
  return {
    plano: pago ? "pago" : "gratis",
    origem: row.origem || "",
    ativado_em: row.ativado_em || "",
    pago_ate: row.pago_ate || "",
    usuarios_extras: extras,
    usuarios,
    usuarios_limite: pago ? null : PLG.usuariosNoGratis + extras,
    mes,
    uso,
    teto,
    aviso: !pago && !emCarencia && !noTeto && uso >= avisoAPartirDe(),
    carencia: emCarencia && noTeto,
    carencia_ate: emCarencia ? row.carencia_ate : "",
    carencia_ate_label: emCarencia ? formatarQuandoSP(row.carencia_ate) : "",
    bloqueado: noTeto && !emCarencia,
    marca: !pago,
    marca_texto: MARCA_FACIN,
    proposta: {
      plano_mensal_centavos: PLG.precoPlanoMensalCentavos,
      plano_anual_mensal_centavos: PLG.precoPlanoAnualMensalCentavos,
      usuario_extra_centavos: PLG.precoUsuarioExtraCentavos,
      mes_avulso_centavos: PLG.precoMesAvulsoCentavos,
      nota: "Proposta. Ainda sem cobrança.",
    },
  };
}

/** Primeira emissão do orçamento. Pedido criado e visita concluída não entram. */
export async function contarOrcamento(tenant: string, solicitacaoId: number, now = new Date()): Promise<void> {
  const mes = mesSaoPaulo(now);
  await garantirPlano(tenant);
  const ins = await run(
    "INSERT OR IGNORE INTO uso_registro (tenant_id, solicitacao_id, mes) VALUES (?, ?, ?)",
    [tenant, solicitacaoId, mes],
  );
  if (!ins.changes) return;
  await run(
    `INSERT INTO uso_mensal (tenant_id, mes, orcamentos) VALUES (?, ?, 1)
     ON CONFLICT(tenant_id, mes) DO UPDATE SET orcamentos = orcamentos + 1`,
    [tenant, mes],
  );
  const uso = await usoDoMes(tenant, mes);
  const row = await lerRow(tenant);
  if (!pagoVigente(row, now) && uso >= PLG.tetoOrcamentosMes && row.carencia_mes !== mes) {
    const ate = new Date(now.getTime() + PLG.carenciaHoras * 60 * 60 * 1000).toISOString();
    await run(
      `UPDATE tenant_plano SET carencia_ate = ?, carencia_mes = ?, updated_at = datetime('now') WHERE tenant_id = ?`,
      [ate, mes, tenant],
    );
  }
}

export async function podeNovoOrcamento(
  tenant: string,
  now = new Date(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  const estado = await estadoPlano(tenant, now);
  if (!estado.bloqueado) return { ok: true };
  return {
    ok: false,
    error: "A folga de 72 horas acabou. Orçamento novo fica pausado até o próximo mês ou o registro do plano pago. Visita marcada, serviço em andamento e o caixa seguem abertos.",
  };
}

export async function podeNovoUsuario(tenant: string, now = new Date()): Promise<{ ok: true } | { ok: false; error: string }> {
  const estado = await estadoPlano(tenant, now);
  if (estado.usuarios_limite === null) return { ok: true };
  if (estado.usuarios < estado.usuarios_limite) return { ok: true };
  return {
    ok: false,
    error: "O plano grátis tem 1 pessoa no painel. Dá para registrar mais uma pessoa, ou o plano pago, sem cobrança automática.",
  };
}

export type AcaoPlano = "pago" | "gratis" | "mes_avulso" | "usuario_extra";

export async function aplicarAcaoPlano(tenant: string, acao: AcaoPlano, now = new Date()): Promise<EstadoPlano> {
  await garantirPlano(tenant);
  const iso = now.toISOString();
  if (acao === "pago") {
    await run(
      `UPDATE tenant_plano SET plano = 'pago', origem = 'manual', ativado_em = ?, pago_ate = '', updated_at = datetime('now')
       WHERE tenant_id = ?`,
      [iso, tenant],
    );
  } else if (acao === "gratis") {
    await run(
      `UPDATE tenant_plano SET plano = 'gratis', origem = 'manual', pago_ate = '', updated_at = datetime('now')
       WHERE tenant_id = ?`,
      [tenant],
    );
  } else if (acao === "mes_avulso") {
    const ate = new Date(now.getTime() + PLG.diasMesAvulso * 24 * 60 * 60 * 1000).toISOString();
    await run(
      `UPDATE tenant_plano SET plano = 'pago', origem = 'mes_avulso', ativado_em = ?, pago_ate = ?, updated_at = datetime('now')
       WHERE tenant_id = ?`,
      [iso, ate, tenant],
    );
  } else if (acao === "usuario_extra") {
    await run(
      `UPDATE tenant_plano SET usuarios_extras = usuarios_extras + 1, updated_at = datetime('now') WHERE tenant_id = ?`,
      [tenant],
    );
  }
  return estadoPlano(tenant, now);
}

export async function exigePago(tenant: string, now = new Date()): Promise<string | null> {
  const estado = await estadoPlano(tenant, now);
  if (estado.plano === "pago") return null;
  return "Isso entra no plano pago. No grátis seguem o pedido, o orçamento, a agenda e o caixa do dia.";
}
