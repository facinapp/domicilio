/**
 * Rotas públicas — pedido de serviço a domicílio, sem login.
 *
 * Tudo aqui é público por natureza: serviços, preços, prestadores,
 * horários livres e o pedido em si. O tenant vem de `?tenant=` (vitrine)
 * ou do host.
 *
 * O domicílio vai à casa do cliente: nenhuma rota daqui devolve endereço,
 * observações, nome ou telefone de cliente. O cliente consulta, aprova ou
 * cancela o próprio pedido com o código (SOL-N-XXXXXXX) E o telefone juntos; só o
 * telefone não lista pedido nenhum.
 *
 * Limites (core/limite.ts): criar pedido, LIMITE_PUBLICO por IP em cada
 * empresa, contado só depois de o pedido passar na validação (erro de
 * formulário não pesa); consultar, aprovar ou cancelar, LIMITE_CONSULTA por
 * IP em cada empresa. O código público tem final aleatório (SOL-N-XXXXXXX):
 * os códigos antigos, só com o número, não abrem nada por aqui. Empresa que
 * não existe (ou endereço antigo de quem trocou) responde 404 antes de
 * qualquer coisa, sem criar linha.
 */
import { Hono } from "hono";
import { get, query } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { getSettings, horarioDoDia, isFolga, nomeVisivel, fichaEmpresa, pixDaLoja } from "../lib/settings.ts";
import { createSolicitacao, fimDaVisita, getServico } from "../lib/create-solicitacao.ts";
import {
  aprovarSolicitacao, cancelarSolicitacao, conflitoAgenda, getSolicitacaoByIdentifier,
} from "../lib/bookings.ts";
import { carregarSolicitacaoFila, gerarFilaParaSolicitacao, cancelarFilaPendente } from "../lib/lembretes.ts";
import { digitsOnly, isValidPhoneBR, isValidDateBR, minutesToTime, timeToMinutes } from "../../shared/format.ts";
import { estadoPlano } from "../lib/plg.ts";
import { empresaExiste, enderecoNovo } from "../lib/empresa.ts";
import { LIMITE_PUBLICO, LIMITE_CONSULTA, ipDoPedido, tentar, mensagemBloqueio } from "../core/limite.ts";
import { codigoPublicoValido } from "../lib/identifiers.ts";
import { ensureSeeded } from "../seed.ts";

export const publicRoutes = new Hono();

// `?tenant=` inventado: 404 antes de ler plano, uso ou thelinkpays, e antes de
// criar qualquer linha (antes, cada visita criava uma linha de plano).
publicRoutes.use("/api/public/*", async (c, next) => {
  const tenant = tenantId(c);
  if (!(await empresaExiste(tenant))) {
    // Endereço antigo de uma empresa que trocou: diz o novo, não serve nada.
    const novo = await enderecoNovo(tenant);
    return c.json({ error: "Empresa não encontrada.", ...(novo ? { endereco_novo: novo } : {}) }, 404);
  }
  await next();
});

/** Consulta, aprovação e cancelamento por código e telefone: limite por IP em cada empresa. */
async function limiteConsulta(c: Parameters<typeof ipDoPedido>[0]): Promise<number> {
  return tentar([[`consulta:${tenantId(c)}:${ipDoPedido(c)}`, LIMITE_CONSULTA]]);
}

const CODIGO_ANTIGO = "Este código é de um pedido antigo. Fale com a empresa pelo WhatsApp para consultar, aprovar ou cancelar.";

/**
 * Campos de um pedido que a rota pública devolve. Nunca o endereço da
 * visita, as observações, o nome, o telefone ou o id do cliente: quem sabe
 * o código e o telefone vê o serviço, o horário, o orçamento e o Pix do
 * sinal, e mais nada.
 */
function pedidoPublico(s: Record<string, unknown> | null) {
  if (!s) return null;
  return {
    id: s.id,
    identifier: s.identifier,
    status: s.status,
    servico_id: s.servico_id,
    servico_name: s.servico_name ?? "",
    prestador_id: s.prestador_id,
    prestador_name: s.prestador_name ?? "",
    scheduled_date: s.scheduled_date,
    start_time: s.start_time,
    end_time: s.end_time,
    total: s.total,
    orcamento_descricao: s.orcamento_descricao,
    sinal_valor: s.sinal_valor,
    sinal_status: s.sinal_status,
    sinal_pix: s.sinal_status === "pendente" ? s.sinal_pix : "",
  };
}

publicRoutes.get("/api/public/loja", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const ficha = await fichaEmpresa(tenant);
  const plano = await estadoPlano(tenant);
  const nome = await nomeVisivel(tenant, c.env as Record<string, unknown>, settings);
  return c.json({
    tenant,
    nome,
    whatsapp: settings.whatsapp.trim() || ficha.whatsapp,
    marca: plano.marca,
    marca_texto: plano.marca ? plano.marca_texto : "",
    endereco: settings.endereco,
    area_atendimento: settings.area_atendimento,
    horarios: settings.horarios,
    sinal_tipo: settings.sinal_tipo,
    pix: { configurado: pixDaLoja(settings, tenant, c.env as Record<string, unknown>, nome) !== null },
  });
});

publicRoutes.get("/api/public/servicos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    `SELECT id, name, description, duration, price, sob_orcamento, color, category, unit
     FROM servicos WHERE tenant_id = ? ORDER BY id`,
    [tenant],
  );
  return c.json({ servicos: rows });
});

publicRoutes.get("/api/public/prestadores", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    "SELECT id, name, title, color FROM prestadores WHERE tenant_id = ? ORDER BY name",
    [tenant],
  );
  return c.json({ prestadores: rows });
});

/**
 * Horários livres de um dia para um serviço. `prestador_id=0` = qualquer
 * prestador: o horário vale quando algum prestador está livre (ou, sem
 * prestador cadastrado, quando cabe no atendimento). Cada horário traz os
 * prestadores livres — livre = sem folga e sem visita sobreposta.
 */
publicRoutes.get("/api/public/disponibilidade", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const servicoId = Number(c.req.query("servico_id") ?? 0);
  const prestadorId = Number(c.req.query("prestador_id") ?? 0);
  const data = c.req.query("data") ?? "";
  if (!Number.isInteger(servicoId) || servicoId <= 0) return c.json({ error: "Escolha o serviço." }, 400);
  if (!isValidDateBR(data)) return c.json({ error: "Data inválida." }, 400);
  const servico = await getServico(tenant, servicoId);
  if (!servico) return c.json({ error: "Serviço não encontrado." }, 404);
  const settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, data);
  if (!dia) return c.json({ servico, data, horarios: [] });
  const prestadores = prestadorId > 0
    ? await query<{ id: number; name: string }>(
        "SELECT id, name FROM prestadores WHERE id = ? AND tenant_id = ?", [prestadorId, tenant],
      )
    : await query<{ id: number; name: string }>(
        "SELECT id, name FROM prestadores WHERE tenant_id = ? ORDER BY name", [tenant],
      );
  if (prestadorId > 0 && prestadores.length === 0) return c.json({ error: "Prestador não encontrado." }, 404);
  const disponiveis: Array<{ id: number; name: string }> = [];
  for (const p of prestadores) {
    if (!(await isFolga(tenant, p.id, data))) disponiveis.push(p);
  }
  const now = new Date();
  const antecedenciaMs = settings.antecedencia_minima_min * 60 * 1000;
  const inicioMin = timeToMinutes(dia.inicio);
  const fimMin = timeToMinutes(dia.fim);
  const duracao = Math.max(15, servico.duration || 60);
  const passo = Math.max(15, settings.intervalo_min);
  const horarios: Array<{ hora: string; fim: string; prestadores: Array<{ id: number; name: string }> }> = [];
  for (let start = inicioMin; start + duracao <= fimMin; start += passo) {
    const hora = minutesToTime(start);
    const [y, m, d] = data.split("-").map(Number);
    const slot = new Date(y, m - 1, d, Math.floor(start / 60), start % 60, 0, 0);
    if (slot.getTime() - now.getTime() < antecedenciaMs) continue;
    const fim = fimDaVisita(hora, duracao);
    const livres: Array<{ id: number; name: string }> = [];
    for (const p of disponiveis) {
      if (!(await conflitoAgenda(tenant, p.id, data, hora, fim))) livres.push(p);
    }
    const semPrestadorCadastrado = prestadorId === 0 && prestadores.length === 0;
    if (livres.length > 0 || semPrestadorCadastrado) horarios.push({ hora, fim, prestadores: livres });
  }
  return c.json({ servico, data, horarios });
});

publicRoutes.post("/api/public/solicitacoes", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; telefone?: string; email?: string; endereco?: string; servico_id?: number;
    prestador_id?: number; data?: string; hora?: string; observacoes?: string;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const result = await createSolicitacao({
    tenant,
    nome: body.nome ?? "",
    telefone: body.telefone ?? "",
    email: body.email ?? "",
    endereco: body.endereco ?? "",
    servicoId: Number(body.servico_id ?? 0),
    prestadorId: Number(body.prestador_id ?? 0),
    data: String(body.data ?? ""),
    hora: String(body.hora ?? ""),
    observacoes: body.observacoes ?? "",
    origem: "pedido_publico",
    // Por IP em cada empresa, contado só com o pedido já validado. Sem teto
    // por empresa: um teto da loja deixaria qualquer um, de fora, travar os
    // pedidos dela.
    antesDeGravar: async () => {
      const espera = await tentar([[`pub:${tenant}:${ipDoPedido(c)}`, LIMITE_PUBLICO]]);
      return espera > 0 ? { error: mensagemBloqueio(espera), status: 429 } : null;
    },
  });
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400);
  const solicitacao = await getSolicitacaoByIdentifier(tenant, result.identifier!);
  return c.json({
    ok: true,
    identifier: result.identifier,
    status: "solicitado",
    total: result.total,
    sob_orcamento: result.sobOrcamento,
    solicitacao: pedidoPublico(solicitacao as never),
  }, 201);
});

/**
 * O cliente consulta o próprio pedido: código (SOL-N-XXXXXXX) E telefone. Antes
 * bastava o telefone, e a resposta listava endereço, observações e nome de
 * todos os pedidos daquele número — telefone se adivinha, código e
 * telefone juntos, não.
 */
publicRoutes.get("/api/public/minhas-solicitacoes", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const espera = await limiteConsulta(c);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const codigo = String(c.req.query("codigo") ?? "").trim().toUpperCase();
  if (!codigo) return c.json({ error: "Informe o código do pedido e o telefone." }, 400);
  const found = await pedidoDoTelefone(tenant, codigo, c.req.query("telefone") ?? "");
  if ("error" in found) return c.json({ error: found.error }, found.status);
  return c.json({ solicitacoes: [pedidoPublico(found.sol as never)] });
});

async function pedidoDoTelefone(tenant: string, identifier: string, telefoneRaw: string) {
  const telefone = digitsOnly(telefoneRaw ?? "");
  if (!isValidPhoneBR(telefone)) return { error: "Informe o telefone com DDD.", status: 400 as const };
  const codigo = identifier.trim().toUpperCase();
  if (!codigoPublicoValido(codigo)) {
    // Código antigo (só o número, sequencial): não abre nada pela rota pública.
    return { error: /^[A-Z]{1,10}-\d+$/.test(codigo) ? CODIGO_ANTIGO : "Pedido não encontrado.", status: 404 as const };
  }
  const sol = await getSolicitacaoByIdentifier(tenant, codigo);
  if (!sol || digitsOnly(String(sol.cliente_phone ?? "")) !== telefone) {
    return { error: "Pedido não encontrado.", status: 404 as const };
  }
  return { sol };
}

/** O cliente aprova o orçamento pelo link. Sinal (se houver) entra na fila. */
publicRoutes.post("/api/public/solicitacoes/:id/aprovar", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const espera = await limiteConsulta(c);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const body = await c.req.json().catch(() => null) as { telefone?: string } | null;
  const found = await pedidoDoTelefone(tenant, c.req.param("id"), body?.telefone ?? "");
  if ("error" in found) return c.json({ error: found.error }, found.status);
  const result = await aprovarSolicitacao(tenant, found.sol.id, (c.env ?? {}) as Record<string, unknown>);
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400);
  const settings = await getSettings(tenant);
  const fila = await carregarSolicitacaoFila(tenant, found.sol.id);
  if (fila) await gerarFilaParaSolicitacao(tenant, await nomeVisivel(tenant, c.env as Record<string, unknown>, settings), fila, settings.lembrete_janelas);
  const s = result.solicitacao!;
  return c.json({
    ok: true,
    status: s.status,
    sinal_valor: s.sinal_valor,
    sinal_status: s.sinal_status,
    pix_payload: s.sinal_status === "pendente" ? s.sinal_pix : "",
    solicitacao: pedidoPublico(s as never),
  });
});

publicRoutes.post("/api/public/solicitacoes/:id/cancelar", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const espera = await limiteConsulta(c);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const body = await c.req.json().catch(() => null) as { telefone?: string } | null;
  const found = await pedidoDoTelefone(tenant, c.req.param("id"), body?.telefone ?? "");
  if ("error" in found) return c.json({ error: found.error }, found.status);
  if (found.sol.status === "em_execucao") {
    return c.json({ error: "O serviço já começou. Fale com a empresa pelo WhatsApp." }, 400);
  }
  const result = await cancelarSolicitacao(tenant, found.sol.id);
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400);
  await cancelarFilaPendente(tenant, found.sol.id);
  return c.json({ ok: true });
});

publicRoutes.get("/api/public/auth-config", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({
    tenant,
    google: typeof (c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID === "string"
      && !!(c.env as Record<string, unknown>).GOOGLE_CLIENT_ID,
    emailSenha: true,
    pin: true,
    shopName: await nomeVisivel(tenant, c.env as Record<string, unknown>, settings),
  });
});

publicRoutes.get("/api/public/tenant", async (c) => {
  const tenant = tenantId(c);
  const row = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  return c.json({ tenant, nome: row?.nome ?? "", whatsapp: row?.whatsapp ?? "" });
});
