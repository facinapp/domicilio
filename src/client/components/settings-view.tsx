import { useEffect, useState } from "preact/hooks";
import { formatPhoneBR, formatTimeBR } from "../../shared/format";
import { api, mensagemErro, type DiaHorario, type Settings } from "../api";
import { ScreenBody } from "./ui";
import { useLoad } from "./use-load";
import { AcessoView } from "./acesso-view";

const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

function horarioPadrao(): Record<string, DiaHorario> {
  const out: Record<string, DiaHorario> = {};
  for (let d = 0; d <= 6; d++) {
    out[String(d)] = d === 0
      ? { aberto: false, inicio: "08:00", fim: "18:00" }
      : d === 6
        ? { aberto: true, inicio: "08:00", fim: "12:00" }
        : { aberto: true, inicio: "08:00", fim: "18:00" };
  }
  return out;
}

export function SettingsView(props: { onSaved: (nome: string) => void }) {
  const load = useLoad(() => api<Settings>("GET", "/api/settings"), []);
  const [s, setS] = useState<Settings | null>(null);
  const [erro, setErro] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!load.data) return;
    setS({
      ...load.data,
      whatsapp: load.data.whatsapp ? formatPhoneBR(load.data.whatsapp) : "",
      horarios: { ...horarioPadrao(), ...(load.data.horarios ?? {}) },
    });
  }, [load.data]);

  function dia(i: number): DiaHorario {
    return s?.horarios[String(i)] ?? { aberto: false, inicio: "08:00", fim: "18:00" };
  }

  function setDia(i: number, patch: Partial<DiaHorario>) {
    if (!s) return;
    setS({ ...s, horarios: { ...s.horarios, [String(i)]: { ...dia(i), ...patch } } });
  }

  async function salvar() {
    if (!s) return;
    setErro("");
    setMsg("");
    setBusy(true);
    try {
      await api("PUT", "/api/settings", {
        nome: s.nome,
        whatsapp: s.whatsapp,
        endereco: s.endereco,
        area_atendimento: s.area_atendimento,
        retorno_dias: s.retorno_dias,
        sinal_tipo: s.sinal_tipo,
        sinal_valor: s.sinal_valor,
        antecedencia_minima_min: s.antecedencia_minima_min,
        intervalo_min: s.intervalo_min,
        horarios: s.horarios,
        lembrete_janelas: s.lembrete_janelas,
        pix_chave: s.pix_chave ?? "",
        pix_nome: s.pix_nome ?? "",
        pix_cidade: s.pix_cidade ?? "",
      });
      setMsg("Ajustes salvos.");
      props.onSaved(s.nome.trim());
    } catch (e) {
      setErro(mensagemErro(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section class="fade-up stack">
      <div>
        <p class="eyebrow">Ajustes</p>
        <h2 class="title" style={{ margin: "2px 0 0" }}>A empresa</h2>
        <p class="caption" style={{ margin: "6px 0 0" }}>O nome, o telefone e o endereço aparecem para quem pede o serviço.</p>
      </div>
      <ScreenBody loading={load.loading || (!load.erro && !s)} erro={load.erro} onRetry={load.reload}>
        {s && (
          <div class="stack">
            {erro && <p class="pill pill-err">{erro}</p>}
            {msg && <p class="pill pill-ok">{msg}</p>}
            <div>
              <label class="label" for="nome">Nome da empresa</label>
              <input id="nome" class="field" value={s.nome} onInput={(e) => setS({ ...s, nome: (e.target as HTMLInputElement).value })} />
            </div>
            <div>
              <label class="label" for="zap">Telefone / WhatsApp</label>
              <input id="zap" class="field" inputMode="tel" value={s.whatsapp}
                onInput={(e) => setS({ ...s, whatsapp: formatPhoneBR((e.target as HTMLInputElement).value) })} />
            </div>
            <div>
              <label class="label" for="end">Endereço</label>
              <input id="end" class="field" value={s.endereco} onInput={(e) => setS({ ...s, endereco: (e.target as HTMLInputElement).value })} />
            </div>
            <div>
              <label class="label" for="area">Onde atende</label>
              <input id="area" class="field" placeholder="Bairros ou cidades" value={s.area_atendimento}
                onInput={(e) => setS({ ...s, area_atendimento: (e.target as HTMLInputElement).value })} />
            </div>

            <h3 class="heading" style={{ margin: "8px 0 0" }}>Horários</h3>
            {DIAS.map((nome, i) => {
              const d = dia(i);
              return (
                <div key={nome} class="hora-line">
                  <button type="button" class={d.aberto ? "chip chip-on" : "chip"} onClick={() => setDia(i, { aberto: !d.aberto })}>
                    {nome}
                  </button>
                  {d.aberto ? (
                    <>
                      <input class="field field-time font-mono" aria-label={`${nome} abre`} inputMode="numeric" value={d.inicio}
                        onInput={(e) => setDia(i, { inicio: formatTimeBR((e.target as HTMLInputElement).value) })} />
                      <input class="field field-time font-mono" aria-label={`${nome} fecha`} inputMode="numeric" value={d.fim}
                        onInput={(e) => setDia(i, { fim: formatTimeBR((e.target as HTMLInputElement).value) })} />
                    </>
                  ) : <span class="caption">Fechado</span>}
                </div>
              );
            })}

            <div>
              <label class="label" for="ant">Antecedência mínima (minutos)</label>
              <input id="ant" class="field font-mono" inputMode="numeric" value={s.antecedencia_minima_min}
                onInput={(e) => setS({ ...s, antecedencia_minima_min: Number((e.target as HTMLInputElement).value) })} />
            </div>
            <div>
              <label class="label" for="int">Intervalo entre horários (minutos)</label>
              <input id="int" class="field font-mono" inputMode="numeric" value={s.intervalo_min}
                onInput={(e) => setS({ ...s, intervalo_min: Number((e.target as HTMLInputElement).value) })} />
            </div>
            <div>
              <label class="label" for="ret">Dias sem serviço para a lista Hora de voltar</label>
              <input id="ret" class="field font-mono" inputMode="numeric" value={s.retorno_dias}
                onInput={(e) => setS({ ...s, retorno_dias: Number((e.target as HTMLInputElement).value) })} />
            </div>
            <div>
              <label class="label" for="sinal">Sinal depois da aprovação</label>
              <select id="sinal" class="field" value={s.sinal_tipo} onChange={(e) => setS({ ...s, sinal_tipo: (e.target as HTMLSelectElement).value })}>
                <option value="nenhum">Nenhum</option>
                <option value="fixo">Valor fixo (R$)</option>
                <option value="percentual">Percentual (%)</option>
              </select>
            </div>
            {s.sinal_tipo !== "nenhum" && (
              <div>
                <label class="label" for="sv">Valor do sinal</label>
                <input id="sv" class="field font-mono" inputMode="decimal" value={s.sinal_valor}
                  onInput={(e) => setS({ ...s, sinal_valor: Number((e.target as HTMLInputElement).value) })} />
              </div>
            )}
            <div>
              <strong>Pix da empresa</strong>
              <p class="caption" style={{ margin: "4px 0 0" }}>O sinal cai nesta chave. Sem chave, o pedido não mostra Pix.</p>
            </div>
            <div>
              <label class="label" for="pix-chave">Chave Pix (CPF/CNPJ só números, celular com +55, e-mail ou chave aleatória)</label>
              <input id="pix-chave" class="field" autoComplete="off" maxLength={77} value={s.pix_chave ?? ""}
                onInput={(e) => setS({ ...s, pix_chave: (e.target as HTMLInputElement).value })} />
            </div>
            <div>
              <label class="label" for="pix-nome">Nome de quem recebe</label>
              <input id="pix-nome" class="field" maxLength={25} value={s.pix_nome ?? ""}
                onInput={(e) => setS({ ...s, pix_nome: (e.target as HTMLInputElement).value })} />
            </div>
            <div>
              <label class="label" for="pix-cidade">Cidade</label>
              <input id="pix-cidade" class="field" maxLength={15} value={s.pix_cidade ?? ""}
                onInput={(e) => setS({ ...s, pix_cidade: (e.target as HTMLInputElement).value })} />
            </div>
            <button class="btn-primary" type="button" disabled={busy || s.nome.trim().length < 2} onClick={() => void salvar()}>
              {busy ? "Salvando…" : "Salvar ajustes"}
            </button>
            <AcessoView />
          </div>
        )}
      </ScreenBody>
    </section>
  );
}
