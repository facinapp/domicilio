import { useState } from "preact/hooks";
import { formatBRL, formatISODateBR, formatPhoneBR } from "../../shared/format";
import { api, mensagemErro, statusLabel, statusPillClass, type Prestador, type Solicitacao } from "../api";
import type { Ir } from "../nav";
import { Back, ScreenBody } from "./ui";
import { useLoad } from "./use-load";

export function SolicitacaoDetalhe(props: { id: number; ir: Ir }) {
  const load = useLoad(() => api<Solicitacao>("GET", `/api/owner/solicitacoes/${props.id}`), [props.id]);
  const prest = useLoad(() => api<{ prestadores: Prestador[] }>("GET", "/api/owner/prestadores"), []);
  const [desc, setDesc] = useState("");
  const [valor, setValor] = useState("");
  const [forma, setForma] = useState("pix");
  const [prestadorId, setPrestadorId] = useState(0);
  const [erro, setErro] = useState("");
  const [busy, setBusy] = useState(false);
  const s = load.data;

  async function agir(path: string, body?: unknown) {
    setErro("");
    setBusy(true);
    try {
      await api("POST", path, body);
      await load.reload();
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setBusy(false);
    }
  }

  async function status(proximo: string, extra: Record<string, unknown> = {}) {
    setErro("");
    setBusy(true);
    try {
      await api("PATCH", `/api/owner/solicitacoes/${props.id}/status`, { status: proximo, ...extra });
      await load.reload();
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section class="fade-up stack">
      <Back onClick={() => props.ir({ nome: "solicitacoes" })} label="Solicitações" />
      <ScreenBody loading={load.loading} erro={load.erro} onRetry={load.reload}>
        {s && (
          <>
            <div>
              <p class="eyebrow">{s.identifier}</p>
              <h2 class="title" style={{ margin: "2px 0 8px" }}>{s.cliente_name}</h2>
              <span class={statusPillClass(s.status)}>{statusLabel(s.status)}</span>
            </div>
            <div class="card stack" style={{ gap: 6 }}>
              <div><span class="caption">Serviço</span><div>{s.servico_name}</div></div>
              <div><span class="caption">Quando</span><div>{formatISODateBR(s.scheduled_date)} às {s.start_time}</div></div>
              <div><span class="caption">Endereço</span><div>{s.endereco_visita || "Sem endereço"}</div></div>
              <div><span class="caption">Telefone</span><div class="font-mono">{s.cliente_phone ? formatPhoneBR(s.cliente_phone) : "Sem telefone"}</div></div>
              {s.prestador_name && <div><span class="caption">Prestador</span><div>{s.prestador_name}</div></div>}
              <div><span class="caption">Valor</span><div class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(s.total)}</div></div>
              {s.orcamento_descricao && <div><span class="caption">Orçamento</span><div>{s.orcamento_descricao}</div></div>}
              {s.observacoes && <div><span class="caption">Observações</span><div>{s.observacoes}</div></div>}
            </div>

            {erro && <p class="pill pill-err">{erro}</p>}

            {s.status === "solicitado" && (
              <div class="stack">
                <label class="label" for="orc-desc">Descrição do orçamento</label>
                <textarea id="orc-desc" class="textarea" value={desc} onInput={(e) => setDesc((e.target as HTMLTextAreaElement).value)} />
                <label class="label" for="orc-valor">Valor (R$)</label>
                <input id="orc-valor" class="field font-mono" inputMode="decimal" value={valor} onInput={(e) => setValor((e.target as HTMLInputElement).value)} />
                <button class="btn-primary" type="button" disabled={busy || !desc.trim() || !(Number(valor) > 0)}
                  onClick={() => agir(`/api/owner/solicitacoes/${s.id}/orcamento`, { descricao: desc, valor: Number(valor) })}>
                  Enviar orçamento
                </button>
              </div>
            )}

            {s.status === "orcamento_enviado" && (
              <button class="btn-primary" type="button" disabled={busy} onClick={() => status("aprovado")}>
                Marcar como aprovado
              </button>
            )}

            {s.status === "aprovado" && (
              <div class="stack">
                <label class="label" for="prest">Prestador da visita</label>
                <select id="prest" class="field" value={String(prestadorId || s.prestador_id || prest.data?.prestadores[0]?.id || "")}
                  onChange={(e) => setPrestadorId(Number((e.target as HTMLSelectElement).value))}>
                  {(prest.data?.prestadores ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <button class="btn-primary" type="button" disabled={busy}
                  onClick={() => status("agendado", { prestador_id: prestadorId || s.prestador_id || prest.data?.prestadores[0]?.id })}>
                  Agendar visita
                </button>
              </div>
            )}

            {s.status === "agendado" && (
              <button class="btn-primary" type="button" disabled={busy} onClick={() => status("em_execucao")}>
                Iniciar a visita
              </button>
            )}

            {s.status === "em_execucao" && (
              <div class="stack">
                <label class="label" for="forma">Como o cliente pagou</label>
                <select id="forma" class="field" value={forma} onChange={(e) => setForma((e.target as HTMLSelectElement).value)}>
                  <option value="pix">Pix</option>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="cartao">Cartão</option>
                </select>
                <button class="btn-primary" type="button" disabled={busy} onClick={() => status("concluido", { forma_pagamento: forma })}>
                  Concluir serviço
                </button>
              </div>
            )}

            {s.status !== "concluido" && s.status !== "cancelado" && (
              <button class="btn-secondary" type="button" disabled={busy} onClick={() => status("cancelado")}>
                Cancelar solicitação
              </button>
            )}
          </>
        )}
      </ScreenBody>
    </section>
  );
}
