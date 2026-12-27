import React from 'react';

// The product mark: a terminal prompt inside an off-white tile — the only
// bright "logo" surface in the chrome, so the eye lands on the product first.
const BrandGlyph = ({ size = 28, className = 'brand-glyph' }) => (
  <svg className={className} width={size} height={size} viewBox="0 0 28 28" aria-hidden="true">
    <rect x="0.5" y="0.5" width="27" height="27" rx="8.5" fill="#f1f1ee" />
    <path
      d="M8.4 9.6 12.6 14l-4.2 4.4"
      fill="none"
      stroke="#0b0b0c"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path d="M14.8 18.7h5.4" stroke="#0b0b0c" strokeWidth="2.2" strokeLinecap="round" />
  </svg>
);

export default BrandGlyph;
