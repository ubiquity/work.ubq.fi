/// <reference lib="deno.ns" />
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import config from "../commitlint.config.mjs";

Deno.test("Commitlint recognizes conventional and automated repair headers", () => {
  const types = config.rules["type-enum"][2] as string[];
  for (const [type, header] of [
    ["feat", "feat: add task gating"],
    ["fix", "fix(task-gating): respect collaborator access"],
    ["sentinel", "sentinel: autonomous repair candidate"],
  ]) {
    const match = config.parserPreset.parserOpts.headerPattern.exec(header);
    strictEqual(match?.[1], type);
    strictEqual(types.includes(type), true);
    strictEqual(Boolean(match?.[3]), true);
  }
});

Deno.test("Commitlint still rejects unsupported types and incomplete headers", () => {
  deepStrictEqual(config.rules["type-enum"].slice(0, 2), [2, "always"]);
  const types = config.rules["type-enum"][2] as string[];
  strictEqual(types.includes("unknown"), false);
  strictEqual(types.includes(""), false);
  deepStrictEqual(config.rules["type-empty"], [2, "never"]);
  deepStrictEqual(config.rules["subject-empty"], [2, "never"]);
  deepStrictEqual(config.rules["header-max-length"], [2, "always", 100]);
  strictEqual(config.parserPreset.parserOpts.headerPattern.test("not a conventional header"), false);
});
