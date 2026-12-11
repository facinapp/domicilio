import { useState } from "preact/hooks";
import { formatBRL, formatISODateBR, parseDateBR } from "../../shared/format";
import { api, mensagemErro } from "../api";
import { todayISO } from "../dates";
import type { Ir } from "../nav";
import { DateInput } from "./date-input";

interface Relatorio {
  por_prestador: Array<{ nome: string; servicos: number; receita: number }>;
  por_servico: Array<{ nome: string; servicos: number; receita: number }>;
  enviados: number;
  aprovados: number;
  taxa_aprovacao: number;
}

function inicioMesBR(): string {
  const iso = todayISO();
  return `01/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

export function RelatoriosView(props: { ir: Ir }) {
  const [de, setDe] = useState(inicioMesBR());
  const [ate, setAte] = useState(formatISODateBR(todayISO()));
  const [dados, setDados] = useState<Relatorio | null>(null);
  const [erro, setErro] = useState("");
  const [travado, setTravado] = useState(false);
  const [loading, setLoading] = useState(false);

  async function ver() {
    const deISO = parseDateBR(de);
    const ateISO = parseDateBR(ate);
    if (!deISO || !ateISO) { setErro("Informe as duas datas."); return; }
    setErro("");
    setTravado(false);
    setLoading(true);
    try {
      const r = await api<Relatorio>("GET", `/api/owner/relatorios?de=${deISO}&ate=${ateISO}`);
      setDados(r);
    } catch (e) {
      const msg = mensagemErro(e);
      setDados(null);
      if (msg.includes("plano pago")) setTravado(true);
      else setErro(msg);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section class="fade-up stack">
      <div>
        <p class="eyebrow">Relatórios</p>
        <h2 class="title" style={{ margin: "2px 0 0" }}>O mês em números</h2>
        <p class="caption" style={{ margin: "6px 0 0" }}>Serviço concluído, receita e quantos orçamentos foram aprovados.</p>
      </div>
      <DateInput id="rel-de" label="De" value={de} onChange={setDe} />
      <DateInput id="rel-ate" label="Até" value={ate} onChange={setAte} />
      <button class="btn-primary" type="button" disabled={loading} onClick={() => void ver()}>
        {loading ? "Calculando…" : "Ver o período"}
      </button>
      {erro && <p class="pill pill-err">{erro}</p>}
      {travado && (
        <div class="empty">
          <p class="heading" style={{ margin: "0 0 6px" }}>Relatórios no plano pago</p>
          <p class="body muted" style={{ margin: 0 }}>
            No grátis você acompanha o dia, o orçamento e o caixa. O recorte por prestador, por serviço e a taxa de aprovação ficam no plano pago.
          </p>
          <button class="btn-primary" type="button" style={{ marginTop: 16 }} onClick={() => props.ir({ nome: "plano" })}>
            Ver o plano
          </button>
        </div>
      )}
      {dados && (
        <div class="stack">
          <div class="card">
            <span class="caption">Aprovação de orçamento</span>
            <div class="display font-mono" style={{ fontSize: 32 }}>{dados.taxa_aprovacao}%</div>
            <span class="caption">{dados.aprovados} aprovados de {dados.enviados} enviados</span>
          </div>
          <h3 class="heading" style={{ margin: 0 }}>Por prestador</h3>
          {dados.por_prestador.length === 0 && <p class="caption">Nenhum serviço concluído neste período.</p>}
          {dados.por_prestador.map((p) => (
            <div key={p.nome} class="card row-between">
              <div>
                <strong>{p.nome}</strong>
                <div class="caption">{p.servicos} {p.servicos === 1 ? "serviço" : "serviços"}</div>
              </div>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(p.receita)}</span>
            </div>
          ))}
          <h3 class="heading" style={{ margin: 0 }}>Por serviço</h3>
          {dados.por_servico.map((p) => (
            <div key={p.nome} class="card row-between">
              <div>
                <strong>{p.nome}</strong>
                <div class="caption">{p.servicos}</div>
              </div>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(p.receita)}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
