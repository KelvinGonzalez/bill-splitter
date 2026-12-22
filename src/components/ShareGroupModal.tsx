import React, { useState } from 'react';
import { Cloud, X, Copy, Check, Link2, Loader2, Radio } from 'lucide-react';
import { AuthUser, Group } from '../types';
import { buildInviteLink } from '../utils/firebaseSync';

interface ShareGroupModalProps {
  open: boolean;
  group: Group;
  user: AuthUser | null;
  syncing: boolean;
  onClose: () => void;
  onEnableSync: () => Promise<void>;
  onOpenCloudSettings: () => void;
}

export const ShareGroupModal: React.FC<ShareGroupModalProps> = ({
  open,
  group,
  user,
  syncing,
  onClose,
  onEnableSync,
  onOpenCloudSettings,
}) => {
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  if (!open) return null;

  const isSynced = Boolean(group.cloudSynced);
  const inviteLink = isSynced ? buildInviteLink(group) : '';

  const handleEnable = async () => {
    setError(null);
    setStatusMsg(null);
    try {
      await onEnableSync();
      setStatusMsg('Live cloud sync enabled! Share the invite link below.');
    } catch (err) {
      if (err instanceof Error && err.message === 'NO_FIREBASE_CONFIG') {
        onOpenCloudSettings();
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to enable cloud sync');
    }
  };

  const handleCopyLink = async () => {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore
    }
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
            <h3 className="text-base font-bold text-white">Share &amp; Live Sync</h3>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {!isSynced ? (
          <div className="space-y-4">
            <p className="text-xs text-slate-400">
              Enable live cloud sync for <strong className="text-white">{group.name}</strong> to
              get a 1-tap invite link. Everyone can view highlighted receipts in real time, and
              only the poster can edit their own bills.
            </p>
            <button
              onClick={() => void handleEnable()}
              disabled={syncing}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-400 py-3 text-sm font-bold text-slate-950 hover:bg-sky-300 disabled:opacity-50"
            >
              {syncing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Cloud className="h-4 w-4" />
              )}
              {syncing ? 'Publishing...' : 'Enable Live Cloud Sync'}
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
              <Radio className="h-3.5 w-3.5 animate-pulse text-emerald-400 shrink-0" />
              <span>Real-time sync is active — changes appear live for everyone.</span>
            </div>

            {/* Invite Link Box */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                  <Link2 className="h-3.5 w-3.5 text-sky-400" /> 1-Tap Invite Link
                </span>
                {group.hostEmail && (
                  <span className="text-[10px] text-slate-500">
                    Host: {group.hostEmail === user?.email ? 'You' : group.hostEmail}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={inviteLink}
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 truncate rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-sky-300 outline-none"
                />
                <button
                  onClick={() => void handleCopyLink()}
                  className="flex shrink-0 items-center gap-1 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300"
                >
                  {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedLink ? 'Copied' : 'Copy'}
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Drop this link in your group chat — friends just sign in with Google (name/email
                only) and join instantly.
              </p>
            </div>
          </div>
        )}

        {statusMsg && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
            {statusMsg}
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}
      </div>
    </div>
  );
};
