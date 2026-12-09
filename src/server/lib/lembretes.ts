/**
 * Fila de WhatsApp MANUAL — padrão de nascimento do facin.
 *
 * NÃO há envio automático aqui: nada de Cloud API, template Meta, cron de
 * envio ou credencial. A fila é uma lista de "toques" do dono: cada linha
 * é uma mensagem pronta que ele envia com 1 toque, abrindo o wa.me no
 * WhatsApp do celular dele, pelo número da própria empresa, sem custo.
 *
 * Tipos (todos por solicitação):
 *   - orcamento: o dono respondeu o pedido com descrição + valor. Reenviar
 *     o orçamento troca a linha pendente pela nova.
 *   - sinal: o cliente aprovou e a empresa pede sinal via Pix (só quando há
 *     chave Pix configurada; sem chave, o sinal fica isento).
 *   - confirmacao: a visita foi marcada (agendado) — dia, hora, prestador
 *     e endereço.
 *   - lembrete: uma janela antes da visita (padrão 1 dia e 2h antes,
 *     configurável). `enviar_apos` é a hora em que o lembrete entra na
 *     lista "Lembretes para enviar".
 *
 * Idempotência: índice único (tenant, solicitação, tipo, janela) — gerar
 * a fila 2x para a mesma solicitação não duplica nenhuma linha.
 * Anti-spam: cliente com `nao_receber_whatsapp` não gera linha nenhuma;
 * cancelado/concluído cancela as linhas pendentes.
 */
import { get, query, run } from "../db.ts";
import {
  waMeLink, orcamentoMessage, sinalMessage, confirmacaoVisitaMessage, lembreteVisitaMessage,
} from "./whatsapp.ts";

export type TipoFila = "orcamento" | "sinal" | "confirmacao" | "lembrete";

export interface FilaItem {
  id: number;
  solicitacao_id: number;
  identifier: string;
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  tipo: TipoFila;
  janela_min: number | null;
  mensagem: string;
  enviar_apos: string;
  status: string;
  whatsapp_link: string;
  scheduled_date: string;
  start_time: string;
}

/** "2027-01-15" + "10:00" menos `minutos` -> "2027-01-14T10:00" (hora local). */
export function dueISO(dateISO: string, startTime: string, minutos: number): string {
  const [y, m, d] = dateISO.split("-").map(Number);
  const [hh, mm] = startTime.split(":").map(Number);
  const dt = new Date(y, m - 1, d, hh, mm - minutos, 0, 0);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}T${p(dt.getHours())}:${p(dt.getMinutes())}`;
}

/** "2027-01-15T10:00" (hora local) -> Date. */
export function parseLocalISO(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value ?? "");
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
}

/** A janela já venceu? (enviar_apos <= agora, comparando como texto ISO local). */
export function janelaVencida(enviarApos: string, agora: Date): boolean {
  const p = (n: number) => String(n).padStart(2, "0");
  const agoraISO = `${agora.getFullYear()}-${p(agora.getMonth() + 1)}-${p(agora.getDate())}T${p(agora.getHours())}:${p(agora.getMinutes())}`;
  return enviarApos <= agoraISO;
}

export interface SolicitacaoFila {
  id: number;
  identifier: string;
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  prestador_name: string;
  servico_name: string;
  scheduled_date: string;
  start_time: string;
  endereco_visita: string;
  status: string;
  total: number;
  orcamento_descricao: string;
  sinal_valor: number;
  sinal_status: string;
  sinal_pix: string;
  nao_receber_whatsapp: number;
}

/** Dados da solicitação prontos para montar as mensagens da fila. */
export async function carregarSolicitacaoFila(tenant: string, solicitacaoId: number): Promise<SolicitacaoFila | null> {
  const row = await get<Record<string, unknown>>(
    `SELECT s.id, s.identifier, s.cliente_id, cl.name as cliente_name, cl.phone as cliente_phone,
            COALESCE(p.name, '') as prestador_name, COALESCE(sv.name, '') as servico_name,
            s.scheduled_date, s.start_time, s.endereco_visita, s.status, s.total,
            s.orcamento_descricao, s.sinal_valor, s.sinal_status, COALESCE(s.sinal_pix, '') as sinal_pix,
            COALESCE(cl.nao_receber_whatsapp, 0) as nao_receber_whatsapp
     FROM solicitacoes s
     LEFT JOIN clientes cl ON cl.id = s.cliente_id AND cl.tenant_id = s.tenant_id
     LEFT JOIN prestadores p ON p.id = s.prestador_id AND p.tenant_id = s.tenant_id
     LEFT JOIN servicos sv ON sv.id = s.servico_id AND sv.tenant_id = s.tenant_id
     WHERE s.id = ? AND s.tenant_id = ?`,
    [solicitacaoId, tenant],
  );
  if (!row) return null;
  return {
    id: row.id as number,
    identifier: (row.identifier as string) || "",
    cliente_id: row.cliente_id as number,
    cliente_name: (row.cliente_name as string) || "",
    cliente_phone: (row.cliente_phone as string) || "",
    prestador_name: (row.prestador_name as string) || "",
    servico_name: (row.servico_name as string) || "",
    scheduled_date: (row.scheduled_date as string) || "",
    start_time: (row.start_time as string) || "",
    endereco_visita: (row.endereco_visita as string) || "",
    status: (row.status as string) || "",
    total: Number(row.total ?? 0),
    orcamento_descricao: (row.orcamento_descricao as string) || "",
    sinal_valor: Number(row.sinal_valor ?? 0),
    sinal_status: (row.sinal_status as string) || "",
    sinal_pix: (row.sinal_pix as string) || "",
    nao_receber_whatsapp: Number(row.nao_receber_whatsapp ?? 0),
  };
}

async function inserirFila(
  tenant: string, solicitacaoId: number, tipo: TipoFila, janela: number, mensagem: string, enviarApos: string | null,
): Promise<void> {
  if (enviarApos === null) {
    await run(
      `INSERT OR IGNORE INTO lembretes_fila (tenant_id, solicitacao_id, tipo, janela_min, mensagem, enviar_apos)
       VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M', 'now', 'localtime'))`,
      [tenant, solicitacaoId, tipo, janela, mensagem],
    );
    return;
  }
  await run(
    `INSERT OR IGNORE INTO lembretes_fila (tenant_id, solicitacao_id, tipo, janela_min, mensagem, enviar_apos)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [tenant, solicitacaoId, tipo, janela, mensagem, enviarApos],
  );
}

/**
 * Gera a fila de uma solicitação de acordo com o status atual:
 *   - orçamento enviado -> 1 orçamento;
 *   - sinal pendente -> 1 sinal com o Pix copia e cola;
 *   - visita agendada / em execução -> 1 confirmação + 1 lembrete por janela.
 * Idempotente (INSERT OR IGNORE no índice único) e silenciosa quando o
 * cliente optou por não receber WhatsApp ou a solicitação já foi
 * cancelada/concluída. Devolve quantas linhas a fila da solicitação tem.
 */
export async function gerarFilaParaSolicitacao(
  tenant: string, shopName: string, sol: SolicitacaoFila, janelasMin: number[],
): Promise<number> {
  if (sol.nao_receber_whatsapp === 1) return contarFila(tenant, sol.id);
  if (sol.status === "cancelado" || sol.status === "concluido") return contarFila(tenant, sol.id);
  if (sol.status === "orcamento_enviado" && sol.orcamento_descricao) {
    await inserirFila(tenant, sol.id, "orcamento", 0, orcamentoMessage({
      shopName,
      clientName: sol.cliente_name,
      serviceName: sol.servico_name || "serviço",
      identifier: sol.identifier,
      descricao: sol.orcamento_descricao,
      valor: sol.total,
    }), null);
  }
  if (sol.sinal_status === "pendente" && sol.sinal_pix && sol.sinal_valor > 0) {
    await inserirFila(tenant, sol.id, "sinal", 0, sinalMessage({
      shopName,
      clientName: sol.cliente_name,
      identifier: sol.identifier,
      valor: sol.sinal_valor,
      pix: sol.sinal_pix,
    }), null);
  }
  if ((sol.status === "agendado" || sol.status === "em_execucao") && sol.scheduled_date && sol.start_time) {
    const base = {
      shopName,
      clientName: sol.cliente_name,
      serviceName: sol.servico_name || "serviço",
      prestadorName: sol.prestador_name || "a equipe",
      date: sol.scheduled_date,
      startTime: sol.start_time,
      endereco: sol.endereco_visita,
    };
    await inserirFila(tenant, sol.id, "confirmacao", 0, confirmacaoVisitaMessage(base), null);
    for (const janela of janelasMin) {
      await inserirFila(
        tenant, sol.id, "lembrete", janela, lembreteVisitaMessage(base),
        dueISO(sol.scheduled_date, sol.start_time, janela),
      );
    }
  }
  return contarFila(tenant, sol.id);
}

async function contarFila(tenant: string, solicitacaoId: number): Promise<number> {
  const count = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM lembretes_fila WHERE tenant_id = ? AND solicitacao_id = ?",
    [tenant, solicitacaoId],
  );
  return count?.count ?? 0;
}

/** Apaga as linhas pendentes de uma solicitação (de um tipo, ou todas). */
export async function limparFilaPendente(tenant: string, solicitacaoId: number, tipos?: TipoFila[]): Promise<void> {
  if (tipos && tipos.length > 0) {
    await run(
      `DELETE FROM lembretes_fila WHERE tenant_id = ? AND solicitacao_id = ? AND status = 'pendente'
       AND tipo IN (${tipos.map(() => "?").join(", ")})`,
      [tenant, solicitacaoId, ...tipos],
    );
    return;
  }
  await run(
    "DELETE FROM lembretes_fila WHERE tenant_id = ? AND solicitacao_id = ? AND status = 'pendente'",
    [tenant, solicitacaoId],
  );
}

/** Cancela as linhas pendentes (solicitação cancelada ou concluída). */
export async function cancelarFilaPendente(tenant: string, solicitacaoId: number): Promise<void> {
  await run(
    "UPDATE lembretes_fila SET status = 'cancelado' WHERE tenant_id = ? AND solicitacao_id = ? AND status = 'pendente'",
    [tenant, solicitacaoId],
  );
}

/** A fila do tenant, com o link wa.me pronto por item. */
export async function listarFila(tenant: string): Promise<FilaItem[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT f.id, f.solicitacao_id, f.tipo, f.janela_min, f.mensagem, f.enviar_apos, f.status,
            s.identifier, s.cliente_id, s.scheduled_date, s.start_time,
            cl.name as cliente_name, cl.phone as cliente_phone
     FROM lembretes_fila f
     JOIN solicitacoes s ON s.id = f.solicitacao_id AND s.tenant_id = f.tenant_id
     LEFT JOIN clientes cl ON cl.id = s.cliente_id AND cl.tenant_id = s.tenant_id
     WHERE f.tenant_id = ? AND f.status IN ('pendente', 'enviado')
     ORDER BY f.enviar_apos ASC, f.id ASC`,
    [tenant],
  );
  return rows.map((r) => {
    const mensagem = (r.mensagem as string) || "";
    return {
      id: r.id as number,
      solicitacao_id: r.solicitacao_id as number,
      identifier: (r.identifier as string) || "",
      cliente_id: (r.cliente_id as number) ?? 0,
      cliente_name: (r.cliente_name as string) || "",
      cliente_phone: (r.cliente_phone as string) || "",
      tipo: (r.tipo as TipoFila) || "lembrete",
      janela_min: (r.janela_min as number | null) ?? null,
      mensagem,
      enviar_apos: (r.enviar_apos as string) || "",
      status: (r.status as string) || "pendente",
      whatsapp_link: waMeLink((r.cliente_phone as string) || "", mensagem),
      scheduled_date: (r.scheduled_date as string) || "",
      start_time: (r.start_time as string) || "",
    };
  });
}

/**
 * Marca um item como enviado pelo dono (ele tocou "Enviar no WhatsApp" e o
 * WhatsApp abriu no celular dele). Não muda o status da solicitação: a
 * aprovação vem do cliente, e a visita só é marcada pelo dono.
 * Devolve false quando o item não existe neste tenant.
 */
export async function marcarFilaEnviada(tenant: string, filaId: number): Promise<boolean> {
  const row = await get<{ id: number }>(
    "SELECT id FROM lembretes_fila WHERE id = ? AND tenant_id = ?",
    [filaId, tenant],
  );
  if (!row) return false;
  await run(
    "UPDATE lembretes_fila SET status = 'enviado', enviado_em = datetime('now') WHERE id = ? AND tenant_id = ?",
    [filaId, tenant],
  );
  return true;
}
