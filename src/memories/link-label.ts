import { safeLink } from './transfer';
export function sourceLinkLabel(link: {label?: string; original?: string | null; url: string | null}): string {
  const label = link.label?.trim() || link.original?.trim();
  if (label && !/^https?:\/\//i.test(label)) return label;
  const url = link.url && safeLink(link.url);
  if (!url) return '原始链接无法打开';
  const parsed = new URL(url);
  return `${parsed.hostname.replace(/^www\./, '')}${parsed.pathname === '/' ? '' : parsed.pathname}`;
}
