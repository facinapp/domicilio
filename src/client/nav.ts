/** Telas do painel. Cada uma é um módulo do domicílio, com nome próprio. */
export type Tela =
  | { nome: "hoje" }
  | { nome: "solicitacoes" }
  | { nome: "solicitacao"; id: number }
  | { nome: "solicitacao-nova" }
  | { nome: "agenda" }
  | { nome: "clientes" }
  | { nome: "cliente"; id: number | "nova" }
  | { nome: "servicos" }
  | { nome: "servico"; id: number | "nova" }
  | { nome: "prestadores" }
  | { nome: "prestador"; id: number | "nova" }
  | { nome: "caixa" }
  | { nome: "caixa-periodo" }
  | { nome: "relatorios" }
  | { nome: "plano" }
  | { nome: "mensagens" }
  | { nome: "voltar" }
  | { nome: "ajustes" }
  | { nome: "menu" };

export type Ir = (tela: Tela) => void;

export const MODULOS: Array<{ tela: Tela; titulo: string; texto: string }> = [
  { tela: { nome: "hoje" }, titulo: "Hoje", texto: "Visitas do dia e o que está esperando você" },
  { tela: { nome: "solicitacoes" }, titulo: "Solicitações", texto: "Pedidos, orçamentos e o andamento de cada um" },
  { tela: { nome: "agenda" }, titulo: "Agenda", texto: "Visitas do dia, com endereço e telefone" },
  { tela: { nome: "clientes" }, titulo: "Clientes", texto: "Quem pede o serviço e onde mora" },
  { tela: { nome: "servicos" }, titulo: "Serviços", texto: "O que você faz e quanto cobra" },
  { tela: { nome: "prestadores" }, titulo: "Prestadores", texto: "Quem vai até a casa do cliente" },
  { tela: { nome: "caixa" }, titulo: "Caixa", texto: "O que entrou no dia e a comissão" },
  { tela: { nome: "relatorios" }, titulo: "Relatórios", texto: "Serviço, receita e aprovação do orçamento" },
  { tela: { nome: "plano" }, titulo: "Plano", texto: "Orçamentos do mês e o que está incluso" },
  { tela: { nome: "mensagens" }, titulo: "Mensagens", texto: "Avisos prontos para o WhatsApp" },
  { tela: { nome: "voltar" }, titulo: "Hora de voltar", texto: "Clientes que estão há tempo sem chamar" },
  { tela: { nome: "ajustes" }, titulo: "Ajustes", texto: "Nome, telefone, endereço e horários" },
];
