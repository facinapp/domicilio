import test from "node:test";
import assert from "node:assert/strict";
import { bindDatabase } from "./db.ts";
import { makeTestDb } from "./test-db.ts";
import { ensureSeeded } from "./seed.ts";
import {
  canTransition, calcularComissao, caixaDoDia, resumoDoDia, statusLabel, conflitoAgenda,
} from "./lib/bookings.ts";
import { run } from "./db.ts";

async function freshDb() {
  const { db } = makeTestDb();
  bindDatabase(db);
  await ensureSeeded();
  return db;
}

test("bookings: máquina de status — transições permitidas e proibidas", () => {
  assert.equal(canTransition("solicitado", "orcamento_enviado"), true);
  assert.equal(canTransition("solicitado", "cancelado"), true);
  assert.equal(canTransition("solicitado", "agendado"), false);
  assert.equal(canTransition("orcamento_enviado", "aprovado"), true);
  assert.equal(canTransition("aprovado", "agendado"), true);
  assert.equal(canTransition("agendado", "em_execucao"), true);
  assert.equal(canTransition("em_execucao", "concluido"), true);
  assert.equal(canTransition("agendado", "concluido"), false);
  assert.equal(canTransition("concluido", "cancelado"), false);
  assert.equal(canTransition("cancelado", "solicitado"), false);
  assert.equal(statusLabel("solicitado"), "Pedido novo");
  assert.equal(statusLabel("orcamento_enviado"), "Orçamento enviado");
  assert.equal(statusLabel("concluido"), "Concluído");
});

test("bookings: comissão arredonda para centavos", () => {
  assert.equal(calcularComissao(120, 30), 36);
  assert.equal(calcularComissao(100, 10), 10);
  assert.equal(calcularComissao(33.33, 30), 10);
  assert.equal(calcularComissao(0, 30), 0);
});

test("bookings: caixa do dia soma só concluídos, por forma e por prestador", async () => {
  await freshDb();
  const date = "2027-01-15";
  await run(
    "INSERT INTO solicitacoes (tenant_id, identifier, cliente_id, servico_id, prestador_id, scheduled_date, start_time, end_time, status, total, forma_pagamento, comissao_valor, endereco_visita) VALUES ('default', 'SOL-1', 1, 1, 1, ?, '08:00', '09:00', 'concluido', 120, 'pix', 36, 'Rua A, 1')",
    [date],
  );
  await run(
    "INSERT INTO solicitacoes (tenant_id, identifier, cliente_id, servico_id, prestador_id, scheduled_date, start_time, end_time, status, total, forma_pagamento, comissao_valor, endereco_visita) VALUES ('default', 'SOL-2', 2, 3, 2, ?, '09:00', '17:00', 'concluido', 180, 'dinheiro', 36, 'Rua B, 2')",
    [date],
  );
  await run(
    "INSERT INTO solicitacoes (tenant_id, identifier, cliente_id, servico_id, prestador_id, scheduled_date, start_time, end_time, status, total, endereco_visita) VALUES ('default', 'SOL-3', 3, 1, 1, ?, '10:00', '11:00', 'agendado', 120, 'Rua C, 3')",
    [date],
  );
  const caixa = await caixaDoDia("default", date);
  assert.equal(caixa.total, 300);
  assert.equal(caixa.por_forma.pix, 120);
  assert.equal(caixa.por_forma.dinheiro, 180);
  assert.equal(caixa.servicos, 2);
  assert.equal(caixa.comissao_por_prestador.length, 2);
  const carlos = caixa.comissao_por_prestador.find((c) => c.prestador_name === "Carlos Ribeiro");
  assert.equal(carlos?.comissao, 36);
  assert.equal(carlos?.servicos, 1);
  const resumo = await resumoDoDia("default", date);
  assert.equal(resumo.total, 3);
  assert.equal(resumo.por_status.concluido, 2);
  assert.equal(resumo.por_status.agendado, 1);
  assert.equal(resumo.receita, caixa.total);
});

test("bookings: conflitoAgenda detecta sobreposição de horário", async () => {
  await freshDb();
  const date = "2027-01-15";
  await run(
    "INSERT INTO solicitacoes (tenant_id, identifier, cliente_id, servico_id, prestador_id, scheduled_date, start_time, end_time, status, total, endereco_visita) VALUES ('default', 'SOL-1', 1, 1, 1, ?, '08:00', '09:30', 'agendado', 120, 'Rua A, 10')",
    [date],
  );
  assert.ok(await conflitoAgenda("default", 1, date, "08:00", "09:30"));
  assert.ok(await conflitoAgenda("default", 1, date, "09:00", "10:00"));
  assert.equal(await conflitoAgenda("default", 1, date, "09:30", "11:00"), null);
  assert.equal(await conflitoAgenda("default", 1, date, "07:00", "08:00"), null);
  assert.equal(await conflitoAgenda("default", 2, date, "08:00", "09:30"), null);
});
