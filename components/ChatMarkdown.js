'use client';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/**
 * Markdown for assistant replies.
 *
 * Deliberately narrow: headings, lists, tables, code and links — the things an
 * office assistant actually produces. Raw HTML is *not* enabled (no
 * rehype-raw), so model output cannot inject markup into the page.
 *
 * Styling is done with explicit component overrides rather than a prose plugin
 * so the bubbles inherit this app's tokens and stay readable in dark mode.
 */
export default function ChatMarkdown({ children }) {
  return (
    <div className="text-sm leading-relaxed [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: (p) => <h1 className="text-base font-bold mt-4 mb-2" {...p} />,
          h2: (p) => <h2 className="text-[0.9375rem] font-bold mt-4 mb-2" {...p} />,
          h3: (p) => <h3 className="text-sm font-semibold mt-3 mb-1.5" {...p} />,
          p: (p) => <p className="my-2" {...p} />,
          ul: (p) => <ul className="my-2 ps-5 list-disc space-y-1" {...p} />,
          ol: (p) => <ol className="my-2 ps-5 list-decimal space-y-1" {...p} />,
          li: (p) => <li className="leading-relaxed" {...p} />,
          strong: (p) => <strong className="font-semibold" {...p} />,
          a: (p) => (
            <a
              className="text-[var(--color-brand)] underline underline-offset-2"
              target="_blank"
              rel="noreferrer noopener"
              {...p}
            />
          ),
          blockquote: (p) => (
            <blockquote
              className="my-2 ps-3 border-s-2 border-[var(--color-line-strong)] text-[var(--color-ink-soft)]"
              {...p}
            />
          ),
          hr: () => <hr className="my-3 border-[var(--color-line)]" />,
          code: ({ inline, className, children, ...rest }) =>
            inline ? (
              <code
                className="px-1 py-0.5 rounded bg-[var(--color-surface-muted)] border border-[var(--color-line)] font-mono text-[0.8125rem]"
                {...rest}
              >
                {children}
              </code>
            ) : (
              <code className={`${className ?? ''} font-mono text-[0.8125rem]`} {...rest}>
                {children}
              </code>
            ),
          pre: (p) => (
            // Code blocks scroll inside their own box; the bubble must never
            // widen the chat column.
            <pre
              className="my-2 p-3 rounded-lg bg-[var(--color-surface-muted)] border border-[var(--color-line)] overflow-x-auto"
              {...p}
            />
          ),
          table: (p) => (
            <div className="my-2 overflow-x-auto">
              <table className="table w-full" {...p} />
            </div>
          ),
          th: (p) => <th className="text-start" {...p} />,
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
