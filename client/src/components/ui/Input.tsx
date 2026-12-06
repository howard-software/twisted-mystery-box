import { useId } from "react";
import type { ReactNode } from "react";

export interface InputProps {
  label?: ReactNode;
  hint?: ReactNode;
  prefix?: string;
  suffix?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: "text" | "number";
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  error?: string | null;
  action?: ReactNode;
}

export function Input({
  label,
  hint,
  prefix,
  suffix,
  value,
  onChange,
  placeholder,
  type = "text",
  min,
  max,
  step,
  disabled,
  error,
  action,
}: InputProps) {
  const id = useId();
  return (
    <div className="field">
      {label ? (
        <label className="field__label" htmlFor={id}>
          <span>{label}</span>
          {hint ? <span className="field__hint">{hint}</span> : null}
        </label>
      ) : null}
      <div className="input" style={error ? { borderColor: "rgba(248,113,113,0.6)" } : undefined}>
        {prefix ? <span className="input__addon input__addon--prefix">{prefix}</span> : null}
        <input
          id={id}
          type={type}
          inputMode={type === "number" ? "decimal" : undefined}
          value={value}
          placeholder={placeholder}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={Boolean(error)}
        />
        {suffix ? <span className="input__addon input__addon--suffix">{suffix}</span> : null}
        {action}
      </div>
      {error ? (
        <span className="small" style={{ color: "var(--red)" }}>
          {error}
        </span>
      ) : null}
    </div>
  );
}
