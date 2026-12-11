import { useState } from "preact/hooks";
import { formatBRL, formatISODateBR, parseDateBR } from "../../shared/format";
import { api, baixarArquivo, mensagemErro } from "../api";
import { todayISO } from "../dates";
import type { Ir } from "../nav";
import { Back } from "./ui";
import { DateInput } from "./date-input";

interface Fechamento {
  total: number;
  comissao: number;
  liquido: number;
  servicos: number;
  por_forma: Record<string, number>;
  por_prestador: Array<{ prestador: string; servicos: number; receita: number; comissao: number }>;
}

function inicioMesBR(): string {
  const iso = todayISO();
  return `01/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

export function CaixaPeriodoView(props: { ir: Ir }) {
  const [de, setDe] = useState(inicioMesBR());
  const [ate, setAte] = useState(formatISODateBR(todayISO()));
  const [dados, setDados] = useState<Fechamento | null>(null);
  const [erro, setErro] = useState("");
  const [travado, setTravado] = useState(false);
  const [loading, setLoading] = useState(false);

  function intervalo(): { de: string; ate: string } | null {
    const a = parseDateBR(de);
    const b = parseDateBR(ate);
    if (!a || !b) return null;
    return { de: a, ate: b };
  }

  async function ver() {
    const janela = intervalo();
    if (!janela) { setErro("Informe as duas datas."); return; }
    setErro("");
    setTravado(false);
    setLoading(true);
    try {
      setDados(await api<Fechamento>("GET", `/api/owner/caixa/periodo?de=${janela.de}&ate=${janela.ate}`));
    } catch (e) {
      const msg = mensagemErro(e);
      setDados(null);
      if (msg.includes("plano pago")) setTravado(true);
      else setErro(msg);
    } finally {
      setLoading(false);
    }
  }

  async function exportar() {
    const janela = intervalo();
    if (!janela) { setErro("Informe as duas datas."); return; }
    setErro("");
    try {
      await baixarArquivo(`/api/owner/caixa/exportar?de=${janela.de}&ate=${janela.ate}`, `caixa-${janela.de}-a-${janela.ate}.csv`);
    } catch (e) {
      const msg = mensagemErro(e);
      if (msg.includes("plano pago")) setTravado(true);
      else setErro(msg);
    }
  }

  return (
    <section class="fade-up stack">
      <Back onClick={() => props.ir({ nome: "caixa" })} label="Caixa do dia" />
      <div>
        <p class="eyebrow">Caixa</p>
        <h2 class="title" style={{ margin: "2px 0 0" }}>Fechamento do período</h2>
        <p class="caption" style={{ margin: "6px 0 0" }}>Comissão por prestador e a lista para levar numa planilha.</p>
      </div>
      <DateInput id="cx-de" label="De" value={de} onChange={setDe} />
      <DateInput id="cx-ate" label="Até" value={ate} onChange={setAte} />
      <button class="btn-primary" type="button" disabled={loading} onClick={() => void ver()}>
        {loading ? "Somando…" : "Fechar o período"}
      </button>
      <button class="btn-secondary" type="button" onClick={() => void exportar()}>Baixar lançamentos</button>
      {erro && <p class="pill pill-err">{erro}</p>}
      {travado && (
        <div class="empty">
          <p class="heading" style={{ margin: "0 0 6px" }}>Fechamento no plano pago</p>
          <p class="body muted" style={{ margin: 0 }}>
            O caixa do dia continua no grátis. O período, a comissão detalhada e a exportação entram no plano pago.
          </p>
          <button class="btn-primary" type="button" style={{ marginTop: 16 }} onClick={() => props.ir({ nome: "plano" })}>
            Ver o plano
          </button>
        </div>
      )}
      {dados && (
        <div class="stack">
          <div class="card">
            <span class="caption">Líquido do período</span>
            <div class="display font-mono" style={{ fontSize: 32 }}>{formatBRL(dados.liquido)}</div>
            <span class="caption">{dados.servicos} serviços · comissão {formatBRL(dados.comissao)}</span>
          </div>
          {dados.por_prestador.map((p) => (
            <div key={p.prestador} class="card">
              <strong>{p.prestador || "Sem prestador"}</strong>
              <div class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(p.comissao)}</div>
              <span class="caption">{p.servicos} serviços · faturou {formatBRL(p.receita)}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
