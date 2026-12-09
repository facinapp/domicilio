/**
 * Sinal via Pix e cliente voltando.
 *
 * Tudo manual e sem cobrança automática: o sinal é confirmado à mão pelo
 * dono e o lembrete de retorno é uma mensagem pronta via wa.me (ver
 * lib/lembretes.ts).
 */
import { get, query } from "../db.ts";
import type { SinalTipo } from "./settings.ts";

/** Arredonda reais para centavos, sem erro de ponto flutuante. */
export function arredondarCentavos(valor: number): number {
  return Math.round(valor * 100) / 100;
}

/**
 * Valor do sinal para um total aprovado: fixo (R$) ou percentual do total,
 * limitado ao total. Tipo "nenhum" ou total zerado -> 0.
 */
export function calcularSinal(tipo: SinalTipo, valorConfig: number, total: number): number {
  if (total <= 0) return 0;
  if (tipo === "fixo") return Math.min(arredondarCentavos(valorConfig), total);
  if (tipo === "percentual") return Math.min(arredondarCentavos((total * valorConfig) / 100), total);
  return 0;
}

/** Mês AAAA-MM de uma data AAAA-MM-DD. */
export function mesDe(dataISO: string): string {
  return (dataISO ?? "").slice(0, 7);
}

/** Último serviço concluído de cada cliente — base da lista "Cliente voltando". */
export interface RetornoRow {
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  ultima_visita: string;
  dias_sem_visita: number;
}

export async function listarRetorno(tenant: string, retornoDias: number, hojeISO: string): Promise<RetornoRow[]> {
  const rows = await query<{
    cliente_id: number; cliente_name: string; cliente_phone: string; ultima_visita: string;
  }>(
    `SELECT s.cliente_id, cl.name as cliente_name, cl.phone as cliente_phone,
            MAX(s.scheduled_date) as ultima_visita
     FROM solicitacoes s
     JOIN clientes cl ON cl.id = s.cliente_id AND cl.tenant_id = s.tenant_id
     WHERE s.tenant_id = ? AND s.status = 'concluido'
       AND COALESCE(cl.nao_receber_whatsapp, 0) = 0
     GROUP BY s.cliente_id`,
    [tenant],
  );
  const hoje = new Date(`${hojeISO}T12:00:00`);
  const out: RetornoRow[] = [];
  for (const r of rows) {
    const ultima = new Date(`${r.ultima_visita}T12:00:00`);
    const dias = Math.floor((hoje.getTime() - ultima.getTime()) / (1000 * 60 * 60 * 24));
    if (dias < retornoDias) continue;
    const aberto = await get<{ count: number }>(
      `SELECT COUNT(*) as count FROM solicitacoes
       WHERE tenant_id = ? AND cliente_id = ?
         AND status IN ('solicitado', 'orcamento_enviado', 'aprovado', 'agendado', 'em_execucao')`,
      [tenant, r.cliente_id],
    );
    if ((aberto?.count ?? 0) > 0) continue;
    out.push({
      cliente_id: r.cliente_id,
      cliente_name: r.cliente_name,
      cliente_phone: r.cliente_phone,
      ultima_visita: r.ultima_visita,
      dias_sem_visita: dias,
    });
  }
  return out.sort((a, b) => b.dias_sem_visita - a.dias_sem_visita);
}
