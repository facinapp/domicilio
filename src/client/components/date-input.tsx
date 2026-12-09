import { formatDateBR } from "../../shared/format";

export function DateInput(props: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  label?: string;
}) {
  return (
    <div>
      {props.label && <label class="label" for={props.id}>{props.label}</label>}
      <input
        id={props.id}
        class="field"
        inputMode="numeric"
        placeholder="DD/MM/AAAA"
        value={props.value}
        onInput={(e) => props.onChange(formatDateBR((e.target as HTMLInputElement).value))}
      />
    </div>
  );
}
