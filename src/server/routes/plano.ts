/**
 * Plano da empresa, uso do mês, relatórios e fechamento.
 * O plano pago vem do thelinkpays (routes/thelinkpays.ts bloqueia o POST
 * do dono) ou do suporte do facin (/api/suporte/plano, com segredo).
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { hashPin } from "../core/cripto.ts";
import { trocarSegredo, pedidoDoSuporte, provarDono, contaDoDono } from "../lib/auth.ts";
import { LIMITE_CONTA, LIMITE_IP, ipDoPedido, tentar, limparTentativas, mensagemBloqueio } from "../core/limite.ts";
import {
  aplicarAcaoPlano, estadoPlano, exigePago, podeNovoUsuario, type AcaoPlano,
} from "../lib/plg.ts";

export const planoRoutes = new Hono();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ACOES = new Set<AcaoPlano>(["pago", "gratis", "mes_avulso", "usuario_extra"]);

planoRoutes.get("/api/owner/plano", async (c) => {
  const estado = await estadoPlano(tenantId(c));
  return c.json(estado);
});

/**
 * Ativação manual do plano pelo suporte do facin (nunca pelo dono).
 * Protegida pelo segredo FACIN_SUPORTE_TOKEN no header `x-facin-suporte`;
 * sem o segredo configurado no Worker, a rota fica desligada (503).
 * A empresa vem de `?tenant=` ou `x-facin-tenant` e tem de existir
 * (o piloto `default` também vale).
 */
planoRoutes.post("/api/suporte/plano", async (c) => {
  const segredo = (c.env as Record<string, unknown> | undefined)?.FACIN_SUPORTE_TOKEN;
  if (typeof segredo !== "string" || !segredo) return c.json({ error: "A ativação manual do plano não está ligada neste ambiente." }, 503);
  // Limite por IP: o segredo é longo, mas não custa nada não deixar testar.
  const espera = await tentar([[`suporte:${ipDoPedido(c)}`, LIMITE_CONTA]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  if (!pedidoDoSuporte(c as never)) return c.json({ error: "Acesso do suporte inválido." }, 401);
  await limparTentativas(`suporte:${ipDoPedido(c)}`);
  const tenant = tenantId(c as never);
  if (tenant !== "default") {
    const existe = await get<{ tenant_id: string }>("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant]).catch(() => null);
    if (!existe) return c.json({ error: "Empresa não encontrada." }, 404);
  }
  const body = await c.req.json().catch(() => null) as { acao?: string } | null;
  const acao = String(body?.acao ?? "") as AcaoPlano;
  if (!ACOES.has(acao)) return c.json({ error: "Ação do plano inválida." }, 400);
  const estado = await aplicarAcaoPlano(tenant, acao);
  return c.json({ ok: true, ...estado });
});

/**
 * Campo do CSV: nome de cliente e de serviço vêm do pedido público, então
 * `=`, `+`, `-` e `@` no começo viram texto (senão o Excel executa como
 * fórmula), e `;`, aspas e quebras de linha não quebram a coluna.
 */
function campoCsv(v: unknown): string {
  let t = String(v ?? "").replace(/[\r\n]+/g, " ").replace(/;/g, ",");
  if (/^[=+\-@\t]/.test(t) && !/^-?\d+([.,]\d+)?$/.test(t)) t = `'${t}`;
  return /"/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

planoRoutes.get("/api/owner/usuarios", async (c) => {
  const tenant = tenantId(c);
  const estado = await estadoPlano(tenant);
  const usuarios = await query<{ id: number; email: string; nome: string }>(
    "SELECT id, email, nome FROM tenant_contas WHERE tenant_id = ? ORDER BY id",
    [tenant],
  );
  const dono = usuarios[0]?.id ?? 0;
  return c.json({
    usuarios: usuarios.map((u) => ({ ...u, dono: u.id === dono })),
    limite: estado.usuarios_limite,
    usados: estado.usuarios,
  });
});

/**
 * Confirmação do dono para mexer na equipe: a senha da conta do dono
 * (`senha_dono`), ou o PIN atual numa empresa sem conta. Um token sozinho
 * (roubado, ou o de alguém da equipe) não põe nem tira ninguém.
 */
async function confirmaDono(
  c: { req: { header: (n: string) => string | undefined } }, tenant: string,
  body: { senha_dono?: string; pin_atual?: string } | null,
): Promise<{ error: string; status: 401 | 429 } | null> {
  const chave = `trocaequipe:${tenant}`;
  const espera = await tentar([[chave, LIMITE_CONTA], [`ip:${ipDoPedido(c as never)}`, LIMITE_IP]]);
  if (espera > 0) return { error: mensagemBloqueio(espera), status: 429 };
  if (!(await provarDono(tenant, { senha: body?.senha_dono, pinAtual: body?.pin_atual }, false))) {
    return { error: "Confirme com a senha da conta do dono.", status: 401 };
  }
  await limparTentativas(chave);
  return null;
}

planoRoutes.post("/api/owner/usuarios", async (c) => {
  const tenant = tenantId(c);
  const porta = await podeNovoUsuario(tenant);
  if (!porta.ok) return c.json({ error: porta.error }, 403);
  const body = await c.req.json().catch(() => null) as {
    email?: string; senha?: string; nome?: string; senha_dono?: string; pin_atual?: string;
  } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  const nome = String(body?.nome ?? "").trim();
  if (!EMAIL_RE.test(email)) return c.json({ error: "E-mail inválido." }, 400);
  if (senha.length < 6) return c.json({ error: "A senha precisa de pelo menos 6 caracteres." }, 400);
  if (nome.length < 2) return c.json({ error: "Informe o nome de quem vai entrar." }, 400);
  const barrado = await confirmaDono(c, tenant, body);
  if (barrado) return c.json({ error: barrado.error }, barrado.status);
  const dupe = await get<{ email: string }>("SELECT email FROM tenant_contas WHERE email = ?", [email]);
  if (dupe) return c.json({ error: "Este e-mail já tem conta." }, 409);
  await run(
    "INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES (?, ?, ?, ?, '')",
    [tenant, email, nome, await hashPin(senha)],
  );
  return c.json({ ok: true }, 201);
});

/**
 * Tira alguém da empresa. Só o dono (senha da conta do dono), e nunca a conta
 * do dono (a mais antiga): quem entrou pela equipe não expulsa o dono. O
 * segredo do token muda: quem saiu perde o acesso na hora, mesmo com um
 * token ainda dentro das 24 h; quem tirou recebe um novo.
 */
planoRoutes.delete("/api/owner/usuarios/:id", async (c) => {
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: "Usuário inválido." }, 400);
  const conta = await get<{ id: number }>("SELECT id FROM tenant_contas WHERE id = ? AND tenant_id = ?", [id, tenant]);
  if (!conta) return c.json({ error: "Usuário não encontrado." }, 404);
  const dono = await contaDoDono(tenant);
  if (!dono || dono.id === id) return c.json({ error: "A conta do dono não sai da empresa." }, 400);
  const body = await c.req.json().catch(() => null) as { senha_dono?: string } | null;
  const barrado = await confirmaDono(c, tenant, body);
  if (barrado) return c.json({ error: barrado.error }, barrado.status);
  await run("DELETE FROM tenant_contas WHERE id = ? AND tenant_id = ?", [id, tenant]);
  return c.json({ ok: true, token: await trocarSegredo(tenant) });
});

function periodo(c: { req: { query: (n: string) => string | undefined } }): { de: string; ate: string } | { error: string } {
  const de = String(c.req.query("de") ?? "");
  const ate = String(c.req.query("ate") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(de) || !/^\d{4}-\d{2}-\d{2}$/.test(ate) || de > ate) {
    return { error: "Informe o período com datas válidas." };
  }
  return { de, ate };
}

planoRoutes.get("/api/owner/relatorios", async (c) => {
  const tenant = tenantId(c);
  const trava = await exigePago(tenant);
  if (trava) return c.json({ error: trava }, 403);
  const janela = periodo(c);
  if ("error" in janela) return c.json({ error: janela.error }, 400);
  const { de, ate } = janela;
  const porPrestador = await query(
    `SELECT COALESCE(NULLIF(p.name, ''), 'Sem prestador') as nome,
            COUNT(*) as servicos, COALESCE(SUM(s.total), 0) as receita
     FROM solicitacoes s
     LEFT JOIN prestadores p ON p.id = s.prestador_id AND p.tenant_id = s.tenant_id
     WHERE s.tenant_id = ? AND s.status = 'concluido' AND s.scheduled_date >= ? AND s.scheduled_date <= ?
     GROUP BY s.prestador_id
     ORDER BY receita DESC`,
    [tenant, de, ate],
  );
  const porServico = await query(
    `SELECT COALESCE(NULLIF(sv.name, ''), 'Serviço') as nome,
            COUNT(*) as servicos, COALESCE(SUM(s.total), 0) as receita
     FROM solicitacoes s
     LEFT JOIN servicos sv ON sv.id = s.servico_id AND sv.tenant_id = s.tenant_id
     WHERE s.tenant_id = ? AND s.status = 'concluido' AND s.scheduled_date >= ? AND s.scheduled_date <= ?
     GROUP BY s.servico_id
     ORDER BY receita DESC`,
    [tenant, de, ate],
  );
  const taxas = await get<{ enviados: number; aprovados: number }>(
    `SELECT
       SUM(CASE WHEN status != 'solicitado' THEN 1 ELSE 0 END) as enviados,
       SUM(CASE WHEN status IN ('aprovado', 'agendado', 'em_execucao', 'concluido') THEN 1 ELSE 0 END) as aprovados
     FROM solicitacoes
     WHERE tenant_id = ? AND date(created_at) >= ? AND date(created_at) <= ?`,
    [tenant, de, ate],
  );
  const enviados = Number(taxas?.enviados ?? 0);
  const aprovados = Number(taxas?.aprovados ?? 0);
  return c.json({
    de, ate, por_prestador: porPrestador, por_servico: porServico,
    enviados, aprovados,
    taxa_aprovacao: enviados > 0 ? Math.round((aprovados / enviados) * 1000) / 10 : 0,
  });
});

planoRoutes.get("/api/owner/caixa/periodo", async (c) => {
  const tenant = tenantId(c);
  const trava = await exigePago(tenant);
  if (trava) return c.json({ error: trava }, 403);
  const janela = periodo(c);
  if ("error" in janela) return c.json({ error: janela.error }, 400);
  return c.json(await fecharPeriodo(tenant, janela.de, janela.ate));
});

planoRoutes.get("/api/owner/caixa/exportar", async (c) => {
  const tenant = tenantId(c);
  const trava = await exigePago(tenant);
  if (trava) return c.json({ error: trava }, 403);
  const janela = periodo(c);
  if ("error" in janela) return c.json({ error: janela.error }, 400);
  const linhas = await lancamentos(tenant, janela.de, janela.ate);
  const cabeca = "data;cliente;servico;prestador;valor;forma;comissao";
  const corpo = linhas.map((l) =>
    [l.scheduled_date, l.cliente, l.servico, l.prestador, l.total, l.forma_pagamento, l.comissao_valor]
      .map(campoCsv).join(";"),
  );
  const csv = `\uFEFF${[cabeca, ...corpo].join("\n")}\n`;
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="caixa-${janela.de}-a-${janela.ate}.csv"`,
    },
  });
});

async function lancamentos(tenant: string, de: string, ate: string) {
  return query<{
    scheduled_date: string; cliente: string; servico: string; prestador: string;
    total: number; forma_pagamento: string; comissao_valor: number;
  }>(
    `SELECT s.scheduled_date,
            COALESCE(c.name, '') as cliente,
            COALESCE(sv.name, '') as servico,
            COALESCE(p.name, '') as prestador,
            s.total, COALESCE(s.forma_pagamento, '') as forma_pagamento, s.comissao_valor
     FROM solicitacoes s
     LEFT JOIN clientes c ON c.id = s.cliente_id AND c.tenant_id = s.tenant_id
     LEFT JOIN servicos sv ON sv.id = s.servico_id AND sv.tenant_id = s.tenant_id
     LEFT JOIN prestadores p ON p.id = s.prestador_id AND p.tenant_id = s.tenant_id
     WHERE s.tenant_id = ? AND s.status = 'concluido' AND s.scheduled_date >= ? AND s.scheduled_date <= ?
     ORDER BY s.scheduled_date, s.id`,
    [tenant, de, ate],
  );
}

async function fecharPeriodo(tenant: string, de: string, ate: string) {
  const linhas = await lancamentos(tenant, de, ate);
  let total = 0;
  let comissao = 0;
  const porForma: Record<string, number> = {};
  const porPrestador = new Map<string, { prestador: string; servicos: number; receita: number; comissao: number }>();
  for (const l of linhas) {
    total += l.total;
    comissao += l.comissao_valor;
    const forma = l.forma_pagamento || "não informado";
    porForma[forma] = (porForma[forma] ?? 0) + l.total;
    const atual = porPrestador.get(l.prestador) ?? { prestador: l.prestador || "Sem prestador", servicos: 0, receita: 0, comissao: 0 };
    atual.servicos += 1;
    atual.receita += l.total;
    atual.comissao += l.comissao_valor;
    porPrestador.set(l.prestador, atual);
  }
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return {
    de, ate,
    total: r2(total),
    comissao: r2(comissao),
    liquido: r2(total - comissao),
    servicos: linhas.length,
    por_forma: porForma,
    por_prestador: [...porPrestador.values()].map((p) => ({
      ...p, receita: r2(p.receita), comissao: r2(p.comissao),
    })),
    lancamentos: linhas,
  };
}
