// One accent family, matte black like the company logo. Every blue, indigo, violet, purple, sky, cyan and teal class resolves to it.
const matte = { 50: "#f6f6f6", 100: "#ededed", 200: "#d9d9d9", 300: "#b5b5b5", 400: "#8a8a8a", 500: "#4d4d4d", 600: "#333333", 700: "#1f1f1f", 800: "#141414", 900: "#0f0f0f", 950: "#080808" };

// Greys without the blue cast, so nothing next to the black looks tinted.
const grey = { 50: "#fafafa", 100: "#f4f4f4", 200: "#e5e5e5", 300: "#d4d4d4", 400: "#a3a3a3", 500: "#6b6b6b", 600: "#525252", 700: "#404040", 800: "#262626", 900: "#1c1c1c", 950: "#0d0d0d" };

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      borderRadius: { DEFAULT: "6px", md: "8px", lg: "8px", xl: "12px", "2xl": "12px", "3xl": "16px" },
      fontSize: { xs: ["0.8125rem", { lineHeight: "1.15rem" }] },
      colors: {
        slate: grey, blue: matte, indigo: matte, violet: matte, purple: matte, sky: matte, cyan: matte, teal: matte,
        qa: {
          navy: "#1c1c1c",
          blue: "#2b2b2b",
          accent: "#1f1f1f",
          bg: "#f5f5f5",
          surface: "#ffffff",
          border: "#e3e3e3",
          text: "#1c1c1c",
          muted: "#5e5e5e",
          success: "#157347",
          warning: "#9a5b08",
          danger: "#b42336",
          info: "#2b2b2b",
        },
      },
      fontFamily: {
        sans: [
          "Inter",
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "Roboto",
          "Arial",
          "sans-serif",
        ],
        mono: [
          "ui-monospace",
          "SFMono-Regular",
          "Menlo",
          "Monaco",
          "Consolas",
          "monospace",
        ],
      },
    },
  },
  plugins: [],
};
