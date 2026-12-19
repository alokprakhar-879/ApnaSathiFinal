import type { HTMLAttributes, ReactNode } from 'react';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  highlight?: boolean;
  children: ReactNode;
}

export function Card({ highlight = false, className = '', children, ...rest }: CardProps) {
  const classes = ['saathi-card', highlight ? 'saathi-card--highlight' : '', className]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={classes} {...rest}>
      {children}
    </div>
  );
}
