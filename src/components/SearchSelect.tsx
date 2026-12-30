"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";

export type SearchOption = { value: string; label: string; keywords?: string };
const NONE: SearchOption[] = [];
export function FormSearchSelect({ label, name, options, required = false }: {
  label: string; name: string; options: SearchOption[]; required?: boolean;
}) {
  const [value,setValue]=useState("");
  return <SearchSelect label={label} name={name} options={options} required={required} value={value} onChange={setValue}/>;
}

/** Pass `options` for a short list, or `load` to search a long one on the server as the person types. */
export function SearchSelect({ label, value, onChange, options = NONE, load, required = false, disabled = false, name,
  placeholder = "Search by name or code" }: {
  label: string; value: string; onChange: (value: string) => void; options?: SearchOption[]; load?: (query: string) => Promise<SearchOption[]>;
  required?: boolean; disabled?: boolean; placeholder?: string; name?: string;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [found, setFound] = useState<SearchOption[] | null>(null);
  const [picked, setPicked] = useState<SearchOption | null>(null);
  const [failed, setFailed] = useState(false);
  const loader = useRef(load); loader.current = load;
  const remote = !!load;
  useEffect(() => {
    if (!remote || !open) return;
    let live = true;
    const timer = setTimeout(() => { loader.current!((query || "").trim()).then((rows) => { if (live) { setFound(rows); setFailed(false); setActive(0); } }).catch(() => { if (live) { setFound([]); setFailed(true); } }); }, query ? 250 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [remote, open, query]);
  const words = (query || "").toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = remote ? found || NONE : options.filter(o => words.every(w => (o.label + " " + (o.keywords || "")).toLowerCase().includes(w)));
  const selected = options.find(o => o.value === value) || (picked?.value === value ? picked : undefined);
  useEffect(() => {
    inputRef.current?.setCustomValidity(required && !value ? "Select an option from the list." : "");
  }, [required, value]);
  const choose = (option: SearchOption) => {
    setPicked(option); onChange(option.value); setQuery(null); setOpen(false); setActive(0);
  };
  return <div className="search-select" onBlur={e => {
    if (!e.currentTarget.contains(e.relatedTarget)) { setOpen(false); setQuery(null); }
  }}>
    <label htmlFor={id} className="search-select-label">{label}{required && <span aria-hidden="true"> *</span>}</label>
    <div className="search-select-input"><Search size={17} aria-hidden="true"/>
      <input ref={inputRef} id={id} type="text" role="combobox" autoComplete="off" aria-expanded={open}
        aria-controls={id + "-list"} aria-autocomplete="list" aria-required={required}
        aria-activedescendant={open && matches[active] ? id + "-option-" + active : undefined}
        placeholder={placeholder} value={query ?? selected?.label ?? ""} disabled={disabled}
        required={required} onFocus={e => { setOpen(true); setActive(0); e.currentTarget.select(); }}
        onClick={() => setOpen(true)}
        onChange={e => { setQuery(e.target.value); setOpen(true); setActive(0); if (value) onChange(""); }}
        onKeyDown={e => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault(); setOpen(true);
            setActive(i => Math.max(0, Math.min(matches.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
          } else if (e.key === "Enter" && open) {
            e.preventDefault(); if (matches[active]) choose(matches[active]);
          } else if (e.key === "Escape") { setOpen(false); setQuery(null); }
        }} />
      <ChevronDown size={17} aria-hidden="true"/>
    </div>
    {name && <input type="hidden" name={name} value={value}/>}
    {open && !disabled && <div className="search-select-options" id={id + "-list"} role="listbox" aria-label={label}>
      {matches.length === 0 ? <p role="status">{failed ? "The search did not work. Try again." : remote && !found ? "Searching…" : "No matching options."}</p> : matches.map((option, index) =>
        <button key={option.value} id={id + "-option-" + index} type="button" role="option"
          aria-selected={option.value === value} tabIndex={-1}
          className={active === index ? "is-active" : ""} onMouseDown={e => e.preventDefault()}
          onMouseEnter={() => setActive(index)} onClick={() => choose(option)}>
          <span>{option.label}</span>{option.value === value && <Check size={16}/>}
        </button>)}
    </div>}
  </div>;
}
