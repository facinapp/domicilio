/**
 * Único ponto dos números do PLG do domicílio.
 * Trocar teto ou preço é editar este arquivo.
 *
 * Preços são PROPOSTA até a decisão do dono do facin.
 * Nada aqui cobra o usuário: não há gateway, Pix automático nem webhook.
 *
 * O radar de mercado substitui o teto antigo (40 serviços concluídos)
 * por 10 orçamentos criados no mês. Pacote de volume não entra.
 */
export const PLG = {
  /** Orçamentos novos no mês, no plano grátis. */
  tetoOrcamentosMes: 10,
  /** Aviso no painel a partir desta fração do teto, antes da folga. */
  avisoAPartirDe: 0.8,
  /** Folga depois de bater o teto. Durante ela nada é bloqueado. */
  carenciaHoras: 72,
  /** Pessoas no painel no grátis, antes de usuário extra. */
  usuariosNoGratis: 1,
  /** Dias do mês avulso, quando o suporte registra essa origem. */
  diasMesAvulso: 30,

  /** Proposta. Ainda sem cobrança. */
  precoPlanoMensalCentavos: 2990,
  /** Proposta do anual, expressa por mês. Ainda sem cobrança. */
  precoPlanoAnualMensalCentavos: 2390,
  /** Proposta. Um acesso a mais, por mês, sem trocar de plano. */
  precoUsuarioExtraCentavos: 990,
  /** Proposta. 30 dias dos recursos pagos, com ágio sobre o mês. */
  precoMesAvulsoCentavos: 3990,
} as const;

export const MARCA_FACIN = "Pedido feito pelo facin.app";

export function avisoAPartirDe(): number {
  return Math.ceil(PLG.tetoOrcamentosMes * PLG.avisoAPartirDe);
}
