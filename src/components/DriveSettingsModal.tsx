import React, { useState } from 'react';
import { Cloud, X, LogOut, Loader2, HelpCircle } from 'lucide-react';
import { AuthUser } from '../types';
import {
  FirebaseWebConfig,
  getEnvFirebaseConfig,
  getSavedFirebaseConfig,
  saveFirebaseConfig,
  signInWithGoogleFirebase,
  signOutFirebase,
} from '../utils/firebaseSync';

interface DriveSettingsModalProps {
  open: boolean;
  user: AuthUser | null;
  onUserChange: (user: AuthUser | null) => void;
  onClose: () => void;
}

function parseFirebaseConfigInput(raw: string): FirebaseWebConfig | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Try straight JSON first
  try {
    const parsed = JSON.parse(trimmed) as Partial<FirebaseWebConfig>;
    if (parsed.apiKey && parsed.authDomain && parsed.projectId && parsed.appId) {
      return parsed as FirebaseWebConfig;
    }
  } catch {
    // Allow pasting the JS object literal directly from Firebase Console
    const extract = (key: string): string | undefined => {
      const m = trimmed.match(new RegExp(`${key}\\s*:\\s*["'\`]([^"'\`]+)["'\`]`));
      return m?.[1];
    };
    const apiKey = extract('apiKey');
    const authDomain = extract('authDomain');
    const projectId = extract('projectId');
    const appId = extract('appId');
    if (apiKey && authDomain && projectId && appId) {
      return {
        apiKey,
        authDomain,
        projectId,
        storageBucket: extract('storageBucket'),
        messagingSenderId: extract('messagingSenderId'),
        appId,
      };
    }
  }
  return null;
}

export const DriveSettingsModal: React.FC<DriveSettingsModalProps> = ({
  open,
  user,
  onUserChange,
  onClose,
}) => {
  const envConfigured = Boolean(getEnvFirebaseConfig());
  const existing = getSavedFirebaseConfig();

  const [configText, setConfigText] = useState(
    existing ? JSON.stringify(existing, null, 2) : ''
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(!existing);

  if (!open) return null;

  const handleSignIn = async () => {
    setError(null);
    if (!envConfigured) {
      const parsed = parseFirebaseConfigInput(configText);
      if (!parsed) {
        setError(
          'Paste your firebaseConfig snippet from Firebase Console first (apiKey, authDomain, projectId, appId).'
        );
        return;
      }
      saveFirebaseConfig(parsed);
    }

    setLoading(true);
    try {
      const signedIn = await signInWithGoogleFirebase();
      onUserChange(signedIn);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = async () => {
    await signOutFirebase();
    onUserChange(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl sm:rounded-2xl max-h-[90dvh] overflow-y-auto space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Cloud className="h-5 w-5 text-sky-400" />
            <h3 className="text-base font-bold text-white">Cloud Sync (Firebase)</h3>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {user ? (
          <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-white">{user.name}</p>
              <p className="truncate text-xs text-emerald-300">{user.email}</p>
            </div>
            <button
              onClick={() => void handleSignOut()}
              className="flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-300 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign Out
            </button>
          </div>
        ) : (
          <p className="text-xs text-slate-400">
            Sign in with Google (name &amp; email only — no Drive access needed) to sync groups,
            bills, and receipt photos in real time.
          </p>
        )}

        {!envConfigured && (
          <div>
            <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
              Firebase Web Config (paste from Firebase Console)
            </label>
            <textarea
              rows={5}
              value={configText}
              onChange={(e) => setConfigText(e.target.value)}
              placeholder={`{\n  "apiKey": "...",\n  "authDomain": "...",\n  "projectId": "...",\n  "appId": "..."\n}`}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 font-mono text-[11px] text-white outline-none focus:border-sky-400"
            />
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        {!user && (
          <button
            onClick={() => void handleSignIn()}
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-400 py-2.5 text-sm font-bold text-slate-950 hover:bg-sky-300 disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Cloud className="h-4 w-4" />}
            {loading ? 'Signing in...' : 'Sign in with Google'}
          </button>
        )}

        {!envConfigured && (
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-2">
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              className="flex w-full items-center justify-between text-xs font-semibold text-slate-300"
            >
              <span className="flex items-center gap-1.5">
                <HelpCircle className="h-3.5 w-3.5 text-amber-400" />
                Free Firebase Spark Setup (60 sec, no card)
              </span>
              <span className="text-slate-500">{showGuide ? 'Hide' : 'Show'}</span>
            </button>

            {showGuide && (
              <ol className="list-decimal space-y-1.5 pl-4 text-[11px] text-slate-400">
                <li>
                  Open{' '}
                  <a
                    href="https://console.firebase.google.com/"
                    target="_blank"
                    rel="noreferrer"
                    className="text-sky-400 underline"
                  >
                    Firebase Console
                  </a>{' '}
                  → create a project (or select your existing <code className="text-slate-300">BillSplitter</code> Google Cloud project).
                </li>
                <li>
                  Go to <strong>Build → Authentication → Sign-in method</strong> → enable{' '}
                  <strong>Google</strong>.
                </li>
                <li>
                  Go to <strong>Build → Firestore Database → Create database</strong> (free Spark
                  plan) and paste the rules from <code className="text-slate-300">firestore.rules</code>.
                </li>
                <li>
                  Go to <strong>Project Settings → Your apps → Add Web App (&lt;/&gt;)</strong> and
                  paste the <code className="text-slate-300">firebaseConfig</code> snippet above (or
                  into <code className="text-slate-300">.env</code>).
                </li>
              </ol>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
