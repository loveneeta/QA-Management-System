"use client";

import { useId, useState } from "react";
import { Search } from "lucide-react";

export type SearchOption = { value: string; label: string; keywords?: string };
export function FormSearchSelect({ label, name, options, required = false }: {
  label: string; name: string; options: SearchOption[]; required?: boolean;
}) {
  const [value,setValue]=useState("");
  return <SearchSelect label={label} name={name} options={options} required={required} value={value} onChange={setValue}/>;
}
export function SearchSelect({ label, value, onChange, options, required = false, disabled = false, name,
  placeholder = "Search by name or code" }: {
  label: string; value: string; onChange: (value: string) => void; options: SearchOption[];
  required?: boolean; disabled?: boolean; placeholder?: string; name?: string;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = options.filter(o => words.every(w => `${o.label} ${o.keywords || ""}`.toLowerCase().includes(w)));
  const selected = options.find(o => o.value === value);
  const visible = selected && !matches.some(o => o.value === value) ? [selected, ...matches] : matches;
  return <div className="search-select">
    <label htmlFor={id} className="search-select-label">{label}{required && <span aria-hidden="true"> *</span>}</label>
    <div className="search-select-input"><Search size={17} aria-hidden="true"/>
      <input type="search" aria-label={`Search ${label}`} placeholder={placeholder} value={query}
        disabled={disabled} onChange={e=>setQuery(e.target.value)}/></div>
    <select id={id} name={name} required={required} disabled={disabled} value={value}
      onChange={e=>{onChange(e.target.value);setQuery("");}}>
      <option value="">Select {label.toLowerCase()}</option>
      {visible.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
    {query && <small className="text-slate-600" role="status">{matches.length} matching {matches.length===1?"option":"options"}</small>}
  </div>;
}
