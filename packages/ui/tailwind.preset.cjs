/** @type {import('tailwindcss').Config} */
module.exports = {
  theme: {
    extend: {
      colors: {
        fc: {
          canvas: 'var(--fc-canvas, #F8F9FE)',
          card: 'var(--fc-card, #FFFFFF)',
          border: 'var(--fc-border, #ECEEF8)',
          primary: 'var(--fc-primary, #6C5CE7)',
          'primary-hover': 'var(--fc-primary-hover, #5A4AD1)',
          'primary-soft': 'var(--fc-primary-soft, #EFEBFD)',
          success: 'var(--fc-success, #10B981)',
          warning: 'var(--fc-warning, #FFB800)',
          danger: 'var(--fc-danger, #FF6B6B)',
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
      },
    },
  },
};
