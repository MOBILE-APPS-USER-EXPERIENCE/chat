// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

const STORAGE_PACKAGES = [
  "@react-native-async-storage/async-storage",
  "expo-secure-store",
  "expo-sqlite",
  "drizzle-orm",
  "better-sqlite3",
];
const ONE_DOOR = "Persistence goes through src/storage only (ADR-006).";

module.exports = defineConfig([
  expoConfig,
  { ignores: ["dist/*"] },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/storage/**",
      "src/**/*.test.ts",
      "src/**/__tests__/**",
      // Known violations (ratchet): remove an entry when the file is fixed.
      "src/session/session.ts",
    ],
    rules: {
      "no-restricted-imports": ["error", {
        paths: STORAGE_PACKAGES.map((name) => ({ name, message: ONE_DOOR })),
        patterns: [{ group: ["drizzle-orm/*", "**/storage/db/*"], message: ONE_DOOR }],
      }],
      "no-restricted-globals": [
        "error",
        { name: "localStorage", message: ONE_DOOR },
        { name: "sessionStorage", message: ONE_DOOR },
      ],
      "no-restricted-properties": [
        "error",
        { object: "globalThis", property: "localStorage", message: ONE_DOOR },
        { object: "globalThis", property: "sessionStorage", message: ONE_DOOR },
        { object: "window", property: "localStorage", message: ONE_DOOR },
        { object: "window", property: "sessionStorage", message: ONE_DOOR },
      ],
    },
  },
]);
