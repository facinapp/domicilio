import test from "node:test";
import assert from "node:assert/strict";
import { buildPixPayload, validatePixPayload, crc16ccitt, pixConfig } from "./lib/pix.ts";

test("pix: CRC16-CCITT conhecido e payload válido", () => {
  assert.equal(crc16ccitt("123456789"), "29B1");
  const payload = buildPixPayload({
    chave: "chave-de-teste@exemplo.invalid", nome: "Domicilio Piloto", cidade: "Recife", valor: 60, txid: "SOL-1",
  });
  assert.ok(payload.startsWith("000201"));
  assert.ok(payload.includes("br.gov.bcb.pix"));
  assert.ok(payload.includes("chave-de-teste@exemplo.invalid"));
  assert.ok(payload.includes("540560.00"));
  assert.ok(validatePixPayload(payload));
  assert.equal(validatePixPayload(payload.slice(0, -4) + "0000"), false);
  assert.equal(validatePixPayload("invalido"), false);
});

test("pix: valor zero não fixa valor no código", () => {
  const payload = buildPixPayload({ chave: "chave-de-teste", nome: "Empresa", valor: 0 });
  assert.ok(!payload.includes("5404"));
  assert.ok(validatePixPayload(payload));
});

test("pix: sem chave, nome e cidade não há Pix configurado", () => {
  assert.equal(pixConfig(undefined), null);
  assert.equal(pixConfig({ FACIN_PIX_CHAVE: "x" }), null);
  const cfg = pixConfig({ FACIN_PIX_CHAVE: "chave-de-teste", FACIN_PIX_NOME: "Empresa", FACIN_PIX_CIDADE: "Recife" });
  assert.deepEqual(cfg, { chave: "chave-de-teste", nome: "Empresa", cidade: "Recife" });
});
