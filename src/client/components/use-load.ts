import { useCallback, useEffect, useState } from "preact/hooks";
import { mensagemErro } from "../api";

/** Carrega uma tela e guarda os três estados: carregando, erro, dado. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [erro, setErro] = useState("");
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    setLoading(true);
    setErro("");
    try {
      setData(await load());
    } catch (e) {
      setData(null);
      setErro(mensagemErro(e));
    } finally {
      setLoading(false);
    }
    // O chamador lista as dependências de verdade.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => { void reload(); }, [reload]);
  return { data, erro, loading, reload, setData };
}
