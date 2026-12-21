/** The default bird mark, drawn inline so it follows the theme. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 23.5 8.4 20c-.9-3.6.7-7.6 4.6-8.7 3.4-.9 6.2 1.2 6.5 4.4.4 3.8-2.6 6.8-6.7 7.5-2.6.4-5 .5-7.8.3Z" />
      <path d="M12.5 19.5c1.6-.1 3.2-.9 4.2-2.2" />
      <path d="m19.6 14.6 3.4 1.2-3.3 1.2" />
      <circle cx="16.4" cy="14.3" r=".6" fill="currentColor" />
      <path d="M12.6 23.3 12 27M14.6 23.2l.6 3.8" />
    </svg>
  );
}
