/**
 * Solicitações — máquina de status, agenda de visitas, caixa e comissões.
 *
 * Status (único fluxo):
 *   solicitado -> orcamento_enviado -> aprovado -> agendado -> em_execucao -> concluido
 *   qualquer status não final -> cancelado
 *
 * Regras:
 *   - Orçamento: o dono responde com descrição + valor (solicitado ou
 *     orcamento_enviado -> orcamento_enviado). O valor vira o total.
 *   - Sem aprovação, nunca vira visita: agendado só a partir de aprovado.
 *   - Aprovar calcula o sinal pelas configurações. Com chave Pix, o sinal
 *     fica pendente até o dono confirmar à mão; sem chave, fica isento.
 *     Com sinal pendente, a visita não é marcada.
 *   - Agenda: o mesmo prestador não pode ter duas visitas (agendado ou
 *     em_execucao) com horários sobrepostos no mesmo dia.
 *   - Concluir exige forma de pagamento e trava a comissão do prestador.
 */
import { get, query, run } from "../db.ts";
import { formatBRL } from "../../shared/format.ts";
import { getSettings, pixDaLoja, nomeVisivel } from "./settings.ts";
import { calcularSinal } from "./retencao.ts";
import { buildPixPayload } from "../core/pix.ts";
import { parseLocalISO, janelaVencida } from "./lembretes.ts";
import { contarOrcamento, podeNovoOrcamento } from "./plg.ts";

export interface SolicitacaoRow {
  id: number;
  identifier: string;
  cliente_id: number;
  servico_id: number;
  prestador_id: number;
  scheduled_date: string;
  start_time: string;
  end_time: string;
  status: string;
  origem: string;
  observacoes: string;
  endereco_visita: string;
  total: number;
  orcamento_descricao: string;
  forma_pagamento: string;
  comissao_valor: number;
  sinal_valor: number;
  sinal_status: string;
  sinal_pix: string;
  created_at: string;
  cliente_name: string;
  cliente_phone: string;
  servico_name: string;
  servico_unit: string;
  sob_orcamento: number;
  prestador_name: string;
}

export const SOLICITACAO_STATUSES = [
  "solicitado", "orcamento_enviado", "aprovado", "agendado", "em_execucao", "concluido", "cancelado",
] as const;

export type SolicitacaoStatus = (typeof SOLICITACAO_STATUSES)[number];

export const STATUS_LABELS: Record<SolicitacaoStatus, string> = {
  solicitado: "Pedido novo",
  orcamento_enviado: "Orçamento enviado",
  aprovado: "Aprovado",
  agendado: "Visita agendada",
  em_execucao: "Em execução",
  concluido: "Concluído",
  cancelado: "Cancelado",
};

export function statusLabel(status: string): string {
  return STATUS_LABELS[status as SolicitacaoStatus] ?? status;
}

/** Transições permitidas de status. */
export const ALLOWED_TRANSITIONS: Record<SolicitacaoStatus, SolicitacaoStatus[]> = {
  solicitado: ["orcamento_enviado", "cancelado"],
  orcamento_enviado: ["aprovado", "cancelado"],
  aprovado: ["agendado", "cancelado"],
  agendado: ["em_execucao", "cancelado"],
  em_execucao: ["concluido", "cancelado"],
  concluido: [],
  cancelado: [],
};

export function canTransition(from: string, to: string): boolean {
  const allowed = ALLOWED_TRANSITIONS[from as SolicitacaoStatus];
  return allowed ? (allowed as string[]).includes(to) : false;
}

/** Status que ocupam a agenda do prestador. */
export const STATUS_OCUPA_AGENDA = ["agendado", "em_execucao"] as const;

/** [aIni, aFim) e [bIni, bFim) se sobrepõem? Horas "HH:MM" comparam como texto. */
export function intervalosSobrepoem(aIni: string, aFim: string, bIni: string, bFim: string): boolean {
  return aIni < bFim && bIni < aFim;
}

const SOLICITACAO_SELECT = `
  SELECT s.*, c.name as cliente_name, c.phone as cliente_phone,
         sv.name as servico_name, sv.unit as servico_unit, sv.sob_orcamento as sob_orcamento,
         COALESCE(p.name, '') as prestador_name
  FROM solicitacoes s
  LEFT JOIN clientes c ON c.id = s.cliente_id AND c.tenant_id = s.tenant_id
  LEFT JOIN servicos sv ON sv.id = s.servico_id AND sv.tenant_id = s.tenant_id
  LEFT JOIN prestadores p ON p.id = s.prestador_id AND p.tenant_id = s.tenant_id
`;

export async function getSolicitacao(tenant: string, id: number): Promise<SolicitacaoRow | null> {
  const row = await get<SolicitacaoRow>(
    `${SOLICITACAO_SELECT} WHERE s.id = ? AND s.tenant_id = ?`,
    [id, tenant],
  );
  return row ?? null;
}

export async function getSolicitacaoByIdentifier(tenant: string, identifier: string): Promise<SolicitacaoRow | null> {
  const row = await get<SolicitacaoRow>(
    `${SOLICITACAO_SELECT} WHERE s.identifier = ? AND s.tenant_id = ?`,
    [identifier, tenant],
  );
  return row ?? null;
}

export async function listSolicitacoesForDate(tenant: string, dateISO: string): Promise<SolicitacaoRow[]> {
  return query<SolicitacaoRow>(
    `${SOLICITACAO_SELECT} WHERE s.tenant_id = ? AND s.scheduled_date = ? ORDER BY s.start_time, s.id`,
    [tenant, dateISO],
  );
}

export async function listSolicitacoesForCliente(tenant: string, clienteId: number): Promise<SolicitacaoRow[]> {
  return query<SolicitacaoRow>(
    `${SOLICITACAO_SELECT} WHERE s.tenant_id = ? AND s.cliente_id = ? ORDER BY s.scheduled_date DESC, s.start_time DESC`,
    [tenant, clienteId],
  );
}

export async function listSolicitacoes(tenant: string, opts: { status?: string; limit?: number } = {}): Promise<SolicitacaoRow[]> {
  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500);
  if (opts.status) {
    return query<SolicitacaoRow>(
      `${SOLICITACAO_SELECT} WHERE s.tenant_id = ? AND s.status = ?
       ORDER BY s.scheduled_date ASC, s.start_time ASC, s.id ASC LIMIT ${limit}`,
      [tenant, opts.status],
    );
  }
  return query<SolicitacaoRow>(
    `${SOLICITACAO_SELECT} WHERE s.tenant_id = ? ORDER BY s.created_at DESC, s.id DESC LIMIT ${limit}`,
    [tenant],
  );
}

/**
 * Visita que conflita com [inicio, fim) para o prestador no dia, ou null.
 * Só agendado e em_execucao ocupam a agenda; `ignorarId` deixa de fora a
 * própria solicitação (reagendar sem conflitar consigo mesma).
 */
export async function conflitoAgenda(
  tenant: string, prestadorId: number, dateISO: string, inicio: string, fim: string, ignorarId = 0,
): Promise<SolicitacaoRow | null> {
  if (!prestadorId) return null;
  const rows = await query<SolicitacaoRow>(
    `${SOLICITACAO_SELECT} WHERE s.tenant_id = ? AND s.prestador_id = ? AND s.scheduled_date = ?
       AND s.status IN ('agendado', 'em_execucao') AND s.id != ?
     ORDER BY s.start_time`,
    [tenant, prestadorId, dateISO, ignorarId],
  );
  return rows.find((r) => intervalosSobrepoem(inicio, fim, r.start_time, r.end_time)) ?? null;
}

/** Agenda de visitas de um dia, por prestador (opcional), com endereço e telefone. */
export async function agendaDoDia(tenant: string, dateISO: string, prestadorId = 0): Promise<SolicitacaoRow[]> {
  const params: unknown[] = [tenant, dateISO];
  let filtro = "";
  if (prestadorId > 0) {
    filtro = " AND s.prestador_id = ?";
    params.push(prestadorId);
  }
  return query<SolicitacaoRow>(
    `${SOLICITACAO_SELECT} WHERE s.tenant_id = ? AND s.scheduled_date = ?
       AND s.status IN ('agendado', 'em_execucao', 'concluido')${filtro}
     ORDER BY s.prestador_id, s.start_time, s.id`,
    params,
  );
}

/* ---------- Transições ---------- */

export interface TransicaoResult {
  ok: boolean;
  error?: string;
  status?: number;
  solicitacao?: SolicitacaoRow | null;
}

/**
 * Orçamento do dono: descrição + valor. Vale para pedido novo
 * (solicitado) e para revisar um orçamento já enviado.
 */
export async function enviarOrcamento(
  tenant: string, id: number, descricao: string, valor: number,
): Promise<TransicaoResult> {
  const sol = await getSolicitacao(tenant, id);
  if (!sol) return { ok: false, error: "Solicitação não encontrada.", status: 404 };
  if (sol.status !== "solicitado" && sol.status !== "orcamento_enviado") {
    return { ok: false, error: "O orçamento só pode ser enviado antes da aprovação.", status: 400 };
  }
  const texto = (descricao ?? "").trim();
  if (texto.length < 3) return { ok: false, error: "Descreva o que vai ser feito.", status: 400 };
  if (!Number.isFinite(valor) || valor <= 0) return { ok: false, error: "Informe o valor do orçamento.", status: 400 };
  const primeiraVez = sol.status === "solicitado";
  if (primeiraVez) {
    const porta = await podeNovoOrcamento(tenant);
    if (!porta.ok) return { ok: false, error: porta.error, status: 403 };
  }
  const total = Math.round(valor * 100) / 100;
  await run(
    `UPDATE solicitacoes SET status = 'orcamento_enviado', orcamento_descricao = ?, total = ?,
       updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
    [texto.slice(0, 1000), total, id, tenant],
  );
  if (primeiraVez) await contarOrcamento(tenant, id);
  return { ok: true, solicitacao: await getSolicitacao(tenant, id) };
}

/**
 * Aprovação do orçamento (pelo cliente, ou pelo dono quando o cliente
 * aprovou no WhatsApp). Calcula o sinal pelas configurações: com Pix
 * configurado o sinal fica pendente (com o copia e cola pronto); sem
 * chave Pix, isento.
 */
export async function aprovarSolicitacao(
  tenant: string, id: number, env: Record<string, unknown>,
): Promise<TransicaoResult> {
  const sol = await getSolicitacao(tenant, id);
  if (!sol) return { ok: false, error: "Solicitação não encontrada.", status: 404 };
  if (!canTransition(sol.status, "aprovado")) {
    return { ok: false, error: "Só dá para aprovar depois do orçamento enviado.", status: 400 };
  }
  const settings = await getSettings(tenant);
  const sinalValor = calcularSinal(settings.sinal_tipo, settings.sinal_valor, sol.total);
  const pix = pixDaLoja(settings, tenant, env, await nomeVisivel(tenant, env, settings));
  let sinalPix = "";
  if (sinalValor > 0 && pix) {
    sinalPix = buildPixPayload({ ...pix, valor: sinalValor, txid: sol.identifier });
  }
  const sinalStatus = sinalValor > 0 && sinalPix ? "pendente" : "isento";
  await run(
    `UPDATE solicitacoes SET status = 'aprovado', sinal_valor = ?, sinal_status = ?, sinal_pix = ?,
       updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
    [sinalValor, sinalStatus, sinalPix, id, tenant],
  );
  return { ok: true, solicitacao: await getSolicitacao(tenant, id) };
}

/** Sinal recebido: o dono confere o Pix no banco e confirma à mão. */
export async function confirmarSinal(tenant: string, id: number): Promise<TransicaoResult> {
  const sol = await getSolicitacao(tenant, id);
  if (!sol) return { ok: false, error: "Solicitação não encontrada.", status: 404 };
  if (sol.sinal_status !== "pendente") {
    return { ok: false, error: "Esta solicitação não tem sinal pendente.", status: 400 };
  }
  await run(
    "UPDATE solicitacoes SET sinal_status = 'confirmado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [id, tenant],
  );
  return { ok: true, solicitacao: await getSolicitacao(tenant, id) };
}

/** Prestador chegou e começou o serviço. */
export async function iniciarExecucao(tenant: string, id: number): Promise<TransicaoResult> {
  const sol = await getSolicitacao(tenant, id);
  if (!sol) return { ok: false, error: "Solicitação não encontrada.", status: 404 };
  if (!canTransition(sol.status, "em_execucao")) {
    return { ok: false, error: "Só dá para iniciar uma visita agendada.", status: 400 };
  }
  await run(
    "UPDATE solicitacoes SET status = 'em_execucao', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [id, tenant],
  );
  return { ok: true, solicitacao: await getSolicitacao(tenant, id) };
}

/** Comissão do prestador sobre o valor do serviço, travada na conclusão. */
export function calcularComissao(total: number, comissaoPercent: number): number {
  return Math.round(total * (comissaoPercent / 100) * 100) / 100;
}

/** Serviço feito e pago: exige forma de pagamento e trava a comissão. */
export async function concluirSolicitacao(tenant: string, id: number, formaPagamento: string): Promise<TransicaoResult> {
  const sol = await getSolicitacao(tenant, id);
  if (!sol) return { ok: false, error: "Solicitação não encontrada.", status: 404 };
  if (!canTransition(sol.status, "concluido")) {
    return { ok: false, error: "Só dá para concluir um serviço em execução.", status: 400 };
  }
  const forma = (formaPagamento ?? "").trim();
  if (!forma) return { ok: false, error: "Informe a forma de pagamento para concluir.", status: 400 };
  const prestador = await get<{ comissao_percent: number }>(
    "SELECT comissao_percent FROM prestadores WHERE id = ? AND tenant_id = ?",
    [sol.prestador_id, tenant],
  );
  const comissao = calcularComissao(sol.total, prestador?.comissao_percent ?? 0);
  await run(
    `UPDATE solicitacoes SET status = 'concluido', forma_pagamento = ?, comissao_valor = ?,
       updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
    [forma.slice(0, 40), comissao, id, tenant],
  );
  return { ok: true, solicitacao: await getSolicitacao(tenant, id) };
}

export async function cancelarSolicitacao(tenant: string, id: number): Promise<TransicaoResult> {
  const sol = await getSolicitacao(tenant, id);
  if (!sol) return { ok: false, error: "Solicitação não encontrada.", status: 404 };
  if (!canTransition(sol.status, "cancelado")) {
    return { ok: false, error: "Esta solicitação não pode ser cancelada.", status: 400 };
  }
  await run(
    "UPDATE solicitacoes SET status = 'cancelado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [id, tenant],
  );
  return { ok: true, solicitacao: await getSolicitacao(tenant, id) };
}

/* ---------- Caixa e resumo ---------- */

export interface CaixaRow {
  date: string;
  total: number;
  por_forma: Record<string, number>;
  comissao_por_prestador: Array<{ prestador_id: number; prestador_name: string; comissao: number; servicos: number; faturado: number }>;
  comissao_total: number;
  /** Total recebido menos as comissões: o dinheiro no bolso da empresa. */
  liquido: number;
  servicos: number;
  sinais: number;
}

/** Caixa do dia: serviços concluídos na data, por forma de pagamento e por prestador. */
export async function caixaDoDia(tenant: string, dateISO: string): Promise<CaixaRow> {
  const concluidos = await query<{
    total: number; forma_pagamento: string; prestador_id: number; prestador_name: string; comissao_valor: number;
  }>(
    `SELECT s.total, s.forma_pagamento, s.prestador_id, COALESCE(p.name, '') as prestador_name, s.comissao_valor
     FROM solicitacoes s LEFT JOIN prestadores p ON p.id = s.prestador_id AND p.tenant_id = s.tenant_id
     WHERE s.tenant_id = ? AND s.scheduled_date = ? AND s.status = 'concluido'`,
    [tenant, dateISO],
  );
  const sinais = await query<{ valor: number }>(
    `SELECT sinal_valor as valor FROM solicitacoes
     WHERE tenant_id = ? AND scheduled_date = ? AND sinal_status = 'confirmado' AND status != 'cancelado'`,
    [tenant, dateISO],
  );
  const porForma: Record<string, number> = {};
  const comissaoMap = new Map<number, { prestador_name: string; comissao: number; servicos: number; faturado: number }>();
  let total = 0;
  let comissaoTotal = 0;
  for (const row of concluidos) {
    const forma = row.forma_pagamento || "não informado";
    porForma[forma] = (porForma[forma] ?? 0) + row.total;
    total += row.total;
    comissaoTotal += row.comissao_valor;
    const entry = comissaoMap.get(row.prestador_id) ?? { prestador_name: row.prestador_name, comissao: 0, servicos: 0, faturado: 0 };
    entry.comissao += row.comissao_valor;
    entry.servicos += 1;
    entry.faturado += row.total;
    comissaoMap.set(row.prestador_id, entry);
  }
  let sinaisTotal = 0;
  for (const row of sinais) sinaisTotal += row.valor;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return {
    date: dateISO,
    total: r2(total),
    por_forma: Object.fromEntries(Object.entries(porForma).map(([k, v]) => [k, r2(v)])),
    comissao_por_prestador: [...comissaoMap.entries()].map(([id, v]) => ({
      prestador_id: id,
      prestador_name: v.prestador_name,
      comissao: r2(v.comissao),
      servicos: v.servicos,
      faturado: r2(v.faturado),
    })),
    comissao_total: r2(comissaoTotal),
    liquido: r2(total - comissaoTotal),
    servicos: concluidos.length,
    sinais: r2(sinaisTotal),
  };
}

/** Resumo para a aba Hoje: visitas do dia, receita e o que está esperando o dono. */
export async function resumoDoDia(tenant: string, dateISO: string): Promise<{
  date: string;
  total: number;
  por_status: Record<string, number>;
  receita: number;
  visitas: SolicitacaoRow[];
  pendentes: { solicitado: number; orcamento_enviado: number; aprovado: number; sinal_pendente: number };
}> {
  const rows = await listSolicitacoesForDate(tenant, dateISO);
  const porStatus: Record<string, number> = {};
  for (const row of rows) porStatus[row.status] = (porStatus[row.status] ?? 0) + 1;
  const caixa = await caixaDoDia(tenant, dateISO);
  const contagem = await query<{ status: string; count: number }>(
    `SELECT status, COUNT(*) as count FROM solicitacoes
     WHERE tenant_id = ? AND status IN ('solicitado', 'orcamento_enviado', 'aprovado') GROUP BY status`,
    [tenant],
  );
  const sinal = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM solicitacoes WHERE tenant_id = ? AND sinal_status = 'pendente' AND status = 'aprovado'",
    [tenant],
  );
  const pend = Object.fromEntries(contagem.map((c) => [c.status, c.count])) as Record<string, number>;
  return {
    date: dateISO,
    total: rows.filter((r) => r.status !== "cancelado").length,
    por_status: porStatus,
    receita: caixa.total,
    visitas: rows.filter((r) => r.status === "agendado" || r.status === "em_execucao" || r.status === "concluido"),
    pendentes: {
      solicitado: pend.solicitado ?? 0,
      orcamento_enviado: pend.orcamento_enviado ?? 0,
      aprovado: pend.aprovado ?? 0,
      sinal_pendente: sinal?.count ?? 0,
    },
  };
}

/** Formata o caixa do dia em texto (para o painel). */
export function caixaResumoTexto(caixa: CaixaRow): string {
  const formas = Object.entries(caixa.por_forma)
    .map(([forma, valor]) => `${forma}: ${formatBRL(valor)}`)
    .join(", ");
  return `Caixa de ${caixa.date}: ${formatBRL(caixa.total)} (${caixa.servicos} serviços). ${formas}`;
}

export { parseLocalISO, janelaVencida };
