import { useEffect, useState } from "preact/hooks";
import { api } from "../api";

interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  area_atendimento: string;
  retorno_dias: number;
  sinal_tipo: string;
  sinal_valor: number;
  antecedencia_minima_min: number;
}

export function SettingsView() {
  const [s, setS] = useState<Settings | null>(null);
  const [msg, setMsg] = useState("");
  const [erro, setErro] = useState("");

  useEffect(() => {
    api<Settings>("GET", "/api/settings").then(setS).catch((e) => setErro(e.message));
  }, []);

  async function salvar() {
    if (!s) return;
    setErro("");
    try {
      await api("PUT", "/api/settings", s);
      setMsg("Configurações salvas.");
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (!s) return <p class="caption">Carregando…</p>;

  return (
    <section style={{ display: "grid", gap: 14 }}>
      <h2 class="heading" style={{ margin: 0 }}>Configurações</h2>
      {erro && <p class="pill pill-err">{erro}</p>}
      {msg && <p class="pill pill-ok">{msg}</p>}
      <div>
        <label class="label">Nome da empresa</label>
        <input class="field" value={s.nome} onInput={(e) => setS({ ...s, nome: (e.target as HTMLInputElement).value })} />
      </div>
      <div>
        <label class="label">WhatsApp</label>
        <input class="field" value={s.whatsapp} onInput={(e) => setS({ ...s, whatsapp: (e.target as HTMLInputElement).value })} />
      </div>
      <div>
        <label class="label">Área de atendimento</label>
        <input class="field" value={s.area_atendimento} onInput={(e) => setS({ ...s, area_atendimento: (e.target as HTMLInputElement).value })} />
      </div>
      <div>
        <label class="label">Dias para “Hora de voltar”</label>
        <input class="field font-mono" type="number" value={s.retorno_dias}
          onInput={(e) => setS({ ...s, retorno_dias: Number((e.target as HTMLInputElement).value) })} />
      </div>
      <div>
        <label class="label">Sinal</label>
        <select class="field" value={s.sinal_tipo}
          onChange={(e) => setS({ ...s, sinal_tipo: (e.target as HTMLSelectElement).value })}>
          <option value="nenhum">Nenhum</option>
          <option value="fixo">Valor fixo (R$)</option>
          <option value="percentual">Percentual (%)</option>
        </select>
      </div>
      {s.sinal_tipo !== "nenhum" && (
        <div>
          <label class="label">Valor do sinal</label>
          <input class="field font-mono" type="number" value={s.sinal_valor}
            onInput={(e) => setS({ ...s, sinal_valor: Number((e.target as HTMLInputElement).value) })} />
        </div>
      )}
      <button class="btn-primary" type="button" onClick={salvar}>Salvar</button>
    </section>
  );
}
