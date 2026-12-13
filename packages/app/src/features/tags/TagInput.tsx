import { useId, useState, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import { useTagSuggestionsQuery } from './queries';
import { addTag, canonicalTag, SPECIAL_TAGS, specialTagConflict } from './rules';

/**
 * Chip input shared by the Conversation and Project dialogs.
 *
 * - Automatically strips any leading `#` as the user types or pastes.
 * - Supports `layout="stacked"` (existing tags above, input box in middle,
 *   optional standard tags row below with no annotation prose) for Session Prompt.
 */
export function TagInput({
  id,
  label,
  value,
  onChange,
  disabled = false,
  layout = 'inline',
  showStandardTags = false,
}: {
  id: string;
  label: string;
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  layout?: 'inline' | 'stacked';
  showStandardTags?: boolean;
}) {
  const [draft, setDraft] = useState('');
  const [focused, setFocused] = useState(false);
  const listId = useId();
  const prefix = canonicalTag(draft) ?? '';
  const suggestions = useTagSuggestionsQuery(prefix, focused && !disabled);
  const options = (suggestions.data ?? []).filter((name) => !value.includes(name));
  const conflict = specialTagConflict(value);

  const commit = (raw: string) => {
    onChange(addTag(value, raw));
    setDraft('');
  };

  const toggleStandardTag = (tag: string) => {
    if (disabled) return;
    if (value.includes(tag)) {
      onChange(value.filter((item) => item !== tag));
    } else {
      onChange(addTag(value, tag));
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      // Enter adds a chip; it must never submit the surrounding form.
      event.preventDefault();
      if (draft.trim() !== '') commit(draft);
    } else if (event.key === 'Backspace' && draft === '' && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  };

  const renderChips = () =>
    value.map((name) => (
      <span key={name} className="tag-chip">
        #{name}
        <button
          type="button"
          className="tag-chip-remove"
          aria-label={`删除 #${name}`}
          disabled={disabled}
          onClick={() => onChange(value.filter((item) => item !== name))}
        >
          <X size={12} aria-hidden="true" />
        </button>
      </span>
    ));

  const renderInput = () => (
    <input
      id={id}
      type="text"
      className="tag-input-field"
      placeholder={layout === 'stacked' || value.length === 0 ? '输入 tag，回车添加' : ''}
      value={draft}
      disabled={disabled}
      aria-controls={focused && options.length > 0 ? listId : undefined}
      onChange={(event) => setDraft(event.target.value.replace(/^#+/, ''))}
      onKeyDown={onKeyDown}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    />
  );

  return (
    <div className="app-field">
      {layout === 'stacked' ? (
        <>
          <div className="tag-existing-row" aria-label="已有 tag">
            <label className="app-field-label" htmlFor={id}>
              {label}
            </label>
            <div className="tag-existing-chips">
              {value.length > 0 ? (
                renderChips()
              ) : (
                <span className="tag-existing-empty">暂无标签</span>
              )}
            </div>
          </div>
          <div className="tag-input tag-input--stacked">{renderInput()}</div>
        </>
      ) : (
        <>
          <label className="app-field-label" htmlFor={id}>
            {label}
          </label>
          <div className="tag-input">
            {renderChips()}
            {renderInput()}
          </div>
        </>
      )}

      {focused && options.length > 0 ? (
        <ul id={listId} className="tag-suggest-list" aria-label="tag 联想">
          {options.map((name) => (
            <li key={name}>
              <button
                type="button"
                className="tag-suggest-item"
                // mousedown keeps input focus so the list does not close first.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => commit(name)}
              >
                #{name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {showStandardTags ? (
        <div className="tag-standard-row" aria-label="标准 tag">
          {SPECIAL_TAGS.map((tag) => {
            const active = value.includes(tag);
            return (
              <button
                key={tag}
                type="button"
                className={`tag-standard-btn${active ? ' is-active' : ''}`}
                aria-pressed={active}
                aria-label={`标准标签 #${tag}`}
                disabled={disabled}
                onClick={() => toggleStandardTag(tag)}
              >
                #{tag}
              </button>
            );
          })}
        </div>
      ) : null}

      {conflict ? (
        <span className="app-field-error" role="alert">
          {conflict}
        </span>
      ) : null}
    </div>
  );
}
