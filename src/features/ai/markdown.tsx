"use client";

import Link from "next/link";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Renders the assistant's markdown. Raw HTML in the text is not rendered
 * (react-markdown's default), and unsafe link protocols are dropped.
 */
const components: Components = {
  h1: ({ children }) => <h3 className="mt-4 mb-2 text-[15px] font-semibold text-foreground first:mt-0">{children}</h3>,
  h2: ({ children }) => <h3 className="mt-4 mb-2 text-[15px] font-semibold text-foreground first:mt-0">{children}</h3>,
  h3: ({ children }) => <h4 className="mt-3 mb-1.5 text-sm font-semibold text-foreground first:mt-0">{children}</h4>,
  h4: ({ children }) => <h5 className="mt-3 mb-1 text-[13px] font-semibold text-foreground first:mt-0">{children}</h5>,
  p: ({ children }) => <p className="my-2 leading-relaxed first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5 marker:text-subtle">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5 marker:text-subtle">{children}</ol>,
  strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
  code: ({ children }) => <code className="rounded bg-surface-3 px-1 py-0.5 font-mono text-[12px]">{children}</code>,
  pre: ({ children }) => <pre className="my-2 overflow-x-auto rounded-md bg-surface-3 p-3 text-[12px]">{children}</pre>,
  blockquote: ({ children }) => <blockquote className="my-2 border-l-2 border-gold/50 pl-3 text-muted">{children}</blockquote>,
  hr: () => <hr className="my-4 border-border" />,
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto rounded-md border border-border">
      <table className="w-full border-collapse text-[13px]">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-surface-2 text-left text-[12px] text-muted">{children}</thead>,
  th: ({ children }) => <th className="border-b border-border px-3 py-2 font-medium">{children}</th>,
  td: ({ children }) => <td className="tabular border-b border-border/60 px-3 py-2 align-top">{children}</td>,
  a: ({ href, children }) => {
    if (href?.startsWith("/")) return <Link href={href} className="text-gold underline-offset-4 hover:underline">{children}</Link>;
    return <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-gold underline-offset-4 hover:underline">{children}</a>;
  },
};

export function Markdown({ text }: { text: string }) {
  return (
    <div className="text-[14px] text-foreground/90">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{text}</ReactMarkdown>
    </div>
  );
}
