import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { parseExport } from "../../src/collection/export.ts";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const HEAD = "Name,Set code,Foil,Quantity,Scryfall ID";

function parsed(text: string) {
  const result = parseExport(text);
  assert.ok(result.ok, result.ok ? "" : result.message);
  return result;
}

describe("parseExport — reading a ManaBox export", () => {
  test("a quoted name keeps its comma and its doubled quotes", () => {
    const { entries } = parsed(`${HEAD}\n"Alpharael, ""Stonechosen""",EOE,normal,1,${A}\n`);
    assert.deepEqual(entries, [
      { scryfall_id: A, finish: "normal", name: 'Alpharael, "Stonechosen"', quantity: 1, set: "EOE" },
    ]);
  });

  test("a byte-order mark and CRLF endings are read", () => {
    const { entries, badRows } = parsed(`\uFEFF${HEAD}\r\nSol Ring,CMD,foil,2,${A}\r\n`);
    assert.equal(entries[0]?.finish, "foil");
    assert.equal(entries[0]?.quantity, 2);
    assert.deepEqual(badRows, []);
  });

  test("columns are found by name, whatever their order, and unknown ones are ignored", () => {
    const { entries } = parsed(`Scryfall ID,Binder,Quantity,Name,Foil\n${A},Trade,3,Sol Ring,normal\n`);
    assert.deepEqual(entries, [{ scryfall_id: A, finish: "normal", name: "Sol Ring", quantity: 3 }]);
  });

  test("foil and non-foil rows stay apart, and repeats of one key add up", () => {
    const { entries } = parsed(
      `${HEAD}\nSol Ring,CMD,normal,1,${A}\nSol Ring,CMD,foil,1,${A}\nSol Ring,CMD,normal,2,${A.toUpperCase()}\n`,
    );
    assert.deepEqual(entries.map((e) => [e.finish, e.quantity]), [["normal", 3], ["foil", 1]]);
  });

  test("bad rows are listed by file line, without their content, and good rows survive", () => {
    const { entries, badRows } = parsed(
      `${HEAD}\n"Two\nLines",X,normal,1,${A}\nSECRET,X,normal,1,not-an-id\nSECRET,X,normal,0,${B}\nSECRET,X,normal,1.5,${B}\n,X,normal,1,${B}\nSECRET\nIsland,X,normal,1,${B}\n`,
    );
    assert.deepEqual(entries.map((e) => e.name), ["Two\nLines", "Island"]);
    assert.deepEqual(badRows.map((r) => r.line), [4, 5, 6, 7, 8]);
    assert.ok(!JSON.stringify(badRows).includes("SECRET"));
  });

  test("blank lines are not rows", () => {
    assert.deepEqual(parsed(`${HEAD}\n\nSol Ring,CMD,normal,1,${A}\n\n`).badRows, []);
  });

  test("missing required columns are named, and the file is not quoted", () => {
    const result = parseExport("password,hunter2\nx,y\n");
    assert.ok(!result.ok);
    assert.match(result.message, /Name.*Foil.*Quantity.*Scryfall ID/);
    assert.ok(!result.message.includes("hunter2"));
  });

  test("a quote that never closes is refused, since it would swallow the rows after it", () => {
    const result = parseExport(`${HEAD}\n"Sol Ring,CMD,normal,1,${A}\nIsland,X,normal,1,${B}\n`);
    assert.ok(!result.ok);
    assert.match(result.message, /line 2/);
  });

  test("a file with no usable row is refused", () => {
    assert.ok(!parseExport(`${HEAD}\n`).ok);
    assert.ok(!parseExport("").ok);
  });
});
