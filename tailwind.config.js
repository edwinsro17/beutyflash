/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./App.{js,jsx,ts,tsx}', './src/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        // Estética Unisex Quiet Luxury — BeautyFlash
        alabaster: '#F8F8F6',
        background: '#F8F8F6',
        'background-soft': '#F2F2EE',
        surface: '#FFFFFF',
        'surface-muted': '#EFEFEA',
        hairline: '#E6E6E2',
        border: '#E6E6E2',
        charcoal: '#141413',
        primary: '#141413',
        'primary-dark': '#0A0A09',
        sage: '#2D5A4C',
        'sage-soft': '#EBF3F0',
        'sage-dark': '#1F4137',
        accent: '#2D5A4C',
        bronze: '#C59B5F',
        'bronze-soft': '#F7F1E6',
        secondary: '#2D5A4C',
        tertiary: '#C59B5F',
        stone: '#6B6B66',
        muted: '#9A9A94',
        success: '#2D5A4C',
        warning: '#C59B5F',
        danger: '#B83B3B',
        'danger-soft': '#FDF2F2',
      },
      borderRadius: {
        sm: '8px',
        md: '12px',
        lg: '16px',
        card: '16px',
        xl: '20px',
      },
    },
  },
  plugins: [],
};
