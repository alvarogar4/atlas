// Checks for the credential rules (redact-rules.txt) and redact.ts: `bun test skills/setup` from the
// plugin's folder. Every value is invented; token shapes are built at run time.
import { describe, expect, test } from "bun:test";
import { COMMAND_PLAIN, COMMAND_SECRETS, REDACTION } from "./redact-corpus";
import { MARK, redact, rules, SCAN } from "./redact";
import { streamRedactor } from "./redact-stream";


const noNet = (text: string) => redact(text, false);
const run = (n: number, set = "aB3dE5fG7hJ9kL1mN2pQ4rS6tU8vW0xYz") => Array.from({ length: n }, (_, i) => set[(i * 7 + 3) % set.length]).join("");
const SECRET = `Zq${run(12)}`;

// Credentials as tools and services write them: (form, text, what must be gone). Each goes with the
// net off as well.
const FORMS: [string, string, string][] = [
  ["Slack app token", `xapp-1-A${run(10).toUpperCase()}-1234567890123-${run(64, "0123456789abcdef")}`, run(64, "0123456789abcdef")],
  ["PyPI token", `pypi-AgEIcHlwaS5vcmc${run(60)}`, run(60)], ["Stripe webhook secret", `whsec_${run(32)}`, run(32)],
  ["Docker token", `dckr_pat_${run(27)}`, run(27)], ["Google access token", `ya29.a0Af${run(60)}`, run(60)],
  ["Google client secret", `GOCSPX-${run(28)}`, run(28)], ["Google refresh token", `1//0g${run(40)}`, run(40)],
  ["npm token", `npm_${run(36)}`, run(36)], ["Notion token", `ntn_${run(46)}`, run(46)],
  ["Notion integration secret", `secret_${run(43)}`, run(43)], ["SendGrid key", `SG.${run(22)}.${run(43)}`, run(43)],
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
  ["password in prose, after a qualifier", `The password is now ${SECRET} for everyone.`, SECRET],
  ["password in prose, after two qualifiers", `The password is now set to ${SECRET}.`, SECRET],
  ["podman login -p", `podman login -u bob -p ${SECRET} quay.io`, SECRET],
  ["AWS SecureString parameter", `{"Parameter": {"Name": "/prod/db/pw", "Type": "SecureString", "Value": "${SECRET}", "Version": 3}}`, SECRET],
  ["AWS SecureString parameter, YAML", `Parameter:\n  Name: /prod/db/pw\n  Type: SecureString\n  Value: ${SECRET}\n  Version: 3\n`, SECRET],
  ["authorization header as a pair", `fetch(u, {headers: [["Authorization", "Basic ${SECRET}"]]})`, SECRET],
  ["cookie header as a pair", `req.headers.append("Cookie", "sid=${SECRET}")`, SECRET],
  ["JSON web key", `{"kty": "EC", "crv": "P-256", "x": "f83OJ3D2", "y": "x_FEzRu9", "d": "${run(43)}"}`, run(43)],
  ["JSON web key, members in name order", `{"crv": "P-256", "d": "${run(43)}", "kty": "EC", "x": "f83OJ3D2"}`, run(43)],
  ["JSON web key, RSA", `{"kty":"RSA","n":"0vx7","e":"AQAB","d":"${run(40)}","p":"${run(30, "QWERTYuiop1234")}","qi":"${run(30, "zxcvbnm5678")}"}`,
    run(30, "QWERTYuiop1234")],
  ["OAuth callback", `https://app.example.com/callback?code=${SECRET}&state=af0ifjsldkj`, SECRET],
  ["OAuth callback, state first", `https://app.example.com/callback?state=af0ifjsldkj&code=${SECRET}`, SECRET],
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
    expect(redact(slug)).toBe(slug);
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

  test("the rules stay fast on hostile input", () => {
    const nasty = ["a.".repeat(2048), "a-".repeat(2048), `--${"a".repeat(4000)}`, "x".repeat(4096), "=".repeat(4096), "a=b ".repeat(1000),
      "://".repeat(1300), "-----BEGIN PRIVATE KEY-----".repeat(150), '"'.repeat(4096), "key".repeat(1300), "curl ".repeat(820),
      "curl -E".repeat(586), "/bot1".repeat(820), `{${"a".repeat(4095)}`, "{token:".repeat(585), ",pw".repeat(1365), "123456:".repeat(585)];
    const started = performance.now();
    for (const text of nasty) redact(text.slice(0, SCAN));
    expect(performance.now() - started).toBeLessThan(2000);
  });

  test("every credential form goes with the net and without it; plain name and value pairs stay", () => {
    for (const [name, text, secret] of FORMS) expect([name, redact(text).includes(secret), noNet(text).includes(secret)]).toEqual([name, false, false]);
    for (const text of ['{"name": "Accept", "value": "text/html"}', "- name: LOG_LEVEL\n  value: debug", '{"Type": "String", "Value": "eu-west-1"}',
      '{"kty": "EC", "crv": "P-256", "x": "f83OJ3D2"}', '{"d": "2026-12-07", "q": "search words"}']) expect(redact(text)).toBe(text);
    expect(noNet("https://catalog.example.com/products?code=SKU12345")).toBe("https://catalog.example.com/products?code=SKU12345");
  });
});

describe("long text", () => {
  const words = (n: number, end = "\n") => `the quick brown fox jumps over the lazy dog${end}`.repeat(Math.ceil(n / 44)).slice(0, n);
  // Every planted form, and what redacting it alone takes out: the needle, and the first and last six
  // characters of the span that changed.
  const PLANTED = [...Object.values(REDACTION).map(([[text, secret]]) => [text, secret]), ...COMMAND_SECRETS, ...FORMS.map(([, t, s]) => [t, s])];
  const gone = (text: string, net: boolean): string[] => {
    const out = redact(text, net);
    if (out === text) return [];
    let a = 0;
    while (text[a] === out[a]) a++;
    let b = 0;
    while (b < text.length - a && text.at(-1 - b) === out.at(-1 - b)) b++;
    const span = text.slice(a, text.length - b).replaceAll(MARK, "");
    return [span.slice(0, 6), span.slice(-6)].filter((s) => s.trim().length >= 3 && !out.includes(s));
  };
  const cases = PLANTED.flatMap(([text, secret]) => [true, false].map((net) => {
    const needles = gone(text, net);
    if (!redact(text, net).includes(secret)) needles.push(secret);
    return { text, net, needles };
  })).filter((c) => c.needles.length);
  const survivors = (out: string, needles: string[]) => needles.filter((n) => out.includes(n));
  const streamed = (text: string, net: boolean, seed: number) => {
    const stream = streamRedactor(net);
    let out = "";
    for (let at = 0; at < text.length; ) {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      const n = 1 + ((seed >>> 8) % (seed & 1 ? 50 : 3 * SCAN));
      out += stream.push(text.slice(at, at + n));
      at += n;
    }
    return out + stream.end();
  };

  test("every planted form goes at every place a window starts or ends, wherever it crosses it", () => {
    for (const { text, net, needles } of cases) {
      for (const edge of [SCAN, 2 * SCAN]) {
        for (let i = 1; i < text.length; i += 4) {
          const long = `${words(edge - i - 1)}\n${text}\n${words(2 * SCAN)}`;
          expect([text, net, edge, i, survivors(redact(long, net), needles)]).toEqual([text, net, edge, i, []]);
        }
      }
    }
  }, 60_000);

  test("every planted form goes inside a 50 KB line, after 200 KB of text, and through the stream cut at random places", () => {
    const far = words(200_000);
    for (const { text, net, needles } of cases) {
      const line = `${words(25_000, " ")} ${text} ${words(25_000, " ")}`;
      expect([text, net, survivors(redact(line, net), needles), survivors(redact(`${far}\n${text}\n`, net), needles)]).toEqual([text, net, [], []]);
      const long = `${words(3 * SCAN)}\n${text}\n${words(3 * SCAN)}`;
      for (const seed of [1, 2]) expect([text, net, seed, survivors(streamed(long, net, seed), needles)]).toEqual([text, net, seed, []]);
    }
  }, 60_000);

  test("a short text comes out of the stream as the rules make it at once, and a long plain text comes back as it was", () => {
    for (const [text] of PLANTED) for (const net of [true, false]) expect([text, streamed(text, net, 5)]).toEqual([text, redact(text, net)]);
    for (const text of COMMAND_PLAIN) expect(noNet(`${words(3 * SCAN)}${text}`)).toBe(`${words(3 * SCAN)}${text}`);
  });

  test("a flag is read with the program of its own command, however far into a text", () => {
    const text = `podman login quay.io\n${words(3 * SCAN)}\ndiff -p parser-v2.ts parser-v3.ts\n`;
    expect([noNet(text), streamed(text, false, 3)]).toEqual([text, text]);
  });

  test("a private key longer than a window goes whole, and the text after it stays", () => {
    const body = Array.from({ length: 400 }, (_, i) => `b3BlbnNzaC1rZXktdjEAAAAA${i}`).join("\n");
    const text = `${words(5000)}-----BEGIN OPENSSH PRIVATE KEY-----\n${body}\n-----END OPENSSH PRIVATE KEY-----\nafter the key`;
    for (const out of [noNet(text), streamed(text, false, 9)]) expect([out.includes("b3BlbnNz"), out.endsWith("\nafter the key")]).toEqual([false, true]);
  });

  test("a long JSON line stays one line that parses, its credentials gone", () => {
    const token = `gh${"p_"}${"aB3dE5fG7h".repeat(4)}`;
    const items = Array.from({ length: 3000 }, (_, i) => ({ id: i, text: `step ${i}: ${i % 50 ? "nothing to see" : `password=hunter${i} ${token}`}` }));
    const line = JSON.stringify({ items });
    for (const net of [true, false]) {
      const out = redact(line, net);
      expect([out.includes("\n"), out.includes("hunter"), out.includes(token), (JSON.parse(out) as { items: unknown[] }).items.length]).toEqual([false, false, false, 3000]);
    }
  });
});
