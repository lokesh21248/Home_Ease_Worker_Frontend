/** HomeEase Partner design tokens: deep navy, white, quiet gray canvas and semantic mint/amber/red. */

export const colors = {
  // Brand Blue System (#233E86 & White)
  primary: '#233E86',         // Primary Action Blue
  primaryDark: '#192E68',     // Rich Deep Blue
  primaryLight: '#EAF0FA',    // Soft Blue Container / Active tint
  primarySoft: '#EAF0FA',     // Soft Blue Container / Pill background
  primaryLighter: '#F4F7F8',  // Canvas Background
  secondary: '#EAF0FA',       // Secondary Surface / Accents

  // Neutral Backgrounds & Cards
  background: '#F4F7F8',      // Clean Neutral Background Canvas
  secondaryBackground: '#EAF0FA', // Secondary Background tint
  surface: '#FFFFFF',         // Card & Sheet Background
  card: '#FFFFFF',            // Explicit Card Surface
  surfaceAlt: '#F4F7F8',      // Input & Pill secondary background
  surfaceElevated: '#FFFFFF',

  // Typography
  textPrimary: '#111D2C',     // Primary Text (Deep Navy)
  textSecondary: '#475569',   // Secondary Text (Slate)
  textMuted: '#64748B',       // Inactive icons & placeholders
  textInverse: '#FFFFFF',     // White text on dark/blue buttons
  textPrimaryBlue: '#233E86', // Blue accented text

  // Borders & Dividers
  border: '#DCE3E7',          // Subtle card & item borders
  borderLight: '#E9EEF0',     // Thin divider lines
  borderDark: '#CBD5E1',      // Input focus borders

  // Status & Functional Accents
  success: '#087758',         // Verified, Completed, Accepted, Online
  successAccent: '#12A77C',    // Timer rings and decorative success graphics
  successLight: '#DDF5EC',    // Soft green tint
  warning: '#966000',         // Pending, OTP, Warning
  warningLight: '#FEF3C7',    // Soft amber tint
  danger: '#B91C1C',          // Rejected, Cancelled, Errors
  dangerLight: '#FEE2E2',     // Soft red tint
  info: '#233E86',            // Information (uses primary blue)
  infoLight: '#EAF0FA',

  // Shadows & Overlays
  shadow: '#111D2C',
  overlay: 'rgba(16, 27, 53, 0.60)',

  // Legacy mappings for backward compatibility
  onlineGreen: '#087758',
  offlineGray: '#718096',
  starGold: '#F59E0B',
  accent: '#233E86',
};

export const darkColors = colors;
export default colors;
