const PREFIX_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// Reserved labels that must not be registered by users.
const RESERVED = new Set([
  "www", "mail", "ns", "ns1", "ns2", "ns3", "api", "admin", "dashboard",
  "ftp", "smtp", "pop", "imap", "webmail", "dns", "static", "cdn", "app",
  "portal", "auth", "login", "status", "blog", "dev", "test", "m", "mobile",
]);

export function isValidPrefix(prefix: string): boolean {
  const p = prefix.toLowerCase();
  return PREFIX_RE.test(p) && !RESERVED.has(p);
}

export function normalizePrefix(prefix: string): string {
  return prefix.trim().toLowerCase();
}

export const RECORD_TYPES = ["A", "AAAA", "CNAME", "TXT", "MX", "SRV", "CAA"];

export function isValidRecordType(type: string): boolean {
  return RECORD_TYPES.includes(type.toUpperCase());
}

export function isValidIpv4(ip: string): boolean {
  return /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/.test(ip);
}

export function isValidIpv6(ip: string): boolean {
  return ip.includes(":") && ip.length <= 45;
}

export function isValidHostname(host: string): boolean {
  return /^(?=.{1,253}$)([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$/.test(host);
}

export function isValidNsHost(host: string): boolean {
  return isValidHostname(host);
}

/** Validate record content according to record type. Returns error message or null. */
export function validateRecordContent(type: string, content: string): string | null {
  const t = type.toUpperCase();
  switch (t) {
    case "A":
      return isValidIpv4(content) ? null : "Invalid IPv4 address";
    case "AAAA":
      return isValidIpv6(content) ? null : "Invalid IPv6 address";
    case "CNAME":
      return isValidHostname(content) ? null : "Invalid target hostname";
    case "MX": {
      // MX content: priority hostname (e.g. "10 mail.example.com")
      const parts = content.trim().split(/\s+/);
      if (parts.length !== 2 || !/^\d+$/.test(parts[0]) || !isValidHostname(parts[1])) {
        return "MX record must be '<priority> <hostname>'";
      }
      return null;
    }
    case "TXT":
      return content.length > 0 && content.length <= 2048 ? null : "TXT content length invalid";
    default:
      return content.length > 0 ? null : "Content required";
  }
}
