import React, { useState } from 'react';
import { ActiveUserProfile, UserRole } from '../types';
import {
  ArrowRight,
  Stethoscope,
  UserCheck,
  ShieldCheck,
  RotateCcw,
  Lock,
  Unlock,
  Moon,
  Sun,
  UserX,
  FolderCheck,
} from 'lucide-react';

interface WelcomeSplashProps {
  onEnter: (profile: ActiveUserProfile) => void;
  isDark: boolean;
  onToggleDark: () => void;
  defaultRequirePin?: boolean;
}

const DEMO_PASSCODE = '4010';

export const WelcomeSplash: React.FC<WelcomeSplashProps> = ({
  onEnter,
  isDark,
  onToggleDark,
  defaultRequirePin = false,
}) => {
  const [isFlipped, setIsFlipped] = useState<boolean>(false);
  const [isEntering, setIsEntering] = useState<boolean>(false);
  const [selectedRole, setSelectedRole] = useState<UserRole>('researcher');
  const [isGuestParticipant, setIsGuestParticipant] = useState<boolean>(true);
  const [requirePin, setRequirePin] = useState<boolean>(defaultRequirePin);
  const [pinInput, setPinInput] = useState<string>('');
  const [pinError, setPinError] = useState<string>('');

  const handleWatchClick = () => {
    if (!isFlipped) {
      setIsFlipped(true);
    }
  };

  const handleRoleSelect = (role: UserRole) => {
    setSelectedRole(role);
    setPinError('');
  };

  const handleLaunch = () => {
    if (requirePin && selectedRole !== 'participant') {
      if (pinInput.trim() !== DEMO_PASSCODE) {
        setPinError(`Enter demo passcode ${DEMO_PASSCODE} for ${selectedRole} access.`);
        return;
      }
    }
    setPinError('');
    setIsEntering(true);

    const profile: ActiveUserProfile =
      selectedRole === 'participant'
        ? {
            name: isGuestParticipant ? 'Guest Participant' : 'Participant',
            role: 'participant',
            isGuestParticipant,
          }
        : {
            name: selectedRole === 'admin' ? 'Administrator' : 'Clinician / Researcher',
            role: selectedRole,
            isGuestParticipant: false,
          };

    window.setTimeout(() => {
      onEnter(profile);
    }, 460);
  };

  const roles: Array<{
    id: UserRole;
    label: string;
    subtitle: string;
    icon: React.ReactNode;
  }> = [
    {
      id: 'researcher',
      label: 'Clinician / Researcher',
      subtitle: 'Decision Support, Patient Progress, Registry & What-If ML Lab',
      icon: <Stethoscope className="w-5 h-5" />,
    },
    {
      id: 'participant',
      label: 'Participant',
      subtitle: 'Guided Calibration & Games · Guest Mode or Tracked Patient ID',
      icon: <UserCheck className="w-5 h-5" />,
    },
    {
      id: 'admin',
      label: 'Administrator',
      subtitle: 'Admin Console · Access Policies, Delete Records & Audit Log',
      icon: <ShieldCheck className="w-5 h-5" />,
    },
  ];

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#E7ECE8] dark:bg-[#0A120E] text-[#14241B] dark:text-[#ECF3EE] transition-all duration-500 ease-out overflow-y-auto px-6 py-10 ${
        isEntering ? 'opacity-0 scale-105 pointer-events-none' : 'opacity-100 scale-100'
      }`}
    >
      {/* Subtle Studio Radial Vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          background: isDark
            ? 'radial-gradient(circle at 50% 42%, rgba(63,125,53,0.14) 0%, rgba(10,18,14,0) 62%)'
            : 'radial-gradient(circle at 50% 42%, rgba(255,255,255,0.85) 0%, rgba(231,236,232,0) 68%)',
        }}
      />

      {/* Minimal Top-Right Controls */}
      <div className="fixed top-6 right-6 z-20 flex items-center gap-3">
        {isFlipped && (
          <button
            type="button"
            onClick={() => {
              setIsFlipped(false);
              setPinError('');
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-[#53685B] dark:text-slate-300 hover:text-[#1E3E29] dark:hover:text-white bg-white/80 dark:bg-[#101D16]/80 border border-[#CFDAD2] dark:border-[#21382B] rounded-xl backdrop-blur-sm transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Turn Watch Back</span>
          </button>
        )}
        <button
          type="button"
          onClick={onToggleDark}
          aria-label="Toggle theme"
          className="p-2.5 text-[#53685B] dark:text-slate-300 hover:text-[#1E3E29] dark:hover:text-white bg-white/80 dark:bg-[#101D16]/80 border border-[#CFDAD2] dark:border-[#21382B] rounded-xl backdrop-blur-sm transition-colors"
        >
          {isDark ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
        </button>
      </div>

      {/* Main 3D Stage */}
      <div className="relative z-10 w-full max-w-xl flex flex-col items-center justify-center my-auto">
        <div className="tw-perspective w-full flex items-center justify-center">
          <div
            className={`relative w-full min-h-[590px] sm:min-h-[610px] tw-preserve-3d transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              isFlipped ? 'tw-rotate-y-180' : ''
            }`}
          >
            {/* FRONT FACE: Minimalist Animated Turtle-Watch Sculpture */}
            <div className="absolute inset-0 tw-backface-hidden flex flex-col items-center justify-center select-none">
              <button
                type="button"
                onClick={handleWatchClick}
                aria-label="Click Turtle-Watch to turn it around and sign in to Turtle-Watch Studio"
                className="group relative flex flex-col items-center justify-center focus:outline-none focus-visible:ring-4 focus-visible:ring-[#3F7D35]/40 rounded-3xl p-4 cursor-pointer"
              >
                <div className="tw-float transition-transform duration-500 ease-out group-hover:scale-[1.045] group-active:scale-[0.98]">
                  <svg
                    viewBox="0 0 260 340"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                    className="w-56 h-72 sm:w-64 sm:h-80 drop-shadow-[0_24px_30px_rgba(20,36,27,0.18)]"
                  >
                    {/* Upper Woven Deep Pine Strap */}
                    <rect x="92" y="10" width="76" height="96" rx="18" fill="#1E3E29" stroke="#14291B" strokeWidth="3.5" />
                    <line x1="106" y1="22" x2="106" y2="96" stroke="#295238" strokeWidth="2.5" strokeDasharray="5 5" />
                    <line x1="154" y1="22" x2="154" y2="96" stroke="#295238" strokeWidth="2.5" strokeDasharray="5 5" />
                    <rect x="122" y="34" width="16" height="8" rx="4" fill="#112418" />
                    <rect x="122" y="54" width="16" height="8" rx="4" fill="#112418" />

                    {/* Lower Woven Deep Pine Strap */}
                    <rect x="92" y="234" width="76" height="96" rx="18" fill="#1E3E29" stroke="#14291B" strokeWidth="3.5" />
                    <line x1="106" y1="244" x2="106" y2="318" stroke="#295238" strokeWidth="2.5" strokeDasharray="5 5" />
                    <line x1="154" y1="244" x2="154" y2="318" stroke="#295238" strokeWidth="2.5" strokeDasharray="5 5" />
                    <rect x="87" y="256" width="86" height="15" rx="6" fill="#295238" stroke="#14291B" strokeWidth="3" />

                    {/* Outer Housing Bezel Ring */}
                    <circle cx="130" cy="170" r="86" fill="#152E1E" stroke="#1E3E29" strokeWidth="4" />
                    <circle cx="130" cy="170" r="79" fill="#E9F0EA" stroke="#295238" strokeWidth="2" />

                    {/* Flippers */}
                    <ellipse cx="82" cy="132" rx="22" ry="12" transform="rotate(-34 82 132)" fill="#63AE56" stroke="#1E3E29" strokeWidth="4" />
                    <ellipse cx="178" cy="132" rx="22" ry="12" transform="rotate(34 178 132)" fill="#63AE56" stroke="#1E3E29" strokeWidth="4" />
                    <ellipse cx="85" cy="210" rx="19" ry="11" transform="rotate(34 85 210)" fill="#63AE56" stroke="#1E3E29" strokeWidth="4" />
                    <ellipse cx="175" cy="210" rx="19" ry="11" transform="rotate(-34 175 210)" fill="#63AE56" stroke="#1E3E29" strokeWidth="4" />

                    {/* Tail & Head */}
                    <path d="M121 225 L130 242 L139 225 Z" fill="#63AE56" stroke="#1E3E29" strokeWidth="3.8" strokeLinejoin="round" />
                    <circle cx="130" cy="108" r="20" fill="#63AE56" stroke="#1E3E29" strokeWidth="4" />
                    <circle cx="122.5" cy="104" r="3.2" fill="#1E3E29" />
                    <circle cx="137.5" cy="104" r="3.2" fill="#1E3E29" />

                    {/* Faceted Moss Shell */}
                    <ellipse cx="130" cy="173" rx="50" ry="55" fill="#3F7D35" stroke="#1E3E29" strokeWidth="4.5" />
                    <polygon points="130,138 156,154 156,190 130,206 104,190 104,154" fill="#5A9E47" stroke="#1E3E29" strokeWidth="3.5" strokeLinejoin="round" />
                    <line x1="130" y1="119" x2="130" y2="138" stroke="#1E3E29" strokeWidth="3.5" />
                    <line x1="130" y1="206" x2="130" y2="227" stroke="#1E3E29" strokeWidth="3.5" />
                    <line x1="83" y1="154" x2="104" y2="154" stroke="#1E3E29" strokeWidth="3.5" />
                    <line x1="156" y1="154" x2="177" y2="154" stroke="#1E3E29" strokeWidth="3.5" />
                    <line x1="83" y1="190" x2="104" y2="190" stroke="#1E3E29" strokeWidth="3.5" />
                    <line x1="156" y1="190" x2="177" y2="190" stroke="#1E3E29" strokeWidth="3.5" />

                    {/* CPX Status LED Mint Glow */}
                    <circle cx="130" cy="164" r="14" fill="#34D399" opacity="0.28" />
                    <circle cx="130" cy="164" r="7.5" fill="#34D399" opacity="0.55" />
                    <circle cx="130" cy="164" r="4.5" fill="#D1FAE5" stroke="#1E3E29" strokeWidth="1.8" />
                  </svg>
                </div>

                <div className="tw-shadow-pulse w-36 h-4 rounded-full bg-[#1E3E29] dark:bg-black blur-md mt-2" />

                <div className="mt-7 text-center space-y-2">
                  <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#1E3E29] dark:text-white">
                    Turtle-Watch Studio
                  </h1>
                  <p className="text-sm sm:text-base text-[#53685B] dark:text-slate-400">
                    Click the watch to turn it over and begin
                  </p>
                </div>
              </button>
            </div>

            {/* BACK FACE: Role Access Selector + Participant Guest Mode */}
            <div className="absolute inset-0 tw-backface-hidden tw-rotate-y-180 flex items-center justify-center">
              <div className="w-full max-w-lg bg-white/95 dark:bg-[#101D16]/95 backdrop-blur-md rounded-3xl border border-[#CFDAD2] dark:border-[#21382B] shadow-2xl p-6 sm:p-7 space-y-5">
                <div>
                  <div className="text-xs font-mono font-semibold text-[#3F7D35] dark:text-[#34D399]">
                    ENPR 401 · ROLE-BASED ACCESS (FR-01)
                  </div>
                  <h2 className="text-2xl font-bold tracking-tight text-[#1E3E29] dark:text-white mt-0.5">
                    Select Your Workspace Mode
                  </h2>
                </div>

                {/* Role Cards */}
                <div className="space-y-2.5">
                  {roles.map(role => {
                    const isSelected = selectedRole === role.id;
                    return (
                      <button
                        key={role.id}
                        type="button"
                        onClick={() => handleRoleSelect(role.id)}
                        className={`w-full flex items-center justify-between gap-3 p-3.5 rounded-2xl border text-left transition-colors ${
                          isSelected
                            ? 'bg-[#EDF6EB] dark:bg-[#152E1E] border-[#3F7D35] dark:border-[#34D399] text-[#14241B] dark:text-white'
                            : 'bg-[#F6F8F6] dark:bg-[#0A120E] border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-300 hover:border-[#1E3E29]/40'
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                              isSelected
                                ? 'bg-[#1E3E29] dark:bg-[#3F7D35] text-white'
                                : 'bg-white dark:bg-[#101D16] border border-[#DCE5DE] dark:border-[#21382B] text-[#1E3E29] dark:text-[#34D399]'
                            }`}
                          >
                            {role.icon}
                          </div>
                          <div>
                            <div className="text-sm font-bold text-[#14241B] dark:text-white">
                              {role.label}
                            </div>
                            <div className="text-xs text-[#53685B] dark:text-slate-400">
                              {role.subtitle}
                            </div>
                          </div>
                        </div>

                        <div
                          className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                            isSelected
                              ? 'border-[#3F7D35] dark:border-[#34D399]'
                              : 'border-[#B9C8BD] dark:border-[#2E4A3A]'
                          }`}
                        >
                          {isSelected && (
                            <div className="w-2 h-2 rounded-full bg-[#3F7D35] dark:bg-[#34D399]" />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Optional Passcode Toggle for Clinician/Researcher & Admin OR Guest Toggle for Participant */}
                {selectedRole !== 'participant' ? (
                  <div className="pt-1 space-y-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRequirePin(!requirePin);
                        setPinError('');
                        setPinInput('');
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#53685B] dark:text-slate-400 hover:text-[#1E3E29] dark:hover:text-white transition-colors"
                    >
                      {requirePin ? (
                        <Lock className="w-3.5 h-3.5 text-[#3F7D35] dark:text-[#34D399]" />
                      ) : (
                        <Unlock className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {requirePin
                          ? 'Passcode Lock Enabled (Demo PIN: 4010)'
                          : '1-Click Instant Access (Toggle Passcode Lock)'}
                      </span>
                    </button>

                    {requirePin && (
                      <div className="space-y-1">
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={6}
                          value={pinInput}
                          onChange={e => {
                            setPinInput(e.target.value);
                            setPinError('');
                          }}
                          placeholder="Enter Passcode (4010)"
                          className="w-full px-3.5 py-2 text-sm font-mono bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] rounded-xl text-[#14241B] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#3F7D35]/40"
                        />
                        {pinError && (
                          <p className="text-xs font-medium text-amber-700 dark:text-amber-400">
                            {pinError}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-4 rounded-2xl bg-[#F6F8F6] dark:bg-[#0A120E] border border-[#DCE5DE] dark:border-[#21382B] space-y-2.5">
                    <div className="text-xs font-semibold text-[#1E3E29] dark:text-slate-200">
                      Participant Data Preference (NFR-04 Privacy)
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => setIsGuestParticipant(true)}
                        className={`p-3 rounded-xl border text-left transition-colors ${
                          isGuestParticipant
                            ? 'bg-white dark:bg-[#152E1E] border-[#3F7D35] dark:border-[#34D399]'
                            : 'border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-400'
                        }`}
                      >
                        <div className="flex items-center gap-2 text-xs font-bold text-[#14241B] dark:text-white">
                          <UserX className="w-4 h-4 text-[#3F7D35] dark:text-[#34D399]" />
                          <span>Guest Mode (No Save)</span>
                        </div>
                        <p className="text-[11px] text-[#53685B] dark:text-slate-400 mt-1">
                          Try both games without storing any data in the Registry.
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setIsGuestParticipant(false)}
                        className={`p-3 rounded-xl border text-left transition-colors ${
                          !isGuestParticipant
                            ? 'bg-white dark:bg-[#152E1E] border-[#3F7D35] dark:border-[#34D399]'
                            : 'border-[#DCE5DE] dark:border-[#21382B] text-[#53685B] dark:text-slate-400'
                        }`}
                      >
                        <div className="flex items-center gap-2 text-xs font-bold text-[#14241B] dark:text-white">
                          <FolderCheck className="w-4 h-4 text-[#1E3E29] dark:text-[#2EB872]" />
                          <span>Tracked Patient ID</span>
                        </div>
                        <p className="text-[11px] text-[#53685B] dark:text-slate-400 mt-1">
                          Saves anonymously so Clinicians can monitor progress over time.
                        </p>
                      </button>
                    </div>
                  </div>
                )}

                {/* Enter Workspace CTA */}
                <button
                  type="button"
                  onClick={handleLaunch}
                  className="w-full flex items-center justify-center gap-2 py-3.5 px-5 text-base font-bold text-white bg-[#1E3E29] hover:bg-[#152E1E] dark:bg-[#3F7D35] dark:hover:bg-[#5A9E47] rounded-xl transition-colors"
                >
                  <span>
                    {selectedRole === 'participant'
                      ? isGuestParticipant
                        ? 'Enter as Guest Participant'
                        : 'Enter as Tracked Participant'
                      : selectedRole === 'admin'
                        ? 'Enter as Administrator'
                        : 'Enter as Clinician / Researcher'}
                  </span>
                  <ArrowRight className="w-5 h-5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Quiet University Attribution */}
      <div className="fixed bottom-4 inset-x-0 text-center text-xs text-[#6B7E72] dark:text-slate-500 pointer-events-none">
        University of Dubai · ENPR 401 Graduation Project I · Multimodal Attention Screening Prototype
      </div>
    </div>
  );
};
