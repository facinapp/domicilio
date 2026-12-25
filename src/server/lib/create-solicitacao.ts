/**
 * Criação de solicitação e marcação de visita — a regra central do domicílio.
 *
 * Pedido (público ou pelo painel): valida serviço, nome, telefone com
 * DDD, endereço completo, data e hora desejadas. Resolve o cliente pelo
 * telefone (cria quando não existe, atualiza nome e endereço). O pedido
 * nasce `solicitado` — sem aprovação do orçamento, não ocupa a agenda.
 * O prestador é opcional (0 = a empresa escolhe depois); quando o cliente
 * escolhe um, o horário precisa estar livre na agenda dele.
 *
 * Visita (`agendarSolicitacao`): só a partir de `aprovado` (ou para
 * remarcar uma visita já agendada), com prestador, data e hora, sem
 * sinal pendente e sem conflito na agenda do prestador.
 */
import { get, run } from "../db.ts";
import {
  digitsOnly, isValidDateBR, isValidTimeBR, isValidPhoneBR, isEnderecoCompleto,
  minutesToTime, timeToMinutes,
} from "../../shared/format.ts";
import { nextSolicitacaoIdentifier } from "./identifiers.ts";
import { getSettings, horarioDoDia, isFolga, type Settings } from "./settings.ts";
import { conflitoAgenda, getSolicitacao, type TransicaoResult } from "./bookings.ts";

export interface CreateSolicitacaoInput {
  tenant: string;
  nome: string;
  telefone: string;
  email?: string;
  endereco: string;
  servicoId: number;
  prestadorId?: number;
  data: string;
  hora: string;
  observacoes?: string;
  origem?: string;
  /**
   * Chamado depois de o pedido passar em toda a validação (formulário,
   * serviço, horário livre) e antes de gravar qualquer coisa. A rota pública
   * conta aqui o limite por IP: erro de formulário ou horário ocupado não
   * gasta tentativa. Devolver um erro interrompe sem gravar nada.
   */
  antesDeGravar?: () => Promise<{ error: string; status: number } | null>;
}

export interface CreateSolicitacaoResult {
  ok: boolean;
  error?: string;
  status?: number;
  solicitacaoId?: number;
  identifier?: string;
  clienteId?: number;
  total?: number;
  sobOrcamento?: boolean;
}

export interface ServicoRow {
  id: number;
  name: string;
  duration: number;
  price: number;
  sob_orcamento: number;
  unit: string;
}

export function isPastDateTime(dateISO: string, timeHHMM: string, now: Date): boolean {
  const [y, m, d] = dateISO.split("-").map(Number);
  const [hh, mm] = timeHHMM.split(":").map(Number);
  const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
  return slot.getTime() < now.getTime();
}

/** Fim da visita: início + duração do serviço. */
export function fimDaVisita(hora: string, duracaoMin: number): string {
  return minutesToTime(timeToMinutes(hora) + Math.max(15, duracaoMin || 60));
}

/**
 * Horário dentro do atendimento da empresa, no futuro, com antecedência
 * mínima, e (quando há prestador) fora da folga dele e sem conflito na
 * agenda. Devolve o fim da visita ou o erro.
 */
export async function validarHorarioVisita(opts: {
  tenant: string;
  settings: Settings;
  servico: ServicoRow;
  prestadorId: number;
  data: string;
  hora: string;
  now: Date;
  ignorarId?: number;
  checarAntecedencia?: boolean;
}): Promise<{ ok: true; fim: string } | { ok: false; error: string; status: number }> {
  const { tenant, settings, servico, prestadorId, data, hora, now } = opts;
  if (!isValidDateBR(data)) return { ok: false, error: "Data inválida.", status: 400 };
  if (!isValidTimeBR(hora)) return { ok: false, error: "Hora inválida.", status: 400 };
  const dia = horarioDoDia(settings, data);
  if (!dia) return { ok: false, error: "A empresa não atende neste dia.", status: 400 };
  if (hora < dia.inicio || hora >= dia.fim) {
    return { ok: false, error: `Horário fora do atendimento (${dia.inicio} às ${dia.fim}).`, status: 400 };
  }
  const fim = fimDaVisita(hora, servico.duration);
  if (fim > dia.fim) return { ok: false, error: "O serviço termina depois do fim do atendimento.", status: 400 };
  if (isPastDateTime(data, hora, now)) return { ok: false, error: "Escolha um horário no futuro.", status: 400 };
  if (opts.checarAntecedencia !== false) {
    const [y, m, d] = data.split("-").map(Number);
    const [hh, mm] = hora.split(":").map(Number);
    const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
    if (slot.getTime() - now.getTime() < settings.antecedencia_minima_min * 60 * 1000) {
      return { ok: false, error: `Peça com pelo menos ${settings.antecedencia_minima_min} min de antecedência.`, status: 400 };
    }
  }
  if (prestadorId > 0) {
    if (await isFolga(tenant, prestadorId, data)) {
      return { ok: false, error: "O prestador não atende neste dia.", status: 400 };
    }
    const conflito = await conflitoAgenda(tenant, prestadorId, data, hora, fim, opts.ignorarId ?? 0);
    if (conflito) {
      return {
        ok: false,
        error: `O prestador já tem visita das ${conflito.start_time} às ${conflito.end_time} neste dia.`,
        status: 409,
      };
    }
  }
  return { ok: true, fim };
}

export async function getServico(tenant: string, servicoId: number): Promise<ServicoRow | null> {
  return get<ServicoRow>(
    "SELECT id, name, duration, price, sob_orcamento, unit FROM servicos WHERE id = ? AND tenant_id = ?",
    [servicoId, tenant],
  );
}

export async function createSolicitacao(
  input: CreateSolicitacaoInput,
  now: Date = new Date(),
): Promise<CreateSolicitacaoResult> {
  const tenant = input.tenant;
  const nome = (input.nome ?? "").trim();
  const telefone = digitsOnly(input.telefone ?? "");
  const endereco = (input.endereco ?? "").trim();
  const prestadorId = Number(input.prestadorId ?? 0) || 0;
  if (!Number.isInteger(input.servicoId) || input.servicoId <= 0) return { ok: false, error: "Escolha o serviço.", status: 400 };
  if (nome.length < 2) return { ok: false, error: "Informe o nome completo.", status: 400 };
  if (!isValidPhoneBR(telefone)) return { ok: false, error: "Informe o telefone com DDD.", status: 400 };
  if (!isEnderecoCompleto(endereco)) {
    return { ok: false, error: "Informe o endereço completo: rua, número e bairro.", status: 400 };
  }
  if (!Number.isInteger(prestadorId) || prestadorId < 0) return { ok: false, error: "Prestador inválido.", status: 400 };

  const servico = await getServico(tenant, input.servicoId);
  if (!servico) return { ok: false, error: "Serviço não encontrado.", status: 400 };
  if (prestadorId > 0) {
    const prestador = await get<{ id: number }>(
      "SELECT id FROM prestadores WHERE id = ? AND tenant_id = ?", [prestadorId, tenant],
    );
    if (!prestador) return { ok: false, error: "Prestador não encontrado.", status: 400 };
  }

  const settings = await getSettings(tenant);
  const horario = await validarHorarioVisita({
    tenant, settings, servico, prestadorId, data: input.data, hora: input.hora, now,
  });
  if (!horario.ok) return { ok: false, error: horario.error, status: horario.status };
  if (input.antesDeGravar) {
    const barrado = await input.antesDeGravar();
    if (barrado) return { ok: false, error: barrado.error, status: barrado.status };
  }

  let cliente = await get<{ id: number; name: string }>(
    "SELECT id, name FROM clientes WHERE tenant_id = ? AND phone = ?",
    [tenant, telefone],
  );
  if (!cliente) {
    const res = await run(
      "INSERT INTO clientes (tenant_id, name, email, phone, endereco) VALUES (?, ?, ?, ?, ?)",
      [tenant, nome, (input.email ?? "").trim(), telefone, endereco],
    );
    cliente = { id: Number(res.lastInsertRowid), name: nome };
  } else if ((input.origem ?? "pedido_publico") !== "pedido_publico") {
    // Só o dono atualiza a ficha do cliente. Um pedido público com o
    // telefone de um cliente já cadastrado NÃO troca o nome nem o endereço
    // dele (quem sabe o telefone mudaria o endereço da próxima visita); o
    // endereço informado fica só nesta solicitação, para o dono conferir.
    await run(
      "UPDATE clientes SET name = ?, endereco = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [nome, endereco, cliente.id, tenant],
    );
  }

  const sobOrcamento = Number(servico.sob_orcamento) === 1 || !(servico.price > 0);
  const total = sobOrcamento ? 0 : servico.price;
  const identifier = await nextSolicitacaoIdentifier();
  const res = await run(
    `INSERT INTO solicitacoes (tenant_id, identifier, cliente_id, servico_id, prestador_id, scheduled_date, start_time, end_time,
       status, origem, observacoes, endereco_visita, total)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'solicitado', ?, ?, ?, ?)`,
    [tenant, identifier, cliente.id, servico.id, prestadorId, input.data, input.hora, horario.fim,
     input.origem ?? "pedido_publico", (input.observacoes ?? "").trim().slice(0, 500), endereco.slice(0, 300), total],
  );
  return {
    ok: true,
    solicitacaoId: Number(res.lastInsertRowid),
    identifier,
    clienteId: cliente.id,
    total,
    sobOrcamento,
  };
}

/**
 * Marca (ou remarca) a visita: aprovado -> agendado, com prestador, data e
 * hora. Sem os campos, usa os do pedido. Nunca a partir de um pedido sem
 * aprovação; nunca com sinal pendente; nunca em conflito na agenda.
 */
export async function agendarSolicitacao(
  tenant: string,
  id: number,
  opts: { prestadorId?: number; data?: string; hora?: string },
  now: Date = new Date(),
): Promise<TransicaoResult> {
  const sol = await getSolicitacao(tenant, id);
  if (!sol) return { ok: false, error: "Solicitação não encontrada.", status: 404 };
  const remarcar = sol.status === "agendado";
  if (sol.status !== "aprovado" && !remarcar) {
    return { ok: false, error: "A visita só é marcada depois da aprovação do orçamento.", status: 400 };
  }
  if (sol.sinal_status === "pendente") {
    return { ok: false, error: "Confirme o sinal antes de marcar a visita.", status: 400 };
  }
  const prestadorId = Number(opts.prestadorId ?? sol.prestador_id) || 0;
  if (prestadorId <= 0) return { ok: false, error: "Escolha o prestador da visita.", status: 400 };
  const prestador = await get<{ id: number }>(
    "SELECT id FROM prestadores WHERE id = ? AND tenant_id = ?", [prestadorId, tenant],
  );
  if (!prestador) return { ok: false, error: "Prestador não encontrado.", status: 404 };
  const servico = await getServico(tenant, sol.servico_id);
  if (!servico) return { ok: false, error: "Serviço não encontrado.", status: 404 };
  const data = String(opts.data || sol.scheduled_date);
  const hora = String(opts.hora || sol.start_time);
  const settings = await getSettings(tenant);
  const horario = await validarHorarioVisita({
    tenant, settings, servico, prestadorId, data, hora, now, ignorarId: sol.id, checarAntecedencia: false,
  });
  if (!horario.ok) return { ok: false, error: horario.error, status: horario.status };
  await run(
    `UPDATE solicitacoes SET status = 'agendado', prestador_id = ?, scheduled_date = ?, start_time = ?, end_time = ?,
       updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
    [prestadorId, data, hora, horario.fim, id, tenant],
  );
  return { ok: true, solicitacao: await getSolicitacao(tenant, id) };
}
