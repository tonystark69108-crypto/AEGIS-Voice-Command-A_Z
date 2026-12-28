import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SkillMentionField } from './SkillMentionField';
import {
  Check,
  Copy,
  Download,
  FileUp,
  FolderOpen,
  FolderPlus,
  Globe,
  Loader2,
  Play,
  RotateCcw,
  Save,
  Search,
  Trash2,
} from 'lucide-react';
import type { AgentSkill, PersonaConfig, PersonaId, SkillEngineStyle } from '../types/assistant';
import {
  doesSkillApplyToPersona,
  isSupportedSkillFolderFile,
  parseSkillFileCollection,
  parseUploadedSkillText,
  serializeSkillToMarkdown,
  slugifySkillName,
  type SkillFileEntry,
} from '../data/defaultSkills';

interface WebkitFileSystemEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: WebkitFileSystemEntry[]) => void,
      error?: (err: unknown) => void
    ) => void;
  };
}

async function readAllEntriesFromWebkitItem(
  entry: WebkitFileSystemEntry,
  parentPath = ''
): Promise<SkillFileEntry[]> {
  const relPath = parentPath ? `${parentPath}/${entry.name}` : entry.name;
  if (entry.isFile && entry.file) {
    if (!isSupportedSkillFolderFile(relPath)) return [];
    const file = await new Promise<File | null>((resolve) => {
      entry.file!(
        (f) => resolve(f),
        () => resolve(null)
      );
    });
    if (!file || file.size > 300_000) return [];
    try {
      const content = await file.text();
      return content.trim() ? [{ path: relPath, content }] : [];
    } catch {
      return [];
    }
  }

  if (entry.isDirectory && entry.createReader) {
    if (/(?:^|\/)(?:\.git|node_modules|dist|build|\.next|__pycache__)$/i.test(relPath)) {
      return [];
    }
    const reader = entry.createReader();
    const collected: WebkitFileSystemEntry[] = [];
    // readEntries may return chunks of ~100 entries until empty array is returned
    while (true) {
      const batch = await new Promise<WebkitFileSystemEntry[]>((resolve) => {
        reader.readEntries(
          (items) => resolve(items),
          () => resolve([])
        );
      });
      if (!batch || batch.length === 0) break;
      collected.push(...batch);
      if (collected.length > 400) break;
    }
    const nested: SkillFileEntry[] = [];
    for (const child of collected) {
      const sub = await readAllEntriesFromWebkitItem(child, relPath);
      nested.push(...sub);
      if (nested.length >= 120) break;
    }
    return nested;
  }

  return [];
}

interface SkillsStudioPanelProps {
  skills: AgentSkill[];
  personas: PersonaConfig[];
  activePersona: PersonaConfig;
  onSelectPersona: (id: PersonaConfig['id']) => void;
  onAddSkills: (newSkills: AgentSkill[]) => void;
  onUpdateSkill: (skill: AgentSkill) => void;
  onToggleSkill: (id: string) => void;
  onDeleteSkill: (id: string) => void;
  onEnableAllSkills: () => void;
  onDisableAllSkills: () => void;
  onDeleteUploadedSkills: () => void;
  onResetDefaultSkills: () => void;
  onTestWithAi: (prompt: string) => void;
}

type SkillFilter = 'all' | 'gemini' | 'codex' | 'custom' | 'active';

export const SkillsStudioPanel: React.FC<SkillsStudioPanelProps> = ({
  skills,
  personas,
  activePersona,
  onSelectPersona,
  onAddSkills,
  onUpdateSkill,
  onToggleSkill,
  onDeleteSkill,
  onEnableAllSkills,
  onDisableAllSkills,
  onDeleteUploadedSkills,
  onResetDefaultSkills,
  onTestWithAi,
}) => {
  const [filter, setFilter] = useState<SkillFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>(skills[0]?.id ?? '');
  const [isDragging, setIsDragging] = useState(false);
  const [uploadNotice, setUploadNotice] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [skillUrlInput, setSkillUrlInput] = useState('');
  const [isImportingUrl, setIsImportingUrl] = useState(false);
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pasteName, setPasteName] = useState('');
  const [pasteRawText, setPasteRawText] = useState('');
  const [testPrompt, setTestPrompt] = useState('');
  const [copiedId, setCopiedId] = useState('');

  // Local editor draft state synced when selecting a different skill
  const selectedSkill = useMemo(
    () => skills.find((s) => s.id === selectedId) ?? skills[0] ?? null,
    [skills, selectedId]
  );

  const [draftId, setDraftId] = useState<string>(selectedSkill?.id ?? '');
  const [draftName, setDraftName] = useState<string>(selectedSkill?.name ?? '');
  const [draftStyle, setDraftStyle] = useState<SkillEngineStyle>(selectedSkill?.style ?? 'gemini');
  const [draftCategory, setDraftCategory] = useState<string>(selectedSkill?.category ?? '');
  const [draftTrigger, setDraftTrigger] = useState<string>(selectedSkill?.triggerHint ?? '');
  const [draftDescription, setDraftDescription] = useState<string>(selectedSkill?.description ?? '');
  const [draftInstructions, setDraftInstructions] = useState<string>(selectedSkill?.instructions ?? '');
  const [draftAssignedPersonas, setDraftAssignedPersonas] = useState<PersonaId[]>(
    selectedSkill?.assignedPersonas ?? []
  );
  const [saveFeedback, setSaveFeedback] = useState('');

  if (selectedSkill && selectedSkill.id !== draftId) {
    setDraftId(selectedSkill.id);
    setDraftName(selectedSkill.name);
    setDraftStyle(selectedSkill.style);
    setDraftCategory(selectedSkill.category);
    setDraftTrigger(selectedSkill.triggerHint ?? '');
    setDraftDescription(selectedSkill.description);
    setDraftInstructions(selectedSkill.instructions);
    setDraftAssignedPersonas(selectedSkill.assignedPersonas ?? []);
    setSaveFeedback('');
  }

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute('webkitdirectory', '');
      folderInputRef.current.setAttribute('directory', '');
    }
  }, []);

  const filteredSkills = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return skills.filter((s) => {
      if (filter === 'gemini' && s.style !== 'gemini') return false;
      if (filter === 'codex' && s.style !== 'codex') return false;
      if (filter === 'custom' && s.builtIn) return false;
      if (filter === 'active' && !s.enabled) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.instructions.toLowerCase().includes(q)
      );
    });
  }, [skills, filter, searchQuery]);

  const activeCount = useMemo(() => skills.filter((s) => s.enabled).length, [skills]);
  const activeForCurrentAiCount = useMemo(
    () => skills.filter((s) => doesSkillApplyToPersona(s, activePersona.id)).length,
    [skills, activePersona.id]
  );
  const uploadedCount = useMemo(() => skills.filter((s) => !s.builtIn).length, [skills]);
  const geminiCount = useMemo(() => skills.filter((s) => s.style === 'gemini').length, [skills]);
  const codexCount = useMemo(() => skills.filter((s) => s.style === 'codex').length, [skills]);

  const showSuccessNotice = (msg: string) => {
    setUploadError('');
    setUploadNotice(msg);
    window.setTimeout(() => setUploadNotice(''), 5500);
  };

  const showErrorNotice = (msg: string) => {
    setUploadNotice('');
    setUploadError(msg);
    window.setTimeout(() => setUploadError(''), 6000);
  };

  const commitImportedEntries = (entries: SkillFileEntry[], sourceLabel: string) => {
    const imported = parseSkillFileCollection(entries);
    if (imported.length > 0) {
      onAddSkills(imported);
      setSelectedId(imported[0].id);
      showSuccessNotice(
        `Installed ${imported.length} skill${imported.length === 1 ? '' : 's'} from ${sourceLabel} and activated across all AI agents.`
      );
      return true;
    }
    showErrorNotice(`No valid SKILL.md, Markdown, JSON, or text skill files found in ${sourceLabel}.`);
    return false;
  };

  const handleFilesSelected = async (fileList: FileList | null, fromFolder = false) => {
    if (!fileList || fileList.length === 0) return;
    const entries: SkillFileEntry[] = [];
    let skipped = 0;

    for (const file of Array.from(fileList)) {
      const relPath =
        (file as File & { webkitRelativePath?: string }).webkitRelativePath?.trim() || file.name;
      if (!isSupportedSkillFolderFile(relPath) || file.size > 300_000) {
        skipped += 1;
        continue;
      }
      try {
        const text = await file.text();
        if (text.trim()) {
          entries.push({ path: relPath, content: text });
        }
      } catch {
        skipped += 1;
      }
      if (entries.length >= 120) break;
    }

    if (entries.length === 0) {
      showErrorNotice(
        skipped > 0
          ? 'Selected folder had no SKILL.md, Markdown, JSON, or text skill files.'
          : 'No readable skill files found.'
      );
    } else {
      const label = fromFolder
        ? `selected folder (${entries.length} file${entries.length === 1 ? '' : 's'})`
        : 'uploaded files';
      commitImportedEntries(entries, label);
    }

    if (fileInputRef.current) fileInputRef.current.value = '';
    if (folderInputRef.current) folderInputRef.current.value = '';
  };

  const handleDropItems = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);

    const items = e.dataTransfer?.items;
    if (items && items.length > 0) {
      const collected: SkillFileEntry[] = [];
      let usedEntriesApi = false;

      for (const item of Array.from(items)) {
        const getEntry = (
          item as DataTransferItem & { webkitGetAsEntry?: () => WebkitFileSystemEntry | null }
        ).webkitGetAsEntry;
        if (typeof getEntry === 'function') {
          const entry = getEntry.call(item);
          if (entry) {
            usedEntriesApi = true;
            const nested = await readAllEntriesFromWebkitItem(entry);
            collected.push(...nested);
          }
        }
      }

      if (usedEntriesApi) {
        if (collected.length > 0) {
          commitImportedEntries(collected, `dropped folder (${collected.length} files)`);
        } else {
          showErrorNotice('Dropped item had no SKILL.md, Markdown, JSON, or text skill files.');
        }
        return;
      }
    }

    await handleFilesSelected(e.dataTransfer.files, false);
  };

  const handleInstallFromUrl = async () => {
    const trimmed = skillUrlInput.trim();
    if (!trimmed || isImportingUrl) return;

    setIsImportingUrl(true);
    setUploadError('');
    setUploadNotice('');
    try {
      const res = await fetch('/api/skills/import-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        sourceUrl?: string;
        files?: SkillFileEntry[];
      };
      if (!res.ok || !data.files || data.files.length === 0) {
        throw new Error(data.error || 'Could not import skill from that URL.');
      }
      const ok = commitImportedEntries(data.files, 'URL');
      if (ok) {
        setSkillUrlInput('');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to install skill from URL.';
      showErrorNotice(msg);
    } finally {
      setIsImportingUrl(false);
    }
  };

  const handleCreateNewSkill = (style: SkillEngineStyle = 'custom') => {
    const ts = new Date().toISOString();
    const label = style === 'gemini' ? 'Gemini Custom Skill' : style === 'codex' ? 'Codex Custom Skill' : 'New Agent Skill';
    const created: AgentSkill = {
      id: `skill_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: label,
      slug: slugifySkillName(label),
      style,
      category: 'Custom Rules',
      description: 'Describe what this skill teaches the AI to do.',
      triggerHint: 'When user asks about this workflow or domain',
      instructions: `---\nname: ${slugifySkillName(label)}\ndescription: Custom agent skill instructions\n---\n\n# ${label}\n\n1. Write step-by-step rules the AI should follow when this skill is enabled.\n2. Specify output format, coding conventions, or behavior expectations.\n`,
      enabled: true,
      builtIn: false,
      createdAt: ts,
      updatedAt: ts,
    };
    onAddSkills([created]);
    setSelectedId(created.id);
    setFilter('all');
  };

  const handleImportPastedSkill = () => {
    if (!pasteRawText.trim()) return;
    const filename = pasteName.trim() ? `${pasteName.trim()}.md` : 'SKILL.md';
    const parsed = parseUploadedSkillText(filename, pasteRawText);
    if (parsed.length > 0) {
      onAddSkills(parsed);
      setSelectedId(parsed[0].id);
      setPasteModalOpen(false);
      setPasteName('');
      setPasteRawText('');
      showSuccessNotice(`Imported "${parsed[0].name}" and activated it for all AI personas.`);
    }
  };

  const handleToggleAssignedPersona = (personaId: PersonaId) => {
    if (!selectedSkill) return;
    let nextAssigned: PersonaId[];
    if (draftAssignedPersonas.length === 0) {
      // Switching from "All AIs" to only the clicked AI
      nextAssigned = [personaId];
    } else if (draftAssignedPersonas.includes(personaId)) {
      nextAssigned = draftAssignedPersonas.filter((id) => id !== personaId);
    } else {
      nextAssigned = [...draftAssignedPersonas, personaId];
      if (nextAssigned.length >= personas.length) {
        nextAssigned = [];
      }
    }
    setDraftAssignedPersonas(nextAssigned);
    onUpdateSkill({
      ...selectedSkill,
      assignedPersonas: nextAssigned.length > 0 ? nextAssigned : undefined,
      updatedAt: new Date().toISOString(),
    });
    setSaveFeedback(
      nextAssigned.length === 0
        ? 'Applied automatically to ALL 5 AIs across all pages'
        : `Assigned to ${nextAssigned.length} selected AI assistant(s) across all pages`
    );
    window.setTimeout(() => setSaveFeedback(''), 3000);
  };

  const handleSetAllPersonasForSkill = () => {
    if (!selectedSkill) return;
    setDraftAssignedPersonas([]);
    onUpdateSkill({
      ...selectedSkill,
      assignedPersonas: undefined,
      updatedAt: new Date().toISOString(),
    });
    setSaveFeedback('Applied automatically to ALL 5 AIs across all pages');
    window.setTimeout(() => setSaveFeedback(''), 3000);
  };

  const handleSaveDraft = () => {
    if (!selectedSkill) return;
    const updated: AgentSkill = {
      ...selectedSkill,
      name: draftName.trim() || selectedSkill.name,
      slug: slugifySkillName(draftName.trim() || selectedSkill.name),
      style: draftStyle,
      category: draftCategory.trim() || 'General',
      triggerHint: draftTrigger.trim() || undefined,
      description: draftDescription.trim() || 'Agent skill instructions',
      instructions: draftInstructions,
      assignedPersonas: draftAssignedPersonas.length > 0 ? draftAssignedPersonas : undefined,
      updatedAt: new Date().toISOString(),
    };
    onUpdateSkill(updated);
    setSaveFeedback('Saved & synced across all pages');
    window.setTimeout(() => setSaveFeedback(''), 3000);
  };

  const handleDownloadSkillMd = (skill: AgentSkill) => {
    const md = serializeSkillToMarkdown(skill);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${skill.slug || 'SKILL'}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopySkill = async (skill: AgentSkill) => {
    try {
      await navigator.clipboard.writeText(serializeSkillToMarkdown(skill));
      setCopiedId(skill.id);
      window.setTimeout(() => setCopiedId(''), 2000);
    } catch {
      // Ignore clipboard failure cleanly
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Action Header */}
      <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-6">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="space-y-1.5 max-w-2xl">
            <h2 className="text-xl font-semibold text-slate-100">
              Agent Skills Studio · Gemini &amp; Codex Library
            </h2>
            <p className="text-sm text-slate-400 leading-relaxed">
              Every uploaded or enabled skill works <span className="text-slate-200 font-medium">automatically for all 5 AIs across every page</span> (Chat, Live Voice, Code Lab, Image Studio, Docs, Research, Search, and Devices) without manual activation—or target specific AIs below.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-slate-400 tabular-nums">
              <span>{skills.length} Total Skills</span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-400 font-medium">{activeCount} Enabled Globally</span>
              <span aria-hidden="true">·</span>
              <span>{geminiCount} Gemini Style</span>
              <span aria-hidden="true">·</span>
              <span>{codexCount} Codex Style</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".md,.markdown,.txt,.json"
              className="hidden"
              onChange={(e) => void handleFilesSelected(e.target.files, false)}
            />
            <input
              ref={folderInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => void handleFilesSelected(e.target.files, true)}
            />
            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderOpen className="h-4 w-4" />
              Select Full Folder
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-[#090D16] px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileUp className="h-4 w-4" />
              Upload Files
            </button>
            <button
              type="button"
              onClick={() => setPasteModalOpen((v) => !v)}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-[#090D16] px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Paste Skill Text
            </button>
            <button
              type="button"
              onClick={() => handleCreateNewSkill('custom')}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-[#090D16] px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderPlus className="h-4 w-4" />
              New Skill
            </button>
          </div>
        </div>

        {/* Direct Install from URL Bar */}
        <div className="mt-5 flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Globe className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={skillUrlInput}
              onChange={(e) => setSkillUrlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && skillUrlInput.trim()) {
                  void handleInstallFromUrl();
                }
              }}
              placeholder="Direct Install from URL: paste GitHub repo/folder, raw SKILL.md link, owner/repo, skills.sh URL, or npx skills add command..."
              className="w-full rounded-lg border border-slate-700 bg-[#090D16] pl-9 pr-3 py-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={!skillUrlInput.trim() || isImportingUrl}
            onClick={() => void handleInstallFromUrl()}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isImportingUrl ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            {isImportingUrl ? 'Installing...' : 'Install from URL'}
          </button>
        </div>

        {/* Drag & Drop Zone (supports entire folders + multiple files) */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => void handleDropItems(e)}
          onClick={() => folderInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') folderInputRef.current?.click();
          }}
          className={`mt-3.5 rounded-xl border border-dashed px-4 py-3.5 text-center transition-colors cursor-pointer ${
            isDragging
              ? 'border-sky-400 bg-sky-500/10 text-sky-200'
              : 'border-slate-700/90 bg-[#090D16] text-slate-400 hover:border-slate-600 hover:text-slate-300'
          }`}
        >
          <p className="text-xs font-medium">
            Drag and drop an entire skill folder (with <span className="font-mono text-slate-200">SKILL.md</span>, <span className="font-mono text-slate-200">references/</span>, <span className="font-mono text-slate-200">scripts/</span>) or multiple <span className="font-mono text-slate-200">.md / .json / .txt</span> files here, or click to select a full folder
          </p>
        </div>

        {uploadNotice && (
          <div className="mt-3 text-xs font-medium text-emerald-400">{uploadNotice}</div>
        )}
        {uploadError && (
          <div className="mt-3 text-xs font-medium text-rose-400">{uploadError}</div>
        )}

        {/* Paste Raw SKILL.md Drawer */}
        {pasteModalOpen && (
          <div className="mt-4 pt-4 border-t border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-200">
                Paste Gemini / Codex SKILL.md Content
              </div>
              <button
                type="button"
                onClick={() => setPasteModalOpen(false)}
                className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
            </div>
            <input
              type="text"
              value={pasteName}
              onChange={(e) => setPasteName(e.target.value)}
              placeholder="Optional file/skill name (e.g., gemini-python-master)"
              className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
            <textarea
              value={pasteRawText}
              onChange={(e) => setPasteRawText(e.target.value)}
              rows={6}
              placeholder={`---\nname: my-codex-skill\ndescription: Always write clean tested TypeScript & auto-fix errors.\n---\n\n# Instructions\n1. Check every edge case...`}
              className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleImportPastedSkill}
                disabled={!pasteRawText.trim()}
                className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-40 cursor-pointer"
              >
                Import &amp; Activate Skill
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Global Active AI Selector Across All Pages */}
      <section className="rounded-xl border border-slate-800/90 bg-[#0D1320] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="text-xs font-semibold text-slate-200">
            Active AI Assistant for All Pages
          </div>
          <div className="text-xs text-slate-400">
            Using <span className="text-sky-300 font-medium">{activePersona.name}</span> with{' '}
            <span className="text-emerald-400 font-medium">{activeForCurrentAiCount} active skill{activeForCurrentAiCount === 1 ? '' : 's'}</span> across Command, Code Lab, Image Studio, Music, Docs &amp; Devices.
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {personas.map((p) => {
            const pSkillCount = skills.filter((s) => doesSkillApplyToPersona(s, p.id)).length;
            const isSelected = p.id === activePersona.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectPersona(p.id)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isSelected
                    ? 'border-sky-500/60 bg-sky-500/20 text-sky-200'
                    : 'border-slate-800 bg-[#111827] text-slate-300 hover:bg-slate-800'
                }`}
              >
                {p.name} ({pSkillCount})
              </button>
            );
          })}
        </div>
      </section>

      {/* Filter Tabs + Search + Bulk Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-800 bg-[#0D1320] p-1">
          {(
            [
              { id: 'all', label: 'All Skills' },
              { id: 'gemini', label: 'Gemini Pack' },
              { id: 'codex', label: 'Codex Pack' },
              { id: 'custom', label: 'Uploaded' },
              { id: 'active', label: 'Active Only' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === tab.id
                  ? 'bg-sky-500/20 text-sky-200 border border-sky-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 justify-end">
          <div className="relative flex-1 min-w-[190px] max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search skills by name, rule, or category..."
              className="w-full rounded-lg border border-slate-800 bg-[#111827] pl-9 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={onEnableAllSkills}
            className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Enable All
          </button>
          <button
            type="button"
            onClick={onDisableAllSkills}
            className="rounded-lg border border-slate-800 bg-[#111827] px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Pause All
          </button>
          {uploadedCount > 0 && (
            <button
              type="button"
              onClick={onDeleteUploadedSkills}
              className="rounded-lg border border-rose-500/35 bg-rose-950/20 px-3 py-2 text-xs font-medium text-rose-300 hover:bg-rose-950/40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Clear Uploaded ({uploadedCount})
            </button>
          )}
          <button
            type="button"
            onClick={onResetDefaultSkills}
            title="Restore built-in Gemini and Codex starter skills"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#111827] px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restore Built-ins
          </button>
        </div>
      </div>

      {/* Two-Column Workbench: Skill Directory (Left) + Inspector / Markdown Editor (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Skill Directory */}
        <section className="lg:col-span-5 rounded-xl border border-slate-800/90 bg-[#111827] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800/90 flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-200">
              Installed Skills ({filteredSkills.length})
            </span>
            <span className="text-xs text-slate-400">Active across all AIs automatically</span>
          </div>

          {filteredSkills.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-sm font-medium text-slate-200">No matching skills</p>
              <p className="text-xs text-slate-400">
                Upload a SKILL.md / JSON file or create a new skill rule for your AI assistants.
              </p>
              <div className="pt-1 flex justify-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 cursor-pointer"
                >
                  Upload Skill
                </button>
                <button
                  type="button"
                  onClick={() => handleCreateNewSkill('gemini')}
                  className="rounded-lg border border-slate-700 bg-[#090D16] px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 cursor-pointer"
                >
                  Create New
                </button>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-slate-800/80 max-h-[640px] overflow-y-auto">
              {filteredSkills.map((skill) => {
                const isSelected = selectedSkill?.id === skill.id;
                return (
                  <div
                    key={skill.id}
                    onClick={() => setSelectedId(skill.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') setSelectedId(skill.id);
                    }}
                    className={`px-4 py-3.5 transition-colors cursor-pointer ${
                      isSelected ? 'bg-sky-500/10' : 'hover:bg-slate-900/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-sm font-semibold text-slate-100 truncate">
                          {skill.name}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                          <span className="capitalize">{skill.style}</span>
                          <span aria-hidden="true">·</span>
                          <span>{skill.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-sky-300/90">
                            {!skill.assignedPersonas || skill.assignedPersonas.length === 0
                              ? 'All AIs'
                              : `${skill.assignedPersonas.length} AI${skill.assignedPersonas.length === 1 ? '' : 's'}`}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className={skill.enabled ? 'text-emerald-400 font-medium' : 'text-slate-500'}>
                            {skill.enabled ? 'Active' : 'Paused'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 line-clamp-2 leading-relaxed">
                          {skill.description}
                        </p>
                      </div>

                      <div
                        className="flex items-center gap-1.5 shrink-0 pt-0.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => onToggleSkill(skill.id)}
                          className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            skill.enabled
                              ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                              : 'border-slate-700 bg-[#090D16] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {skill.enabled ? 'Enabled' : 'Disabled'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const nextId = skills.find((s) => s.id !== skill.id)?.id ?? '';
                            onDeleteSkill(skill.id);
                            if (selectedId === skill.id) setSelectedId(nextId);
                          }}
                          aria-label={`Delete skill ${skill.name}`}
                          title="Delete skill"
                          className="rounded-md border border-slate-800 bg-[#090D16] p-1.5 text-slate-400 hover:border-rose-500/50 hover:text-rose-400 transition-colors cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Right: Inspector, Editor & AI Skill Tester */}
        <section className="lg:col-span-7 rounded-xl border border-slate-800/90 bg-[#111827] p-5 space-y-5">
          {selectedSkill ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
                <div>
                  <h3 className="text-base font-semibold text-slate-100">
                    Skill Inspector &amp; SKILL.md Editor
                  </h3>
                  <div className="mt-0.5 text-xs text-slate-400 font-mono">
                    {selectedSkill.slug} · Updated {new Date(selectedSkill.updatedAt).toLocaleDateString()}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleCopySkill(selectedSkill)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090D16] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copiedId === selectedSkill.id ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedId === selectedSkill.id ? 'Copied' : 'Copy MD'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadSkillMd(selectedSkill)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#090D16] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export SKILL.md
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const nextId = skills.find((s) => s.id !== selectedSkill.id)?.id ?? '';
                      onDeleteSkill(selectedSkill.id);
                      setSelectedId(nextId);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/20 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-950/40 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-xs font-medium text-slate-400">Skill Title</label>
                  <input
                    type="text"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-400">Skill Format</label>
                  <select
                    value={draftStyle}
                    onChange={(e) => setDraftStyle(e.target.value as SkillEngineStyle)}
                    className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none cursor-pointer"
                  >
                    <option value="gemini">Gemini Skill</option>
                    <option value="codex">Codex Skill</option>
                    <option value="custom">Custom Skill</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-400">Category</label>
                  <input
                    type="text"
                    value={draftCategory}
                    onChange={(e) => setDraftCategory(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-400">When To Trigger</label>
                  <input
                    type="text"
                    value={draftTrigger}
                    onChange={(e) => setDraftTrigger(e.target.value)}
                    placeholder="e.g., Python APIs, HTML games, debugging..."
                    className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-400">Summary Description</label>
                <input
                  type="text"
                  value={draftDescription}
                  onChange={(e) => setDraftDescription(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-400">
                    Use This Skill With AI Assistants (All Pages)
                  </label>
                  <span className="text-[11px] text-slate-500">
                    {draftAssignedPersonas.length === 0
                      ? 'Works automatically on every AI'
                      : `Active on ${draftAssignedPersonas.length} selected AI(s)`}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleSetAllPersonasForSkill}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      draftAssignedPersonas.length === 0
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                        : 'border-slate-700 bg-[#090D16] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    All AIs (Automatic)
                  </button>
                  {personas.map((p) => {
                    const isChecked =
                      draftAssignedPersonas.length === 0 || draftAssignedPersonas.includes(p.id);
                    const isExplicit = draftAssignedPersonas.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleToggleAssignedPersona(p.id)}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          isExplicit
                            ? 'border-sky-500/60 bg-sky-500/20 text-sky-200'
                            : isChecked
                              ? 'border-slate-700 bg-[#090D16] text-slate-300 hover:border-sky-500/40'
                              : 'border-slate-800 bg-[#090D16] text-slate-500 hover:text-slate-300'
                        }`}
                      >
                        {p.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-400">
                  Skill Instructions (SKILL.md Markdown + Rules)
                </label>
                <textarea
                  value={draftInstructions}
                  onChange={(e) => setDraftInstructions(e.target.value)}
                  rows={10}
                  className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3.5 py-2.5 font-mono text-xs text-slate-100 leading-relaxed focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="text-xs font-medium text-emerald-400">{saveFeedback}</div>
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  Save Skill Changes
                </button>
              </div>

              {/* Run & Sync Selected AI Across All Pages */}
              <div className="pt-4 border-t border-slate-800/80 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200">
                    Run Prompt with Active AI (Synced Across All Pages)
                  </span>
                  <div className="flex flex-wrap items-center gap-1">
                    {personas.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onSelectPersona(p.id)}
                        className={`rounded px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          p.id === activePersona.id
                            ? 'bg-sky-500/20 text-sky-200 border border-sky-500/40'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {p.name}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex gap-2">
                  <SkillMentionField
                    value={testPrompt}
                    onChangeValue={setTestPrompt}
                    dropdownPlacement="top"
                    wrapperClassName="relative flex-1 min-w-0"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && testPrompt.trim()) {
                        e.preventDefault();
                        onTestWithAi(testPrompt.trim());
                        setTestPrompt('');
                      }
                    }}
                    placeholder={`Ask ${activePersona.name} to run a task following "${selectedSkill.name}" (type @ to invoke any skill)...`}
                    className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!testPrompt.trim()}
                    onClick={() => {
                      if (!testPrompt.trim()) return;
                      onTestWithAi(testPrompt.trim());
                      setTestPrompt('');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Run with {activePersona.name}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="py-12 text-center text-sm text-slate-400">
              Select a skill on the left or upload a new <span className="font-mono text-slate-200">SKILL.md</span> file to view and edit it.
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
