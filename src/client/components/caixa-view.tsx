import { useState } from "preact/hooks";
import { formatBRL, formatISODateBR } from "../../shared/format";
import { api, type CaixaDia } from "../api";
import { diaSemana, shiftISO, todayISO } from "../dates";
import type { Ir } from "../nav";
import { DayBar, ScreenBody } from "./ui";
import { useLoad } from "./use-load";

const FORMA: Record<string, string> = {
  pix: "Pix",
  dinheiro: "Dinheiro",
  cartao: "Cartão",
  "não informado": "Não informado",
};

export function CaixaView(props: { ir: Ir }) {
  const [data, setData] = useState(todayISO());
  const load = useLoad(() => api<CaixaDia>("GET", `/api/owner/caixa?data=${data}`), [data]);
  const c = load.data;
  const formas = c ? Object.entries(c.por_forma) : [];

  return (
    <section class="fade-up stack">
      <div>
        <p class="eyebrow">Caixa</p>
        <h2 class="title" style={{ margin: "2px 0 0" }}>O que entrou</h2>
      </div>
      <DayBar iso={data} label={`${diaSemana(data)}, ${formatISODateBR(data)}`} onPrev={() => setData(shiftISO(data, -1))} onNext={() => setData(shiftISO(data, 1))} />
      <ScreenBody loading={load.loading} erro={load.erro} onRetry={load.reload}>
        {c && (
          <>
            <div class="card">
              <span class="caption">Total do dia</span>
              <div class="display font-mono">{formatBRL(c.total)}</div>
              <span class="caption">{c.servicos} {c.servicos === 1 ? "serviço concluído" : "serviços concluídos"}</span>
            </div>
            {c.servicos === 0 ? (
              <div class="empty">
                <p class="heading" style={{ margin: "0 0 6px" }}>Nada concluído neste dia</p>
                <p class="body muted" style={{ margin: 0 }}>O caixa soma as visitas marcadas como concluídas, com a forma de pagamento.</p>
              </div>
            ) : (
              <>
                {formas.map(([forma, valor]) => (
                  <div key={forma} class="card row-between">
                    <span>{FORMA[forma] ?? forma}</span>
                    <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(valor)}</span>
                  </div>
                ))}
                <div class="card row-between">
                  <span>Líquido depois da comissão</span>
                  <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(c.liquido)}</span>
                </div>
                {c.sinais > 0 && (
                  <div class="card row-between">
                    <span>Sinais confirmados</span>
                    <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(c.sinais)}</span>
                  </div>
                )}
                <h3 class="heading" style={{ margin: "4px 0 0" }}>Comissão</h3>
                {c.comissao_por_prestador.length === 0 && <p class="caption">Nenhuma comissão neste dia.</p>}
                {c.comissao_por_prestador.map((p) => (
                  <div key={p.prestador_id} class="card">
                    <strong>{p.prestador_name || "Sem prestador"}</strong>
                    <div class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(p.comissao)}</div>
                    <span class="caption">{p.servicos} {p.servicos === 1 ? "serviço" : "serviços"} · faturou {formatBRL(p.faturado)}</span>
                  </div>
                ))}
              </>
            )}
          </>
        )}
      </ScreenBody>
      <button class="btn-secondary" type="button" onClick={() => props.ir({ nome: "caixa-periodo" })}>
        Fechamento do período
      </button>
    </section>
  );
}
