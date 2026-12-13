import { useState } from "react";
import { IconMachete } from "./skeleton/SkeletonIcons";

export interface PangaLogoProps {
  size?: number;
  className?: string;
}

export default function PangaLogo({ size = 28, className }: PangaLogoProps) {
  const [failed, setFailed] = useState(false);

  return (
    <span
      className={className ? `pg-logo-badge ${className}` : "pg-logo-badge"}
      aria-hidden="true"
    >
      {failed ? (
        <IconMachete width={Math.round(size * 0.74)} height={Math.round(size * 0.74)} />
      ) : (
        <img
          src="/assets/panga-logo.svg"
          alt=""
          className="pg-logo-img"
          width={size}
          height={size}
          decoding="async"
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}
