import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "var(--bg)",
        surface: "var(--surface)",
        ink: "var(--ink)",
        accent: "var(--accent)",
        line: "var(--border)",
      },
      fontFamily: {
        sans: ["var(--font-body)"],
        display: ["var(--font-display)"],
      },
      borderRadius: {
        card: "var(--radius)",
        pill: "var(--radius-pill)",
      },
    },
  },
  plugins: [],
};

export default config;
