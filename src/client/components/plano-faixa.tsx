import { useEffect, useState } from "preact/hooks";
import { api, type EstadoPlano } from "../api";
import type { Ir } from "../nav";

export function PlanoFaixa(props: { ir: Ir; selo: string }) {
  const [estado, setEstado] = useState<EstadoPlano | null>(null);

  useEffect(() => {
    api<EstadoPlano>("GET", "/api/owner/plano").then(setEstado).catch(() => setEstado(null));
  }, [props.selo]);

  if (!estado) return null;
  const teto = estado.teto ?? estado.uso;
  const pct = estado.teto ? Math.min(100, Math.round((estado.uso / estado.teto) * 100)) : 100;
  const tom = estado.bloqueado ? "stop" : estado.carencia || estado.aviso ? "warn" : "";
  const linha = estado.plano === "pago"
    ? `Plano pago. ${estado.uso} orçamentos neste mês, sem limite.`
    : estado.bloqueado
      ? `Folga encerrada. Orçamento novo pausado. ${estado.uso} orçamentos neste mês.`
      : estado.carencia
        ? `Folga até ${estado.carencia_ate_label}. ${estado.uso} de ${estado.teto} orçamentos.`
        : `${estado.uso} de ${estado.teto} orçamentos neste mês.`;

  return (
    <button type="button" class="plano-faixa" onClick={() => props.ir({ nome: "plano" })}>
      <span class="row-between">
        <span class="caption" style={{ color: "#12663D", fontWeight: 700 }}>
          {estado.plano === "pago" ? "Plano pago" : "Plano grátis"}
        </span>
        <span class="caption">Ver plano</span>
      </span>
      {estado.plano === "gratis" && (
        <span class={`meter ${tom}`} aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
      )}
      <span class="body" style={{ fontSize: 15 }}>{linha}</span>
      {estado.aviso && <span class="caption">Perto do limite. Ao chegar em {teto}, abre uma folga de 72 horas.</span>}
    </button>
  );
}
