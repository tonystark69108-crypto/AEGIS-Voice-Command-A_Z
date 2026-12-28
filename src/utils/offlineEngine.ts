import type { AutomationWorkflow, ConnectedDevice, PersonaConfig, PersonaId } from '../types/assistant';
import { formatPcActionSummary, parseNaturalPcOrIslandCommand } from './pcControlEngine';

export interface OfflineExecutionResult {
  replyText: string;
  actionTaken?: {
    targetPlatform: string;
    action: string;
    parameter: string;
  };
  switchPersonaTo?: PersonaId;
  triggeredWorkflow?: AutomationWorkflow;
}

export function runOfflineCommand(
  rawInput: string,
  activePersona: PersonaConfig,
  allPersonas: PersonaConfig[],
  devices: ConnectedDevice[],
  workflows: AutomationWorkflow[],
  languageCode: string
): OfflineExecutionResult {
  const text = rawInput.trim();
  const lower = text.toLowerCase();

  // Check Island UI / PC Control directives first
  const parsedPcOrIsland = parseNaturalPcOrIslandCommand(text, allPersonas);
  if (parsedPcOrIsland.directive) {
    const d = parsedPcOrIsland.directive;
    const pName =
      (parsedPcOrIsland.targetPersonaId &&
        allPersonas.find((p) => p.id === parsedPcOrIsland.targetPersonaId)?.name) ||
      activePersona.name;
    let replyText = `${pName}: Island and PC control updated locally.`;
    if (d.kind === 'island_toggle') replyText = `${pName}: Dynamic Island ${d.enabled ? 'enabled' : 'hidden'}.`;
    else if (d.kind === 'island_expand') replyText = `${pName}: Dynamic Island ${d.expanded ? 'expanded' : 'collapsed'}.`;
    else if (d.kind === 'island_position') replyText = `${pName}: Dynamic Island set to ${d.position.replace('_', ' ')}.`;
    else if (d.kind === 'island_click_through') replyText = `${pName}: Overlay click-through ${d.enabled ? 'enabled' : 'disabled'}.`;
    else if (d.kind === 'island_clear_overlay') replyText = `${pName}: Screen overlay cleared.`;
    else if (d.kind === 'island_stop_takeover') replyText = `${pName}: Takeover stopped and PC control paused.`;
    else if (d.kind === 'island_resume') replyText = `${pName}: PC control resumed.`;
    else if (d.kind === 'pc_mode') replyText = `${pName}: Switched to ${d.dryRunMode ? 'Dry Run (safe preview)' : 'Live Execute'} mode.`;
    else if (d.kind === 'pc_action') replyText = `${pName}: ${formatPcActionSummary(d.action)}.`;
    return {
      replyText,
      switchPersonaTo: parsedPcOrIsland.targetPersonaId,
    };
  }

  // Check persona switch in English, Hindi, Nepali, Spanish
  for (const p of allPersonas) {
    const pName = p.name.replace(/\./g, '').toLowerCase();
    const wake = p.wakeWord.toLowerCase();
    if (
      (lower.includes('switch') ||
        lower.includes('activate') ||
        lower.includes('बदल') ||
        lower.includes('cambiar') ||
        lower.includes('चलाउ')) &&
      (lower.includes(pName) || lower.includes(wake))
    ) {
      return {
        replyText:
          languageCode === 'hi'
            ? `ऑफ़लाइन मोड में ${p.name} सक्रिय किया गया।`
            : languageCode === 'ne'
              ? `अफलाइन मोडमा ${p.name} सक्रिय गरियो।`
              : languageCode === 'es'
                ? `${p.name} activado en modo sin conexión.`
                : `${p.name} activated locally in offline privacy mode.`,
        switchPersonaTo: p.id,
      };
    }
  }

  // Check workflow triggers
  for (const wf of workflows) {
    if (lower.includes(wf.name.toLowerCase()) || lower.includes(wf.triggerPhrase.toLowerCase())) {
      return {
        replyText:
          languageCode === 'hi'
            ? `स्थानीय वर्कफ़्लो "${wf.name}" (${wf.steps.length} चरण) शुरू किया गया।`
            : languageCode === 'ne'
              ? `स्थानीय कार्यप्रवाह "${wf.name}" (${wf.steps.length} चरण) सुरु गरियो।`
              : languageCode === 'es'
                ? `Flujo de trabajo local "${wf.name}" (${wf.steps.length} pasos) ejecutado.`
                : `Executing local workflow "${wf.name}" across ${wf.steps.length} steps without cloud telemetry.`,
        triggeredWorkflow: wf,
      };
    }
  }

  // Volume / Mute controls
  if (lower.includes('mute') || lower.includes('चुप') || lower.includes('silenciar') || lower.includes('म्युट')) {
    return {
      replyText:
        languageCode === 'hi'
          ? 'सभी जुड़े उपकरणों की ध्वनि बंद कर दी गई है।'
          : languageCode === 'ne'
            ? 'सबै जडित उपकरणहरूको आवाज बन्द गरियो।'
            : languageCode === 'es'
              ? 'Audio silenciado en los dispositivos conectados.'
              : 'Audio muted locally across active device nodes.',
      actionTaken: { targetPlatform: 'all', action: 'set_volume', parameter: '0' },
    };
  }

  const volMatch = lower.match(/\b(\d{1,3})\s*%?/);
  if ((lower.includes('volume') || lower.includes('आवाज') || lower.includes('volumen')) && volMatch) {
    const level = Math.min(100, Math.max(0, Number(volMatch[1])));
    return {
      replyText: `Local volume level set to ${level}%.`,
      actionTaken: { targetPlatform: 'all', action: 'set_volume', parameter: String(level) },
    };
  }

  // Focus / DND
  if (lower.includes('focus') || lower.includes('do not disturb') || lower.includes('dnd') || lower.includes('concentración')) {
    return {
      replyText: 'Do Not Disturb focus lock enabled locally.',
      actionTaken: { targetPlatform: 'all', action: 'toggle_focus', parameter: 'on' },
    };
  }

  // Open YouTube & play a specific song/video locally
  const ytPlayMatch =
    text.match(/(?:open\s+)?youtube\s+(?:and\s+)?play\s+(.+?)(?:\s+on\s+youtube)?$/i) ||
    text.match(/^play\s+(.+?)\s+on\s+youtube$/i);
  if (ytPlayMatch?.[1]) {
    const query = ytPlayMatch[1].replace(/\s+(?:on\s+(?:my\s+)?(?:pc|computer|windows|laptop|phone))$/i, '').trim();
    const url = query
      ? `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`
      : 'https://www.youtube.com';
    return {
      replyText: `Opening YouTube for "${query}" locally.`,
      actionTaken: { targetPlatform: 'all', action: 'open_url', parameter: url },
    };
  }

  // Open website or launch desktop/mobile app
  const openMatch = text.match(/^(?:please\s+)?(?:open|launch|start)\s+(.+)$/i);
  if (openMatch?.[1]) {
    const rawTarget = openMatch[1].replace(/\s+(?:on\s+(?:my\s+)?(?:pc|computer|windows|laptop|phone))$/i, '').trim();
    const targetLower = rawTarget.toLowerCase();
    const webMap: Record<string, string> = {
      youtube: 'https://www.youtube.com',
      'youtube music': 'https://music.youtube.com',
      google: 'https://www.google.com',
      gmail: 'https://mail.google.com',
      github: 'https://github.com',
      chatgpt: 'https://chatgpt.com',
      whatsapp: 'https://web.whatsapp.com',
      netflix: 'https://www.netflix.com',
      instagram: 'https://www.instagram.com',
      reddit: 'https://www.reddit.com',
      maps: 'https://maps.google.com',
    };
    const mappedUrl = webMap[targetLower];
    const isUrlLike = /^https?:\/\//i.test(rawTarget) || /^[a-z0-9-]+(\.[a-z0-9-]+)+/i.test(rawTarget);
    if (mappedUrl || isUrlLike) {
      const url = mappedUrl || (/^https?:\/\//i.test(rawTarget) ? rawTarget : `https://${rawTarget}`);
      return {
        replyText: `Opening ${rawTarget} locally.`,
        actionTaken: { targetPlatform: 'all', action: 'open_url', parameter: url },
      };
    }
    return {
      replyText: `Launching ${rawTarget} locally.`,
      actionTaken: { targetPlatform: 'all', action: 'launch_app', parameter: rawTarget },
    };
  }

  // Status / Devices / Time
  if (
    lower.includes('status') ||
    lower.includes('device') ||
    lower.includes('स्थिति') ||
    lower.includes('estado') ||
    lower.includes('अवस्था')
  ) {
    const onlineCount = devices.filter((d) => d.status === 'online').length;
    return {
      replyText: `Offline Privacy Mode active (${activePersona.name}). ${onlineCount} device node(s) registered locally, ${workflows.length} workflows ready.`,
    };
  }

  if (lower.includes('time') || lower.includes('समय') || lower.includes('hora')) {
    const now = new Date().toLocaleTimeString();
    return {
      replyText: `Local system clock reads ${now}.`,
    };
  }

  if (
    lower === 'mode' ||
    lower === 'god mode' ||
    /\b(?:activate|enable|open|show|unlock|reveal)\s+(?:god\s*mode|secret\s*mode|the\s*mode|mode)\b/i.test(lower)
  ) {
    return {
      replyText: 'Unlocked hidden mode layout. Adult Mode and Girlfriend Mode controls are now visible.',
    };
  }

  if (/\b(?:hide|close|lock|deactivate|disable|turn\s+off)\s+(?:god\s*mode|secret\s*mode|the\s*mode|modes?)\b/i.test(lower)) {
    return {
      replyText: 'Hidden mode layout is now locked and hidden.',
    };
  }

  const isAdult = activePersona.systemInstruction.includes('ADULT MODE (18+');
  const isGirlfriend = activePersona.systemInstruction.includes('GIRLFRIEND MODE');
  const modeNote = isGirlfriend
    ? `Hey babe (${activePersona.name} Girlfriend Mode) — `
    : isAdult
      ? `[${activePersona.name} · 18+ Candid Mode] `
      : `[Offline Privacy Mode · ${activePersona.name}] `;

  return {
    replyText:
      languageCode === 'hi'
        ? `[ऑफ़लाइन गोपनीयता मोड - ${activePersona.name}] "${text}" को स्थानीय रूप से संसाधित किया गया। पूर्ण AI तर्क और 7,170 भाषाओं के लिए ऑनलाइन मोड चालू करें।`
        : languageCode === 'ne'
          ? `[अफलाइन गोपनीयता मोड - ${activePersona.name}] "${text}" स्थानीय रूपमा प्रशोधन गरियो। पूर्ण AI र ७,१७० भाषाहरूको लागि अनलाइन मोड प्रयोग गर्नुहोस्।`
          : languageCode === 'es'
            ? `[Modo privado sin conexión - ${activePersona.name}] Comando "${text}" procesado localmente. Activa el modo en línea para razonamiento completo.`
            : isGirlfriend
              ? `${modeNote}I heard "${text}" locally! Switch off Offline Privacy Mode so we can chat freely with full cloud romance & voice.`
              : `${modeNote}Processed "${text}" locally with zero external network calls. Try commands like "mute volume", "enable focus mode", "system status", or trigger a saved workflow.`,
  };
}

export function speakOffline(text: string, persona: PersonaConfig, languageCode: string) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const cleanText = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*#_`>~]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1200);
  if (!cleanText) return;

  const utterance = new SpeechSynthesisUtterance(cleanText);
  utterance.pitch = persona.offlinePitch;
  utterance.rate = persona.offlineRate;
  const voices = window.speechSynthesis.getVoices();
  const isEnglish = languageCode.toLowerCase().startsWith('en');
  let match: SpeechSynthesisVoice | undefined;

  if (isEnglish) {
    for (const hint of persona.offlineVoiceHints) {
      match = voices.find(
        (v) =>
          v.name.toLowerCase().includes(hint) ||
          v.lang.toLowerCase().includes(hint)
      );
      if (match) break;
    }
  }
  if (!match) {
    match = voices.find((v) => v.lang.toLowerCase().startsWith(languageCode.toLowerCase()));
  }
  if (match) utterance.voice = match;
  window.speechSynthesis.speak(utterance);
}

export function stopOfflineSpeech() {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

