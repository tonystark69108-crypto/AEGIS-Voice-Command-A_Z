import React, { useState } from 'react';
import { FileSpreadsheet, FileText, Presentation, Send, ShieldAlert, Upload, Volume2 } from 'lucide-react';
import { PersonaVoiceBar } from './PersonaVoiceBar';
import { SkillMentionField } from './SkillMentionField';
import { useAgentSkills } from '../context/SkillsContext';
import type { PersonaConfig, PersonaId } from '../types/assistant';
import { speakWithPersona } from '../utils/personaVoice';
import {
  CHUNKED_UPLOAD_THRESHOLD_BYTES,
  MAX_CLIENT_UPLOAD_BYTES,
  safeReadJson,
  uploadFileInChunks,
} from '../utils/fileUpload';

interface DocAnalyzerPanelProps {
  personas: PersonaConfig[];
  activePersona: PersonaConfig;
  onSelectPersona: (id: PersonaId) => void;
  activeLanguageCode: string;
  offlinePrivacyMode: boolean;
  isNetworkOnline: boolean;
}

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export const DocAnalyzerPanel: React.FC<DocAnalyzerPanelProps> = ({
  personas,
  activePersona,
  onSelectPersona,
  activeLanguageCode,
  offlinePrivacyMode,
  isNetworkOnline,
}) => {
  const { getSkillsInstruction } = useAgentSkills();
  const [fileName, setFileName] = useState('');
  const [mimeType, setMimeType] = useState('');
  const [base64Data, setBase64Data] = useState('');
  const [uploadId, setUploadId] = useState('');
  const [fileSize, setFileSize] = useState(0);
  const [mode, setMode] = useState<'summarize' | 'extract' | 'qa'>('summarize');
  const [question, setQuestion] = useState('');
  const [analysisOutput, setAnalysisOutput] = useState('');
  const [interactionId, setInteractionId] = useState<string | undefined>(undefined);
  const [qaHistory, setQaHistory] = useState<Array<{ q: string; a: string }>>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [autoSpeak, setAutoSpeak] = useState(true);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState('');

  const effectiveOffline = offlinePrivacyMode || !isNetworkOnline;

  const speakDocText = async (text: string, persona: PersonaConfig) => {
    setVoiceStatus(`${persona.name} ready.`);
    if (!autoSpeak) return;
    await speakWithPersona(text, persona, {
      languageCode: activeLanguageCode,
      offline: effectiveOffline,
      onStart: () => setIsSpeaking(true),
      onEnd: () => setIsSpeaking(false),
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const resolvedMime = file.type || MIME_BY_EXT[ext] || '';
    if (!Object.values(MIME_BY_EXT).includes(resolvedMime)) {
      setErrorMsg('Please upload a PDF (.pdf), Word (.docx), Excel (.xlsx), or PowerPoint (.pptx) file.');
      return;
    }
    if (file.size > MAX_CLIENT_UPLOAD_BYTES) {
      setErrorMsg(`"${file.name}" exceeds 200 MB. Please upload files up to 200 MB.`);
      return;
    }

    try {
      if (file.size > CHUNKED_UPLOAD_THRESHOLD_BYTES) {
        setIsLoading(true);
        const uid = await uploadFileInChunks(file, resolvedMime);
        setFileName(file.name);
        setMimeType(resolvedMime);
        setBase64Data('');
        setUploadId(uid);
        setFileSize(file.size);
        setInteractionId(undefined);
        setAnalysisOutput('');
        setQaHistory([]);
        void speakDocText(`File ${file.name} loaded. Ask me to summarize, extract data, or answer any question about it.`, activePersona);
      } else {
        const result = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
          reader.readAsDataURL(file);
        });
        const b64 = result.includes(',') ? result.split(',')[1] : result;
        setFileName(file.name);
        setMimeType(resolvedMime);
        setBase64Data(b64);
        setUploadId('');
        setFileSize(file.size);
        setInteractionId(undefined);
        setAnalysisOutput('');
        setQaHistory([]);
        void speakDocText(`File ${file.name} loaded. Ask me to summarize, extract data, or answer any question about it.`, activePersona);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : `Failed to load "${file.name}".`);
    } finally {
      setIsLoading(false);
    }
  };

  const runAnalysis = async (
    selectedMode: 'summarize' | 'extract' | 'qa',
    customQuestion?: string,
    personaOverride?: PersonaConfig
  ) => {
    const persona = personaOverride ?? activePersona;
    if (effectiveOffline) {
      setErrorMsg('Document analysis requires online mode. Disable Offline Privacy Mode to analyze files.');
      return;
    }
    if (!base64Data && !uploadId && !interactionId) {
      const msg = 'Please upload a PDF, Word, Excel, or PowerPoint file first.';
      setErrorMsg(msg);
      void speakDocText(msg, persona);
      return;
    }

    setIsLoading(true);
    setErrorMsg('');
    try {
      const qText = (customQuestion ?? question).trim();
      const res = await fetch('/api/docs/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName,
          mimeType,
          base64Data: interactionId && selectedMode === 'qa' ? undefined : base64Data || undefined,
          uploadId: interactionId && selectedMode === 'qa' ? undefined : uploadId || undefined,
          mode: selectedMode,
          question: qText,
          previousInteractionId: selectedMode === 'qa' ? interactionId : undefined,
          personaName: persona.name,
          personaSystemInstruction: persona.systemInstruction,
          skillsInstruction: getSkillsInstruction(persona.id, qText),
        }),
      });
      const data = await safeReadJson<{ output?: string; interactionId?: string; error?: string }>(res);
      if (!res.ok) throw new Error(data.error || 'Document analysis failed.');

      if (data.interactionId) setInteractionId(data.interactionId);
      const outputText = String(data.output || '');
      if (selectedMode === 'qa' && qText) {
        setQaHistory((prev) => [...prev, { q: qText, a: outputText }]);
        setQuestion('');
      } else {
        setAnalysisOutput(outputText);
      }

      if (outputText) {
        void speakDocText(outputText, persona);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to analyze document.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleVoiceCommand = async (commandText: string, persona: PersonaConfig) => {
    const lower = commandText.toLowerCase();
    if (lower.includes('summarize') || lower.includes('summary') || lower.includes('overview')) {
      setMode('summarize');
      await runAnalysis('summarize', undefined, persona);
    } else if (lower.includes('extract') || lower.includes('table') || lower.includes('entities') || lower.includes('structured')) {
      setMode('extract');
      await runAnalysis('extract', undefined, persona);
    } else if ((lower.includes('read') || lower.includes('repeat')) && analysisOutput) {
      await speakWithPersona(analysisOutput, persona, {
        languageCode: activeLanguageCode,
        offline: effectiveOffline,
        onStart: () => setIsSpeaking(true),
        onEnd: () => setIsSpeaking(false),
      });
    } else {
      setMode('qa');
      setQuestion(commandText);
      await runAnalysis('qa', commandText, persona);
    }
  };

  const fileIcon = mimeType.includes('spreadsheet') ? (
    <FileSpreadsheet className="h-5 w-5 text-emerald-400" />
  ) : mimeType.includes('presentation') ? (
    <Presentation className="h-5 w-5 text-amber-400" />
  ) : (
    <FileText className="h-5 w-5 text-sky-400" />
  );

  return (
    <div className="space-y-6">
      <PersonaVoiceBar
        personas={personas}
        activePersona={activePersona}
        onSelectPersona={onSelectPersona}
        languageCode={activeLanguageCode}
        placeholder={`Ask ${activePersona.name} by voice to summarize, extract tables, or answer questions about your file...`}
        autoSpeak={autoSpeak}
        onToggleAutoSpeak={() => setAutoSpeak((v) => !v)}
        isSpeaking={isSpeaking}
        isBusy={isLoading}
        lastSpokenStatus={voiceStatus}
        onVoiceCommand={handleVoiceCommand}
      />

      <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">Analyze Documents &amp; Files</h2>
            <p className="text-xs text-slate-400">
              Upload PDF, Word (.docx), Excel (.xlsx), or PowerPoint (.pptx) files to summarize, extract structured data, or ask grounded voice questions
            </p>
          </div>
          <label className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 cursor-pointer whitespace-nowrap shrink-0">
            <Upload className="h-3.5 w-3.5" />
            Upload File
            <input
              type="file"
              accept=".pdf,.docx,.xlsx,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.presentationml.presentation"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>
        </div>

        {fileName ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-800 bg-[#090D16] px-4 py-3">
            <div className="flex items-center gap-3 min-w-0">
              {fileIcon}
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-slate-100">{fileName}</div>
                <div className="text-xs font-mono text-slate-400 tabular-nums">
                  {(fileSize / 1024).toFixed(1)} KB · {mimeType}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isLoading}
                onClick={() => {
                  setMode('summarize');
                  void runAnalysis('summarize');
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  mode === 'summarize'
                    ? 'bg-sky-500/20 border border-sky-500/50 text-sky-200'
                    : 'border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                }`}
              >
                Summarize Key Points
              </button>
              <button
                type="button"
                disabled={isLoading}
                onClick={() => {
                  setMode('extract');
                  void runAnalysis('extract');
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  mode === 'extract'
                    ? 'bg-sky-500/20 border border-sky-500/50 text-sky-200'
                    : 'border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                }`}
              >
                Extract Structured Data
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-4 rounded-xl border border-dashed border-slate-700 bg-[#090D16] p-8 text-center">
            <p className="text-sm text-slate-300">No file uploaded yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Supports .pdf, .docx, .xlsx, and .pptx documents — analyze by voice with {activePersona.name}
            </p>
          </div>
        )}

        {errorMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-200">
            <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{errorMsg}</span>
          </div>
        )}
      </section>

      {/* Output & Grounded Q&A */}
      {(analysisOutput || isLoading || qaHistory.length > 0 || base64Data || uploadId) && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <section className="lg:col-span-2 rounded-xl border border-slate-800/90 bg-[#111827] p-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h3 className="text-sm font-semibold text-slate-200">
                Document Intelligence Output ({activePersona.name})
              </h3>
              {analysisOutput && (
                <button
                  type="button"
                  onClick={() =>
                    void speakWithPersona(analysisOutput, activePersona, {
                      languageCode: activeLanguageCode,
                      offline: effectiveOffline,
                      onStart: () => setIsSpeaking(true),
                      onEnd: () => setIsSpeaking(false),
                    })
                  }
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300 cursor-pointer"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  Read Aloud
                </button>
              )}
            </div>
            <div className="mt-4 min-h-[260px] text-sm leading-relaxed text-slate-200 whitespace-pre-wrap">
              {isLoading && !analysisOutput
                ? 'Analyzing document contents...'
                : analysisOutput || 'Choose Summarize Key Points or Extract Structured Data above, or speak a question.'}
            </div>
          </section>

          <section className="rounded-xl border border-slate-800/90 bg-[#111827] p-5 flex flex-col">
            <h3 className="text-sm font-semibold text-slate-200 pb-3 border-b border-slate-800">
              Grounded File Q&amp;A
            </h3>
            <div className="mt-3 flex-1 space-y-3 max-h-[300px] overflow-y-auto">
              {qaHistory.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Ask specific questions by voice or text about tables, figures, slides, or clauses in your uploaded file.
                </p>
              ) : (
                qaHistory.map((item, idx) => (
                  <div key={idx} className="rounded-lg border border-slate-800 bg-[#090D16] p-3 text-xs space-y-1.5">
                    <div className="font-semibold text-sky-300">Q: {item.q}</div>
                    <div className="text-slate-200 whitespace-pre-wrap">{item.a}</div>
                    <button
                      type="button"
                      onClick={() =>
                        void speakWithPersona(item.a, activePersona, {
                          languageCode: activeLanguageCode,
                          offline: effectiveOffline,
                          onStart: () => setIsSpeaking(true),
                          onEnd: () => setIsSpeaking(false),
                        })
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-400 hover:text-sky-300 cursor-pointer"
                    >
                      <Volume2 className="h-3 w-3" />
                      Speak Answer
                    </button>
                  </div>
                ))
              )}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!question.trim()) return;
                setMode('qa');
                void runAnalysis('qa', question);
              }}
              className="mt-4 pt-3 border-t border-slate-800 flex gap-2"
            >
              <SkillMentionField
                value={question}
                onChangeValue={setQuestion}
                dropdownPlacement="top"
                placeholder="Ask about this document (type @Skill)..."
                className="w-full rounded-lg border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={isLoading || !question.trim() || (!base64Data && !uploadId)}
                className="inline-flex items-center justify-center rounded-lg bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
};
