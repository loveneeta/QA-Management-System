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
          navy: "#17365D",
          blue: "#1F4E79",
          accent: "#2874C7",
          bg: "#F5F7FA",
          surface: "#FFFFFF",
          border: "#D9E1EA",
          text: "#2B3440",
          muted: "#667085",
          success: "#16804A",
          warning: "#B7791F",
          danger: "#C0392B",
          info: "#2874C7",
        },
      },
      fontFamily: {
        sans: [
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};
