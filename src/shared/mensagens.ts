/**
 * Mensagens por WhatsApp — disparo manual via wa.me, sem API paga.
 *
 * O facin NÃO envia sozinho: o dono toca "Enviar no WhatsApp" e o WhatsApp
 * abre no celular dele, com a mensagem pronta, pelo número da empresa.
 * Funções puras, usadas pelo servidor e pelo painel.
 */
import { digitsOnly, formatBRL } from "./format.ts";

/** Primeiro nome — o que entra no lugar de {nome} na mensagem. */
export function primeiroNome(nome: string): string {
  return (nome ?? "").trim().split(/\s+/)[0] ?? "";
}

/** Troca {nome} pelo primeiro nome do cliente. Sem {nome}, devolve o texto. */
export function renderMensagem(template: string, nome: string): string {
  return (template ?? "").replace(/\{nome\}/g, primeiroNome(nome));
}

/**
 * Dígitos do telefone prontos para o wa.me: DDI 55 + DDD + número.
 * Sem DDD (só 8/9 dígitos) ou curto demais, devolve "" — sem link quebrado.
 */
export function normalizePhoneWaMe(phone: string): string {
  const d = digitsOnly(phone);
  if (d.length === 10 || d.length === 11) return `55${d}`;
  if (d.length === 12 || d.length === 13) return d.startsWith("55") ? d : "";
  return "";
}

/** Link wa.me que abre a conversa com a mensagem pronta para enviar. */
export function waMeLink(phone: string, message: string): string {
  const digits = normalizePhoneWaMe(phone);
  if (!digits) return "";
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

/** Data AAAA-MM-DD em DD/MM/AAAA, sem depender do locale. */
export function formatDataBR(dateISO: string): string {
  const [y, m, d] = (dateISO ?? "").split("-");
  return d && m && y ? `${d}/${m}/${y}` : dateISO;
}

export interface VisitaMessageOpts {
  shopName: string;
  clientName: string;
  serviceName: string;
  prestadorName: string;
  date: string; // AAAA-MM-DD
  startTime: string; // HH:MM
  endereco: string;
}

/**
 * ORÇAMENTO que o dono envia ao cliente depois de olhar o pedido: o que
 * vai ser feito e quanto custa. A visita só é marcada depois do "pode
 * fazer" do cliente.
 */
export function orcamentoMessage(opts: {
  shopName: string;
  clientName: string;
  serviceName: string;
  identifier: string;
  descricao: string;
  valor: number;
}): string {
  return (
    `Oi, ${primeiroNome(opts.clientName)}, tudo bem? Aqui é da ${opts.shopName}.\n` +
    `Orçamento do pedido ${opts.identifier} (${opts.serviceName}):\n` +
    `${opts.descricao}\n` +
    `Valor: ${formatBRL(opts.valor)}.\n` +
    `Se estiver de acordo, responda "aprovado" e a gente marca a visita.`
  );
}

/** SINAL via Pix, depois da aprovação, quando a empresa pede sinal. */
export function sinalMessage(opts: {
  shopName: string;
  clientName: string;
  identifier: string;
  valor: number;
  pix: string;
}): string {
  return (
    `Oi, ${primeiroNome(opts.clientName)}. Orçamento ${opts.identifier} aprovado, obrigado.\n` +
    `Para garantir o horário, o sinal é de ${formatBRL(opts.valor)} via Pix. Código copia e cola:\n` +
    `${opts.pix}\n` +
    `Assim que cair, a ${opts.shopName} confirma a visita.`
  );
}

/** CONFIRMAÇÃO da visita marcada: dia, hora, prestador e endereço. */
export function confirmacaoVisitaMessage(opts: VisitaMessageOpts): string {
  return (
    `Oi, ${primeiroNome(opts.clientName)}. Visita confirmada com a ${opts.shopName}:\n` +
    `${opts.serviceName} com ${opts.prestadorName}, dia ${formatDataBR(opts.date)} às ${opts.startTime}.\n` +
    `Endereço: ${opts.endereco}.\n` +
    `Qualquer mudança, responde aqui.`
  );
}

/** LEMBRETE da visita, uma janela antes do horário. */
export function lembreteVisitaMessage(opts: VisitaMessageOpts): string {
  return (
    `Oi, ${primeiroNome(opts.clientName)}. Lembrete da visita de ${opts.serviceName} ` +
    `dia ${formatDataBR(opts.date)} às ${opts.startTime}, com ${opts.prestadorName}, ` +
    `no endereço ${opts.endereco}. Até lá. ${opts.shopName}`
  );
}

/** RETORNO para cliente que não chama há um tempo. */
export function retornoMessage(opts: {
  shopName: string;
  clientName: string;
  diasSemVisita: number;
}): string {
  const meses = Math.round(opts.diasSemVisita / 30);
  const tempo = opts.diasSemVisita >= 30
    ? `faz ${meses} ${meses === 1 ? "mês" : "meses"}`
    : `faz ${opts.diasSemVisita} dias`;
  return (
    `Oi, ${primeiroNome(opts.clientName)}. Aqui é da ${opts.shopName}, ${tempo} do último serviço na sua casa. ` +
    `Precisando de algum reparo, limpeza ou montagem, é só responder aqui que a gente marca.`
  );
}
