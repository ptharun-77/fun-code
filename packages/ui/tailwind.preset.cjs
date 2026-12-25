/** @type {import('tailwindcss').Config} */
module.exports = {
  theme: {
    extend: {
      colors: {
        fc: {
          canvas: 'var(--fc-canvas, #F6F4FC)',
          'canvas-warm': 'var(--fc-canvas-warm, #FAF8FF)',
          card: 'var(--fc-card, #FFFFFF)',
          border: 'var(--fc-border, #E4DDF5)',
          'surface-hover': 'var(--fc-surface-hover, #EFEAFB)',
          ink: 'var(--fc-ink, #1A1333)',
          'ink-secondary': 'var(--fc-ink-secondary, #433B63)',
          'ink-muted': 'var(--fc-ink-muted, #6B628C)',
          'public-bg': 'var(--fc-public-bg, #0E0A1F)',
          'public-surface': 'var(--fc-public-surface, #171033)',
          'public-card': 'var(--fc-public-card, #231747)',
          'public-ink': 'var(--fc-public-ink, #F6F2FF)',
          'public-muted': 'var(--fc-public-muted, #C4B5FD)',
          primary: 'var(--fc-primary, #6D28D9)',
          'primary-hover': 'var(--fc-primary-hover, #5B21B6)',
          'primary-soft': 'var(--fc-primary-soft, #EDE9FE)',
          accent: 'var(--fc-accent, #DB2777)',
          'accent-soft': 'var(--fc-accent-soft, #FCE7F3)',
          lavender: 'var(--fc-lavender, #C4B5FD)',
          pink: 'var(--fc-pink, #F0ABFC)',
          violet: 'var(--fc-violet, #7C3AED)',
          'violet-soft': 'var(--fc-violet-soft, #F3EEFF)',
          success: 'var(--fc-success, #10B981)',
          warning: 'var(--fc-warning, #F59E0B)',
          danger: 'var(--fc-danger, #EF4444)',
          sky: 'var(--fc-sky, #38BDF8)',
        },
      },
      fontFamily: {
        display: ['"Plus Jakarta Sans"', 'Inter', 'sans-serif'],
        sans: ['Inter', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
      },
      boxShadow: {
        'fc-card': 'var(--fc-shadow-card)',
        'fc-card-hover': 'var(--fc-shadow-card-hover)',
        'fc-elevated': 'var(--fc-shadow-elevated)',
      },
    },
  },
};
