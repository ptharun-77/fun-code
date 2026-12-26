export const funCodeThemeTokens = {
  colors: {
    // Application / Workspace Foundation (Light Lavender-Mist)
    canvas: '#F6F4FC',
    canvasWarm: '#FAF8FF',
    card: '#FFFFFF',
    border: '#E4DDF5',
    surfaceHover: '#EFEAFB',
    ink: '#1A1333',
    inkSecondary: '#433B63',
    inkMuted: '#6B628C',

    // Public Cinematic Foundation (Midnight Twilight)
    publicBg: '#0E0A1F',
    publicSurface: '#171033',
    publicCard: '#231747',
    publicInk: '#F6F2FF',
    publicMuted: '#C4B5FD',
    publicBorder: 'rgba(246, 242, 255, 0.16)',

    // Brand Violet & Atmospheric Highlights
    primary: '#6D28D9',
    primaryHover: '#5B21B6',
    primarySoft: '#EDE9FE',
    accent: '#DB2777',
    accentSoft: '#FCE7F3',
    lavender: '#C4B5FD',
    pink: '#F0ABFC',
    violet: '#7C3AED',
    violetSoft: '#F3EEFF',

    // Semantic Status
    success: '#10B981',
    warning: '#F59E0B',
    danger: '#EF4444',
    sky: '#38BDF8',
  },
  fonts: {
    display: 'Plus Jakarta Sans',
    sans: 'Inter',
    mono: 'JetBrains Mono',
  },
  fontWeights: {
    regular: 400,
    medium: 500,
    semibold: 600,
    bold: 700,
    extrabold: 800,
  },
  spacing: {
    xs: '0.25rem',
    sm: '0.5rem',
    md: '1rem',
    lg: '1.5rem',
    xl: '2rem',
    '2xl': '3rem',
  },
  radii: {
    sm: '0.5rem',
    md: '0.75rem',
    lg: '1rem',
    xl: '1.25rem',
    full: '9999px',
  },
  shadows: {
    card: '0 4px 20px -4px rgba(26, 19, 51, 0.06), 0 1px 4px -1px rgba(109, 40, 217, 0.04)',
    cardHover:
      '0 12px 28px -6px rgba(109, 40, 217, 0.14), 0 4px 10px -2px rgba(26, 19, 51, 0.05)',
    elevated:
      '0 18px 40px -8px rgba(14, 10, 31, 0.16), 0 6px 14px -3px rgba(109, 40, 217, 0.08)',
  },
  transitions: {
    ease: 'cubic-bezier(0.22, 0.8, 0.2, 1)',
    fast: '150ms',
    base: '220ms',
    slow: '350ms',
  },
  breakpoints: {
    sm: '640px',
    md: '768px',
    lg: '1024px',
    xl: '1280px',
  },
} as const;
