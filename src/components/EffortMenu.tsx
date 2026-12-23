import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, ChevronDown } from 'lucide-react';
import type { ReasoningEffort } from '../types';

type EffortValue = Exclude<ReasoningEffort, 'auto'>;

const OPTIONS: Array<{ value: EffortValue; label: string }> = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

export function EffortMenu({ value, onChange, disabled, variant = 'composer', label = 'Reasoning effort' }: {
  value: EffortValue;
  onChange: (value: EffortValue) => void;
  disabled?: boolean;
  variant?: 'composer' | 'field';
  label?: string;
}) {
  const current = OPTIONS.find((option) => option.value === value) || OPTIONS[OPTIONS.length - 1];
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        {variant === 'composer' ? (
          <button type="button" className="composer-effort" title={label} disabled={disabled}>
            <span className="composer-effort-label">Effort</span>
            <span className="composer-effort-value">{current.label}</span>
            <ChevronDown size={13} aria-hidden="true" />
          </button>
        ) : (
          <button type="button" className="field-select-trigger" title={label} disabled={disabled}>
            <span><span className="sr-only">{label} </span>{current.label}</span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        )}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu-content effort-menu" align="start" sideOffset={6} collisionPadding={8}>
          <DropdownMenu.RadioGroup value={value} onValueChange={(next) => onChange(next as EffortValue)}>
            {OPTIONS.map((option) => (
              <DropdownMenu.RadioItem key={option.value} value={option.value} className="menu-item effort-menu-item" disabled={disabled}>
                <span className="effort-option-label">{option.label}</span>
                <DropdownMenu.ItemIndicator className="menu-check"><Check size={14} aria-hidden="true" /></DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
