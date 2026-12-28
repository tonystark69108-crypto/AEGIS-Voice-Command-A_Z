import React, { useMemo, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useAgentSkills } from '../context/SkillsContext';
import { matchSkillsForMentionQuery, slugifySkillName } from '../data/defaultSkills';
import type { AgentSkill } from '../types/assistant';

interface SkillMentionFieldProps {
  value: string;
  onChangeValue: (nextValue: string) => void;
  multiline?: boolean;
  rows?: number;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  wrapperClassName?: string;
  dropdownPlacement?: 'top' | 'bottom';
  ariaLabel?: string;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onPaste?: (e: React.ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
}

interface MentionMatch {
  start: number;
  end: number;
  query: string;
}

function findAtMentionAtCursor(text: string, cursorPos: number): MentionMatch | null {
  const before = text.slice(0, cursorPos);
  const match = before.match(/(?:^|\s)@([a-zA-Z0-9._-]*)$/);
  if (!match) return null;
  const full = match[0];
  const atOffset = full.indexOf('@');
  const start = before.length - full.length + atOffset;
  return {
    start,
    end: cursorPos,
    query: match[1] || '',
  };
}

export const SkillMentionField: React.FC<SkillMentionFieldProps> = ({
  value,
  onChangeValue,
  multiline = false,
  rows = 3,
  placeholder,
  disabled = false,
  className = '',
  wrapperClassName = 'relative flex-1 min-w-0',
  dropdownPlacement = 'top',
  ariaLabel,
  onKeyDown,
  onPaste,
}) => {
  const { skills, activeSkills, enableSkill } = useAgentSkills();
  const fieldRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const [cursorPos, setCursorPos] = useState<number>(value.length);
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [highlightIndex, setHighlightIndex] = useState<number>(0);

  const mentionMatch = useMemo(() => findAtMentionAtCursor(value, cursorPos), [value, cursorPos]);
  const isOpen =
    !disabled &&
    skills.length > 0 &&
    mentionMatch !== null &&
    dismissedAt !== mentionMatch.start;

  const suggestions = useMemo(() => {
    if (!mentionMatch) return [];
    const q = mentionMatch.query.toLowerCase();
    const list: Array<
      | { kind: 'all'; id: string; token: string; label: string; subtitle: string; enabled: boolean }
      | { kind: 'skill'; id: string; token: string; label: string; subtitle: string; enabled: boolean; skill: AgentSkill }
    > = [];

    if (!q || 'skill'.includes(q) || 'skills'.includes(q) || 'all'.includes(q)) {
      list.push({
        kind: 'all',
        id: '__all_skills__',
        token: '@Skill',
        label: '@Skill (All Active Skills)',
        subtitle: `Apply all ${activeSkills.length} enabled skills to this prompt`,
        enabled: true,
      });
    }

    const matched = matchSkillsForMentionQuery(mentionMatch.query, skills);
    for (const s of matched) {
      const slug = s.slug || slugifySkillName(s.name);
      list.push({
        kind: 'skill',
        id: s.id,
        token: `@${slug}`,
        label: s.name,
        subtitle: `@${slug} · ${s.category} · ${s.description.slice(0, 72)}`,
        enabled: s.enabled,
        skill: s,
      });
    }
    return list;
  }, [mentionMatch, skills, activeSkills.length]);

  const safeHighlight =
    suggestions.length === 0 ? 0 : Math.min(highlightIndex, suggestions.length - 1);

  const insertSuggestion = (index: number) => {
    const picked = suggestions[index];
    if (!picked || !mentionMatch) return;
    if (picked.kind === 'skill' && !picked.skill.enabled) {
      enableSkill(picked.skill.id);
    }
    const before = value.slice(0, mentionMatch.start);
    const after = value.slice(mentionMatch.end);
    const inserted = `${picked.token} `;
    const nextValue = `${before}${inserted}${after}`;
    const nextCursor = before.length + inserted.length;
    onChangeValue(nextValue);
    setDismissedAt(null);
    setHighlightIndex(0);
    window.requestAnimationFrame(() => {
      if (fieldRef.current) {
        fieldRef.current.focus();
        try {
          fieldRef.current.setSelectionRange(nextCursor, nextCursor);
          setCursorPos(nextCursor);
        } catch {
          // ignore
        }
      }
    });
  };

  const handleFieldChange = (nextVal: string, nextCursor: number | null) => {
    onChangeValue(nextVal);
    setCursorPos(nextCursor ?? nextVal.length);
    setDismissedAt(null);
    setHighlightIndex(0);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (isOpen && suggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightIndex((prev) => (prev + 1) % suggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightIndex((prev) => (prev - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        insertSuggestion(safeHighlight);
        return;
      }
      if (e.key === 'Escape' && mentionMatch) {
        e.preventDefault();
        setDismissedAt(mentionMatch.start);
        return;
      }
    }
    onKeyDown?.(e);
  };

  const syncCursor = (target: HTMLInputElement | HTMLTextAreaElement) => {
    if (typeof target.selectionStart === 'number') {
      setCursorPos(target.selectionStart);
    }
  };

  return (
    <div className={wrapperClassName}>
      {isOpen && suggestions.length > 0 && (
        <div
          role="listbox"
          aria-label="Skill mentions"
          className={`absolute left-0 right-0 z-50 rounded-xl border border-slate-700 bg-[#0D1422] shadow-2xl overflow-hidden max-h-64 overflow-y-auto ${
            dropdownPlacement === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
          }`}
        >
          <div className="px-3 py-1.5 border-b border-slate-800/90 flex items-center justify-between text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5 font-medium text-sky-300">
              <Sparkles className="h-3 w-3" />
              Skills Mention ({activeSkills.length} enabled)
            </span>
            <span>Enter / Tab to use · Esc to close</span>
          </div>
          <div className="divide-y divide-slate-800/60">
            {suggestions.map((item, idx) => {
              const active = idx === safeHighlight;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insertSuggestion(idx);
                  }}
                  onMouseEnter={() => setHighlightIndex(idx)}
                  className={`w-full px-3 py-2 text-left transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                    active ? 'bg-sky-500/20 text-slate-100' : 'text-slate-300 hover:bg-slate-800/60'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold truncate">{item.label}</div>
                    <div className="text-[11px] text-slate-400 truncate">{item.subtitle}</div>
                  </div>
                  <span
                    className={`shrink-0 text-[10px] font-medium ${
                      item.enabled ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {item.enabled ? 'Active' : 'Click to enable'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {multiline ? (
        <textarea
          ref={(el) => {
            fieldRef.current = el;
          }}
          rows={rows}
          value={value}
          onChange={(e) => handleFieldChange(e.target.value, e.target.selectionStart)}
          onClick={(e) => syncCursor(e.currentTarget)}
          onKeyUp={(e) => syncCursor(e.currentTarget)}
          onKeyDown={handleKeyDown}
          onPaste={onPaste}
          placeholder={placeholder}
          disabled={disabled}
          aria-label={ariaLabel}
          className={className}
        />
      ) : (
        <input
          ref={(el) => {
            fieldRef.current = el;
          }}
          type="text"
          value={value}
          onChange={(e) => handleFieldChange(e.target.value, e.target.selectionStart)}
          onClick={(e) => syncCursor(e.currentTarget)}
          onKeyUp={(e) => syncCursor(e.currentTarget)}
          onKeyDown={handleKeyDown}
          onPaste={onPaste}
          placeholder={placeholder}
          disabled={disabled}
          aria-label={ariaLabel}
          className={className}
        />
      )}
    </div>
  );
};
