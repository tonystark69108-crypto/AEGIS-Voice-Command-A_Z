export interface SafetyAudit {
  riskLevel: 'safe' | 'elevated' | 'blocked';
  findings: string[];
  allowedToRun: boolean;
}

const BLOCKED_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f?\s+(\/|~|\$HOME)\b/i, reason: 'Recursive root/home directory deletion detected' },
  { pattern: /\b(mkfs|fdisk|parted|format\s+[a-z]:)\b/i, reason: 'Disk formatting or partition modification blocked' },
  { pattern: /\bdd\s+if=.*of=\/dev\//i, reason: 'Raw block device overwrite blocked' },
  { pattern: /:\(\)\s*\{\s*:\|\s*:\s*&\s*\}\s*;\s*:/, reason: 'Fork bomb pattern blocked' },
  { pattern: /(curl|wget|Invoke-WebRequest|iwr)\b.*\|\s*(bash|sh|zsh|iex|Invoke-Expression)/i, reason: 'Unverified remote pipe-to-shell execution blocked' },
  { pattern: /\b(chmod\s+777\s+\/|chown\s+-R\s+.*\/)\b/i, reason: 'Global filesystem permission override blocked' },
  { pattern: /\b(reg\s+delete\s+HKLM|bcdedit|vssadmin\s+delete\s+shadows)\b/i, reason: 'Critical OS boot/registry tampering blocked' },
];

const ELEVATED_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\b(sudo|runas|Start-Process\s+.*-Verb\s+RunAs)\b/i, reason: 'Requests elevated administrative privileges' },
  { pattern: /\b(kill|pkill|taskkill|Stop-Process|shutdown|reboot)\b/i, reason: 'Terminates active processes or device power state' },
  { pattern: /\b(adb\s+shell|pm\s+uninstall|defaults\s+write)\b/i, reason: 'Modifies system or package settings' },
  { pattern: /\b(rm\s+|del\s+|Remove-Item)\b/i, reason: 'Deletes files or directories' },
  { pattern: /\b(curl|wget|Invoke-RestMethod|ssh|scp)\b/i, reason: 'Performs outbound network transfer' },
];

export function auditLocalScript(code: string): SafetyAudit {
  const findings: string[] = [];

  for (const rule of BLOCKED_PATTERNS) {
    if (rule.pattern.test(code)) {
      findings.push(`BLOCKED: ${rule.reason}`);
    }
  }
  if (findings.length > 0) {
    return { riskLevel: 'blocked', findings, allowedToRun: false };
  }

  for (const rule of ELEVATED_PATTERNS) {
    if (rule.pattern.test(code)) {
      findings.push(`ELEVATED: ${rule.reason}`);
    }
  }
  if (findings.length > 0) {
    return { riskLevel: 'elevated', findings, allowedToRun: true };
  }

  return {
    riskLevel: 'safe',
    findings: ['Verified read-only or benign local automation command'],
    allowedToRun: true,
  };
}
