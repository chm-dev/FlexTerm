import React from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';

/**
 * Monaco-style find widget for the terminal.
 *
 * A compact panel that floats over the upper-right corner of the terminal and
 * mimics the behaviour of Monaco's / VS Code's find control:
 *
 *   [ type-to-find input ][Aa][ab|][.*]  [ 1 of 5 ] [↑][↓][×]
 *
 * - Typing searches incrementally (the parent debounces and highlights every
 *   match via the xterm search addon).
 * - Enter / the ↓ button jump to the next match, Shift+Enter / the ↑ button to
 *   the previous one.
 * - Escape (or ×) closes the widget.
 * - The Aa / ab| / .* buttons toggle case sensitivity, whole-word matching and
 *   regular expressions, exactly like the editor's find widget.
 *
 * This component is purely presentational: all search state and the actual
 * searching live in `TerminalComponent`, which owns the xterm instance.
 */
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
  // "1 of 5" while a match is active, "No results" when the term produced
  // nothing, and nothing at all while the box is empty (as in Monaco).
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
    // Stop the key from bubbling into the terminal's own handlers.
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
      // Keep clicks inside the widget from reaching the terminal / window drag.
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