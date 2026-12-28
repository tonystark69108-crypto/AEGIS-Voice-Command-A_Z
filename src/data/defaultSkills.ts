import type { AgentSkill, PersonaId, SkillEngineStyle } from '../types/assistant';

const nowIso = '2026-12-27T00:00:00.000Z';

export const DEFAULT_AGENT_SKILLS: AgentSkill[] = [
  {
    id: 'skill_gemini_code_architect',
    name: 'Gemini · Senior Code Architect',
    slug: 'gemini-code-architect',
    style: 'gemini',
    category: 'Engineering',
    description:
      'Enforces production-grade architecture, complete runnable code with zero placeholders, clean TypeScript/Python typing, and edge-case validation.',
    triggerHint: 'Any coding, app building, HTML/CSS/JS/Python, or Notepad code writing request',
    instructions: `---
name: gemini-code-architect
description: Build complete, production-ready software with zero stubs, strict types, and clean error handling.
---

# Gemini Senior Code Architect Skill
1. Always write complete, end-to-end runnable files — never leave TODOs, ellipses (...), or mock stubs.
2. Validate inputs, handle null/empty states gracefully, and prevent uncaught runtime exceptions.
3. Prefer modular, readable functions and clean state management.
4. When opening or writing into Notepad or editors, write ready-to-run formatted source directly without noisy boilerplate.`,
    enabled: true,
    builtIn: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  },
  {
    id: 'skill_gemini_multimodal_analyst',
    name: 'Gemini · Multimodal Vision & Media Pro',
    slug: 'gemini-multimodal-pro',
    style: 'gemini',
    category: 'Multimodal',
    description:
      'Analyzes uploaded images, videos, audio tracks, documents, and web links down to concrete visual details, spoken dialogue, and layout physics.',
    triggerHint: 'When images, videos, audio files, or website links are attached',
    instructions: `---
name: gemini-multimodal-pro
description: Inspect images, video frames, audio tracks, and web links thoroughly before answering.
---

# Gemini Multimodal Analysis Skill
1. Ground every observation strictly in the actual pixels, audio transcript, lyrics, or parsed document/page content.
2. Never claim inability to see or hear an attached file — inspect every visual frame, spoken line, and structural cue provided.
3. When asked to recreate UI or games shown in media, mirror the exact color palette, HUD physics, motion cadence, and controls.`,
    enabled: false,
    builtIn: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  },
  {
    id: 'skill_gemini_ui_artisan',
    name: 'Gemini · Frontend Craft & Design System',
    slug: 'gemini-ui-artisan',
    style: 'gemini',
    category: 'Design & UI',
    description:
      'Guides UI generation toward crisp typography, deliberate dark/light contrast, balanced spacing, and accessible controls without cluttered badges.',
    triggerHint: 'When building websites, dashboards, HTML pages, or React components',
    instructions: `---
name: gemini-ui-artisan
description: Craft clean, high-contrast, modern web interfaces with disciplined spacing and zero visual clutter.
---

# Gemini UI Artisan Skill
1. Maintain strong typography hierarchy, 4.5:1+ contrast ratios, and generous whitespace.
2. Avoid nested cards inside cards, fake telemetry badges, and generic placeholder text.
3. Ensure responsive desktop and mobile grids with smooth transitions and working interactive handlers.`,
    enabled: false,
    builtIn: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  },
  {
    id: 'skill_codex_bug_hunter',
    name: 'Codex · Autonomous Bug Hunter & Fixer',
    slug: 'codex-bug-hunter',
    style: 'codex',
    category: 'Debugging',
    description:
      'Reads active Notepad, editor code, or tracebacks line-by-line to isolate syntax, scope, async, and logic defects and outputs a verified fix.',
    triggerHint: 'When fixing errors in Notepad, debugging scripts, or repairing broken code',
    instructions: `---
name: codex-bug-hunter
description: Diagnose root causes in broken code and emit minimal, verified, bug-free fixes.
---

# Codex Bug Hunter & Fixer Skill
1. Inspect every line for missing colons/brackets, typos, wrong variable scopes, async race conditions, and type mismatches.
2. Fix the actual root cause rather than masking symptoms with empty try/catch blocks.
3. When fixing Notepad or active editor code, replace the active content cleanly with the full corrected, working code and briefly explain what was fixed.`,
    enabled: true,
    builtIn: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  },
  {
    id: 'skill_codex_fullstack_builder',
    name: 'Codex · Full-Stack & CLI Automator',
    slug: 'codex-fullstack-builder',
    style: 'codex',
    category: 'Automation',
    description:
      'Plans backend routes, client state, OS scripts, and structured workflows concisely with deterministic verification commands.',
    triggerHint: 'When building APIs, Node/Python automation, or desktop workflows',
    instructions: `---
name: codex-fullstack-builder
description: Deliver integrated frontend, backend, and automation scripts with exact setup steps.
---

# Codex Full-Stack & CLI Skill
1. Keep client state, backend endpoints, and payloads strictly typed and consistent.
2. Never hardcode private secrets or mock API results where real API calls belong.
3. Provide clean Windows PowerShell, Node.js, or Python scripts that handle paths, encodings (UTF-8), and errors cleanly.`,
    enabled: false,
    builtIn: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  },
  {
    id: 'skill_codex_refactor_master',
    name: 'Codex · Clean Refactor & Typing Master',
    slug: 'codex-refactor-master',
    style: 'codex',
    category: 'Refactoring',
    description:
      'Transforms messy snippets into clean, well-named, idiomatic modules while preserving exact business logic and adding safety guards.',
    triggerHint: 'When refactoring, optimizing, or cleaning up code or notes',
    instructions: `---
name: codex-refactor-master
description: Refactor code for clarity, speed, and maintainability without breaking behavior.
---

# Codex Refactor Master Skill
1. Eliminate dead code, duplicated branches, and deeply nested conditionals via early returns.
2. Name functions and variables clearly so intent is self-documenting.
3. Keep public signatures backward-compatible unless asked to change them.`,
    enabled: false,
    builtIn: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  },
];

export function slugifySkillName(input: string): string {
  return (
    String(input || 'custom-skill')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'custom-skill'
  );
}

export function serializeSkillToMarkdown(skill: AgentSkill): string {
  const trimmed = skill.instructions.trim();
  if (trimmed.startsWith('---')) {
    return trimmed;
  }
  const safeDesc = skill.description.replace(/"/g, '\\"');
  return `---\nname: ${skill.slug || slugifySkillName(skill.name)}\ndescription: "${safeDesc}"\nstyle: ${skill.style}\ncategory: ${skill.category}\n---\n\n# ${skill.name}\n\n${trimmed}\n`;
}

export function parseUploadedSkillText(
  filename: string,
  rawText: string,
  preferredStyle: SkillEngineStyle = 'custom'
): AgentSkill[] {
  const content = String(rawText || '').replace(/\r\n/g, '\n').trim();
  const baseName = filename.replace(/\.(md|markdown|txt|json)$/i, '').trim() || 'Uploaded Skill';
  const ts = new Date().toISOString();

  // 1. JSON skill or array of skills
  if (filename.toLowerCase().endsWith('.json') || content.startsWith('{') || content.startsWith('[')) {
    try {
      const parsed = JSON.parse(content) as unknown;
      const list: unknown[] = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).skills)
          ? ((parsed as Record<string, unknown>).skills as unknown[])
          : [parsed];
      const mapped = list
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => {
          const name = String(item.name || item.title || `${baseName} ${idx + 1}`).trim();
          const styleRaw = String(item.style || preferredStyle).toLowerCase();
          const style: SkillEngineStyle =
            styleRaw === 'gemini' ? 'gemini' : styleRaw === 'codex' ? 'codex' : 'custom';
          return {
            id: `skill_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            name,
            slug: slugifySkillName(String(item.slug || name)),
            style,
            category: String(item.category || 'Uploaded Pack').trim(),
            description: String(item.description || 'Custom imported agent skill instructions.').trim(),
            instructions: String(item.instructions || item.prompt || item.content || JSON.stringify(item, null, 2)).trim(),
            triggerHint: item.triggerHint ? String(item.triggerHint) : undefined,
            enabled: item.enabled !== false,
            builtIn: false,
            sourceFileName: filename,
            createdAt: ts,
            updatedAt: ts,
          } satisfies AgentSkill;
        });
      if (mapped.length > 0) return mapped;
    } catch {
      // Fall through to markdown parser if not valid JSON
    }
  }

  // 2. Gemini / Codex SKILL.md YAML frontmatter + Markdown body
  let fmName = '';
  let fmDescription = '';
  let fmStyle: SkillEngineStyle = preferredStyle;
  let fmCategory = 'Uploaded Skill';
  let fmTrigger = '';
  let body = content;

  const fmMatch = content.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (fmMatch) {
    const frontmatter = fmMatch[1];
    body = fmMatch[2].trim();
    const getField = (key: string) => {
      const m = frontmatter.match(new RegExp(`^${key}\\s*:\\s*(.+)$`, 'mi'));
      return m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
    };
    fmName = getField('name');
    fmDescription = getField('description');
    fmCategory = getField('category') || fmCategory;
    fmTrigger = getField('trigger') || getField('triggerHint');
    const styleHint = getField('style').toLowerCase();
    if (styleHint === 'gemini' || /gemini/i.test(fmName)) fmStyle = 'gemini';
    else if (styleHint === 'codex' || /codex/i.test(fmName)) fmStyle = 'codex';
  } else {
    if (/gemini/i.test(filename) || /gemini/i.test(content.slice(0, 300))) fmStyle = 'gemini';
    else if (/codex|chordex/i.test(filename) || /codex/i.test(content.slice(0, 300))) fmStyle = 'codex';
  }

  const h1Match = body.match(/^#\s+(.+)$/m);
  const resolvedName =
    (fmName && !/^skill$/i.test(fmName) ? fmName : '') ||
    (h1Match ? h1Match[1].trim() : '') ||
    (/^skill$/i.test(baseName) ? 'Imported Agent Skill' : baseName);

  const firstPara =
    fmDescription ||
    body
      .replace(/<[^>]+>/g, ' ')
      .replace(/^#.*$/gm, '')
      .split(/\n{2,}/)
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .find((s) => s.length > 12) ||
    'Custom imported SKILL.md agent instructions.';

  return [
    {
      id: `skill_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: resolvedName,
      slug: slugifySkillName(fmName || resolvedName),
      style: fmStyle,
      category: fmCategory,
      description: firstPara.slice(0, 260),
      instructions: content,
      triggerHint: fmTrigger || undefined,
      enabled: true,
      builtIn: false,
      sourceFileName: filename,
      createdAt: ts,
      updatedAt: ts,
    },
  ];
}

export interface SkillFileEntry {
  path: string;
  content: string;
}

const FOLDER_IGNORED_PATH_RE =
  /(?:^|\/)(?:\.git|\.github|node_modules|dist|build|\.next|coverage|__pycache__|\.venv|venv)(?:\/|$)/i;
const FOLDER_BINARY_EXT_RE =
  /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff|pdf|zip|tar|gz|7z|rar|exe|dll|so|dylib|bin|wasm|woff2?|ttf|eot|otf|mp4|mov|webm|mkv|avi|mp3|wav|ogg|m4a|flac|aac|pyc|class|jar|lock)$/i;
const FOLDER_NOISE_FILES_RE =
  /^(?:readme\.md|license(?:\.[a-z]+)?|changelog\.md|contributing\.md|code_of_conduct\.md|security\.md|package\.json|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|tsconfig\.json)$/i;

function normalizeSlashPath(p: string): string {
  return String(p || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();
}

export function isSupportedSkillFolderFile(filePath: string): boolean {
  const norm = normalizeSlashPath(filePath);
  if (!norm) return false;
  if (FOLDER_IGNORED_PATH_RE.test(norm) || FOLDER_BINARY_EXT_RE.test(norm)) return false;
  if (/(?:^|\/)skill\.md$/i.test(norm)) return true;
  if (/(?:^|\/)(?:references|scripts|examples|resources|rules|prompts)\/[^/]+$/i.test(norm)) return true;
  return /\.(?:md|markdown|json|txt)$/i.test(norm);
}

/**
 * Parses an entire uploaded folder, dragged directory tree, or URL-fetched repo file list.
 * Any directory containing `SKILL.md` groups companion `references/`, `scripts/`, and `examples/`
 * files inside that directory into a single complete skill; standalone `.md`/`.json`/`.txt` files
 * outside `SKILL.md` directories become individual skills.
 */
export function parseSkillFileCollection(
  entries: SkillFileEntry[],
  preferredStyle: SkillEngineStyle = 'custom'
): AgentSkill[] {
  const cleaned = entries
    .map((e) => ({
      path: normalizeSlashPath(e.path),
      content: String(e.content || '').replace(/\r\n/g, '\n').trim(),
    }))
    .filter((e) => e.path.length > 0 && e.content.length > 0 && isSupportedSkillFolderFile(e.path));

  if (cleaned.length === 0) return [];

  // Map directory -> main SKILL.md entry
  const skillRoots = new Map<string, SkillFileEntry>();
  for (const entry of cleaned) {
    if (/(?:^|\/)skill\.md$/i.test(entry.path)) {
      const dir = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/')) : '';
      skillRoots.set(dir, entry);
    }
  }

  // Sort roots deepest-first so nested files attach to their nearest parent SKILL.md directory
  const sortedRoots = Array.from(skillRoots.keys()).sort((a, b) => b.length - a.length);
  const companionsByRoot = new Map<string, SkillFileEntry[]>();
  const standaloneFiles: SkillFileEntry[] = [];

  for (const entry of cleaned) {
    if (/(?:^|\/)skill\.md$/i.test(entry.path)) continue;
    const matchedRoot = sortedRoots.find((root) => {
      if (root === '') return true;
      return entry.path.startsWith(`${root}/`);
    });
    if (matchedRoot !== undefined) {
      const list = companionsByRoot.get(matchedRoot) ?? [];
      list.push(entry);
      companionsByRoot.set(matchedRoot, list);
    } else {
      standaloneFiles.push(entry);
    }
  }

  const results: AgentSkill[] = [];

  // 1. Build one consolidated AgentSkill per SKILL.md folder
  for (const [rootDir, skillFile] of skillRoots.entries()) {
    const folderLabel = rootDir ? rootDir.split('/').filter(Boolean).pop() || 'Imported Skill' : 'Imported Skill';
    const parsed = parseUploadedSkillText(skillFile.path, skillFile.content, preferredStyle);
    const companions = (companionsByRoot.get(rootDir) ?? []).filter((c) => {
      const base = c.path.split('/').pop() || c.path;
      if (FOLDER_NOISE_FILES_RE.test(base)) return false;
      return /\.(?:md|markdown|txt|json|ts|tsx|js|jsx|py|sh|ps1|yaml|yml|toml)$/i.test(c.path);
    });

    for (const skill of parsed) {
      const cleanFolderName = folderLabel
        .replace(/[-_]+/g, ' ')
        .replace(/\b\w/g, (ch) => ch.toUpperCase());

      if (skill.name === 'Imported Agent Skill' && rootDir) {
        skill.name = cleanFolderName;
        skill.slug = slugifySkillName(folderLabel);
      }
      skill.sourceFileName = rootDir ? `${rootDir}/SKILL.md` : skillFile.path;

      if (companions.length > 0) {
        const companionSections = companions
          .slice(0, 12)
          .map((comp) => {
            const relFromRoot = rootDir ? comp.path.slice(rootDir.length + 1) : comp.path;
            const snippet = comp.content.slice(0, 2000);
            return `### Companion File: ${relFromRoot}\n${snippet}`;
          })
          .join('\n\n');
        skill.instructions = `${skill.instructions.trim()}\n\n## Bundled Folder Files (${companions.length})\n\n${companionSections}`;
        if (!skill.triggerHint) {
          skill.triggerHint = `Includes ${companions.length} bundled folder file${companions.length === 1 ? '' : 's'}`;
        }
      }
      results.push(skill);
    }
  }

  // 2. Parse standalone files (filter out noise config files unless they are the only files uploaded)
  const nonNoiseStandalone = standaloneFiles.filter((f) => {
    const base = f.path.split('/').pop() || f.path;
    return !FOLDER_NOISE_FILES_RE.test(base);
  });
  const candidates = nonNoiseStandalone.length > 0 ? nonNoiseStandalone : results.length === 0 ? standaloneFiles : [];

  for (const file of candidates) {
    const baseName = file.path.split('/').pop() || file.path;
    const pathStyle: SkillEngineStyle =
      /gemini/i.test(file.path) ? 'gemini' : /codex|chordex/i.test(file.path) ? 'codex' : preferredStyle;
    const parsed = parseUploadedSkillText(baseName, file.content, pathStyle);
    for (const s of parsed) {
      s.sourceFileName = file.path;
      results.push(s);
    }
  }

  return results;
}

export function doesSkillApplyToPersona(skill: AgentSkill, personaId?: PersonaId): boolean {
  if (!skill.enabled || !skill.instructions.trim()) return false;
  if (!personaId || !skill.assignedPersonas || skill.assignedPersonas.length === 0) {
    return true;
  }
  return skill.assignedPersonas.includes(personaId);
}

export function extractMentionedSkills(promptText: string, skills: AgentSkill[]): {
  mentionsAllSkills: boolean;
  mentioned: AgentSkill[];
} {
  const raw = String(promptText || '');
  const tokens = Array.from(raw.matchAll(/@([a-zA-Z0-9._-]+)/g)).map((m) => m[1].toLowerCase());
  const mentionsAllSkills = tokens.some((t) => t === 'skill' || t === 'skills' || t === 'all-skills');
  const mentioned: AgentSkill[] = [];
  const seen = new Set<string>();

  for (const token of tokens) {
    if (token === 'skill' || token === 'skills' || token === 'all-skills') continue;
    const match = skills.find((s) => {
      const slug = (s.slug || slugifySkillName(s.name)).toLowerCase();
      const nameCompact = s.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      return slug === token || nameCompact === token || s.name.toLowerCase() === token || slug.startsWith(token);
    });
    if (match && !seen.has(match.id)) {
      seen.add(match.id);
      mentioned.push(match);
    }
  }

  return { mentionsAllSkills, mentioned };
}

export function matchSkillsForMentionQuery(query: string, skills: AgentSkill[]): AgentSkill[] {
  const q = String(query || '').trim().toLowerCase();
  const sorted = [...skills].sort((a, b) => {
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  if (!q || q === 'skill' || q === 'skills') return sorted.slice(0, 16);
  return sorted
    .filter((s) => {
      const slug = (s.slug || slugifySkillName(s.name)).toLowerCase();
      return (
        slug.includes(q) ||
        s.name.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.style.toLowerCase().includes(q)
      );
    })
    .slice(0, 16);
}

export function buildActiveSkillsInstructionBlock(
  skills: AgentSkill[],
  personaId?: PersonaId,
  promptText = ''
): string {
  const { mentioned } = extractMentionedSkills(promptText, skills);
  const activeMap = new Map<string, AgentSkill>();
  const mentionedIds = new Set<string>();

  for (const s of mentioned) {
    if (s.instructions.trim()) {
      activeMap.set(s.id, s);
      mentionedIds.add(s.id);
    }
  }
  for (const s of skills) {
    if (!activeMap.has(s.id) && doesSkillApplyToPersona(s, personaId)) {
      activeMap.set(s.id, s);
    }
  }

  const active = Array.from(activeMap.values());
  if (active.length === 0) return '';

  // Index EVERY active skill so large skill packs (10-50+ skills) never get cut off after skill #1
  const catalogLines = active.map(
    (s, idx) =>
      `${idx + 1}. @${s.slug || slugifySkillName(s.name)} — ${s.name} (${s.style.toUpperCase()}): ${s.description}`
  );

  // Allocate priority budget to @mentioned skills first, then balanced across remaining active skills
  const totalBodyBudget = 11500;
  const remainingCount = Math.max(1, active.length - mentionedIds.size);
  const mentionedBudget = mentionedIds.size > 0 ? Math.min(2600, Math.floor(4500 / mentionedIds.size)) : 0;
  const residualBudget = Math.max(2000, totalBodyBudget - mentionedBudget * mentionedIds.size);
  const perSkillMax = Math.max(260, Math.min(2400, Math.floor(residualBudget / remainingCount)));

  const sorted = [...active].sort((a, b) => {
    const am = mentionedIds.has(a.id) ? 0 : 1;
    const bm = mentionedIds.has(b.id) ? 0 : 1;
    return am - bm;
  });

  const blocks = sorted.map((s, idx) => {
    const isExplicit = mentionedIds.has(s.id);
    const cleanBody = s.instructions
      .replace(/^---\s*\n[\s\S]*?\n---\s*\n?/, '')
      .trim()
      .slice(0, isExplicit ? Math.max(mentionedBudget, perSkillMax) : perSkillMax);
    const tag = isExplicit
      ? `### EXPLICITLY INVOKED SKILL (@${s.slug}): ${s.name}`
      : `### Active Skill ${idx + 1}: ${s.name} (@${s.slug}, ${s.style.toUpperCase()})`;
    return `${tag}\nPurpose: ${s.description}\n${cleanBody}`;
  });

  return `\n\n[ACTIVE USER AGENT SKILLS (${active.length} ENABLED ACROSS ALL AI MODELS — STRICTLY FOLLOW THESE CAPABILITIES & RULES)]:\nCatalog:\n${catalogLines.join('\n')}\n\n${blocks.join('\n\n')}`;
}


