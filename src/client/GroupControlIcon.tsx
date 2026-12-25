import React from 'react'

/**
 * 16x16 leading icon rendered inside DSH `sidebar.panellist`.
 */
export const GroupControlIcon: React.FC = () => (
  <svg
    width={16}
    height={16}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.4}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x={1.5} y={2} width={5.5} height={4.5} rx={1} />
    <rect x={9} y={2} width={5.5} height={4.5} rx={1} />
    <rect x={1.5} y={9.5} width={5.5} height={4.5} rx={1} />
    <rect x={9} y={9.5} width={5.5} height={4.5} rx={1} />
  </svg>
)
