/* One entry in a filter dropdown. SKU entries carry the MMD mapping like the
   Daily PO page: MMD Item Code badge, MMD SKU name, and the trade's own SKU
   name underneath (see skuOption in @/lib/filter-cascade). */

export type FilterOption = { key: string; label: string; subLabel?: string; code?: string };

/** Search box match on any of the entry's names. `lower` is the lower-cased query. */
export function optionMatches(o: FilterOption, lower: string): boolean {
  return (
    o.label.toLowerCase().includes(lower) ||
    o.key.toLowerCase().includes(lower) ||
    (!!o.subLabel && o.subLabel.toLowerCase().includes(lower)) ||
    (!!o.code && o.code.toLowerCase().includes(lower))
  );
}

export function FilterOptionLabel({ opt }: { opt: FilterOption }) {
  if (!opt.code && !opt.subLabel) {
    return (
      <span className="truncate flex-1" title={opt.label}>
        {opt.label}
      </span>
    );
  }
  return (
    <span className="block min-w-0 flex-1">
      <span className="flex items-center gap-1.5">
        {opt.code && (
          <span className="font-mono text-[9px] font-bold px-1.5 rounded bg-purple-100 text-purple-800 shrink-0">
            {opt.code}
          </span>
        )}
        <span className="truncate text-xs font-bold text-slate-900" title={opt.label}>
          {opt.label}
        </span>
      </span>
      {opt.subLabel && (
        <span className="block text-[10px] font-medium text-slate-400 truncate mt-0.5" title={opt.subLabel}>
          {opt.subLabel}
        </span>
      )}
    </span>
  );
}
