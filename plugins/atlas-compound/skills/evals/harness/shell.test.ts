// Checks for shell.ts: the programs a shell line starts. Run: `bun test skills/evals` from the plugin's folder.
import { expect, test } from "bun:test";
import { shellReads } from "./agents.ts";
import { steps } from "./shell.ts";

const run = (line: string) => steps(line).map((s) => `${s.piped ? "| " : ""}${s.argv.join("·")}`);

test("the programs a line starts, in order", () => {
  for (const [line, want] of [
    ["pier-find status | grep Path; pier-find query 'lex: x' && ls || rg y &", ["pier-find·status", "| grep·Path", "pier-find·query·lex: x", "ls", "rg·y"]],
    ["a |& grep x; b | ( head -3 ); (c)| tail -1", ["a", "| grep·x", "b", "| head·-3", "c", "| tail·-1"]],
    ["cd /v && find . -name '*.md' -exec grep -nF 'QY 4' {} +", ["cd·/v", "find·.·-name·*.md", "grep·-nF·QY 4·{}·+"]],
    ["find . -exec sh -c 'pier-find query felt' \;", ["find·.", "pier-find·query·felt"]],
    ["rg -l felt . | xargs -I {} cat", ["rg·-l·felt·.", "cat·{}"]], // the files xargs hands over
    ["timeout -s KILL 60 bunx pier-find query x; env -u X A=1 nice -n 5 rg y; command -v pier-find; command rg z", ["pier-find·query·x", "rg·y", "rg·z"]],
    ["if true; then rg x; fi; for f in a b; do cat \"$f\"; done; ! rg z", ["true", "rg·x", "for·f·in·a·b", "cat·$f", "rg·z"]], // nothing is expanded
    ["/bin/zsh -lc 'cd /v && rg felt .'", ["cd·/v", "rg·felt·."]],
    ["Q=/opt/pier-find; \"$Q\" status; export R=/bin/r; ${R} x; P=\"$(which p)\"; $P y; $Z z", ["/opt/pier-find·status", "/bin/r·x", "which·p", "$P·y", "$Z·z"]],
    ["R=\"$(pier-find query \"frost (sleeve\")\"; s=$(<a.md); echo \"$s\" $((1 << 2))\nrg x", ["pier-find·query·frost (sleeve", "cat·a.md", "echo·$s·$()", "rg·x"]],
    ["echo '$(pier-find query felt)' \"\\$(rg x)\" '; rg y'", ["echo·$(pier-find query felt)·$(rg x)·; rg y"]], // quoted text runs nothing
    ["rg -F '<path>' x.md '>' 2>&1 >\"out file\" <in.txt; cat<a.md; pier-find>/dev/null status; rg a &>/dev/null", ["rg·-F·<path>·x.md·>·in.txt", "cat·a.md", "pier-find·status", "rg·a"]],
    ["cat > n.md <<'END'\nrg secret .\nEND\nrg felt .; cat <<-E\n\tls\n\tE\nrg -F '<<' .; cat <<<text\nls", ["cat", "rg·felt·.", "cat", "rg·-F·<<·.", "cat", "ls"]],
    ["rg felt . # see <<EOF; rg no\npier-find query x", ["rg·felt·.", "pier-find·query·x"]],
    ["rg felt \\\n  notes; rg 'cut here", ["rg·felt·notes", "rg·cut here"]], // a line cut inside a quote
    ["constructor --help; toString", ["constructor·--help", "toString"]],
  ] as [string, string[]][]) expect([line, run(line)]).toEqual([line, want]);
});

test("no line is slow, too long or too deep", () => {
  const start = performance.now();
  const double = `a=x; ${"a=$a$a; ".repeat(60)}`;
  expect(run(`${double}rg felt .`)).toEqual(["rg·felt·."]);
  expect(run(`echo '${"abc ".repeat(50_000)}'; rg felt .`)[1]).toBe("rg·felt·.");
  expect(run(`cat a.md;${"x".repeat(50_000)}`)[0]).toBe("cat·a.md");
  expect(run(`echo ${"$(".repeat(20_000)}${")".repeat(20_000)}; rg felt .`).at(-1)).toBe("rg·felt·.");
  expect(shellReads(`cat ${"{a,b}".repeat(400)}.md`).length).toBe(64);
  expect(shellReads(`${double}cat $a.md b.md`).length).toBe(2);
  expect(shellReads(`for f in ${"w ".repeat(64)}; do cat ${"$f".repeat(40)}; done`).length).toBe(64);
  expect(performance.now() - start).toBeLessThan(2000);
});
