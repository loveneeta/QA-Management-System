/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        qa: {
          navy: "#34366e",
          blue: "#454783",
          accent: "#5754c9",
          bg: "#f5f5fc",
          surface: "#FFFFFF",
          border: "#e1e2f0",
          text: "#252641",
          muted: "#62647a",
          success: "#16734c",
          warning: "#a76312",
          danger: "#b73545",
          info: "#5754c9",
        },
      },
      fontFamily: {
        sans: [
          "system-ui",
          "Arial",
          "sans-serif",
        ],
        mono: [
          "Arial",
          "Helvetica",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};
