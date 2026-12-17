"use client";
import { useEffect, useId, useRef, useState } from "react";

export type Option = { value: string; label: string };

/**
 * A site-styled dropdown you can type into to filter, in place of the
 * browser's native select. Works in forms through a hidden input (name),
 * or controlled through value and onChange.
 *
 * allowCustom keeps whatever was typed, for open lists such as cuisine.
 */
export function Combo({
  label,
  name,
  options,
  value,
  defaultValue = "",
  onChange,
  allowCustom = false,
  placeholder = "Type to search…",
  readOnly = false,
  hint,
}: {
  label: string;
  name?: string;
  options: readonly Option[] | readonly string[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  allowCustom?: boolean;
  placeholder?: string;
  readOnly?: boolean;
  hint?: string;
}) {
  const opts: Option[] = options.map((o) =>
    typeof o === "string" ? { value: o, label: o } : o,
  );
  const [inner, setInner] = useState(defaultValue);
  const current = value ?? inner;
  const labelFor = (v: string) =>
    opts.find((o) => o.value === v)?.label ?? (allowCustom ? v : "");
  const [text, setText] = useState(labelFor(current));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);

  // Follow outside changes, such as Clear everything.
  useEffect(() => {
    if (!open) setText(labelFor(current));
  }, [current]);

  const typed = text.trim().toLowerCase();
  const showing =
    open && typed && typed !== labelFor(current).toLowerCase()
      ? opts.filter((o) => o.label.toLowerCase().includes(typed))
      : opts;
  const custom =
    allowCustom && typed && !opts.some((o) => o.label.toLowerCase() === typed);
  const rows: (Option & { custom?: boolean })[] = custom
    ? [
        ...showing,
        {
          value: text.trim(),
          label: "Use “" + text.trim() + "”",
          custom: true,
        },
      ]
    : showing;

  function choose(v: string) {
    if (value === undefined) setInner(v);
    onChange?.(v);
    setText(labelFor(v) || v);
    setOpen(false);
  }
  function close() {
    setOpen(false);
    // Typed text that matches nothing goes back to the last choice.
    if (allowCustom && text.trim() !== labelFor(current)) choose(text.trim());
    else setText(labelFor(current));
  }
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`[data-i="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  return (
    <div
      className="combo"
      ref={box}
      onBlur={(e) => {
        if (!box.current?.contains(e.relatedTarget as Node)) close();
      }}
    >
      <label htmlFor={id}>{label}</label>
      <div className="combo-field">
        <input
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={id + "-list"}
          aria-autocomplete="list"
          aria-activedescendant={open ? id + "-" + active : undefined}
          autoComplete="off"
          readOnly={readOnly}
          placeholder={placeholder}
          value={text}
          onFocus={() => !readOnly && setOpen(true)}
          onClick={() => !readOnly && setOpen(true)}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (readOnly) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(a + 1, rows.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === "Enter" && open && rows[active]) {
              e.preventDefault();
              choose(rows[active]!.value);
            } else if (e.key === "Escape") {
              setOpen(false);
              setText(labelFor(current));
            }
          }}
        />
        {current && !readOnly && (
          <button
            type="button"
            className="combo-clear"
            aria-label={"Clear " + label}
            onClick={() => {
              choose("");
              setText("");
            }}
          >
            ×
          </button>
        )}
        <span className="combo-caret" aria-hidden="true">
          ▾
        </span>
      </div>
      {name && <input type="hidden" name={name} value={current} />}
      {hint && <small>{hint}</small>}
      {open && (
        <ul className="combo-list" role="listbox" id={id + "-list"} ref={list}>
          {rows.length ? (
            rows.map((o, i) => (
              <li
                key={o.value + (o.custom ? "+" : "")}
                id={id + "-" + i}
                data-i={i}
                role="option"
                aria-selected={o.value === current}
                className={i === active ? "active" : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(o.value)}
              >
                {o.label}
              </li>
            ))
          ) : (
            <li className="combo-empty">No matches</li>
          )}
        </ul>
      )}
    </div>
  );
}
