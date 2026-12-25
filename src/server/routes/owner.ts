/**
 * Rotas do dono — painel, PIN, solicitações (orçamento, aprovação, visita,
 * execução, conclusão), agenda de visitas, cadastros e caixa.
 *
 * O PIN (setup/login/status) é público por necessidade; o resto passa
 * pela guarda do index.ts e exige o token do dono do próprio tenant.
 * O login por PIN tem limite de tentativas por tenant e por IP.
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner, requireOwnerStrict, setupOwnerPin, loginOwnerPin, ownerHasPin, criarPinDaConta, trocarPin } from "../lib/auth.ts";
import {
  LIMITE_CONTA, LIMITE_IP, ipDoPedido, tentar, limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { getSettings, nomeVisivel } from "../lib/settings.ts";
import { createSolicitacao, agendarSolicitacao } from "../lib/create-solicitacao.ts";
import {
  getSolicitacao, listSolicitacoes, listSolicitacoesForDate, listSolicitacoesForCliente,
  caixaDoDia, resumoDoDia, agendaDoDia, canTransition, statusLabel,
  enviarOrcamento, aprovarSolicitacao, confirmarSinal, iniciarExecucao, concluirSolicitacao,
  cancelarSolicitacao, type TransicaoResult,
} from "../lib/bookings.ts";
import {
  carregarSolicitacaoFila, gerarFilaParaSolicitacao, cancelarFilaPendente, limparFilaPendente, type TipoFila,
} from "../lib/lembretes.ts";
import { digitsOnly, isValidPhoneBR } from "../../shared/format.ts";
import { ensureSeeded } from "../seed.ts";

export const ownerRoutes = new Hono();

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function guard(c: Parameters<typeof requireOwner>[0]) {
  const owner = await requireOwner(c);
  if (!owner) return null;
  return owner;
}

type Ctx = { env?: unknown };

/** Atualiza a fila de WhatsApp da solicitação depois de uma mudança. */
async function atualizarFila(c: Ctx, tenant: string, id: number, limpar?: TipoFila[]): Promise<void> {
  if (limpar) await limparFilaPendente(tenant, id, limpar);
  const settings = await getSettings(tenant);
  const sol = await carregarSolicitacaoFila(tenant, id);
  if (sol) {
    await gerarFilaParaSolicitacao(
      tenant, await nomeVisivel(tenant, c.env as Record<string, unknown>, settings), sol, settings.lembrete_janelas,
    );
  }
}

/* ---------- PIN do dono ---------- */

// Com o token do dono, o setup cria o primeiro PIN de uma empresa que entra
// pela conta, e só com a senha da conta do dono (`senha`). Sem token, só o
// suporte (header `x-facin-suporte`) cria um PIN: o do piloto `default` ou de
// uma empresa sem PIN. Sem token e sem o segredo, 404.
ownerRoutes.post("/api/owner/setup", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string; senha?: string; email?: string } | null;
  const pin = String(body?.pin ?? "");
  if (await requireOwner(c as never)) {
    const espera = await tentar([[`trocapin:${tenant}`, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
    if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
    const result = await criarPinDaConta(tenant, pin, { senha: body?.senha, email: body?.email });
    if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
    await limparTentativas(`trocapin:${tenant}`);
    return c.json({ ok: true, token: result.token });
  }
  const result = await setupOwnerPin(c as never, tenant, pin);
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  return c.json({ ok: true });
});

ownerRoutes.post("/api/owner/login", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const chaveConta = `pin:${tenant}`;
  // Conta a tentativa ANTES de conferir o PIN (numa instrução só do D1):
  // pedidos em paralelo não passam do limite, e cada bloqueio seguido dobra.
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await loginOwnerPin(c, tenant, String(body?.pin ?? ""));
  if (!result.ok) return c.json({ error: result.error }, 401);
  await limparTentativas(chaveConta);
  return c.json({ ok: true, token: result.token, tenant });
});

/**
 * Troca (ou tira, com `pin_novo` vazio) o PIN. Token do dono E o PIN atual
 * ou a senha da conta do dono (sem PIN ainda: só a senha). Devolve um token novo: os
 * antigos caem junto com o PIN velho.
 */
ownerRoutes.post("/api/owner/pin", async (c) => {
  const tenant = tenantId(c);
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as {
    pin_novo?: string; pin_atual?: string; email?: string; senha?: string;
  } | null;
  // Chave própria da troca: errar a confirmação aqui não trava o login por PIN.
  const espera = await tentar([[`trocapin:${tenant}`, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await trocarPin(tenant, {
    pinNovo: String(body?.pin_novo ?? ""), pinAtual: body?.pin_atual, email: body?.email, senha: body?.senha,
  });
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  await limparTentativas(`trocapin:${tenant}`);
  return c.json({ ok: true, token: result.token });
});

ownerRoutes.get("/api/owner/status", async (c) => {
  const tenant = tenantId(c);
  const hasPin = await ownerHasPin(c, tenant);
  return c.json({ tenant, hasPin });
});

ownerRoutes.get("/api/owner/me", async (c) => {
  const owner = await requireOwnerStrict(c as never);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  return c.json({ tenant: owner.tenant, iss: owner.iss ?? null });
});

/* ---------- Resumo, caixa e agenda ---------- */

ownerRoutes.get("/api/owner/resumo", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const resumo = await resumoDoDia(tenant, data);
  const settings = await getSettings(tenant);
  const shopName = await nomeVisivel(tenant, c.env as Record<string, unknown>, settings);
  return c.json({ ...resumo, shopName });
});

ownerRoutes.get("/api/owner/caixa", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  return c.json(await caixaDoDia(tenant, data));
});

/** Agenda de visitas por dia e (opcional) por prestador, com endereço e telefone. */
ownerRoutes.get("/api/owner/agenda", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const prestadorId = Number(c.req.query("prestador_id") ?? 0) || 0;
  const visitas = await agendaDoDia(tenant, data, prestadorId);
  const prestadores = await query<{ id: number; name: string; title: string }>(
    "SELECT id, name, title FROM prestadores WHERE tenant_id = ? ORDER BY name", [tenant],
  );
  const porPrestador = prestadores
    .filter((p) => prestadorId === 0 || p.id === prestadorId)
    .map((p) => ({ ...p, visitas: visitas.filter((v) => v.prestador_id === p.id) }));
  return c.json({ data, visitas, por_prestador: porPrestador });
});

/* ---------- Solicitações ---------- */

ownerRoutes.get("/api/owner/solicitacoes", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data");
  const status = c.req.query("status") ?? "";
  const clienteId = Number(c.req.query("cliente_id") ?? 0);
  let rows;
  if (data) {
    rows = await listSolicitacoesForDate(tenant, data);
    if (status) rows = rows.filter((r) => r.status === status);
  } else if (clienteId > 0) {
    rows = await listSolicitacoesForCliente(tenant, clienteId);
    if (status) rows = rows.filter((r) => r.status === status);
  } else {
    rows = await listSolicitacoes(tenant, { status: status || undefined });
  }
  return c.json({ solicitacoes: rows });
});

ownerRoutes.get("/api/owner/solicitacoes/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const sol = await getSolicitacao(tenant, Number(c.req.param("id")));
  if (!sol) return c.json({ error: "Solicitação não encontrada." }, 404);
  const fila = await query(
    "SELECT id, tipo, janela_min, status, enviar_apos FROM lembretes_fila WHERE tenant_id = ? AND solicitacao_id = ? ORDER BY id",
    [tenant, sol.id],
  );
  return c.json({ ...sol, status_label: statusLabel(sol.status), fila });
});

ownerRoutes.post("/api/owner/solicitacoes", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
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
    origem: "painel",
  });
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400);
  return c.json({ ok: true, id: result.solicitacaoId, identifier: result.identifier, status: "solicitado" }, 201);
});

function respond(c: { json: (b: unknown, s?: number) => Response }, result: TransicaoResult): Response {
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  return c.json({ ok: true, solicitacao: result.solicitacao });
}

/** Orçamento: descrição + valor. Gera a mensagem de orçamento na fila. */
ownerRoutes.post("/api/owner/solicitacoes/:id/orcamento", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { descricao?: string; valor?: number } | null;
  const result = await enviarOrcamento(tenant, id, String(body?.descricao ?? ""), Number(body?.valor ?? 0));
  if (result.ok) await atualizarFila(c, tenant, id, ["orcamento"]);
  return respond(c as never, result);
});

/** Marca (ou remarca) a visita: prestador, data e hora. */
ownerRoutes.post("/api/owner/solicitacoes/:id/agendar", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { prestador_id?: number; data?: string; hora?: string } | null;
  const result = await agendarSolicitacao(tenant, id, {
    prestadorId: body?.prestador_id, data: body?.data, hora: body?.hora,
  });
  if (result.ok) await atualizarFila(c, tenant, id, ["confirmacao", "lembrete"]);
  return respond(c as never, result);
});

/**
 * Transição de status. Um passo por vez, na ordem do fluxo:
 * solicitado -> orcamento_enviado -> aprovado -> agendado -> em_execucao -> concluido;
 * cancelado a partir de qualquer status não final.
 */
ownerRoutes.patch("/api/owner/solicitacoes/:id/status", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as {
    status?: string; forma_pagamento?: string; descricao?: string; valor?: number;
    prestador_id?: number; data?: string; hora?: string;
  } | null;
  const to = String(body?.status ?? "");
  const sol = await getSolicitacao(tenant, id);
  if (!sol) return c.json({ error: "Solicitação não encontrada." }, 404);
  if (!canTransition(sol.status, to)) {
    return c.json({ error: `Não dá para mudar de "${statusLabel(sol.status)}" para "${statusLabel(to)}".` }, 400);
  }
  let result: TransicaoResult;
  switch (to) {
    case "orcamento_enviado":
      result = await enviarOrcamento(tenant, id, String(body?.descricao ?? ""), Number(body?.valor ?? 0));
      if (result.ok) await atualizarFila(c, tenant, id, ["orcamento"]);
      break;
    case "aprovado":
      result = await aprovarSolicitacao(tenant, id, (c.env ?? {}) as Record<string, unknown>);
      if (result.ok) await atualizarFila(c, tenant, id, ["orcamento"]);
      break;
    case "agendado":
      result = await agendarSolicitacao(tenant, id, {
        prestadorId: body?.prestador_id, data: body?.data, hora: body?.hora,
      });
      if (result.ok) await atualizarFila(c, tenant, id, ["confirmacao", "lembrete"]);
      break;
    case "em_execucao":
      result = await iniciarExecucao(tenant, id);
      break;
    case "concluido":
      result = await concluirSolicitacao(tenant, id, String(body?.forma_pagamento ?? ""));
      if (result.ok) await cancelarFilaPendente(tenant, id);
      break;
    case "cancelado":
      result = await cancelarSolicitacao(tenant, id);
      if (result.ok) await cancelarFilaPendente(tenant, id);
      break;
    default:
      result = { ok: false, error: "Status inválido.", status: 400 };
  }
  return respond(c as never, result);
});

ownerRoutes.post("/api/owner/solicitacoes/:id/sinal-confirmado", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const result = await confirmarSinal(tenant, id);
  if (result.ok) await limparFilaPendente(tenant, id, ["sinal"]);
  return respond(c as never, result);
});

/* ---------- Cadastros ---------- */

type Normalizer = (body: Record<string, unknown>, isCreate: boolean) => Record<string, unknown> | string;

function crud(
  table: string, cols: string[], required: string[], defaults: Record<string, unknown> = {},
  normalize?: Normalizer, orderBy = "id",
) {
  const r = new Hono();
  r.get("/", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    await ensureSeeded();
    const tenant = tenantId(c);
    const rows = await query(`SELECT * FROM ${table} WHERE tenant_id = ? ORDER BY ${orderBy}`, [tenant]);
    return c.json({ [table]: rows });
  });
  r.post("/", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    let body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Dados inválidos." }, 400);
    for (const col of required) {
      if (body[col] === undefined || body[col] === null || String(body[col]).trim() === "") {
        return c.json({ error: `Informe ${col}.` }, 400);
      }
    }
    if (normalize) {
      const n = normalize(body, true);
      if (typeof n === "string") return c.json({ error: n }, 400);
      body = n;
    }
    const values = cols.map((col) => body![col] ?? defaults[col] ?? null);
    const res = await run(
      `INSERT INTO ${table} (tenant_id, ${cols.join(", ")}) VALUES (?, ${cols.map(() => "?").join(", ")})`,
      [tenant, ...values],
    );
    return c.json({ ok: true, id: Number(res.lastInsertRowid) }, 201);
  });
  r.put("/:id", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    let body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Dados inválidos." }, 400);
    if (normalize) {
      const n = normalize(body, false);
      if (typeof n === "string") return c.json({ error: n }, 400);
      body = n;
    }
    const present = cols.filter((col) => body![col] !== undefined);
    if (present.length === 0) return c.json({ error: "Nada para atualizar." }, 400);
    await run(
      `UPDATE ${table} SET ${present.map((col) => `${col} = ?`).join(", ")}, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
      [...present.map((col) => body![col]), Number(c.req.param("id")), tenant],
    );
    return c.json({ ok: true });
  });
  r.delete("/:id", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    const tenant = tenantId(c);
    await run(`DELETE FROM ${table} WHERE id = ? AND tenant_id = ?`, [Number(c.req.param("id")), tenant]);
    return c.json({ ok: true });
  });
  return r;
}

const normalizeCliente: Normalizer = (body, isCreate) => {
  const out = { ...body };
  if (out.phone !== undefined || isCreate) {
    const phone = digitsOnly(String(out.phone ?? ""));
    if (!isValidPhoneBR(phone)) return "Informe o telefone com DDD.";
    out.phone = phone;
  }
  if (out.nao_receber_whatsapp !== undefined) out.nao_receber_whatsapp = out.nao_receber_whatsapp ? 1 : 0;
  return out;
};

const normalizeServico: Normalizer = (body, isCreate) => {
  const out = { ...body };
  if (out.price !== undefined) {
    const price = Number(out.price);
    if (!Number.isFinite(price) || price < 0) return "Preço inválido.";
    out.price = price;
    if (price === 0) {
      out.sob_orcamento = 1;
      if (out.unit === undefined) out.unit = "orcamento";
    } else if (out.sob_orcamento === undefined) {
      out.sob_orcamento = 0;
    }
  }
  if (out.sob_orcamento !== undefined) out.sob_orcamento = Number(out.sob_orcamento) === 1 || out.sob_orcamento === true ? 1 : 0;
  if (out.duration !== undefined || isCreate) {
    const d = Number(out.duration ?? 60);
    if (!Number.isInteger(d) || d < 15 || d > 720) return "Duração inválida (15 a 720 min).";
    out.duration = d;
  }
  if (out.unit !== undefined && !["visita", "diaria", "movel", "hora", "orcamento"].includes(String(out.unit))) {
    return "Unidade inválida.";
  }
  return out;
};

const normalizePrestador: Normalizer = (body) => {
  const out = { ...body };
  if (out.comissao_percent !== undefined) {
    const p = Number(out.comissao_percent);
    if (!Number.isFinite(p) || p < 0 || p > 100) return "Comissão inválida (0 a 100%).";
    out.comissao_percent = p;
  }
  return out;
};

ownerRoutes.route("/api/owner/clientes", crud(
  "clientes", ["name", "email", "phone", "endereco", "nao_receber_whatsapp"], ["name", "phone"],
  { email: "", endereco: "", nao_receber_whatsapp: 0 }, normalizeCliente, "name",
));
ownerRoutes.route("/api/owner/prestadores", crud(
  "prestadores", ["name", "email", "title", "color", "comissao_percent"], ["name"],
  { email: "", title: "", color: "#12663D", comissao_percent: 0 }, normalizePrestador, "name",
));
ownerRoutes.route("/api/owner/servicos", crud(
  "servicos", ["name", "description", "duration", "price", "sob_orcamento", "color", "category", "unit"], ["name"],
  { description: "", duration: 60, price: 0, sob_orcamento: 0, color: "#12663D", category: "servico", unit: "visita" },
  normalizeServico,
));

ownerRoutes.get("/api/owner/clientes/:id/solicitacoes", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const clienteId = Number(c.req.param("id"));
  const cliente = await get("SELECT * FROM clientes WHERE id = ? AND tenant_id = ?", [clienteId, tenant]);
  if (!cliente) return c.json({ error: "Cliente não encontrado." }, 404);
  const rows = await listSolicitacoesForCliente(tenant, clienteId);
  return c.json({ cliente, solicitacoes: rows });
});

ownerRoutes.post("/api/owner/clientes/:id/opt-out", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const clienteId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { nao_receber_whatsapp?: boolean } | null;
  const cliente = await get<{ id: number }>("SELECT id FROM clientes WHERE id = ? AND tenant_id = ?", [clienteId, tenant]);
  if (!cliente) return c.json({ error: "Cliente não encontrado." }, 404);
  const optOut = body?.nao_receber_whatsapp ? 1 : 0;
  await run(
    "UPDATE clientes SET nao_receber_whatsapp = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [optOut, clienteId, tenant],
  );
  if (optOut === 1) {
    await run(
      `UPDATE lembretes_fila SET status = 'cancelado'
       WHERE tenant_id = ? AND status = 'pendente'
         AND solicitacao_id IN (SELECT id FROM solicitacoes WHERE tenant_id = ? AND cliente_id = ?)`,
      [tenant, tenant, clienteId],
    );
  }
  return c.json({ ok: true });
});
