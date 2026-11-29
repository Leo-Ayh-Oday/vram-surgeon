import { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Check, ChevronDown } from 'lucide-react';
import styles from './SelectMenu.module.css';

export type SelectOption = {
  value: string;
  label: string;
  hint?: string;
};

type SelectMenuProps = {
  label: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  describedBy?: string;
  targeted?: boolean;
};

export function SelectMenu({
  label,
  value,
  options,
  onChange,
  describedBy,
  targeted = false,
}: SelectMenuProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const baseId = useId();
  const listId = `${baseId}-listbox`;
  const reduceMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const [activeIndex, setActiveIndex] = useState(selectedIndex);
  const selected = options[selectedIndex];

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open, selectedIndex]);

  const selectOption = (index: number) => {
    const option = options[index];
    if (!option) {
      return;
    }
    onChange(option.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div
      ref={rootRef}
      className={`${styles.root} ${open ? styles.open : ''}`}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          setOpen(false);
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${baseId}-option-${activeIndex}` : undefined}
        aria-describedby={describedBy}
        data-surgical-target={targeted ? 'true' : undefined}
        className={styles.trigger}
        onClick={() => {
          if (!open) {
            setActiveIndex(selectedIndex);
          }
          setOpen((current) => !current);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) {
              const direction = event.key === 'ArrowDown' ? 1 : -1;
              setActiveIndex((selectedIndex + direction + options.length) % options.length);
              setOpen(true);
              return;
            }
            const direction = event.key === 'ArrowDown' ? 1 : -1;
            setActiveIndex((current) => (current + direction + options.length) % options.length);
            return;
          }
          if (event.key === 'Home' || event.key === 'End') {
            event.preventDefault();
            setActiveIndex(event.key === 'Home' ? 0 : options.length - 1);
            setOpen(true);
            return;
          }
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            if (open) {
              selectOption(activeIndex);
            } else {
              setOpen(true);
            }
            return;
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            setOpen(false);
            return;
          }
          if (event.key === 'Tab') {
            setOpen(false);
          }
        }}
      >
        <span className={styles.value}>{selected?.label ?? value}</span>
        <ChevronDown className={styles.chevron} size={16} strokeWidth={1.8} aria-hidden="true" />
      </button>

      <AnimatePresence>
        {open ? (
          <motion.div
            id={listId}
            role="listbox"
            aria-label={label}
            className={styles.popover}
            initial={reduceMotion ? false : { opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? undefined : { opacity: 0, y: -4, scale: 0.985 }}
            transition={{ duration: reduceMotion ? 0 : 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            {options.map((option, index) => (
              <button
                key={option.value}
                id={`${baseId}-option-${index}`}
                type="button"
                role="option"
                aria-selected={option.value === value}
                data-active={index === activeIndex ? 'true' : undefined}
                className={styles.option}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => selectOption(index)}
              >
                <span className={styles.optionText}>
                  <span>{option.label}</span>
                  {option.hint ? <small>{option.hint}</small> : null}
                </span>
                {option.value === value ? <Check size={15} strokeWidth={2} aria-hidden="true" /> : null}
              </button>
            ))}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
