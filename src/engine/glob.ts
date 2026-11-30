/** Minimal glob matching for rule paths and --exclude: **, *, ? and literal text. */
const cache = new Map<string, RegExp>();

export function globToRegExp(glob: string): RegExp {
  let re = cache.get(glob);
  if (re) return re;
  let src = "";
  const g = glob.replace(/\\/g, "/");
  for (let i = 0; i < g.length; i++) {
    const c = g[i]!;
    if (c === "*") {
      if (g[i + 1] === "*") {
        const slash = g[i + 2] === "/";
        src += slash ? "(?:.*/)?" : ".*";
        i += slash ? 2 : 1;
      } else {
        src += "[^/]*";
      }
    } else if (c === "?") {
      src += "[^/]";
    } else {
      src += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  // A pattern without a slash matches the base name anywhere.
  const anchored = g.includes("/") ? `^(?:.*/)?${src.replace(/^\(\?:\.\*\/\)\?/, "")}$` : `(?:^|/)${src}$`;
  re = new RegExp(anchored, "i");
  cache.set(glob, re);
  return re;
}

export function normalizePath(p: string): string {
  return p.replace(/\\/g, "/");
}

export function matchesAny(path: string | undefined, globs: readonly string[] | undefined): boolean {
  if (!path || !globs || globs.length === 0) return false;
  const p = normalizePath(path);
  return globs.some((g) => globToRegExp(g).test(p));
}
