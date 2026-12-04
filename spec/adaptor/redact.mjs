// Shared credential redactor for the adaptor's view and the sample pipeline runner's record.
// It has no imports, so the runner can use it without loading the adaptor.

// Start only at the beginning of a blank run, so a long run of spaces is scanned once, not from every position.
const KEY_END = /(?<![ \t])[ \t]*-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_BODY_LINE = /^[ \t]*[A-Za-z0-9+/=]+[ \t]*\r?$/;

// An END marker whose BEGIN line was cut off (for example by an earlier tail window) still follows key material:
// drop the marker and the base64-looking lines directly before it. One pass, so long output stays linear.
function redactOrphanKeyEnds(text) {
  if (!KEY_END.test(text)) return text;
  const out = [];
  for (const line of text.split("\n")) {
    if (!KEY_END.test(line)) { out.push(line); continue; }
    while (out.length && KEY_BODY_LINE.test(out[out.length - 1])) out.pop();
    out.push(line.replace(KEY_END, "[REDACTED PRIVATE KEY]"));
  }
  return out.join("\n");
}

// Try a credential name only at the first word character of its [\w-] run.
const CREDENTIAL_PREFIX = /\b(?<=(?:^|[^\w-])-*)(?:(?<header>(?:[\w-]*-)?Authorization\s*:\s*)|(?=[\w-]*?(?:token|secret|password|passwd|api[_-]?key|authorization|credential|private[_-]?key|access[_-]?key))[\w-]*(?<keyQuote>["'])?\s*[:=]\s*)/gi;

function nextUnescapedQuote(text, quote, from) {
  for (let at = text.indexOf(quote, from); at !== -1; at = text.indexOf(quote, at + 1)) {
    let slash = at - 1;
    while (text[slash] === "\\") slash--;
    if ((at - 1 - slash) % 2 === 0) return at;
  }
  return text.length;
}

function redactCredentials(text, headersOnly) {
  const matches = text.matchAll(CREDENTIAL_PREFIX);
  let next = matches.next().value;
  let copied = 0;
  const out = [];
  const closingQuotes = { '"': -1, "'": -1 };
  const keyStart = match => {
    const { keyQuote } = match.groups;
    return keyQuote && text[match.index - 1] === keyQuote ? match.index - 1 : match.index;
  };

  while (next) {
    const match = next;
    next = matches.next().value;
    if (match.index < copied || Boolean(match.groups.header) !== headersOnly) continue;

    const start = match.index + match[0].length;
    const quote = text[start];
    let end = start;
    let separator = "";
    if (quote === '"' || quote === "'") {
      let escapedBreak = "";
      for (end++; end < text.length; end++) {
        if (escapedBreak && next && keyStart(next) <= end) {
          // Cache a forward-only search for each quote style. Assignment-shaped text inside a closed value stays masked.
          if (closingQuotes[quote] < end) closingQuotes[quote] = nextUnescapedQuote(text, quote, end);
          const close = closingQuotes[quote];
          const key = keyStart(next);
          const value = next.index + next[0].length;
          if (close === text.length || close <= value) {
            // A quote in the later key or at its value can look like the earlier value's closing quote.
            end = key;
            separator = escapedBreak;
            break;
          }
        }
        if (text[end] === quote) { end++; break; }
        if (headersOnly && (text[end] === "\r" || text[end] === "\n")) break;
        // Walk the prefix iterator alongside the value so looking for a later assignment never rescans a line.
        while (next && next.index <= end) next = matches.next().value;
        if (text[end] === "\\" && end + 1 < text.length) {
          end++;
          if (text[end] === "\r" || text[end] === "\n") {
            const breakStart = end;
            if (text[end] === "\r" && text[end + 1] === "\n") end++;
            escapedBreak = text.slice(breakStart, end + 1);
          }
        }
      }
    } else if (!headersOnly) {
      while (end < text.length && /[^\s]/.test(text[end])) end++;
    }
    if (headersOnly && !separator) {
      // A header's value includes the rest of its final physical line, even after a closing quote.
      while (end < text.length && text[end] !== "\r" && text[end] !== "\n") end++;
    }
    if (end === start) continue;
    out.push(text.slice(copied, start), "[REDACTED]", separator);
    copied = end;
  }
  return out.length ? out.join("") + text.slice(copied) : text;
}

// Remove common credential forms from text. Callers redact whole output before selecting lines or truncating text,
// so a multiline private key cannot escape a tail window. The URL scheme is bounded so a long word is scanned in
// linear time; the runner redacts up to 1 MiB per stream.
export function redactText(text) {
  const blocks = String(text)
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g, "[REDACTED PRIVATE KEY]");
  const schemes = redactOrphanKeyEnds(blocks)
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9+/_=.-]+/gi, "$1 [REDACTED]");
  const urls = redactCredentials(schemes, true)
    .replace(/([a-z][a-z\d+.-]{0,31}:\/\/)([^\s]*)/gi, (url, prefix, rest) => {
      const boundary = rest.search(/[/?#]/u);
      const authority = boundary < 0 ? rest : rest.slice(0, boundary);
      const at = authority.lastIndexOf("@");
      if (at < 0) return url;
      if (authority.indexOf("@") !== at) return prefix + "[REDACTED]";
      const pathEnd = rest.slice(boundary).search(/[?#]/u);
      const urlPath = boundary >= 0 && rest[boundary] === "/"
        ? rest.slice(boundary, pathEnd < 0 ? undefined : boundary + pathEnd)
        : "";
      // An @ in the path makes raw userinfo delimiters ambiguous; hide the URL token but retain query text.
      if (urlPath.includes("@")) return prefix + "[REDACTED]";
      return prefix + "[REDACTED]@" + rest.slice(at + 1);
    });
  return redactCredentials(urls, false)
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g, "[REDACTED]");
}

// Redact a list of output lines as one text, then split it again. Empty output stays empty.
export function redactTail(tail) {
  if (!tail.length) return [];
  return redactText(tail.map(String).join("\n")).split("\n");
}
