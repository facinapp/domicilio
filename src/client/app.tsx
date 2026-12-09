import { useEffect, useState } from "preact/hooks";
import { formatBRL, formatISODateBR } from "../shared/format";
import {
  api, getToken, setToken, statusLabel, statusPillClass,
  type Solicitacao, type Cliente, type Prestador,
} from "./api";
import { LoginView } from "./components/login-view";
import { SettingsView } from "./components/settings-view";
import { MessagesView } from "./components/messages-view";

type Tab = "hoje" | "pedidos" | "clientes" | "mais";

function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function App() {
  const [tab, setTab] = useState<Tab>("hoje");
  const [ready, setReady] = useState(false);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [hasPin, setHasPin] = useState(false);
  const [shopName, setShopName] = useState("Domicílio Piloto");
  const [resumo, setResumo] = useState<{ total: number; receita: number; solicitacoes_abertas?: number; por_status: Record<string, number>; proximos: Solicitacao[] } | null>(null);
  const [solicitacoes, setSolicitacoes] = useState<Solicitacao[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [prestadores, setPrestadores] = useState<Prestador[]>([]);
  const [caixa, setCaixa] = useState<{ total: number; por_forma: Record<string, number>; comissao_por_prestador: Array<{ prestador_name: string; comissao: number; atendimentos: number }>; visitas: number } | null>(null);
  const [sub, setSub] = useState<"agenda" | "caixa" | "prestadores" | "config" | "mensagens">("agenda");
  const [sel, setSel] = useState<Solicitacao | null>(null);
  const [orcDesc, setOrcDesc] = useState("");
  const [orcValor, setOrcValor] = useState("");
  const [forma, setForma] = useState("pix");
  const [erro, setErro] = useState("");
  const [maisView, setMaisView] = useState(false);

  async function bootstrap() {
    const status = await api<{ hasPin: boolean; accessConfigured: boolean }>("GET", "/api/owner/status");
    setHasPin(status.hasPin);
    if (status.hasPin && !getToken() && !status.accessConfigured) {
      setNeedsLogin(true);
      setReady(true);
      return;
    }
    setNeedsLogin(false);
    setReady(true);
    await reload();
  }

  async function reload() {
    setErro("");
    try {
      const data = todayISO();
      const [r, s, c, p, cx] = await Promise.all([
        api<typeof resumo & { shopName: string }>("GET", `/api/owner/resumo?data=${data}`),
        api<{ solicitacoes: Solicitacao[] }>("GET", "/api/owner/solicitacoes"),
        api<{ clientes: Cliente[] }>("GET", "/api/owner/clientes"),
        api<{ prestadores: Prestador[] }>("GET", "/api/owner/prestadores"),
        api<NonNullable<typeof caixa>>("GET", `/api/owner/caixa?data=${data}`),
      ]);
      setResumo(r);
      setShopName(r.shopName || "Domicílio Piloto");
      setSolicitacoes(s.solicitacoes);
      setClientes(c.clientes);
      setPrestadores(p.prestadores);
      setCaixa(cx);
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes("Login")) {
        setNeedsLogin(true);
      } else {
        setErro(msg);
      }
    }
  }

  useEffect(() => { bootstrap(); }, []);

  async function enviarOrcamento() {
    if (!sel) return;
    await api("POST", `/api/owner/solicitacoes/${sel.id}/orcamento`, {
      descricao: orcDesc, valor: Number(orcValor),
    });
    setSel(null);
    setOrcDesc("");
    setOrcValor("");
    await reload();
  }

  async function mudarStatus(id: number, status: string, extra: Record<string, unknown> = {}) {
    await api("PATCH", `/api/owner/solicitacoes/${id}/status`, { status, ...extra });
    setSel(null);
    await reload();
  }

  if (!ready) {
    return <div class="app-shell" style={{ paddingTop: 40 }}><p class="caption">Carregando…</p></div>;
  }

  if (needsLogin) {
    return <LoginView hasPin={hasPin} onDone={() => { setNeedsLogin(false); bootstrap(); }} />;
  }

  return (
    <div class="app-shell" style={{ paddingTop: 20 }}>
      <header class="fade-up">
        <p class="caption" style={{ fontWeight: 600, color: "#12663D" }}>facin.app</p>
        <h1 class="title" style={{ margin: "4px 0 0" }}>{shopName}</h1>
        <p class="caption">Hoje · {formatISODateBR(todayISO())}</p>
      </header>

      {erro && <p class="pill pill-err" style={{ marginTop: 12 }}>{erro}</p>}

      {tab === "hoje" && resumo && (
        <section class="fade-up" style={{ marginTop: 20, display: "grid", gap: 12 }}>
          <div class="card">
            <div class="caption">Solicitações abertas</div>
            <div class="display font-mono" style={{ fontSize: 32 }}>{resumo.solicitacoes_abertas ?? 0}</div>
          </div>
          <div class="card">
            <div class="caption">Caixa de hoje</div>
            <div class="display font-mono" style={{ fontSize: 28 }}>{formatBRL(resumo.receita)}</div>
          </div>
          <h2 class="heading" style={{ margin: "8px 0 0" }}>Próximas visitas</h2>
          {(resumo.proximos || []).length === 0 && <p class="caption">Nenhuma visita agendada para hoje.</p>}
          {(resumo.proximos || []).map((v) => (
            <div key={v.id} class="card">
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <div style={{ fontWeight: 600 }}>{v.cliente_name}</div>
                <span class="font-mono" style={{ fontWeight: 500 }}>{v.start_time}</span>
              </div>
              <div class="caption">{v.servico_name} · {v.endereco_visita}</div>
              <span class={statusPillClass(v.status)} style={{ marginTop: 8 }}>{statusLabel(v.status)}</span>
            </div>
          ))}
        </section>
      )}

      {tab === "pedidos" && (
        <section class="fade-up" style={{ marginTop: 20, display: "grid", gap: 10 }}>
          <h2 class="heading" style={{ margin: 0 }}>Solicitações e agenda</h2>
          {solicitacoes.map((s) => (
            <button key={s.id} type="button" class="card" style={{ textAlign: "left", cursor: "pointer" }}
              onClick={() => setSel(s)}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <div style={{ fontWeight: 600 }}>{s.identifier} · {s.cliente_name}</div>
                <span class={statusPillClass(s.status)}>{statusLabel(s.status)}</span>
              </div>
              <div class="caption">{s.servico_name} · {formatISODateBR(s.scheduled_date)} {s.start_time}</div>
              <div class="caption">{s.endereco_visita}</div>
              <div class="font-mono" style={{ marginTop: 6, fontWeight: 500 }}>{formatBRL(s.total)}</div>
            </button>
          ))}
        </section>
      )}

      {tab === "clientes" && (
        <section class="fade-up" style={{ marginTop: 20, display: "grid", gap: 10 }}>
          <h2 class="heading" style={{ margin: 0 }}>Clientes</h2>
          {clientes.map((c) => (
            <div key={c.id} class="card">
              <div style={{ fontWeight: 600 }}>{c.name}</div>
              <div class="caption">{c.phone}</div>
              {c.endereco && <div class="caption">{c.endereco}</div>}
            </div>
          ))}
        </section>
      )}

      {tab === "mais" && (
        <section class="fade-up" style={{ marginTop: 16 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
            {(["agenda", "caixa", "prestadores", "mensagens", "config"] as const).map((k) => (
              <button key={k} type="button" class={sub === k ? "pill pill-ok" : "pill"}
                style={{ border: "1px solid #B5AEA0", background: sub === k ? undefined : "#FAF8F4", cursor: "pointer" }}
                onClick={() => setSub(k)}>
                {k === "agenda" ? "Agenda" : k === "caixa" ? "Caixa" : k === "prestadores" ? "Prestadores" : k === "mensagens" ? "WhatsApp" : "Config"}
              </button>
            ))}
          </div>

          {sub === "caixa" && caixa && (
            <div style={{ display: "grid", gap: 12 }}>
              <div class="card">
                <div class="caption">Total do dia</div>
                <div class="display font-mono" style={{ fontSize: 28 }}>{formatBRL(caixa.total)}</div>
                <div class="caption">{caixa.visitas} visitas concluídas</div>
              </div>
              {Object.entries(caixa.por_forma).map(([formaKey, valor]) => (
                <div key={formaKey} class="card" style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>{formaKey}</span>
                  <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(valor)}</span>
                </div>
              ))}
              <h3 class="heading" style={{ fontSize: 16, margin: "8px 0 0" }}>Comissão por prestador</h3>
              {caixa.comissao_por_prestador.map((p) => (
                <div key={p.prestador_name} class="card">
                  <div style={{ fontWeight: 600 }}>{p.prestador_name}</div>
                  <div class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(p.comissao)}</div>
                  <div class="caption">{p.atendimentos} atendimentos</div>
                </div>
              ))}
            </div>
          )}

          {sub === "prestadores" && (
            <div style={{ display: "grid", gap: 10 }}>
              {prestadores.map((p) => (
                <div key={p.id} class="card">
                  <div style={{ fontWeight: 600 }}>{p.name}</div>
                  <div class="caption">{p.title}</div>
                  <div class="caption">Comissão {p.comissao_percent ?? 0}%</div>
                </div>
              ))}
            </div>
          )}

          {sub === "mensagens" && <MessagesView />}
          {sub === "config" && <SettingsView />}
          {sub === "agenda" && (
            <div style={{ display: "grid", gap: 10 }}>
              {solicitacoes.filter((s) => s.status === "agendado" || s.status === "em_execucao").map((s) => (
                <div key={s.id} class="card">
                  <div style={{ fontWeight: 600 }}>{s.start_time} · {s.cliente_name}</div>
                  <div class="caption">{s.servico_name} · {s.prestador_name}</div>
                  <div class="caption">{s.endereco_visita} · {s.cliente_phone}</div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {sel && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(24,23,21,0.45)",
          display: "flex", alignItems: "flex-end", justifyContent: "center", zIndex: 40,
        }} onClick={() => setSel(null)}>
          <div class="card" style={{ width: "100%", maxWidth: 480, borderRadius: "16px 16px 0 0", maxHeight: "80dvh", overflow: "auto" }}
            onClick={(e) => e.stopPropagation()}>
            <div style={{ fontWeight: 700 }}>{sel.identifier}</div>
            <div class="caption">{sel.cliente_name} · {sel.cliente_phone}</div>
            <div class="caption">{sel.endereco_visita}</div>
            <span class={statusPillClass(sel.status)} style={{ marginTop: 8 }}>{statusLabel(sel.status)}</span>

            {sel.status === "solicitado" && (
              <div style={{ marginTop: 16, display: "grid", gap: 10 }}>
                <label class="label">Descrição do orçamento</label>
                <textarea class="textarea" value={orcDesc} onInput={(e) => setOrcDesc((e.target as HTMLTextAreaElement).value)} />
                <label class="label">Valor (R$)</label>
                <input class="field font-mono" type="number" value={orcValor} onInput={(e) => setOrcValor((e.target as HTMLInputElement).value)} />
                <button class="btn-primary" type="button" onClick={enviarOrcamento}>Enviar orçamento</button>
              </div>
            )}

            {sel.status === "orcamento_enviado" && (
              <button class="btn-primary" style={{ marginTop: 16 }} type="button"
                onClick={() => mudarStatus(sel.id, "aprovado")}>Marcar aprovado</button>
            )}

            {sel.status === "aprovado" && (
              <div style={{ marginTop: 16, display: "grid", gap: 10 }}>
                <label class="label">Prestador</label>
                <select class="field" id="prest-sel" defaultValue={String(sel.prestador_id || prestadores[0]?.id || "")}>
                  {prestadores.map((p) => <option value={p.id}>{p.name}</option>)}
                </select>
                <button class="btn-primary" type="button" onClick={() => {
                  const el = document.getElementById("prest-sel") as HTMLSelectElement;
                  mudarStatus(sel.id, "agendado", { prestador_id: Number(el.value) });
                }}>Agendar visita</button>
              </div>
            )}

            {sel.status === "agendado" && (
              <button class="btn-primary" style={{ marginTop: 16 }} type="button"
                onClick={() => mudarStatus(sel.id, "em_execucao")}>Iniciar execução</button>
            )}

            {sel.status === "em_execucao" && (
              <div style={{ marginTop: 16, display: "grid", gap: 10 }}>
                <label class="label">Forma de pagamento</label>
                <select class="field" value={forma} onChange={(e) => setForma((e.target as HTMLSelectElement).value)}>
                  <option value="pix">Pix</option>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="cartao">Cartão</option>
                </select>
                <button class="btn-primary" type="button"
                  onClick={() => mudarStatus(sel.id, "concluido", { forma_pagamento: forma })}>
                  Concluir serviço
                </button>
              </div>
            )}

            {sel.status !== "concluido" && sel.status !== "cancelado" && (
              <button class="btn-secondary" style={{ marginTop: 10 }} type="button"
                onClick={() => mudarStatus(sel.id, "cancelado")}>Cancelar</button>
            )}
            <button class="btn-secondary" style={{ marginTop: 10 }} type="button" onClick={() => setSel(null)}>Fechar</button>
          </div>
        </div>
      )}

      <nav class="bottom-nav">
        <button type="button" class={tab === "hoje" ? "active" : ""} onClick={() => setTab("hoje")}>Hoje</button>
        <button type="button" class={tab === "pedidos" ? "active" : ""} onClick={() => setTab("pedidos")}>Pedidos</button>
        <button type="button" class={tab === "clientes" ? "active" : ""} onClick={() => setTab("clientes")}>Clientes</button>
        <button type="button" class={tab === "mais" ? "active" : ""} onClick={() => { setTab("mais"); setMaisView(true); }}>Mais</button>
      </nav>

      {maisView && false}
      <button type="button" class="caption" style={{
        position: "fixed", top: 12, right: 16, border: "none", background: "transparent",
        color: "#57534C", cursor: "pointer", zIndex: 5,
      }} onClick={() => { setToken(null); setNeedsLogin(hasPin); }}>
        {hasPin ? "Sair" : ""}
      </button>
    </div>
  );
}
