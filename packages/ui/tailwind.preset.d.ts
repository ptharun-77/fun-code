declare const preset: {
  theme: {
    extend: {
      colors: {
        fc: {
          canvas: string;
          'canvas-warm': string;
          card: string;
          border: string;
          'surface-hover': string;
          ink: string;
          'ink-secondary': string;
          'ink-muted': string;
          'public-bg': string;
          'public-surface': string;
          'public-card': string;
          'public-ink': string;
          'public-muted': string;
          primary: string;
          'primary-hover': string;
          'primary-soft': string;
          accent: string;
          'accent-soft': string;
          lavender: string;
          pink: string;
          violet: string;
          'violet-soft': string;
          success: string;
          warning: string;
          danger: string;
          sky: string;
        };
      };
      fontFamily: {
        display: string[];
        sans: string[];
        mono: string[];
      };
      boxShadow: {
        'fc-card': string;
        'fc-card-hover': string;
        'fc-elevated': string;
      };
    };
  };
};

export default preset;
