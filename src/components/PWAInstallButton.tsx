import React, { useState } from 'react';
import { Download, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [showAndroidGuide, setShowAndroidGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex h-10 lg:h-auto items-center gap-1.5 rounded-xl lg:rounded-lg bg-sky-500 px-3 lg:px-3.5 lg:py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="h-3.5 w-3.5" />
        <span>Install</span>
      </button>
    );
  }

  if (isAndroid) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowAndroidGuide(true)}
          className="inline-flex h-10 lg:h-auto items-center gap-1.5 rounded-xl lg:rounded-lg bg-sky-500 px-3 lg:px-3.5 lg:py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          <span>Install</span>
        </button>

        {showAndroidGuide && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
            <div className="w-full max-w-sm rounded-3xl sm:rounded-2xl border border-slate-800 bg-[#111827] p-6">
              <h3 className="text-lg font-semibold text-slate-100">Install AEGIS on Android</h3>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
                1. Open this app directly in <strong className="text-slate-100">Google Chrome</strong> (not inside an in-app preview).
                <br />
                2. Tap the <strong className="text-slate-100">&#8942; (3-dot menu)</strong> in the top-right corner.
                <br />
                3. Tap <strong className="text-slate-100">Add to Home screen</strong> &rarr; <strong className="text-slate-100">Install</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowAndroidGuide(false)}
                className="mt-5 w-full min-h-[44px] rounded-xl bg-sky-500 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-sky-400 cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex h-10 lg:h-auto items-center gap-2 rounded-xl lg:rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Smartphone className="h-3.5 w-3.5" />
          Install on iOS
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
            <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-[#111827] p-6">
              <h3 className="text-lg font-semibold text-slate-100">Install on iPhone or iPad</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-300">
                1. Tap the <strong className="text-slate-100">Share</strong> button in Safari.
                <br />
                2. Scroll down and select <strong className="text-slate-100">Add to Home Screen</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-xl bg-slate-800 py-2.5 text-sm font-medium text-slate-100 transition-colors hover:bg-slate-700 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
