import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useMenuKeyboard } from '../hooks/useMenuKeyboard';
import '../scss/dropdown.scss';

// Options are strings or { value, label, disabled? } objects. The parent owns
// positioning; selection closes automatically unless closeOnSelect is false.
const normalizeOption = (option) => {
  if (typeof option === 'string') {
    return { value: option, label: option, raw: option, disabled: false };
  }
  if (option == null) return { value: '', label: '', raw: option, disabled: true };
  const value = option.value ?? option.id ?? '';
  return {
    value,
    label: String(option.label ?? value),
    raw: option,
    disabled: Boolean(option.disabled),
  };
};

const Dropdown = ({
  open = false,
  options = [],
  selectedValue = null,
  onSelect,
  onClose,
  menuRef,
  returnFocusRef,
  className = '',
  style,
  ariaLabel = 'Options',
  placement,
  filterable = false,
  filterLabel = 'Filter options',
  filterPlaceholder = 'Filter options…',
  emptyLabel = 'No matching options',
  optionClassName = '',
  dataAttribute = 'data-option-value',
  selectedClassName = '',
  filterOptions,
  closeOnSelect = true,
}) => {
  const internalRef = useRef(null);
  const inputRef = useRef(null);
  const containerRef = menuRef || internalRef;
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);
  const optionsId = useId();
  // A typed character can focus this input in the same keystroke, so the
  // caret is placed once the new value has actually rendered.
  const typedCaretRef = useRef(false);

  const normalizedOptions = useMemo(() => options.map(normalizeOption), [options]);
  const filteredOptions = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    if (!filterable || !normalizedQuery) return normalizedOptions;
    return normalizedOptions.filter((option) => {
      if (filterOptions) return filterOptions(option, normalizedQuery);
      return option.label.toLowerCase().includes(normalizedQuery)
        || String(option.value).toLowerCase().includes(normalizedQuery);
    });
  }, [filterable, filterOptions, normalizedOptions, query]);

  const close = (restoreFocus = true, returnFocus = returnFocusRef?.current) => {
    onClose?.();
    if (restoreFocus && returnFocus?.isConnected && typeof returnFocus.focus === 'function') {
      returnFocus.focus();
    }
  };

  useEffect(() => {
    setQuery('');
    setActiveIndex(-1);
    if (!open) return;
    if (filterable) inputRef.current?.focus();
  }, [open, filterable]);

  // The guard owns these keys document-wide while open, so they keep steering
  // the menu even after focus drifts out of it. `is-active` stays an unstyled
  // marker: the DOM-focused option's ring is the single indicator.
  const typeIntoFilter = (nextQuery) => {
    inputRef.current?.focus();
    setActiveIndex(-1);
    if (nextQuery === query) return;
    typedCaretRef.current = true;
    setQuery(nextQuery);
  };

  useEffect(() => {
    if (!typedCaretRef.current) return;
    typedCaretRef.current = false;
    const end = inputRef.current?.value?.length ?? 0;
    inputRef.current?.setSelectionRange?.(end, end);
  }, [query]);

  useMenuKeyboard({
    open,
    containerRef,
    onClose: () => close(),
    focusOnOpen: !filterable,
    onNavigate: (index) => setActiveIndex(index),
    onType: filterable ? (char) => typeIntoFilter(query + char) : undefined,
    onBackspace: filterable ? () => typeIntoFilter(query.slice(0, -1)) : undefined,
  });

  useEffect(() => {
    setActiveIndex((index) => Math.min(index, filteredOptions.length - 1));
  }, [filteredOptions.length]);

  const selectOption = (option) => {
    const returnFocus = returnFocusRef?.current;
    onSelect?.(option.value, option.raw);
    if (closeOnSelect) close(true, returnFocus);
  };

  if (!open) return null;

  return (
    <div
      ref={containerRef}
      className={`dropdown ${className}`.trim()}
      style={style}
      role="menu"
      aria-label={ariaLabel}
      data-placement={placement}
    >
      {filterable && (
        <input
          ref={inputRef}
          className="dropdown__filter"
          type="text"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(-1);
          }}
          placeholder={filterPlaceholder}
          aria-label={filterLabel}
          aria-controls={`${optionsId}-options`}
          autoComplete="off"
          spellCheck={false}
        />
      )}
      <div
        id={`${optionsId}-options`}
        className="dropdown__options"
        role="group"
        aria-label={`${ariaLabel} options`}
      >
        {filteredOptions.map((option, index) => {
          const isSelected = option.value === selectedValue;
          // Unstyled hook: the single focus indicator is the global
          // :focus-visible ring on the DOM-focused option.
          const isActive = index === activeIndex;
          const extraClass = typeof optionClassName === 'function'
            ? optionClassName(option.raw, isSelected)
            : optionClassName;
          return (
            <button
              id={`${optionsId}-option-${index}`}
              key={`${option.value}-${index}`}
              type="button"
              role="menuitem"
              className={`dropdown__option${isSelected ? ' is-current' : ''}${isActive ? ' is-active' : ''} ${extraClass || ''}`.trim()}
              aria-current={isSelected ? 'true' : undefined}
              data-active={isActive ? 'true' : undefined}
              disabled={option.disabled}
              {...(dataAttribute ? { [dataAttribute]: option.value } : {})}
              onClick={() => selectOption(option)}
              onFocus={() => setActiveIndex(index)}
            >
              <span>{option.label}</span>
              {isSelected && (
                <span className={`dropdown__selected ${selectedClassName}`.trim()} aria-hidden="true">✓</span>
              )}
            </button>
          );
        })}
        {filteredOptions.length === 0 && (
          <div className="dropdown__empty" role="status">{emptyLabel}</div>
        )}
      </div>
    </div>
  );
};

export default Dropdown;
