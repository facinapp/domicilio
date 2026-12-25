import test from "node:test";
import assert from "node:assert/strict";
import { buildPixPayload, validatePixPayload, crc16ccitt } from "./core/pix.ts";
import { pixDaLoja, defaultSettings } from "./lib/settings.ts";

test("pix: CRC16-CCITT conhecido e payload válido", () => {
  assert.equal(crc16ccitt("123456789"), "29B1");
  const payload = buildPixPayload({
    chave: "chave-de-teste@exemplo.invalid", nome: "Domicilio Piloto", cidade: "Recife", valor: 60, txid: "SOL-1",
  });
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

test("pix: a chave é da empresa; FACIN_PIX_* do Worker só vale para o piloto", () => {
  const env = { FACIN_PIX_CHAVE: "chave-de-teste", FACIN_PIX_NOME: "Empresa", FACIN_PIX_CIDADE: "Recife" };
  const vazio = defaultSettings();
  assert.equal(pixDaLoja(vazio, "default", undefined, "Piloto"), null);
  assert.deepEqual(pixDaLoja(vazio, "default", env, "Piloto"), { chave: "chave-de-teste", nome: "Empresa", cidade: "Recife" });
  assert.equal(pixDaLoja(vazio, "casa-em-dia", env, "Casa em Dia"), null);
  const propria = { ...vazio, pix_chave: "dona@casaemdia.com", pix_nome: "", pix_cidade: "" };
  assert.deepEqual(pixDaLoja(propria, "casa-em-dia", env, "Casa em Dia"), { chave: "dona@casaemdia.com", nome: "Casa em Dia", cidade: "BRASIL" });
});
