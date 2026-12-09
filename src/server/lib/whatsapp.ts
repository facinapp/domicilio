/**
 * Mensagens de WhatsApp — só texto pronto + link wa.me.
 *
 * REGRA PERMANENTE: não há envio automático de WhatsApp. O app nunca
 * envia sozinho: ele monta a mensagem e abre o wa.me no WhatsApp do
 * celular do dono, pelo número da própria empresa, sem custo e sem conta
 * Business. Os textos vivem em shared/mensagens.ts (usados também pelo
 * painel); ver lib/lembretes.ts para a fila.
 */
export {
  waMeLink,
  orcamentoMessage,
  sinalMessage,
  confirmacaoVisitaMessage,
  lembreteVisitaMessage,
  retornoMessage,
  type VisitaMessageOpts,
} from "../../shared/mensagens.ts";
