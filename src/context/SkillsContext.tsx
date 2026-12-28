import React, { createContext, useCallback, useContext, useMemo } from 'react';
import type { AgentSkill, PersonaId } from '../types/assistant';
import {
  buildActiveSkillsInstructionBlock,
  doesSkillApplyToPersona,
  extractMentionedSkills,
} from '../data/defaultSkills';

interface SkillsContextValue {
  skills: AgentSkill[];
  activeSkills: AgentSkill[];
  enableSkill: (skillId: string) => void;
  getSkillsInstruction: (personaId?: PersonaId, promptText?: string) => string;
  resolveMentionedSkills: (promptText: string) => {
    mentionsAllSkills: boolean;
    mentioned: AgentSkill[];
  };
}

const SkillsContext = createContext<SkillsContextValue>({
  skills: [],
  activeSkills: [],
  enableSkill: () => {},
  getSkillsInstruction: () => '',
  resolveMentionedSkills: () => ({ mentionsAllSkills: false, mentioned: [] }),
});

export const SkillsProvider: React.FC<{
  skills: AgentSkill[];
  onEnableSkill: (skillId: string) => void;
  children: React.ReactNode;
}> = ({ skills, onEnableSkill, children }) => {
  const activeSkills = useMemo(
    () => skills.filter((s) => s.enabled && s.instructions.trim().length > 0),
    [skills]
  );

  const getSkillsInstruction = useCallback(
    (personaId?: PersonaId, promptText = '') =>
      buildActiveSkillsInstructionBlock(skills, personaId, promptText),
    [skills]
  );

  const resolveMentionedSkills = useCallback(
    (promptText: string) => extractMentionedSkills(promptText, skills),
    [skills]
  );

  const value = useMemo(
    () => ({
      skills,
      activeSkills,
      enableSkill: onEnableSkill,
      getSkillsInstruction,
      resolveMentionedSkills,
    }),
    [skills, activeSkills, onEnableSkill, getSkillsInstruction, resolveMentionedSkills]
  );

  return <SkillsContext.Provider value={value}>{children}</SkillsContext.Provider>;
};

export function useAgentSkills() {
  return useContext(SkillsContext);
}

export function getPersonaActiveSkillsCount(skills: AgentSkill[], personaId?: PersonaId): number {
  return skills.filter((s) => doesSkillApplyToPersona(s, personaId)).length;
}
