/**
 * Configurações da empresa — nome, WhatsApp, área de atendimento,
 * horários, antecedência, intervalo, lembretes, retorno, sinal e o Pix
 * da própria empresa. Também
 * as folgas fixas dos prestadores. Só o dono (guarda do index.ts).
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import {
  getSettings, saveSettings, defaultSettings, parseHorarios,
  parseLembreteJanelas, parseSinalTipo, DIAS_SEMANA, fichaEmpresa, chavePixValida,
} from "../lib/settings.ts";

export const settingsRoutes = new Hono();

async function guard(c: Parameters<typeof requireOwner>[0]) {
  return (await requireOwner(c)) !== null;
}

settingsRoutes.get("/api/settings", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const ficha = await fichaEmpresa(tenant);
  // O campo mostra o nome da empresa mesmo quando configurações.nome
  // ainda está vazio. Gravar (PUT) escreve em configurações.nome.
  if (!settings.nome.trim() && ficha.nome) settings.nome = ficha.nome;
  if (!settings.whatsapp.trim() && ficha.whatsapp) settings.whatsapp = ficha.whatsapp;
  return c.json({ ...settings, dias_semana: DIAS_SEMANA });
});

settingsRoutes.put("/api/settings", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const current = await getSettings(tenant);
  const next = { ...current };
  if (typeof body.nome === "string") next.nome = body.nome.trim().slice(0, 120);
  if (typeof body.whatsapp === "string") next.whatsapp = body.whatsapp.slice(0, 20);
  if (typeof body.endereco === "string") next.endereco = body.endereco.slice(0, 200);
  if (typeof body.area_atendimento === "string") next.area_atendimento = body.area_atendimento.trim().slice(0, 200);
  if (body.antecedencia_minima_min !== undefined) {
    const v = Number(body.antecedencia_minima_min);
    if (!Number.isFinite(v) || v < 0 || v > 60 * 24 * 7) return c.json({ error: "Antecedência inválida." }, 400);
    next.antecedencia_minima_min = Math.floor(v);
  }
  if (body.intervalo_min !== undefined) {
    const v = Number(body.intervalo_min);
    if (!Number.isFinite(v) || v < 15 || v > 240) return c.json({ error: "Intervalo inválido (15 a 240 min)." }, 400);
    next.intervalo_min = Math.floor(v);
  }
  if (body.horarios !== undefined) {
    const parsed = parseHorarios(body.horarios);
    if (!parsed) return c.json({ error: "Horários inválidos." }, 400);
    next.horarios = parsed;
  }
  if (body.lembrete_janelas !== undefined) {
    const parsed = parseLembreteJanelas(body.lembrete_janelas);
    if (!parsed) return c.json({ error: "Janelas de lembrete inválidas." }, 400);
    next.lembrete_janelas = parsed;
  }
  if (body.retorno_dias !== undefined) {
    const v = Number(body.retorno_dias);
    if (!Number.isInteger(v) || v < 1 || v > 730) return c.json({ error: "Dias de retorno inválidos." }, 400);
    next.retorno_dias = v;
  }
  if (body.sinal_tipo !== undefined) {
    const parsed = parseSinalTipo(body.sinal_tipo);
    if (!parsed) return c.json({ error: "Tipo de sinal inválido." }, 400);
    next.sinal_tipo = parsed;
  }
  if (body.sinal_valor !== undefined) {
    const v = Number(body.sinal_valor);
    if (!Number.isFinite(v) || v < 0) return c.json({ error: "Valor do sinal inválido." }, 400);
    if (next.sinal_tipo === "percentual" && v > 100) return c.json({ error: "Percentual do sinal vai de 0 a 100." }, 400);
    next.sinal_valor = v;
  }
  // Pix da própria empresa: CPF/CNPJ, celular +55, e-mail ou chave aleatória.
  if (body.pix_chave !== undefined) {
    const chave = String(body.pix_chave ?? "").trim();
    if (!chavePixValida(chave)) {
      return c.json({ error: "Chave Pix inválida. Use CPF ou CNPJ (só números), celular com +55, e-mail ou a chave aleatória." }, 400);
    }
    next.pix_chave = chave;
  }
  if (typeof body.pix_nome === "string") next.pix_nome = body.pix_nome.trim().slice(0, 25);
  if (typeof body.pix_cidade === "string") next.pix_cidade = body.pix_cidade.trim().slice(0, 15);
  await saveSettings(tenant, next);
  return c.json({ ok: true, settings: next });
});

settingsRoutes.get("/api/settings/folgas", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const rows = await query(
    "SELECT id, prestador_id, dia_semana FROM folgas_prestador WHERE tenant_id = ? ORDER BY prestador_id, dia_semana",
    [tenant],
  );
  return c.json({ folgas: rows });
});

settingsRoutes.post("/api/settings/folgas", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { prestador_id?: number; dia_semana?: number } | null;
  const prestadorId = Number(body?.prestador_id ?? 0);
  const dia = Number(body?.dia_semana ?? -1);
  if (!Number.isInteger(prestadorId) || prestadorId <= 0) return c.json({ error: "Escolha o prestador." }, 400);
  if (!Number.isInteger(dia) || dia < 0 || dia > 6) return c.json({ error: "Dia inválido." }, 400);
  const prestador = await get<{ id: number }>(
    "SELECT id FROM prestadores WHERE id = ? AND tenant_id = ?", [prestadorId, tenant],
  );
  if (!prestador) return c.json({ error: "Prestador não encontrado." }, 404);
  await run(
    "INSERT OR IGNORE INTO folgas_prestador (tenant_id, prestador_id, dia_semana) VALUES (?, ?, ?)",
    [tenant, prestadorId, dia],
  );
  return c.json({ ok: true }, 201);
});

settingsRoutes.delete("/api/settings/folgas/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  await run("DELETE FROM folgas_prestador WHERE id = ? AND tenant_id = ?", [Number(c.req.param("id")), tenant]);
  return c.json({ ok: true });
});

export { defaultSettings };
