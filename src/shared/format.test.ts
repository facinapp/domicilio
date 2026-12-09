import test from "node:test";
import assert from "node:assert/strict";
import {
  digitsOnly, formatPhoneBR, isValidPhoneBR, formatDateBR, parseDateBR,
  formatISODateBR, formatTimeBR, isValidTimeBR, formatBRL, isValidDateBR,
  minutesToTime, timeToMinutes, isEnderecoCompleto, unidadeLabel, precoServicoLabel,
} from "./format.ts";

test("format: telefone com máscara e validação com DDD", () => {
  assert.equal(formatPhoneBR("81999998888"), "(81) 99999-8888");
  assert.equal(formatPhoneBR("8133334444"), "(81) 3333-4444");
  assert.equal(isValidPhoneBR("(81) 99999-8888"), true);
  assert.equal(isValidPhoneBR("99999-8888"), false);
  assert.equal(isValidPhoneBR("(00) 99999-8888"), false);
  assert.equal(digitsOnly("(81) 99999-8888"), "81999998888");
});

test("format: datas DD/MM/AAAA e ISO", () => {
  assert.equal(formatDateBR("15012027"), "15/01/2027");
  assert.equal(parseDateBR("15/01/2027"), "2027-01-15");
  assert.equal(parseDateBR("31/02/2027"), null);
  assert.equal(parseDateBR("15-01-2027"), null);
  assert.equal(formatISODateBR("2027-01-15"), "15/01/2027");
  assert.equal(formatISODateBR("invalida"), "");
  assert.equal(isValidDateBR("2027-01-15"), true);
  assert.equal(isValidDateBR("2027-02-31"), false);
  assert.equal(isValidDateBR("15/01/2027"), false);
});

test("format: hora 24h e conversão de minutos", () => {
  assert.equal(formatTimeBR("0830"), "08:30");
  assert.equal(isValidTimeBR("08:30"), true);
  assert.equal(isValidTimeBR("24:00"), false);
  assert.equal(isValidTimeBR("8:30"), false);
  assert.equal(minutesToTime(480), "08:00");
  assert.equal(minutesToTime(125), "02:05");
  assert.equal(timeToMinutes("09:30"), 570);
  assert.equal(timeToMinutes(minutesToTime(1000)), 1000);
});

test("format: dinheiro em R$", () => {
  assert.equal(formatBRL(120), "R$ 120,00");
  assert.equal(formatBRL(13.5), "R$ 13,50");
  assert.equal(formatBRL(1100), "R$ 1.100,00");
});

test("format: endereço completo exige rua e número (ou s/n)", () => {
  assert.equal(isEnderecoCompleto("Rua das Flores, 123, Boa Viagem"), true);
  assert.equal(isEnderecoCompleto("Rua das Flores, s/n, Centro"), true);
  assert.equal(isEnderecoCompleto("Rua das Flores"), false);
  assert.equal(isEnderecoCompleto("Rua 1"), false);
  assert.equal(isEnderecoCompleto(""), false);
});

test("format: preço do serviço por unidade ou sob orçamento", () => {
  assert.equal(unidadeLabel("visita"), "por visita");
  assert.equal(unidadeLabel("diaria"), "a diária");
  assert.equal(precoServicoLabel(120, "visita", 0), "R$ 120,00 por visita");
  assert.equal(precoServicoLabel(180, "diaria", 0), "R$ 180,00 a diária");
  assert.equal(precoServicoLabel(90, "movel", 0), "R$ 90,00 por móvel");
  assert.equal(precoServicoLabel(80, "hora", 0), "R$ 80,00 por hora");
  assert.equal(precoServicoLabel(0, "orcamento", 1), "Sob orçamento");
  assert.equal(precoServicoLabel(100, "visita", 1), "Sob orçamento");
});
