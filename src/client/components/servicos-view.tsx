import { precoServicoLabel } from "../../shared/format";
import { api, type Servico } from "../api";
import type { Ir } from "../nav";
import { ScreenBody } from "./ui";
import { useLoad } from "./use-load";

export function ServicosView(props: { ir: Ir }) {
  const load = useLoad(() => api<{ servicos: Servico[] }>("GET", "/api/owner/servicos"), []);
  const lista = load.data?.servicos ?? [];
  return (
    <section class="fade-up stack">
      <div>
        <p class="eyebrow">Serviços</p>
        <h2 class="title" style={{ margin: "2px 0 0" }}>O que você faz</h2>
      </div>
      <ScreenBody
        loading={load.loading} erro={load.erro} onRetry={load.reload}
        empty={!load.loading && !load.erro && lista.length === 0}
        emptyTitle="Nenhum serviço cadastrado"
        emptyText="Sem serviço, o cliente não tem o que pedir e a página da empresa fica sem preços."
        emptyAction="Novo serviço"
        onEmpty={() => props.ir({ nome: "servico", id: "nova" })}
      >
        <div class="stack">
          {lista.map((s) => (
            <button key={s.id} type="button" class="card list-btn" onClick={() => props.ir({ nome: "servico", id: s.id })}>
              <div class="row-between">
                <strong>{s.name}</strong>
                <span class="font-mono">{precoServicoLabel(s.price, s.unit, s.sob_orcamento)}</span>
              </div>
              {s.description && <span class="caption">{s.description}</span>}
              <span class="caption">{s.duration} min</span>
            </button>
          ))}
        </div>
      </ScreenBody>
      <button class="btn-primary" type="button" onClick={() => props.ir({ nome: "servico", id: "nova" })}>Novo serviço</button>
    </section>
  );
}
