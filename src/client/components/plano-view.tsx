import { useState } from "preact/hooks";
import { formatBRL } from "../../shared/format";
import { api, mensagemErro, type EstadoPlano } from "../api";
import { ScreenBody } from "./ui";
import { useLoad } from "./use-load";
import { AssinarThelinkpays, useThelinkpays } from "./assinar-thelinkpays";

function reais(centavos: number): string {
  return formatBRL(centavos / 100);
}

export function PlanoView() {
  const tlp = useThelinkpays();
  const load = useLoad(() => api<EstadoPlano>("GET", "/api/owner/plano"), []);
  const [erro, setErro] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [nome, setNome] = useState("");
  const e = load.data;

  async function acao(acaoNome: string, ok: string) {
    setErro("");
    setMsg("");
    setBusy(true);
    try {
      await api("POST", "/api/owner/plano", { acao: acaoNome });
      setMsg(ok);
      await load.reload();
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  async function pessoa() {
    setErro("");
    setMsg("");
    setBusy(true);
    try {
      await api("POST", "/api/owner/usuarios", { email, senha, nome });
      setEmail("");
      setSenha("");
      setNome("");
      setMsg("Pessoa registrada no painel.");
      await load.reload();
    } catch (err) {
      setErro(mensagemErro(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section class="fade-up stack">
      <div>
        <p class="eyebrow">Plano</p>
        <h2 class="title" style={{ margin: "2px 0 0" }}>Orçamentos do mês</h2>
      </div>
      <ScreenBody loading={load.loading} erro={load.erro} onRetry={load.reload}>
        {e && (
          <div class="stack">
            <div class="card stack" style={{ gap: 8 }}>
              <span class="caption">{e.plano === "pago" ? "Plano pago" : "Plano grátis"}</span>
              <div class="display font-mono" style={{ fontSize: 36 }}>
                {e.teto === null ? e.uso : `${e.uso}/${e.teto}`}
              </div>
              <p class="body muted" style={{ margin: 0 }}>
                {e.plano === "pago"
                  ? "Orçamento sem limite neste mês. A marca sai da página do pedido."
                  : e.bloqueado
                    ? "A folga acabou. Orçamento novo está pausado. Visita marcada, serviço em andamento e o caixa seguem abertos."
                    : e.carencia
                      ? `Folga aberta até ${e.carencia_ate_label}. Até lá, orçamento novo continua valendo.`
                      : "Cada orçamento enviado conta uma vez. Pedido recebido e visita concluída não entram de novo."}
              </p>
            </div>

            {erro && <p class="pill pill-err">{erro}</p>}
            {msg && <p class="pill pill-ok">{msg}</p>}

<AssinarThelinkpays estado={tlp} />
            {!tlp?.ligado && (<>
            <div class="card stack" style={{ gap: 8 }}>
              <strong>Proposta, ainda sem cobrança</strong>
              <p class="caption" style={{ margin: 0 }}>Nada é debitado daqui.</p>
              <div class="row-between"><span>Mês</span><span class="font-mono">{reais(e.proposta.plano_mensal_centavos)}</span></div>
              <div class="row-between"><span>Ano, por mês</span><span class="font-mono">{reais(e.proposta.plano_anual_mensal_centavos)}</span></div>
              <div class="row-between"><span>30 dias avulsos</span><span class="font-mono">{reais(e.proposta.mes_avulso_centavos)}</span></div>
              <div class="row-between"><span>Pessoa extra no painel</span><span class="font-mono">{reais(e.proposta.usuario_extra_centavos)}</span></div>
            </div>

            <p class="caption" style={{ margin: 0 }}>
              Registro manual, para a empresa ou para o suporte. Não passa cartão e não gera Pix.
            </p>
            {e.plano === "gratis" ? (
              <>
                <button class="btn-primary" type="button" disabled={busy} onClick={() => acao("pago", "Plano pago registrado.")}>
                  Registrar plano pago
                </button>
                <button class="btn-secondary" type="button" disabled={busy} onClick={() => acao("mes_avulso", "30 dias registrados.")}>
                  Registrar 30 dias
                </button>
              </>
            ) : (
              <button class="btn-secondary" type="button" disabled={busy} onClick={() => acao("gratis", "Voltou ao grátis.")}>
                Voltar ao grátis
              </button>
            )}
            <button class="btn-secondary" type="button" disabled={busy} onClick={() => acao("usuario_extra", "Mais uma vaga no painel.")}>
              Abrir vaga de pessoa extra
            </button>
            </>)}
            <div class="card stack" style={{ gap: 10 }}>
              <strong>Quem entra no painel</strong>
              <p class="caption" style={{ margin: 0 }}>
                {e.usuarios_limite === null
                  ? `${e.usuarios} ${e.usuarios === 1 ? "pessoa" : "pessoas"}. No pago não há teto.`
                  : `${e.usuarios} de ${e.usuarios_limite}. No grátis é 1, mais as vagas registradas.`}
              </p>
              <div>
                <label class="label" for="pessoa-nome">Nome</label>
                <input id="pessoa-nome" class="field" value={nome} onInput={(ev) => setNome((ev.target as HTMLInputElement).value)} />
              </div>
              <div>
                <label class="label" for="pessoa-email">E-mail</label>
                <input id="pessoa-email" class="field" type="email" value={email} onInput={(ev) => setEmail((ev.target as HTMLInputElement).value)} />
              </div>
              <div>
                <label class="label" for="pessoa-senha">Senha</label>
                <input id="pessoa-senha" class="field" type="password" value={senha} onInput={(ev) => setSenha((ev.target as HTMLInputElement).value)} />
              </div>
              <button class="btn-primary" type="button" disabled={busy || nome.trim().length < 2} onClick={() => void pessoa()}>
                Registrar pessoa
              </button>
            </div>
          </div>
        )}
      </ScreenBody>
    </section>
  );
}
