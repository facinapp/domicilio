/** Formatação pt-BR compartilhada entre cliente e servidor (funções puras). */

export function digitsOnly(value: string): string {
  return (value ?? "").replace(/\D/g, "");
}

/**
 * Máscara de telefone brasileiro: (00) 00000-0000.
 * Aceita parcial enquanto o usuário digita; 10 dígitos viram (00) 0000-0000.
 */
export function formatPhoneBR(value: string): string {
  const d = digitsOnly(value).slice(0, 11);
  if (d.length === 0) return "";
  if (d.length <= 2) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

/** Telefone válido para o pedido: DDD + 8 ou 9 dígitos. */
export function isValidPhoneBR(value: string): boolean {
  const d = digitsOnly(value);
  if (d.length !== 10 && d.length !== 11) return false;
  const ddd = Number(d.slice(0, 2));
  return ddd >= 11 && ddd <= 99;
}

/**
 * Máscara de data brasileira: DD/MM/AAAA.
 * Aceita parcial enquanto o usuário digita. Nunca depende do locale do
 * navegador — o input nativo type="date" renderiza MM/DD/AAAA em celular
 * en-US, e 06/12/2026 virava 12 de junho na tela.
 */
export function formatDateBR(value: string): string {
  const d = digitsOnly(value).slice(0, 8);
  if (d.length === 0) return "";
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

/** "DD/MM/AAAA" -> "AAAA-MM-DD", ou null se a data não existir no calendário. */
export function parseDateBR(value: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec((value ?? "").trim());
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || year < 1900 || year > 2100) return null;
  const daysInMonth = new Date(year, month, 0).getDate();
  if (day > daysInMonth) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** "AAAA-MM-DD" -> "DD/MM/AAAA". Vazio/inválido devolve "". */
export function formatISODateBR(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((iso ?? "").trim());
  if (!m) return "";
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/**
 * Máscara de hora 24h: HH:MM. Aceita parcial enquanto o usuário digita.
 * O input nativo type="time" mostra AM/PM em celular en-US.
 */
export function formatTimeBR(value: string): string {
  const d = digitsOnly(value).slice(0, 4);
  if (d.length === 0) return "";
  if (d.length <= 2) return d;
  return `${d.slice(0, 2)}:${d.slice(2)}`;
}

/** Hora 24h válida: HH 00-23, MM 00-59. */
export function isValidTimeBR(value: string): boolean {
  const m = /^(\d{2}):(\d{2})$/.exec((value ?? "").trim());
  if (!m) return false;
  return Number(m[1]) <= 23 && Number(m[2]) <= 59;
}

export function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\u00a0/g, " ");
}

/** Data ISO "AAAA-MM-DD" válida no calendário? */
export function isValidDateBR(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((value ?? "").trim());
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || year < 1900 || year > 2100) return false;
  return day <= new Date(year, month, 0).getDate();
}

/** Minutos desde 00:00 -> "HH:MM" (24h). */
export function minutesToTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** "HH:MM" -> minutos desde 00:00. */
export function timeToMinutes(time: string): number {
  const [h, m] = (time ?? "").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Endereço completo para a visita: pelo menos rua e número (ou "s/n").
 * Sem número, o prestador não acha a casa.
 */
export function isEnderecoCompleto(value: string): boolean {
  const v = (value ?? "").trim();
  if (v.length < 10) return false;
  return /\d/.test(v) || /\bs\/?n\b/i.test(v);
}

/** Unidade de cobrança do serviço, como o cliente lê no preço. */
export function unidadeLabel(unit: string): string {
  switch (unit) {
    case "visita": return "por visita";
    case "diaria": return "a diária";
    case "movel": return "por móvel";
    case "hora": return "por hora";
    case "orcamento": return "sob orçamento";
    default: return "";
  }
}

/** Preço do serviço para a tela: "R$ 120,00 por visita" ou "Sob orçamento". */
export function precoServicoLabel(price: number, unit: string, sobOrcamento: number | boolean): string {
  if (Number(sobOrcamento) === 1 || sobOrcamento === true || !(price > 0)) return "Sob orçamento";
  const u = unidadeLabel(unit);
  return u ? `${formatBRL(price)} ${u}` : formatBRL(price);
}
