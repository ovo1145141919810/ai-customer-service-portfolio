import type { WorkspaceLocale } from "../workspace-locale.js";

// Stable per conversation, including unclaimed rows that must not expose a shared customer identity.
export function contactCode(id:string) {
  let n = 2166136261;
  for (const char of id) n = Math.imul(n ^ char.charCodeAt(0), 16777619);
  return (n >>> 0).toString(36).padStart(6,"0").slice(-6).toUpperCase();
}
export function contactLabel(label:string, id:string, locale:WorkspaceLocale) {
  const value=label.trim();
  if (value && !/^whatsapp\s*contact$/i.test(value)) return value;
  return ({zh:"客户",en:"Customer",ms:"Pelanggan"})[locale] + " #" + contactCode(id);
}

export function ContactBadge({label,id}:{label:string;id:string}) {
  const words=label.split(/\s+/u);
  const code=contactCode(id);
  const first=Array.from(label)[0] ?? "";
  const initials=label.endsWith("#"+code) ? code.slice(-2) :
    first+(/^[a-z]$/i.test(first)&&words.length>1 ? Array.from(words.at(-1)!)[0] ?? "" : "");
  return <span aria-hidden="true" className="contact-badge" data-tone={parseInt(code,36)%6}>
    {initials.toUpperCase()==="AI" ? "A" : initials.toUpperCase()}
  </span>;
}
