import React, { useEffect, useState } from 'react';
import { User, X, Check } from 'lucide-react';
import { AuthUser, PAYMENT_APP_LABELS, PaymentApp, UserProfile } from '../types';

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
  onClose: () => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  open,
  profile,
  authUser,
  onSave,
  onClose,
}) => {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [paymentApps, setPaymentApps] = useState<PaymentApp[]>(profile.paymentApps);

  useEffect(() => {
    if (open) {
      setDisplayName(
        profile.displayName || authUser?.name?.split(' ')[0] || ''
      );
      setPaymentApps(profile.paymentApps);
    }
  }, [open, profile, authUser]);

  if (!open) return null;

  const toggleApp = (app: PaymentApp) => {
    setPaymentApps((prev) =>
      prev.includes(app) ? prev.filter((a) => a !== app) : [...prev, app]
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      displayName: displayName.trim() || authUser?.name?.split(' ')[0] || 'Me',
      paymentApps,
      updatedAt: Date.now(),
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-t-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl sm:rounded-2xl space-y-4"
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

        <p className="text-xs text-slate-400">
          Your display name and payment apps automatically sync whenever you create a group or
          claim your name in a shared group.
        </p>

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
          {authUser && (
            <p className="mt-1 text-[11px] text-slate-500">Signed in as {authUser.email}</p>
          )}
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
