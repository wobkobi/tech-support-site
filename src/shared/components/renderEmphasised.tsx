// src/shared/components/renderEmphasised.tsx
// Renders the `**bold**` and blank-line paragraph conventions used in pricing-policy copy, so
// the public pages that surface that copy all show it the same way.

import type React from "react";

/**
 * Splits text on `**...**` and wraps those runs in `<strong>`.
 * @param text - Copy that may contain `**emphasis**` markers.
 * @returns Nodes ready to render, emphasis applied.
 */
export function renderEmphasised(text: string): React.ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) => {
    const m = part.match(/^\*\*([^*]+)\*\*$/);
    return m ? <strong key={i}>{m[1]}</strong> : <span key={i}>{part}</span>;
  });
}

/**
 * Renders multi-paragraph policy copy (paragraphs split by a blank line, as
 * `cancellationCopy` returns) as one `<p>` per paragraph, emphasis applied.
 * @param text - Copy with `\n\n` between paragraphs.
 * @param className - Optional classes for every `<p>`; space them with a parent `space-y-*`.
 * @returns Paragraph elements ready to render.
 */
export function renderParagraphs(text: string, className?: string): React.ReactNode[] {
  return text
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part, i) => (
      <p key={i} className={className}>
        {renderEmphasised(part)}
      </p>
    ));
}
