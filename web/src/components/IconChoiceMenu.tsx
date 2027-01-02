import { Check, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import './icon-choice-menu.css';

type Choice<Value extends string> = {
  value: Value;
  label: string;
  icon: LucideIcon;
  lang?: string;
};

type IconChoiceMenuProps<Value extends string> = {
  className?: string;
  label: string;
  icon: LucideIcon;
  value: Value;
  choices: readonly Choice<Value>[];
  onChange: (value: Value) => void;
  triggerText?: string;
  disabled?: boolean;
};

// IconChoiceMenu renders a compact icon-only trigger with accessible radio menu choices.
export function IconChoiceMenu<Value extends string>({
  className,
  label,
  icon: ActiveIcon,
  value,
  choices,
  onChange,
  triggerText,
  disabled,
}: IconChoiceMenuProps<Value>) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const options = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();
  const active = Math.max(
    0,
    choices.findIndex((choice) => choice.value === value),
  );

  useEffect(() => {
    if (!open) return;
    options.current[active]?.focus();
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open, active]);

  const close = (restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus();
  };

  const handleKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!open) return;
    const current = options.current.findIndex((item) => item === document.activeElement);
    let next: number;
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      case 'ArrowDown':
        next = (current + 1) % choices.length;
        break;
      case 'ArrowUp':
        next = (current + choices.length - 1) % choices.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = choices.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    options.current[next]?.focus();
  };

  return (
    <div
      className={`iconChoiceMenu ${className ?? ''}`.trim()}
      ref={root}
      onKeyDown={handleKey}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        className={triggerText ? 'iconChoiceTrigger iconChoiceTriggerText' : 'iconChoiceTrigger'}
        disabled={disabled}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((previous) => !previous)}
        onKeyDown={(event) => {
          if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {triggerText ?? <ActiveIcon size={20} aria-hidden="true" />}
      </button>
      {open ? (
        <div id={menuId} role="menu" aria-label={label} className="iconChoicePanel">
          {choices.map(({ value: option, label: text, icon: Icon, lang }, index) => (
            <button
              key={option}
              ref={(element) => {
                options.current[index] = element;
              }}
              type="button"
              role="menuitemradio"
              aria-checked={option === value}
              tabIndex={-1}
              onClick={() => {
                onChange(option);
                close(true);
              }}
            >
              <Icon size={16} aria-hidden="true" />
              <span lang={lang}>{text}</span>
              {option === value ? <Check size={16} aria-hidden="true" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
