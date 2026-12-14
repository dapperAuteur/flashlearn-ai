// Help article bodies are stored as Markdown (seeded from app/api/admin/help/seed,
// editable through the admin help API). /help/[slug] used to inject the raw string
// with dangerouslySetInnerHTML, so readers saw literal "# Heading" and "**bold**",
// and anything an admin typed as HTML would have run in the reader's browser
// (plans/bugs/2026-09-21-help-articles-render-raw-markdown.md).
//
// This renders the Markdown on the server with the same remark pipeline the blog and
// press pages use, and sanitizes the result: remark-html runs hast-util-sanitize with
// GitHub's schema, which drops scripts, event handlers and javascript: links. Raw HTML
// typed into a body is shown as text rather than parsed, so a <script> tag reads as
// what it is instead of disappearing without a trace.
import { remark } from 'remark';
import remarkGfm from 'remark-gfm';
import remarkHtml from 'remark-html';

interface MdNode {
  type: string;
  depth?: number;
  value?: string;
  children?: MdNode[];
}

function textOf(node: MdNode): string {
  if (typeof node.value === 'string') return node.value;
  return (node.children ?? []).map(textOf).join('');
}

const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The page prints the article title as its only h1. Bodies open with the same title as
 * a level-1 heading, so that one is dropped; any other level-1 heading is demoted, which
 * leaves the body with an h2 outline under the page's h1.
 */
function outlineUnderTitle(title: string | undefined) {
  return () => (tree: MdNode) => {
    const children = tree.children ?? [];
    const first = children[0];
    if (
      first?.type === 'heading' &&
      first.depth === 1 &&
      title !== undefined &&
      normalize(textOf(first)) === normalize(title)
    ) {
      children.shift();
    }
    for (const node of children) {
      if (node.type === 'heading' && node.depth === 1) node.depth = 2;
    }
  };
}

/** Raw HTML in a Markdown body becomes visible text, never markup. */
function rawHtmlAsText(_state: unknown, node: { value: string }) {
  return { type: 'text' as const, value: node.value };
}

/**
 * Markdown to sanitized HTML for a help article body.
 *
 * @param markdown the stored article body
 * @param title the article title; a leading level-1 heading equal to it is dropped,
 *   because the page already shows the title as its h1
 */
export async function renderHelpMarkdown(markdown: string, title?: string): Promise<string> {
  const file = await remark()
    .use(remarkGfm)
    .use(outlineUnderTitle(title))
    .use(remarkHtml, { sanitize: true, handlers: { html: rawHtmlAsText } })
    .process(markdown);
  return String(file);
}
