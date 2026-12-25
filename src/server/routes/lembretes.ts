/**
 * Fila de WhatsApp MANUAL — rotas do dono.
 *
 * GET /api/lembretes — a fila do tenant, com o link wa.me pronto.
 * POST /api/lembretes/gerar — regera a fila de uma solicitação (idempotente).
 * POST /api/lembretes/:id/enviado — o dono tocou "Enviar no WhatsApp".
 */
import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { getSettings, nomeVisivel } from "../lib/settings.ts";
import {
  listarFila, gerarFilaParaSolicitacao, carregarSolicitacaoFila, marcarFilaEnviada,
} from "../lib/lembretes.ts";

export const lembretesRoutes = new Hono();

async function guard(c: Parameters<typeof requireOwner>[0]) {
  return (await requireOwner(c)) !== null;
}

lembretesRoutes.get("/api/lembretes", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const fila = await listarFila(tenant);
  return c.json({ fila });
});

lembretesRoutes.post("/api/lembretes/gerar", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { solicitacao_id?: number } | null;
  const solicitacaoId = Number(body?.solicitacao_id ?? 0);
  if (!Number.isInteger(solicitacaoId) || solicitacaoId <= 0) {
    return c.json({ error: "Informe a solicitação." }, 400);
  }
  const settings = await getSettings(tenant);
  const sol = await carregarSolicitacaoFila(tenant, solicitacaoId);
  if (!sol) return c.json({ error: "Solicitação não encontrada." }, 404);
  const total = await gerarFilaParaSolicitacao(
    tenant, await nomeVisivel(tenant, c.env as Record<string, unknown>, settings), sol, settings.lembrete_janelas,
  );
  return c.json({ ok: true, total });
});

lembretesRoutes.post("/api/lembretes/:id/enviado", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const ok = await marcarFilaEnviada(tenant, Number(c.req.param("id")));
  if (!ok) return c.json({ error: "Item não encontrado." }, 404);
  return c.json({ ok: true });
});
