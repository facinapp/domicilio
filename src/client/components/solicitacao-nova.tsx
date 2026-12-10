import { useState } from "preact/hooks";
import { formatTimeBR, parseDateBR, precoServicoLabel } from "../../shared/format";
import { api, mensagemErro, type Prestador, type Servico } from "../api";
import { DateInput } from "./date-input";
import type { Ir } from "../nav";
import { Back, ScreenBody } from "./ui";
import { useLoad } from "./use-load";

export function SolicitacaoNova(props: { ir: Ir }) {
  const load = useLoad(async () => {
    const [servicos, prestadores] = await Promise.all([
      api<{ servicos: Servico[] }>("GET", "/api/owner/servicos"),
      api<{ prestadores: Prestador[] }>("GET", "/api/owner/prestadores"),
    ]);
    return { servicos: servicos.servicos, prestadores: prestadores.prestadores };
  }, []);
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [endereco, setEndereco] = useState("");
  const [servicoId, setServicoId] = useState(0);
  const [prestadorId, setPrestadorId] = useState(0);
  const [dataBR, setDataBR] = useState("");
  const [hora, setHora] = useState("");
  const [obs, setObs] = useState("");
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);

  async function salvar() {
    const data = parseDateBR(dataBR);
    if (!data) { setErro("Data inválida. Use DD/MM/AAAA."); return; }
    setErro("");
    setBusy(true);
    try {
      const res = await api<{ id: number }>("POST", "/api/owner/solicitacoes", {
        nome, telefone, endereco, servico_id: servicoId, prestador_id: prestadorId, data, hora, observacoes: obs,
      });
      props.ir({ nome: "solicitacao", id: res.id });
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section class="fade-up stack">
      <Back onClick={() => props.ir({ nome: "solicitacoes" })} label="Solicitações" />
      <h2 class="title" style={{ margin: 0 }}>Nova solicitação</h2>
      <p class="caption" style={{ margin: 0 }}>O pedido entra como solicitado. O orçamento vai no passo seguinte.</p>
      <ScreenBody loading={load.loading} erro={load.erro} onRetry={load.reload}
        empty={!load.loading && !load.erro && (load.data?.servicos.length ?? 0) === 0}
        emptyTitle="Cadastre um serviço antes"
        emptyText="A solicitação precisa de um serviço com preço ou sob orçamento."
        emptyAction="Ir para serviços"
        onEmpty={() => props.ir({ nome: "servicos" })}
      >
        {load.data && (
          <div class="stack">
            {erro && <p class="pill pill-err">{erro}</p>}
            <div>
              <label class="label" for="cli">Nome do cliente</label>
              <input id="cli" class="field" value={nome} onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
            </div>
            <div>
              <label class="label" for="tel">Telefone com DDD</label>
              <input id="tel" class="field" inputMode="tel" value={telefone} onInput={(e) => setTelefone((e.target as HTMLInputElement).value)} />
            </div>
            <div>
              <label class="label" for="end">Endereço da visita</label>
              <input id="end" class="field" value={endereco} onInput={(e) => setEndereco((e.target as HTMLInputElement).value)} />
            </div>
            <div>
              <label class="label" for="srv">Serviço</label>
              <select id="srv" class="field" value={String(servicoId)} onChange={(e) => setServicoId(Number((e.target as HTMLSelectElement).value))}>
                <option value="0">Escolha</option>
                {load.data.servicos.map((s) => (
                  <option key={s.id} value={s.id}>{s.name} · {precoServicoLabel(s.price, s.unit, s.sob_orcamento)}</option>
                ))}
              </select>
            </div>
            <div>
              <label class="label" for="prs">Prestador (pode ficar para a agenda)</label>
              <select id="prs" class="field" value={String(prestadorId)} onChange={(e) => setPrestadorId(Number((e.target as HTMLSelectElement).value))}>
                <option value="0">Definir depois</option>
                {load.data.prestadores.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <DateInput id="data" label="Data" value={dataBR} onChange={setDataBR} />
            <div>
              <label class="label" for="hora">Horário</label>
              <input id="hora" class="field font-mono" inputMode="numeric" placeholder="HH:MM" value={hora}
                onInput={(e) => setHora(formatTimeBR((e.target as HTMLInputElement).value))} />
            </div>
            <div>
              <label class="label" for="obs">Observações</label>
              <textarea id="obs" class="textarea" value={obs} onInput={(e) => setObs((e.target as HTMLTextAreaElement).value)} />
            </div>
            <button class="btn-primary" type="button" disabled={busy || nome.trim().length < 2 || servicoId <= 0}
              onClick={() => void salvar()}>
              {busy ? "Salvando…" : "Criar solicitação"}
            </button>
          </div>
        )}
      </ScreenBody>
    </section>
  );
}
