import type { SVGProps } from 'react';

/**
 * Biểu trưng hình học tối giản của CodeAtlas: ba đỉnh liên kết theo đồ thị có hướng.
 */
export function BrandMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      {...props}
    >
      <rect
        x="1.5"
        y="1.5"
        width="29"
        height="29"
        rx="7"
        fill="#11161D"
        stroke="#1F2937"
        strokeWidth="1.5"
      />
      <path
        d="M9 22L16 9L23 22M11.75 17.5H20.25"
        stroke="#22D3EE"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="9" r="2.3" fill="#E6EDF3" />
      <circle cx="9" cy="22" r="2.3" fill="#22D3EE" />
      <circle cx="23" cy="22" r="2.3" fill="#10B981" />
    </svg>
  );
}
