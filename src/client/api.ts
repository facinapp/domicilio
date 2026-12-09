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

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Erro ${res.status}`);
  }
  return data as T;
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
