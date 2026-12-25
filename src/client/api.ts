/** Cliente HTTP mínimo do facin-domicilio (fetch + JSON). */

const TOKEN_KEY = "facin_token";
const TENANT_KEY = "facin_tenant";

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null, tenant?: string): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
    if (tenant) localStorage.setItem(TENANT_KEY, tenant);
  } catch { /* sem storage */ }
}

export function getTenant(): string | null {
  try {
    return localStorage.getItem(TENANT_KEY);
  } catch {
    return null;
  }
}

/** O painel da vitrine chega com ?tenant=. Guarda para os próximos pedidos. */
export function captureTenantFromUrl(): void {
  try {
    const q = new URLSearchParams(window.location.search).get("tenant");
    if (q) localStorage.setItem(TENANT_KEY, q);
  } catch { /* sem storage */ }
}

function mensagemStatus(status: number): string {
  if (status === 401) return "Login necessário.";
  if (status === 403) return "Sem permissão para esta empresa.";
  if (status === 404) return "Não encontrado.";
  if (status >= 500) return "O serviço não respondeu. Tente de novo.";
  return "Não foi possível concluir. Tente de novo.";
}

/** Erro de tela sempre em português, mesmo quando a rede fala inglês. */
export function mensagemErro(err: unknown): string {
  const msg = err instanceof Error ? err.message : "";
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(msg)) {
    return "Sem conexão. Tente de novo.";
  }
  if (!msg || /^Erro \d+$/.test(msg)) return "Não foi possível concluir. Tente de novo.";
  return msg;
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const tenant = getTenant();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  if (tenant) headers["x-facin-tenant"] = tenant;
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    throw new Error(mensagemErro(err));
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const apiError = (data as { error?: string }).error;
    throw new Error(apiError || mensagemStatus(res.status));
  }
  return data as T;
}

/** Baixa um arquivo do painel com o mesmo login da API. */
export async function baixarArquivo(path: string, nome: string): Promise<void> {
  const token = getToken();
  const tenant = getTenant();
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (tenant) headers["x-facin-tenant"] = tenant;
  let res: Response;
  try {
    res = await fetch(path, { headers });
  } catch (err) {
    throw new Error(mensagemErro(err));
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error || mensagemStatus(res.status));
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  a.click();
  URL.revokeObjectURL(url);
}

export interface Servico {
  id: number;
  name: string;
  description: string;
  duration: number;
  price: number;
  sob_orcamento: number;
  color: string;
  category: string;
  unit: string;
}

export interface Prestador {
  id: number;
  name: string;
  email?: string;
  title: string;
  color?: string;
  comissao_percent?: number;
}

export interface Cliente {
  id: number;
  name: string;
  email: string;
  phone: string;
  endereco: string;
  nao_receber_whatsapp?: number;
}

export interface Solicitacao {
  id: number;
  identifier: string;
  cliente_id: number;
  servico_id: number;
  prestador_id: number;
  scheduled_date: string;
  start_time: string;
  end_time: string;
  status: string;
  origem: string;
  observacoes: string;
  endereco_visita: string;
  orcamento_descricao: string;
  total: number;
  forma_pagamento: string;
  comissao_valor: number;
  sinal_valor: number;
  sinal_status: string;
  cliente_name?: string;
  cliente_phone?: string;
  servico_name?: string;
  prestador_name?: string;
}

export interface FilaItem {
  id: number;
  solicitacao_id: number;
  identifier: string;
  cliente_name: string;
  cliente_phone: string;
  tipo: string;
  janela_min: number | null;
  mensagem: string;
  enviar_apos: string;
  status: string;
  whatsapp_link: string;
  scheduled_date: string;
  start_time: string;
}

export interface DiaHorario {
  aberto: boolean;
  inicio: string;
  fim: string;
}

export interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  area_atendimento: string;
  antecedencia_minima_min: number;
  intervalo_min: number;
  horarios: Record<string, DiaHorario>;
  lembrete_janelas: number[];
  retorno_dias: number;
  sinal_tipo: string;
  sinal_valor: number;
  pix_chave: string;
  pix_nome: string;
  pix_cidade: string;
  dias_semana?: string[];
}

export interface LojaPublica {
  nome: string;
  whatsapp?: string;
  endereco?: string;
  area_atendimento?: string;
  horarios?: Record<string, DiaHorario>;
  marca?: boolean;
  marca_texto?: string;
}

export interface EstadoPlano {
  plano: "gratis" | "pago";
  origem: string;
  uso: number;
  teto: number | null;
  aviso: boolean;
  carencia: boolean;
  carencia_ate_label: string;
  bloqueado: boolean;
  marca: boolean;
  usuarios: number;
  usuarios_limite: number | null;
  usuarios_extras: number;
  pago_ate: string;
  proposta: {
    plano_mensal_centavos: number;
    plano_anual_mensal_centavos: number;
    usuario_extra_centavos: number;
    mes_avulso_centavos: number;
    nota: string;
  };
}

export interface AgendaVisita {
  id: number;
  cliente_name: string;
  cliente_phone?: string;
  servico_name?: string;
  prestador_name?: string;
  prestador_id?: number;
  start_time: string;
  endereco_visita?: string;
  status: string;
}

export interface CaixaDia {
  total: number;
  por_forma: Record<string, number>;
  comissao_por_prestador: Array<{ prestador_id: number; prestador_name: string; comissao: number; servicos: number; faturado: number }>;
  comissao_total: number;
  liquido: number;
  servicos: number;
  sinais: number;
}

export function statusPillClass(status: string): string {
  if (status === "concluido" || status === "aprovado" || status === "agendado") return "pill pill-ok";
  if (status === "cancelado") return "pill pill-err";
  return "pill pill-warn";
}

export function statusLabel(status: string): string {
  const map: Record<string, string> = {
    solicitado: "Solicitado",
    orcamento_enviado: "Orçamento enviado",
    aprovado: "Aprovado",
    agendado: "Agendado",
    em_execucao: "Em execução",
    concluido: "Concluído",
    cancelado: "Cancelado",
  };
  return map[status] ?? status;
}
