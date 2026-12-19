export interface PangaLogoProps {
  size?: number;
  className?: string;
}

export default function PangaLogo({ size = 28, className }: PangaLogoProps) {
  return (
    <span
      className={className ? `pg-logo-badge ${className}` : "pg-logo-badge"}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <img
        src="/icons/icon-192.png"
        alt=""
        className="pg-logo-img"
        width={size}
        height={size}
        decoding="async"
      />
    </span>
  );
}
