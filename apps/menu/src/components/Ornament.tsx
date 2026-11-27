export function Ornament({ className = 'ornament' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 160 14" fill="none" stroke="currentColor" strokeWidth="1" aria-hidden="true">
      <path d="M0 7h62M98 7h62" /><path d="M80 1l5 6-5 6-5-6z" fill="currentColor" /><circle cx="68" cy="7" r="1.6" fill="currentColor" /><circle cx="92" cy="7" r="1.6" fill="currentColor" />
    </svg>
  );
}
