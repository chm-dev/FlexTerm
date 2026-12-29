import React from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';

// Presentational find widget: all search state and the xterm instance
// live in `TerminalComponent`.
const TerminalSearch = ({
  term,
  onTermChange,
  caseSensitive,
  wholeWord,
  regex,
  onToggleOption,
  resultIndex,
  resultCount,
  onNext,
  onPrev,
  onClose,
  inputRef,
}) => {
  // Toolbar buttons must not take focus away from the search box, otherwise
  // typing would stop landing in the input after a click.
  const keepFocus = (event) => event.preventDefault();
  // "1 of 5", "No results", or nothing while the box is empty.
  const renderMatchInfo = () => {
    if (!term) return null;
    if (resultCount === 0) {
      return <span className="ts-count ts-count--none">No results</span>;
    }
    const current = resultIndex >= 0 ? resultIndex + 1 : 1;
    return (
      <span className="ts-count">
        {current} of {resultCount}
      </span>
    );
  };

  const handleKeyDown = (event) => {
    event.stopPropagation();

    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.shiftKey) onPrev();
      else onNext();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <div
      className="terminal-search"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <input
        ref={inputRef}
        className="ts-input"
        type="text"
        spellCheck={false}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        placeholder="Find"
        aria-label="Find in terminal"
        value={term}
        onChange={(e) => onTermChange(e.target.value)}
        onKeyDown={handleKeyDown}
      />

      <button
        type="button"
        className={`ts-toggle${caseSensitive ? ' ts-toggle--on' : ''}`}
        title="Match Case"
        aria-pressed={caseSensitive}
        onMouseDown={keepFocus}
        onClick={() => onToggleOption('caseSensitive')}
      >
        Aa
      </button>
      <button
        type="button"
        className={`ts-toggle${wholeWord ? ' ts-toggle--on' : ''}`}
        title="Match Whole Word"
        aria-pressed={wholeWord}
        onMouseDown={keepFocus}
        onClick={() => onToggleOption('wholeWord')}
      >
        ab|
      </button>
      <button
        type="button"
        className={`ts-toggle${regex ? ' ts-toggle--on' : ''}`}
        title="Use Regular Expression"
        aria-pressed={regex}
        onMouseDown={keepFocus}
        onClick={() => onToggleOption('regex')}
      >
        .*
      </button>

      {renderMatchInfo()}

      <button
        type="button"
        className="ts-button"
        title="Previous match (Shift+Enter)"
        aria-label="Previous match"
        onMouseDown={keepFocus}
        onClick={onPrev}
      >
        <ChevronUp size={15} strokeWidth={1.9} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="ts-button"
        title="Next match (Enter)"
        aria-label="Next match"
        onMouseDown={keepFocus}
        onClick={onNext}
      >
        <ChevronDown size={15} strokeWidth={1.9} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="ts-button ts-close"
        title="Close (Escape)"
        aria-label="Close search"
        onMouseDown={keepFocus}
        onClick={onClose}
      >
        <X size={15} strokeWidth={1.9} aria-hidden="true" />
      </button>
    </div>
  );
};

export default TerminalSearch;
