'use client';

import { useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';

/** Multi-select chips with an optional "add your own" field. */
export function ChipSelect({
  options,
  value,
  onChange,
  max,
  allowCustom = true,
  placeholder = 'Add your own',
}: {
  options: readonly string[];
  value: string[];
  onChange: (next: string[]) => void;
  max?: number;
  allowCustom?: boolean;
  placeholder?: string;
}) {
  const [custom, setCustom] = useState('');
  const all = Array.from(new Set([...options, ...value]));
  const atMax = max !== undefined && value.length >= max;

  const toggle = (opt: string) => {
    if (value.includes(opt)) onChange(value.filter(v => v !== opt));
    else if (!atMax) onChange([...value, opt]);
  };

  const addCustom = () => {
    const v = custom.trim();
    if (!v || value.includes(v) || atMax) return;
    onChange([...value, v]);
    setCustom('');
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {all.map(opt => {
          const selected = value.includes(opt);
          return (
            <button
              key={opt}
              type="button"
              onClick={() => toggle(opt)}
              aria-pressed={selected}
              disabled={!selected && atMax}
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm transition-colors',
                selected
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-background hover:bg-muted disabled:opacity-40'
              )}
            >
              {selected && <Check className="h-3 w-3" />}
              {opt}
            </button>
          );
        })}
      </div>
      {allowCustom && (
        <div className="flex max-w-sm gap-2">
          <Input
            value={custom}
            onChange={e => setCustom(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addCustom();
              }
            }}
            placeholder={placeholder}
            className="h-9"
            disabled={atMax}
          />
          <button
            type="button"
            onClick={addCustom}
            disabled={atMax || !custom.trim()}
            className="inline-flex h-9 items-center gap-1 rounded-md border px-3 text-sm hover:bg-muted disabled:opacity-40"
          >
            <Plus className="h-4 w-4" /> Add
          </button>
        </div>
      )}
      {max !== undefined && (
        <p className="text-xs text-muted-foreground">
          {value.length}/{max} selected
        </p>
      )}
    </div>
  );
}
