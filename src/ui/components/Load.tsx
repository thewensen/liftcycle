/** Signature number: Barlow Semi Condensed numerals with a small sans unit. `text` is a formatted load like "72.5 kg". */
export function Load({ text, size = 'm', className }: { text: string; size?: 'xl' | 'l' | 'm' | 's'; className?: string }) {
  const i = text.lastIndexOf(' ');
  const n = i > 0 && /^[\d.,\s]+$/.test(text.slice(0, i)) ? text.slice(0, i) : text;
  const unit = n === text ? '' : text.slice(i);
  return <span className={`load ${size}${className ? ` ${className}` : ''}`}>{n}{unit && <span className="u">{unit}</span>}</span>;
}
