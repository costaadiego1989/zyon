export function ImageQuantity({
  count,
  onChange,
  disabled,
  label = "Quantidade de imagens",
}: {
  count: number;
  onChange: (n: number) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <div className="mga-form">
      <label>
        {label}
        <select
          aria-label={label}
          value={count}
          disabled={disabled}
          onChange={(event) => onChange(Number(event.target.value))}
        >
          {[1, 2, 3].map((n) => (
            <option value={n} key={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <p aria-live="polite">
        Geração de até {count} {count === 1 ? "imagem" : "imagens"} por até{" "}
        <strong>{(count * 0.25).toLocaleString("pt-BR")} crédito</strong>. Cada
        imagem gerada custa 0,25 crédito. A primeira aprovação de cada imagem
        custa mais 0,75. Se aprovar todas, o total será de {count}{" "}
        {count === 1 ? "crédito" : "créditos"}.
      </p>
    </div>
  );
}
