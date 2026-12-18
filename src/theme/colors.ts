/**
 * HomeEase Partner Design System Theme Palette
 * Specification:
 * Primary: #1656D9 (HomeEase Blue)
 * Secondary: #EAF1FF (Soft Blue Surface)
 * Background: #F4F7FC (Premium App Canvas)
 * Cards: #FFFFFF (White Surfaces)
 * Text: #13233D (Deep Navy Text)
 * Secondary Text: #718096 (Muted Slate)
 * Borders: #DDE5EF (Subtle Borders)
 * Success: #087F5B, SuccessLight: #E6F9F0
 * Error: #C52D3E, ErrorLight: #FEE2E2
 * Warning: #986000, WarningLight: #FEF3C7
 */

export const colors = {
  // Brand Blue System (#1656D9 & White)
  primary: '#1656D9',         // Primary Action Blue
  primaryDark: '#123A95',     // Rich Deep Blue
  primaryLight: '#EDF3FF',    // Soft Blue Container / Active tint
  primarySoft: '#EDF3FF',     // Soft Blue Container / Pill background
  primaryLighter: '#F4F7FC',  // Canvas Background
  secondary: '#EDF3FF',       // Secondary Surface / Accents

  // Neutral Backgrounds & Cards
  background: '#F5F7FB',      // Clean Neutral Background Canvas
  secondaryBackground: '#EDF3FF', // Secondary Background tint
  surface: '#FFFFFF',         // Card & Sheet Background
  card: '#FFFFFF',            // Explicit Card Surface
  surfaceAlt: '#F4F7FC',      // Input & Pill secondary background
  surfaceElevated: '#FFFFFF',

  // Typography
  textPrimary: '#13233D',     // Primary Text (Deep Navy)
  textSecondary: '#52637B',   // Secondary Text (Slate)
  textMuted: '#64748B',       // Inactive icons & placeholders
  textInverse: '#FFFFFF',     // White text on dark/blue buttons
  textPrimaryBlue: '#1656D9', // Blue accented text

  // Borders & Dividers
  border: '#DDE5EF',          // Subtle card & item borders
  borderLight: '#F0F4FA',     // Thin divider lines
  borderDark: '#CBD5E1',      // Input focus borders

  // Status & Functional Accents
  success: '#087F5B',         // Verified, Completed, Accepted, Online
  successLight: '#E6F9F0',    // Soft green tint
  warning: '#986000',         // Pending, OTP, Warning
  warningLight: '#FEF3C7',    // Soft amber tint
  danger: '#C52D3E',          // Rejected, Cancelled, Errors
  dangerLight: '#FEE2E2',     // Soft red tint
  info: '#1656D9',            // Information (uses primary blue)
  infoLight: '#EAF1FF',

  // Shadows & Overlays
  shadow: '#13233D',
  overlay: 'rgba(16, 27, 53, 0.60)',

  // Legacy mappings for backward compatibility
  onlineGreen: '#087F5B',
  offlineGray: '#718096',
  starGold: '#986000',
  accent: '#1656D9',
};

export const darkColors = colors;
export default colors;
