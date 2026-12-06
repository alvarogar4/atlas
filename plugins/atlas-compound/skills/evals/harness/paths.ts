// Paths as Python's pathlib reads them, for the harness modules: plain strings, no object.
import { readlinkSync, realpathSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, posix } from "node:path";

// The parts of a path as pathlib splits it: empty parts and `.` dropped, `..` kept.
export function pureParts(path: string): string[] {
  return path.split("/").filter((part) => part !== "" && part !== ".");
}

// A path as pathlib writes it: `a//b/./c/` is `a/b/c`, an empty path is `.`.
export function pure(path: string): string {
  const parts = pureParts(path);
  if (path.startsWith("/")) return "/" + parts.join("/");
  return parts.join("/") || ".";
}

// `Path(base) / rest`: an absolute `rest` replaces `base`.
export function joinPure(base: string, rest: string): string {
  return rest.startsWith("/") ? pure(rest) : pure(base + "/" + rest);
}

// Python's Path.absolute(): the working folder in front of a relative path, nothing resolved.
export function absolute(path: string): string {
  return isAbsolute(path) ? pure(path) : joinPure(process.cwd(), path);
}

// Python's os.path.realpath(): every link that exists resolved, a missing part kept as written.
export function realpath(path: string, depth = 0): string {
  const full = absolute(path);
  try {
    return realpathSync.native(full);
  } catch {
    // Falls through: the path, or a part of it, does not resolve.
  }
  const parent = dirname(full);
  if (parent === full) return full;
  const joined = posix.join(realpath(parent, depth), basename(full));
  if (depth > 40) return joined;
  try {
    return realpath(posix.resolve(dirname(joined), readlinkSync(joined)), depth + 1);
  } catch {
    return joined;
  }
}

// Python's os.path.normpath() for a POSIX path.
export function normpath(path: string): string {
  const out = posix.normalize(path);
  return out.length > 1 && out.endsWith("/") ? out.slice(0, -1) : out;
}

// Path.is_relative_to() and Path.relative_to(): by parts, nothing resolved.
export function relativeTo(path: string, base: string): string | undefined {
  const parts = pureParts(path);
  const prefix = pureParts(base);
  if (path.startsWith("/") !== base.startsWith("/")) return undefined;
  if (prefix.some((part, i) => parts[i] !== part)) return undefined;
  return parts.slice(prefix.length).join("/") || ".";
}

// Path.stem: the name without its last suffix.
export function stem(path: string): string {
  const name = basename(path);
  const suffix = extname(name);
  return suffix && suffix !== name ? name.slice(0, -suffix.length) : name;
}

// Python's order of strings: by code point (JavaScript's default sort goes by UTF-16 unit).
export function byCodePoint(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}
