/**
 * Bring people back to the page they were on after signing in. The page goes in
 * ?next= on /signin and, for email links opened later, in localStorage.
 */
const KEY = "signin-next";

/** Only same-site paths, so the parameter can't send anyone to another site. */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\") || raw.startsWith("/signin")) return "/";
  return raw;
}

/** The /signin address that returns to the current page. */
export function signinHref(): string {
  if (typeof location === "undefined") return "/signin";
  const here = String(location.pathname ?? "/") + String(location.search ?? "");
  return here === "/" || here.startsWith("/signin") ? "/signin" : "/signin?next=" + encodeURIComponent(here);
}

export function rememberNext(next: string) {
  try {
    localStorage.setItem(KEY, next);
  } catch {}
}

export function takeNext(): string {
  try {
    const v = localStorage.getItem(KEY);
    localStorage.removeItem(KEY);
    return safeNext(v);
  } catch {
    return "/";
  }
}
