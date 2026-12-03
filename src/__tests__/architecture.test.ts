/** @jest-environment node */
import { readdirSync, readFileSync } from "fs";
import path from "path";

const SRC = path.join(__dirname, "..");
const ROOT = path.join(SRC, "..");
const ENVELOPE_DIR = path.join(SRC, "envelope");

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

/** Approximate: keeps "https://" inside strings, removes block and line comments. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const IMPORT_RE =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)["']([^"']+)["']/gm;

type SourceFile = { name: string; abs: string; code: string; specifiers: string[] };

const FILES: SourceFile[] = listFiles(SRC).map((abs) => {
  const code = stripComments(readFileSync(abs, "utf8"));
  return {
    name: path.relative(ROOT, abs).split(path.sep).join("/"),
    abs,
    code,
    specifiers: [...code.matchAll(IMPORT_RE)].map((match) => match[1]),
  };
});

const isTest = (name: string) => /\.test\.tsx?$|\/__tests__\//.test(name);
const inDir = (name: string, dir: string) => name.startsWith(`${dir}/`);

type Rule = {
  name: string;
  /** True = this file is exempt from the rule. */
  allowed: (name: string) => boolean;
  violates: (file: SourceFile) => boolean;
  /** Ratchet: may only shrink. A fixed file must be removed from this list. */
  knownViolations: string[];
};

const RULES: Rule[] = [
  {
    name: "persistence packages are imported only inside src/storage",
    allowed: (name) => inDir(name, "src/storage") || isTest(name),
    violates: (f) => f.specifiers.some((s) =>
      /^(@react-native-async-storage\/async-storage|expo-secure-store|expo-sqlite|drizzle-orm(\/.*)?|better-sqlite3)$/.test(s)),
    knownViolations: [],
  },
  {
    name: "storage/db internals are imported only inside src/storage",
    allowed: (name) => inDir(name, "src/storage") || isTest(name),
    violates: (f) => f.specifiers.some((s) => /(^|\/)storage\/db\//.test(s)),
    knownViolations: [],
  },
  {
    name: "store singletons are used only in storage and the session composition root",
    allowed: (name) => inDir(name, "src/storage") || name === "src/session/session.ts" || isTest(name),
    violates: (f) => /\b(keyValueStore|secretStore)\b/.test(f.code),
    knownViolations: [],
  },
  {
    name: "src/api is imported only by api, session, apiAdapter and the error describers",
    allowed: (name) =>
      inDir(name, "src/api") || inDir(name, "src/session") ||
      name === "src/messaging/apiAdapter.ts" ||
      name === "src/utils/auth-error.ts" || name === "src/utils/chat-actions.ts" || isTest(name),
    violates: (f) => f.specifiers.some((s) => /(^|\/)api\/[^/]+$/.test(s)),
    knownViolations: [],
  },
  {
    name: "src/envelope is a pure module: imports only from itself (tests may use fs and path)",
    allowed: (name) => !inDir(name, "src/envelope"),
    violates: (f) => f.specifiers.some((s) => {
      if (s.startsWith(".")) return !path.resolve(path.dirname(f.abs), s).startsWith(ENVELOPE_DIR);
      return !(isTest(f.name) && /^(node:)?(fs|path)$/.test(s));
    }),
    knownViolations: [],
  },
  {
    name: "chatHeaderOf and parseChatHeader are used only in envelope, messaging and utils/chat-header",
    allowed: (name) =>
      inDir(name, "src/envelope") || inDir(name, "src/messaging") ||
      name === "src/utils/chat-header.ts" || isTest(name),
    violates: (f) => /\b(chatHeaderOf|parseChatHeader)\b/.test(f.code),
    knownViolations: [],
  },
  {
    name: "Date.now() and Math.random() only in composition roots and tests",
    allowed: (name) => isTest(name) || name === "src/storage/index.ts" || name === "src/messaging/runtime/index.ts"
      || name === "src/hooks/use-now.ts",
    violates: (f) => /\b(Date\.now\(\)|Math\.random\(\))/.test(f.code),
    knownViolations: [],
  },
];

describe("architecture (ADR-006)", () => {
  it.each(RULES)("$name", (rule) => {
    const violations = FILES.filter((f) => !rule.allowed(f.name) && rule.violates(f))
      .map((f) => f.name)
      .sort();
    expect(violations.filter((name) => !rule.knownViolations.includes(name))).toEqual([]);
    // A stale entry means the violation was fixed: remove it from the list.
    expect(rule.knownViolations.filter((name) => !violations.includes(name))).toEqual([]);
  });
});
