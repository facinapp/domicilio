import { useEffect, useState } from "preact/hooks";
import { formatBRL, formatPhoneBR, formatDateBR, parseDateBR, formatTimeBR, formatISODateBR } from "../../shared/format";
import { api, type LojaPublica, type Servico } from "../api";

function tenantQuery(): string {
  const t = new URLSearchParams(window.location.search).get("tenant");
  return t ? `?tenant=${encodeURIComponent(t)}` : "";
}

export function Agendar() {
  const [passo, setPasso] = useState(1);
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [servicoId, setServicoId] = useState(0);
  const [dataBR, setDataBR] = useState("");
  const [hora, setHora] = useState("");
  const [endereco, setEndereco] = useState("");
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [obs, setObs] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState<{ identifier: string } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [empresa, setEmpresa] = useState("");
  const [marca, setMarca] = useState("");

  useEffect(() => {
    const q = tenantQuery();
    api<LojaPublica>("GET", `/api/public/loja${q}`).then((l) => {
      setEmpresa(l.nome);
      setMarca(l.marca === false ? "" : (l.marca_texto || "Pedido feito pelo facin.app"));
    }).catch(() => {});
    api<{ servicos: Servico[] }>("GET", `/api/public/servicos${q}`)
      .then((r) => setServicos(r.servicos))
      .catch((e) => setErro(e.message));
  }, []);

  const servico = servicos.find((s) => s.id === servicoId);

  async function enviar() {
    setErro("");
    const data = parseDateBR(dataBR);
    if (!data) { setErro("Data inválida. Use DD/MM/AAAA."); return; }
    setEnviando(true);
    try {
      const res = await api<{ identifier: string }>("POST", `/api/public/solicitacoes${tenantQuery()}`, {
        nome,
        telefone,
        servico_id: servicoId,
        data,
        hora,
        endereco,
        observacoes: obs,
      });
      setOk({ identifier: res.identifier });
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  if (ok) {
    return (
      <div class="app-shell fade-up" style={{ paddingTop: 40 }}>
        <p class="eyebrow">Domicílio</p>
        {empresa && <p class="caption" style={{ margin: "4px 0 0" }}>{empresa}</p>}
        <h1 class="title" style={{ margin: "12px 0 8px" }}>Pedido recebido</h1>
        <p class="body muted">
          Seu pedido {ok.identifier} entrou. A empresa responde com o orçamento e confirma a visita.
        </p>
        <a href="/" class="btn-secondary" style={{ marginTop: 24, textDecoration: "none" }}>Voltar</a>
        {marca && <p class="marca-rodape">{marca}</p>}
      </div>
    );
  }

  return (
    <div class="app-shell" style={{ paddingTop: 24 }}>
      <p class="eyebrow">Domicílio</p>
      <h1 class="title" style={{ margin: "8px 0 4px" }}>{empresa || "Pedir um serviço"}</h1>
      {empresa && <p class="caption" style={{ margin: 0 }}>Pedir um serviço</p>}
      <p class="caption">Passo {passo} de 3</p>

      {erro && <p class="pill pill-err" style={{ marginTop: 12 }}>{erro}</p>}

      {passo === 1 && (
        <section class="fade-up" style={{ marginTop: 20, display: "grid", gap: 10 }}>
          <p class="body muted" style={{ margin: "0 0 4px" }}>Qual serviço você precisa?</p>
          {servicos.map((s) => (
            <button
              key={s.id}
              type="button"
              class="card"
              style={{
                textAlign: "left", cursor: "pointer",
                borderColor: servicoId === s.id ? "#12663D" : undefined,
                outline: servicoId === s.id ? "2px solid #12663D" : undefined,
              }}
              onClick={() => setServicoId(s.id)}
            >
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <div>
                  <div style={{ fontWeight: 600 }}>{s.name}</div>
                  <div class="caption" style={{ marginTop: 4 }}>{s.description}</div>
                </div>
                <div class="font-mono" style={{ fontWeight: 500, whiteSpace: "nowrap" }}>
                  {s.sob_orcamento || s.price === 0 ? "orçamento" : formatBRL(s.price)}
                </div>
              </div>
            </button>
          ))}
          <button class="btn-primary" type="button" disabled={!servicoId} onClick={() => setPasso(2)}>
            Continuar
          </button>
        </section>
      )}

      {passo === 2 && (
        <section class="fade-up" style={{ marginTop: 20, display: "grid", gap: 14 }}>
          <p class="body muted" style={{ margin: 0 }}>
            {servico?.name} · onde e quando
          </p>
          <div>
            <label class="label" for="endereco">Endereço da visita</label>
            <input id="endereco" class="field" value={endereco} placeholder="Rua, número, bairro, cidade"
              onInput={(e) => setEndereco((e.target as HTMLInputElement).value)} />
          </div>
          <div>
            <label class="label" for="data">Data</label>
            <input id="data" class="field" inputMode="numeric" placeholder="DD/MM/AAAA" value={dataBR}
              onInput={(e) => setDataBR(formatDateBR((e.target as HTMLInputElement).value))} />
          </div>
          <div>
            <label class="label" for="hora">Horário</label>
            <input id="hora" class="field font-mono" inputMode="numeric" placeholder="HH:MM" value={hora}
              onInput={(e) => setHora(formatTimeBR((e.target as HTMLInputElement).value))} />
          </div>
          <button class="btn-primary" type="button"
            disabled={endereco.trim().length < 8 || !parseDateBR(dataBR) || hora.length < 5}
            onClick={() => setPasso(3)}>
            Continuar
          </button>
          <button class="btn-secondary" type="button" onClick={() => setPasso(1)}>Voltar</button>
        </section>
      )}

      {passo === 3 && (
        <section class="fade-up" style={{ marginTop: 20, display: "grid", gap: 14 }}>
          <div class="card">
            <div style={{ fontWeight: 600 }}>{servico?.name}</div>
            <div class="caption" style={{ marginTop: 4 }}>
              {formatISODateBR(parseDateBR(dataBR) || "")} às {hora}
            </div>
            <div class="caption">{endereco}</div>
          </div>
          <div>
            <label class="label" for="nome">Seu nome</label>
            <input id="nome" class="field" value={nome}
              onInput={(e) => setNome((e.target as HTMLInputElement).value)} />
          </div>
          <div>
            <label class="label" for="tel">Telefone com DDD</label>
            <input id="tel" class="field" inputMode="tel" placeholder="(00) 00000-0000" value={telefone}
              onInput={(e) => setTelefone(formatPhoneBR((e.target as HTMLInputElement).value))} />
          </div>
          <div>
            <label class="label" for="obs">Observações</label>
            <textarea id="obs" class="textarea" value={obs}
              onInput={(e) => setObs((e.target as HTMLTextAreaElement).value)} />
          </div>
          <button class="btn-primary" type="button" disabled={enviando || nome.trim().length < 2 || telefone.length < 14}
            onClick={enviar}>
            {enviando ? "Enviando…" : "Enviar pedido"}
          </button>
          <button class="btn-secondary" type="button" onClick={() => setPasso(2)}>Voltar</button>
        </section>
      )}
    </div>
  );
}
