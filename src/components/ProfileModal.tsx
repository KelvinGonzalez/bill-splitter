import React, { useEffect, useState } from 'react';
import { User, X, Check, Smartphone, Copy, Link2, Loader2, ShieldAlert } from 'lucide-react';
import { AuthUser, PAYMENT_APP_LABELS, PaymentApp, UserProfile } from '../types';
import {
  buildPrivateDeviceLink,
  isFirebaseConfigured,
  linkDeviceFromInput,
} from '../utils/firebaseSync';

const ALL_PAYMENT_APPS: PaymentApp[] = [
  'venmo',
  'zelle',
  'ath_movil',
  'paypal',
  'cashapp',
  'cash',
];

interface ProfileModalProps {
  open: boolean;
  profile: UserProfile;
  authUser: AuthUser | null;
  onSave: (profile: UserProfile) => void;
  onDeviceLinked: (user: AuthUser) => void;
  onClose: () => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  open,
  profile,
  authUser,
  onSave,
  onDeviceLinked,
  onClose,
}) => {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [paymentApps, setPaymentApps] = useState<PaymentApp[]>(profile.paymentApps);

  // Device sync link state
  const [deviceLink, setDeviceLink] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [pasteLink, setPasteLink] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkMsg, setLinkMsg] = useState<string | null>(null);
  const [linkErr, setLinkErr] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDisplayName(profile.displayName || '');
      setPaymentApps(profile.paymentApps);
      setDeviceLink(null);
      setCopiedLink(false);
      setPasteLink('');
      setLinkMsg(null);
      setLinkErr(null);
    }
  }, [open, profile]);

  if (!open) return null;

  const toggleApp = (app: PaymentApp) => {
    setPaymentApps((prev) =>
      prev.includes(app) ? prev.filter((a) => a !== app) : [...prev, app]
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      displayName: displayName.trim() || 'Me',
      paymentApps,
      updatedAt: Date.now(),
    });
    onClose();
  };

  const handleGenerateDeviceLink = async () => {
    setLinkErr(null);
    setLinkMsg(null);
    setLinkBusy(true);
    try {
      const url = await buildPrivateDeviceLink();
      setDeviceLink(url);
      try {
        await navigator.clipboard.writeText(url);
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 2500);
      } catch {
        // Clipboard may be unavailable on HTTP LAN
      }
    } catch (err) {
      setLinkErr(err instanceof Error ? err.message : 'Could not create device link');
    } finally {
      setLinkBusy(false);
    }
  };

  const handleCopyDeviceLink = async () => {
    if (!deviceLink) return;
    try {
      await navigator.clipboard.writeText(deviceLink);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore
    }
  };

  const handlePasteLinkSubmit = async () => {
    if (!pasteLink.trim()) return;
    setLinkErr(null);
    setLinkMsg(null);
    setLinkBusy(true);
    try {
      const linked = await linkDeviceFromInput(pasteLink);
      onDeviceLinked(linked);
      setPasteLink('');
      setLinkMsg('Linked! Restoring your synced groups & profile...');
    } catch (err) {
      setLinkErr(err instanceof Error ? err.message : 'Could not link device');
    } finally {
      setLinkBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-t-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl sm:rounded-2xl max-h-[90dvh] overflow-y-auto space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <User className="h-5 w-5 text-amber-400" />
            <h3 className="text-base font-bold text-white">Your Profile</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
            Display Name
          </label>
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="e.g., Kelvin"
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-400"
          />
          <p className="mt-1 text-[11px] text-slate-500">
            Used automatically when you create groups or claim your name in shared groups.
          </p>
        </div>

        <div>
          <label className="mb-2 block text-xs font-medium uppercase tracking-wider text-slate-400">
            Your Payment Apps
          </label>
          <div className="flex flex-wrap gap-2">
            {ALL_PAYMENT_APPS.map((app) => {
              const active = paymentApps.includes(app);
              return (
                <button
                  key={app}
                  type="button"
                  onClick={() => toggleApp(app)}
                  className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition active:scale-95 ${
                    active
                      ? 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/50'
                      : 'bg-slate-950 text-slate-400 ring-1 ring-slate-800 hover:text-white'
                  }`}
                >
                  {active && <Check className="h-3 w-3 text-amber-300" />}
                  {PAYMENT_APP_LABELS[app]}
                </button>
              );
            })}
          </div>
        </div>

        {/* Link Another Device (Same Sync Identity Across Laptop & Phone) */}
        {isFirebaseConfigured() && (
          <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                <Smartphone className="h-4 w-4 text-sky-400" />
                Sync Another Device
              </div>
              {authUser && (
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                  ID {authUser.uid.slice(0, 6)}
                </span>
              )}
            </div>

            <p className="text-[11px] text-slate-400">
              Use the exact same identity on your laptop and phone (keeps all your synced groups,
              host rights, and poster edit permissions — no login needed).
            </p>

            {!deviceLink ? (
              <button
                type="button"
                disabled={linkBusy}
                onClick={() => void handleGenerateDeviceLink()}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
              >
                {linkBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Link2 className="h-3.5 w-3.5" />
                )}
                Get Private Device Link
              </button>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span>Private — only open on your own devices (don&apos;t post in group chats).</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    readOnly
                    value={deviceLink}
                    onFocus={(e) => e.currentTarget.select()}
                    className="flex-1 truncate rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-sky-300 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyDeviceLink()}
                    className="flex shrink-0 items-center gap-1 rounded-lg bg-amber-400 px-2.5 py-1.5 text-xs font-bold text-slate-950"
                  >
                    {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedLink ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            )}

            {/* Paste a device link from another device */}
            <div className="flex gap-1.5 pt-1 border-t border-slate-800/80">
              <input
                type="text"
                value={pasteLink}
                onChange={(e) => setPasteLink(e.target.value)}
                placeholder="Paste private link from another device..."
                className="flex-1 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-white outline-none focus:border-sky-400"
              />
              <button
                type="button"
                disabled={linkBusy || !pasteLink.trim()}
                onClick={() => void handlePasteLinkSubmit()}
                className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-40"
              >
                Link
              </button>
            </div>

            {linkMsg && (
              <div className="rounded-lg bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-300">
                {linkMsg}
              </div>
            )}
            {linkErr && (
              <div className="rounded-lg bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
                {linkErr}
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-xl bg-amber-400 px-5 py-2 text-sm font-bold text-slate-950 hover:bg-amber-300 active:scale-95"
          >
            Save Profile
          </button>
        </div>
      </form>
    </div>
  );
};
