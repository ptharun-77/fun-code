declare const preset: {
  theme: {
    extend: {
      colors: {
        fc: {
          canvas: string;
          card: string;
          border: string;
          primary: string;
          'primary-hover': string;
          'primary-soft': string;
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
      };
    };
  };
};

export default preset;
