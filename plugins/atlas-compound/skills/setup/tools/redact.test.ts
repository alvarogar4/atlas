// Checks for the credential rules (redact-rules.txt) and redact.ts: `bun test skills/setup` from the
// plugin's folder. Every value is invented; token shapes are built at run time.
import { describe, expect, test } from "bun:test";
import { COMMAND_PLAIN, COMMAND_SECRETS, REDACTION } from "./redact-corpus";
import { keep, MARK, redact, rules, SCAN } from "./redact";
import { streamRedactor } from "./redact-stream";

const noNet = (text: string) => redact(text, false);
const run = (n: number, set = "aB3dE5fG7hJ9kL1mN2pQ4rS6tU8vW0xYz") => Array.from({ length: n }, (_, i) => set[(i * 7 + 3) % set.length]).join("");
const SECRET = `Zq${run(12)}`;

// Credentials as tools and services write them: (form, text, what must be gone). Each goes with the
// net off as well.
const FORMS: [string, string, string][] = [
  ["Slack app token", `xapp-1-A${run(10).toUpperCase()}-1234567890123-${run(64, "0123456789abcdef")}`, run(64, "0123456789abcdef")],
  ["PyPI token", `pypi-AgEIcHlwaS5vcmc${run(60)}`, run(60)],
  ["Stripe webhook secret", `whsec_${run(32)}`, run(32)],
  ["Docker token", `dckr_pat_${run(27)}`, run(27)],
  ["Google access token", `ya29.a0Af${run(60)}`, run(60)],
  ["Google client secret", `GOCSPX-${run(28)}`, run(28)],
  ["Google refresh token", `1//0g${run(40)}`, run(40)],
  ["npm token", `npm_${run(36)}`, run(36)],
  ["Notion token", `ntn_${run(46)}`, run(46)],
  ["Notion integration secret", `secret_${run(43)}`, run(43)],
  ["SendGrid key", `SG.${run(22)}.${run(43)}`, run(43)],
  ["AWS secret key in an INI file", `aws_secret_access_key = ${SECRET}/K7MDENG`, SECRET],
  ["AWS secret key in the environment", `AWS_SECRET_ACCESS_KEY=${SECRET}`, SECRET],
  ["AWS --secret-string", `aws secretsmanager create-secret --name prod --secret-string '${SECRET}'`, SECRET],
  ["AWS --secret-string JSON", `aws secretsmanager put-secret-value --secret-id x --secret-string '{"password":"${SECRET}"}'`, SECRET],
  ["az login -p", `az login --service-principal -u app-id -p ${SECRET} --tenant t`, SECRET],
  ["curl -b", `curl -b 'sid=${SECRET}' https://api.example.com`, SECRET],
  ["curl --cookie", `curl --cookie "JSESSIONID=${SECRET}" https://x.example.com`, SECRET],
  ["short X-Api-Key", `curl -H "X-Api-Key: Zq12345" https://x.example.com`, "Zq12345"],
  ["printf piped to a login", `printf '%s\\n' '${SECRET}' | docker login -u me --password-stdin`, SECRET],
  ["numeric JSON password", `{"user": "app", "password": 98765432}`, "98765432"],
  ["Docker registry auth", `{"auths": {"https://index.docker.io/v1/": {"auth": "${SECRET}=="}}}`, SECRET],
  ["password in prose", `The password for the staging database is ${SECRET}.`, SECRET],
  ["SQL role over three lines", `CREATE ROLE app\n  WITH LOGIN\n  PASSWORD '${SECRET}';`, SECRET],
  ["Kubernetes env entry", `env:\n  - name: DB_PASSWORD\n    value: ${SECRET}\n`, SECRET],
  ["Kubernetes env entry, quoted", `env:\n  - name: "API_TOKEN"\n    value: "${SECRET}"\n`, SECRET],
  ["HAR authorization header", `{"name": "Authorization", "value": "Basic ${SECRET}"}`, SECRET],
  ["HAR cookie", `"cookies": [{"name": "sid", "value": "${SECRET}", "path": "/"}]`, SECRET],
  ["HAR cookie header", `{"name": "Cookie", "value": "sid=${SECRET}"}`, SECRET],
  ["a password in a URL used as a key", `{"https://me:${SECRET}@registry.example.com": {"ok": true}}`, SECRET],
];

describe("redaction", () => {
  test("every rule has a positive and a negative case, alone and with all rules", () => {
    expect(Object.keys(REDACTION).sort()).toEqual(rules().map((r) => r.name).sort());
    for (const rule of rules()) {
      const [[text, secret], plain] = REDACTION[rule.name];
      const alone = rule.apply(text);
      expect([rule.name, alone.includes(secret), alone.includes(MARK)]).toEqual([rule.name, false, true]);
      expect(rule.apply(plain)).toBe(plain);
      expect([rule.name, redact(text).includes(secret)]).toEqual([rule.name, false]);
      expect(redact(plain)).toBe(plain);
    }
  });

  test("every planted credential goes, every plain command stays byte for byte", () => {
    for (const [text, secret] of COMMAND_SECRETS) expect([text, redact(text).includes(secret)]).toEqual([text, false]);
    for (const text of COMMAND_PLAIN) expect(redact(text)).toBe(text);
  });

  test("a Claude Code project folder is path segments, a token elsewhere stays a token", () => {
    const slug = "~/.claude/projects/-private-var-folders-q1-a2b3c4d5e6f7g8h9i0j1k2l3m4-T-tmpXy9-repo/memory/MEMORY.md";
    expect(keep(slug, 300)).toBe(slug);
    const token = "AbCdEf0123456789-GhIjKlMnOpQrStUvWxYz98765";
    for (const text of [`~/.claude/projects/${token}/memory/MEMORY.md`, `~/.claude/notes/-${token}/x.md`, `cat /tmp/-${token}`]) {
      expect(redact(text).includes(token.slice(-20))).toBe(false);
    }
  });

  test("what a redaction keeps: names, the rest of a line, query names", () => {
    expect(redact("curl -H 'X-Api-Key: plainword' https://example.com")).toBe("curl -H 'X-Api-Key: [redacted]' https://example.com");
    expect(redact("tool --password=ab,cd --verbose")).toBe("tool --password=[redacted] --verbose");
    expect(redact("curl 'https://example.com/a?ticket=x1&page=2'")).toBe("curl 'https://example.com/a?ticket=[redacted]&page=[redacted]'");
  });

  test("without the net a hash, a checksum and a query string stay, a credential still goes", () => {
    const plain = `git show 0123456789abcdef0123456789abcdef01234567 && curl 'https://example.com/a?page=2' sha256:${"ab".repeat(32)}`;
    expect(noNet(plain)).toBe(plain);
    expect(redact(plain)).not.toBe(plain);
    for (const [text, secret] of COMMAND_SECRETS.slice(0, 30)) expect([text, noNet(text).includes(secret)]).toEqual([text, false]);
  });

  test("redacting twice changes nothing, no rule eats another rule's mark", () => {
    const once = redact("curl -H 'Authorization: Bearer abc.def-123' -u bob:pw https://bob:pw@example.com TOKEN=abc 'https://e.com/?a=b'");
    expect(redact(once)).toBe(once);
    expect(once.split("[redacted]]").length + once.split("[[redacted]").length).toBe(2);
  });

  test("keep(): redact, then cut within the cap, the mark included", () => {
    expect(keep(`TOKEN=${"a".repeat(600)}`, 20)).toBe("TOKEN=[redacted]");
    expect(keep("word ".repeat(200), 23)).toBe("word word word word wo…");
    expect(Array.from(keep("x ".repeat(2500), 300) ?? "").length).toBe(300);
    const text = "x ".repeat(2040) + "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    expect([text.length > SCAN, keep(text, 5000)?.includes("ghp_")]).toEqual([true, false]);
    expect([keep(null, 5), keep(7, 5), keep(["a"], 5)]).toEqual([undefined, undefined, undefined]);
  });

  test("the rules stay fast on hostile input", () => {
    const nasty = ["a.".repeat(2048), "a-".repeat(2048), `--${"a".repeat(4000)}`, "x".repeat(4096), "=".repeat(4096), "a=b ".repeat(1000),
      "://".repeat(1300), "-----BEGIN PRIVATE KEY-----".repeat(150), '"'.repeat(4096), "key".repeat(1300), "curl ".repeat(820),
      "curl -E".repeat(586), "/bot1".repeat(820), `{${"a".repeat(4095)}`, "{token:".repeat(585), ",pw".repeat(1365), "123456:".repeat(585)];
    const started = performance.now();
    for (const text of nasty) keep(text, 500);
    expect(performance.now() - started).toBeLessThan(2000);
  });

});

describe("credential forms", () => {
  test.each(FORMS)("%s is redacted, with the net and without it", (_, text, secret) => {
    expect(redact(text).includes(secret)).toBe(false);
    expect(noNet(text).includes(secret)).toBe(false);
  });

  test("plain name and value pairs stay", () => {
    for (const text of ['{"name": "Accept", "value": "text/html"}', "- name: LOG_LEVEL\n  value: debug", "the password field is required"]) {
      expect(redact(text)).toBe(text);
    }
  });
});

describe("long text", () => {
  const filler = (n: number) => "the quick brown fox jumps over the lazy dog\n".repeat(Math.ceil(n / 44)).slice(0, n);

  test("a credential anywhere in a long text goes, near every window edge too", () => {
    for (let at = SCAN - 40; at <= SCAN + 40; at += 8) {
      const text = `${filler(at)} password=${SECRET} ${filler(3000)}`;
      expect([at, redact(text).includes(SECRET), noNet(text).includes(SECRET)]).toEqual([at, false, false]);
    }
    const big = `${filler(5_000_000)}\ngh${"p_"}${run(36)}\n`;
    expect(redact(big).includes(run(36))).toBe(false);
  });

  test("a quoted value of 64 KB after a secret name goes", () => {
    const text = `password="${SECRET} ${"a b ".repeat(16_384)}"`;
    expect(redact(text).includes(SECRET)).toBe(false);
  });

  test("a private key longer than a window goes whole, and the text after it stays", () => {
    const body = Array.from({ length: 200 }, (_, i) => `${run(60)}${String(i).padStart(4, "0")}`).join("\n");
    const text = `${filler(3000)}\n-----BEGIN RSA PRIVATE KEY-----\n${body}\n-----END RSA PRIVATE KEY-----\nafter the key\n`;
    for (const out of [redact(text), noNet(text)]) {
      expect(out.includes("0123")).toBe(false);
      expect(out.includes("0199")).toBe(false);
      expect(out.endsWith("after the key\n")).toBe(true);
    }
    const open = `${filler(3000)}\n-----BEGIN PRIVATE KEY-----\n${body}`;
    expect(noNet(open).includes("0150")).toBe(false);
  });

  test("a flag's program seen in one window counts in the next", () => {
    const text = `curl -s https://example.com \\\n${filler(SCAN)} -b 'sid=${SECRET}'`;
    expect(redact(text).includes(SECRET)).toBe(false);
  });

  test("a long text without a credential comes back byte for byte", () => {
    const text = `${filler(20_000)}${"\u00e9\u{1F600} ".repeat(3000)}${"x".repeat(9000)}`;
    expect(noNet(text)).toBe(text);
  });

  // Offsets around the places a window of a long text can end.
  const EDGES = [SCAN, 2 * SCAN, 3 * SCAN].flatMap((edge) => [-41, -23, -7, -2, -1, 0, 1, 3, 19].map((d) => edge + d));
  const token = `gh${"p_"}${run(36)}`;

  test("a GitHub token on a long line without spaces goes, wherever it falls", () => {
    for (const at of EDGES) {
      const text = `${".".repeat(at)}${token}.${".".repeat(3000)}`;
      expect([at, redact(text).includes(run(36).slice(-12)), noNet(text).includes(run(36).slice(-12))]).toEqual([at, false, false]);
    }
  });

  test("the whole of a long quoted value after a secret name goes, and the next line stays", () => {
    for (const at of EDGES) {
      for (const size of [2000, 9000, 65_536]) {
        const text = `${".".repeat(at)} password="${SECRET} ${"a b ".repeat(size / 4)}endof${SECRET}"\nthe next line`;
        for (const out of [redact(text), noNet(text)]) {
          expect([at, size, out.includes(SECRET), out.endsWith("\nthe next line")]).toEqual([at, size, false, true]);
        }
      }
    }
  });

  test("a private key block goes, wherever a window edge cuts its first line", () => {
    for (const at of EDGES) {
      const text = `${".".repeat(at - 20)}-----BEGIN RSA PRIVATE KEY-----\n${SECRET}\n-----END RSA PRIVATE KEY-----\nafter the key`;
      for (const out of [redact(text), noNet(text)]) {
        expect([at, out.includes(SECRET), out.endsWith("\nafter the key")]).toEqual([at, false, true]);
      }
    }
  });

  test("a quoted SQL password goes whole when a window ends inside it", () => {
    const words = (n: number) => "word ".repeat(Math.ceil(n / 5)).slice(0, n);
    for (const inside of [100, 1000, 3000, 4000]) {
      const sql = `ALTER USER bob PASSWORD 'xx${words(inside)}identified by "abc"`;
      for (const edge of [2 * SCAN, 3 * SCAN]) {
        const text = `${words(edge - sql.length)}${sql} ${SECRET} more'\n${words(5000)}`;
        expect([inside, edge, redact(text).includes(SECRET), noNet(text).includes(SECRET)]).toEqual([inside, edge, false, false]);
      }
    }
  });

  test("a credential planted anywhere in a long text goes, as it goes from the credential alone", () => {
    const fillers = [filler, (n: number) => "word ".repeat(n / 5), (n: number) => ".".repeat(n), (n: number) => "note\n".repeat(n / 5)];
    const planted = [...FORMS.map(([, text, secret]) => [text, secret]), ...COMMAND_SECRETS.filter(([, secret]) => secret.length > 4)];
    let seed = 7;
    const next = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % n;
    };
    for (let i = 0; i < 400; i++) {
      const [text, secret] = planted[next(planted.length)];
      const fill = fillers[next(fillers.length)];
      // Half of them cross a place where a window can end.
      const at = i % 2 ? SCAN * (1 + next(3)) - next(text.length + 2) : SCAN + next(3 * SCAN);
      const long = `${fill(at)} ${text} ${fill(next(SCAN))}`;
      expect([text, redact(long).includes(secret), noNet(long).includes(secret)]).toEqual([text, false, noNet(text).includes(secret)]);
    }
  });

  test("a long text comes out as one pass of each rule over the whole text would make it", () => {
    const pieces = [...Object.values(REDACTION).flatMap(([[text], plain]) => [text, plain]), ...COMMAND_SECRETS.map(([text]) => text), ...COMMAND_PLAIN];
    const once = (text: string, net: boolean) => rules().filter((rule) => net || !rule.net).reduce((done, rule) => rule.apply(done), text);
    for (let i = 0; i < 12; i++) {
      let text = "";
      for (let j = 0; text.length < 20_000; j++) text += pieces[(i * 31 + j * 17) % pieces.length] + [" ", "\n", "", ".", "\t"][(i + j) % 5];
      expect(redact(text)).toBe(once(text, true));
      expect(noNet(text)).toBe(once(text, false));
    }
  });

  const once = (text: string, net: boolean) => rules().filter((rule) => net || !rule.net).reduce((done, rule) => rule.apply(done), text);
  const pieces = (text: string, net: boolean, size: (at: number) => number) => {
    const stream = streamRedactor(net);
    let out = "";
    for (let at = 0; at < text.length; ) {
      const n = size(at);
      out += stream.push(text.slice(at, at + n));
      at += n;
    }
    return out + stream.end();
  };

  test("a token longer than a window takes only itself: the rest of its line stays", () => {
    const text = `payload=${"Qa12".repeat(3000)} upload OK\nnext`;
    expect(redact(text)).toBe("payload=[redacted] upload OK\nnext");
    expect(pieces(text, true, () => 9)).toBe("payload=[redacted] upload OK\nnext");
  });

  test("a run of one letter longer than a window that ends in another letter comes back as it was, whole or in pieces", () => {
    const text = `${"a".repeat(2 * SCAN)}z`;
    expect([redact(text), pieces(text, true, () => 9)]).toEqual([text, text]);
  });

  test("a word that goes on past the end of a window is not the program a flag is for", () => {
    const text = `docker${" ".repeat(8181)}loginHelper -p release`;
    expect([noNet(text), pieces(text, false, () => 9)]).toEqual([text, text]);
    const login = `docker${" ".repeat(8181)}login -p release`;
    expect([noNet(login).endsWith("-p [redacted]"), pieces(login, false, () => 9).endsWith("-p [redacted]")]).toEqual([true, true]);
  });

  test("a match longer than a window, and a program name that ends where a window ends, come out as one pass makes them, whole or in pieces", () => {
    let seed = 11;
    const next = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % n;
    };
    const long = (n: number) => run(n, "Qa12Zx9Kp3Lm7Wv5");
    // Matches longer than a window, and a run that reads as one up to its last letter, each followed by
    // ordinary text on its line.
    const tokens = [
      (n: number) => `payload=${long(n)}`,
      (n: number) => `gh${"p_"}${long(n)}`,
      (n: number) => `password=${long(n)}`,
      (n: number) => `password="${"a b ".repeat(n / 4)}"`,
      (n: number) => `blob ${run(n, "Ab3+Cd5Ef7")}`,
      (n: number) => `sha ${run(n, "0123456789abcdef")}`,
      (n: number) => `id ${"a".repeat(n)}z`,
    ];
    // A program name a flag needs, from where a window starts to exactly where it ends; the word goes
    // on past the end, or it does not.
    const programs: [string, string, string][] = [
      ["docker", "login", " -p release"],
      ["az", "login", " -p release"],
      ["gh secret", "set", " NAME --body release"],
    ];
    for (let i = 0; i < 48; i++) {
      let text: string;
      if (i % 2) text = `${filler(next(2 * SCAN))} ${tokens[next(tokens.length)](2 * SCAN + 1 + next(4 * SCAN))} upload OK\nthe next line`;
      else {
        const [program, word, rest] = programs[next(programs.length)];
        const start = SCAN * next(3);
        const spaces = " ".repeat(2 * SCAN - program.length - word.length);
        text = `${start ? `${filler(start - 1)} ` : ""}${program}${spaces}${word}${next(2) ? "Helper" : ""}${rest}\nthe next line`;
      }
      for (const net of [true, false]) {
        const want = once(text, net);
        const split = next(2) ? () => 1 + next(64) : () => 1 + next(3 * SCAN);
        expect([i, net, redact(text, net) === want, pieces(text, net, split) === want]).toEqual([i, net, true, true]);
      }
    }
  });
});
