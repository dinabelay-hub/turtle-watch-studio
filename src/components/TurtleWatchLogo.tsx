import React from 'react';

interface TurtleWatchLogoProps {
  className?: string;
  showLedGlow?: boolean;
}

/**
 * Geometric sea-turtle emblem modeled directly on the physical Turtle-Watch device:
 * - Faceted moss-green 3D-printed shell (#3F7D35 / #5A9E47)
 * - Soft sage-emerald head & symmetrical flippers (#63AE56)
 * - Deep woven-strap forest pine outline (#1E3E29)
 * - CPX Status LED mint indicator (#34D399)
 */
export const TurtleWatchLogo: React.FC<TurtleWatchLogoProps> = ({
  className = 'w-9 h-9',
  showLedGlow = true,
}) => {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Front & Rear Flippers */}
      <ellipse
        cx="16"
        cy="20"
        rx="7.5"
        ry="4.2"
        transform="rotate(-35 16 20)"
        fill="#63AE56"
        stroke="#1E3E29"
        strokeWidth="2.4"
      />
      <ellipse
        cx="48"
        cy="20"
        rx="7.5"
        ry="4.2"
        transform="rotate(35 48 20)"
        fill="#63AE56"
        stroke="#1E3E29"
        strokeWidth="2.4"
      />
      <ellipse
        cx="17"
        cy="47"
        rx="6.5"
        ry="3.8"
        transform="rotate(35 17 47)"
        fill="#63AE56"
        stroke="#1E3E29"
        strokeWidth="2.4"
      />
      <ellipse
        cx="47"
        cy="47"
        rx="6.5"
        ry="3.8"
        transform="rotate(-35 47 47)"
        fill="#63AE56"
        stroke="#1E3E29"
        strokeWidth="2.4"
      />

      {/* Tail */}
      <path
        d="M29 52 L32 58 L35 52 Z"
        fill="#63AE56"
        stroke="#1E3E29"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />

      {/* Turtle Head (houses MAX30102 PPG sensor in physical device) */}
      <circle
        cx="32"
        cy="11.5"
        r="6.8"
        fill="#63AE56"
        stroke="#1E3E29"
        strokeWidth="2.4"
      />
      <circle cx="29.6" cy="10.2" r="1.2" fill="#1E3E29" />
      <circle cx="34.4" cy="10.2" r="1.2" fill="#1E3E29" />

      {/* Outer Shell Rim */}
      <ellipse
        cx="32"
        cy="34"
        rx="17"
        ry="19"
        fill="#3F7D35"
        stroke="#1E3E29"
        strokeWidth="2.6"
      />

      {/* Central Hexagonal Shell Scute */}
      <polygon
        points="32,22 40.5,27.5 40.5,39.5 32,45 23.5,39.5 23.5,27.5"
        fill="#5A9E47"
        stroke="#1E3E29"
        strokeWidth="2"
        strokeLinejoin="round"
      />

      {/* Shell Facet Ribs */}
      <line x1="32" y1="15.5" x2="32" y2="22" stroke="#1E3E29" strokeWidth="2" />
      <line x1="32" y1="45" x2="32" y2="52.5" stroke="#1E3E29" strokeWidth="2" />
      <line x1="16" y1="27.5" x2="23.5" y2="27.5" stroke="#1E3E29" strokeWidth="2" />
      <line x1="40.5" y1="27.5" x2="48" y2="27.5" stroke="#1E3E29" strokeWidth="2" />
      <line x1="16" y1="39.5" x2="23.5" y2="39.5" stroke="#1E3E29" strokeWidth="2" />
      <line x1="40.5" y1="39.5" x2="48" y2="39.5" stroke="#1E3E29" strokeWidth="2" />

      {/* CPX Status LED Indicator */}
      {showLedGlow && (
        <>
          <circle cx="32" cy="30.5" r="3.4" fill="#34D399" opacity="0.4" />
          <circle cx="32" cy="30.5" r="1.8" fill="#A7F3D0" stroke="#1E3E29" strokeWidth="0.9" />
        </>
      )}
    </svg>
  );
};
