import type { ComponentProps } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Renders the Output (markdown). SAFETY: no `rehype-raw`, so any raw HTML in model output
 * is not interpreted as markup; react-markdown's default URL transform also strips
 * `javascript:` links. All links open in a new tab with `rel="noopener noreferrer"`.
 */
const components: ComponentProps<typeof ReactMarkdown>["components"] = {
  a({ node, href, children, ...props }) {
    void node; // react-markdown's AST node must not be spread onto the DOM element
    return (
      <a {...props} href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  },
  // Wrap tables so wide ones scroll instead of breaking the layout on phones.
  table({ node, children, ...props }) {
    void node;
    return (
      <div className="table-scroll">
        <table {...props}>{children}</table>
      </div>
    );
  },
};

export function AnalysisMarkdown({ markdown }: { markdown: string }) {
  return (
    <div className="output">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
