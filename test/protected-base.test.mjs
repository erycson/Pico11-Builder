import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  PROTECTED_PATHS, PROTECTED_SERVICES, PROTECTED_SERVICES_EXPLORER,
  buildSetupCompleteCmd, findProtectedDeletes,
} from "../iso-engine.mjs";

const del = (p) => `delete --recursive --force "${p}"`;

test("flags deletes of a protected path, of its children and of its parents", () => {
  const bad = [del("\\Windows\\UUS"), del("\\windows\\uus\\amd64"), del("\\Windows")];
  assert.deepEqual(findProtectedDeletes(bad), bad);
});

test("allows the usual cuts", () => {
  const ok = [
    del("\\Windows\\Migration"),
    del("\\Windows\\System32\\DriverStore\\FileRepository\\foo.inf_amd64_1"),
    del("\\Windows\\UUSx"),
    'add "x" "\\Windows\\UUS\\y"',
  ];
  assert.deepEqual(findProtectedDeletes(ok), []);
});

test("no literal delete in the engine touches the protected base", () => {
  const src = fs.readFileSync(new URL("../iso-engine.mjs", import.meta.url), "utf8");
  const literal = [...src.matchAll(/'(delete --[^'$]+)'/g)].map((m) => m[1].replaceAll("\\\\", "\\"));
  assert.ok(literal.length > 20, "expected to find the engine's delete list");
  assert.deepEqual(findProtectedDeletes(literal), []);
  assert.ok(PROTECTED_PATHS.includes("\\Windows\\UUS"));
});

test("SetupComplete never disables a protected service", () => {
  for (const shell of ["explorer", "picoshell"]) {
    const cmd = buildSetupCompleteCmd({ shell, withBrowser: false, withDefender: false, pagefile: 256, withRamTrim: true });
    const disabled = [...cmd.matchAll(/for %%\w in \(([^)]+)\) do/g)].flatMap((m) => m[1].split(" "));
    assert.ok(disabled.includes("SysMain"), "expected to parse the disable lists");
    const keep = shell === "explorer" ? [...PROTECTED_SERVICES, ...PROTECTED_SERVICES_EXPLORER] : PROTECTED_SERVICES;
    assert.deepEqual(disabled.filter((s) => keep.includes(s)), [], shell);
  }
});
