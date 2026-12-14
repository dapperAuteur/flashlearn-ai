/**
 * @jest-environment node
 *
 * Help article bodies are Markdown. /help/[slug] used to put the raw string into
 * dangerouslySetInnerHTML, so readers saw "# Heading" and "**bold**" and the HTML
 * was never sanitized (plans/bugs/2026-09-21-help-articles-render-raw-markdown.md).
 * These tests pin both halves: the page shows real headings, and nothing typed into
 * a body can run as markup.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { renderToStaticMarkup } from 'react-dom/server';

let mockArticle: Record<string, unknown> | null = null;

jest.mock('../../../lib/db/dbConnect', () => ({ __esModule: true, default: jest.fn(async () => undefined) }));
jest.mock('../../../models/HelpArticle', () => ({
  HelpArticle: {
    findOne: jest.fn(() => ({ lean: async () => mockArticle })),
    find: jest.fn(() => ({
      sort: () => ({ limit: () => ({ select: () => ({ lean: async () => [] }) }) }),
    })),
  },
}));
jest.mock('../../../components/layout/PublicHeader', () => ({ __esModule: true, default: () => null }));
jest.mock('../../../components/help/HelpArticleFeedback', () => ({ __esModule: true, default: () => null }));
jest.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('notFound');
  },
}));

import { renderHelpMarkdown } from '@/lib/help/renderMarkdown';
import HelpArticlePage from '@/app/(public)/help/[slug]/page';

const BODY = `# What Is FlashLearnAI?

FlashLearnAI is an **AI-powered** flashcard platform.

## Key Features

- **Spaced Repetition**: reviews at the right time

## Getting Started

1. Sign up at [the sign-up page](/auth/signup)`;

describe('renderHelpMarkdown', () => {
  it('turns Markdown into headings, bold text, lists and links', async () => {
    const html = await renderHelpMarkdown(BODY, 'What Is FlashLearnAI?');
    expect(html).toContain('<h2>Key Features</h2>');
    expect(html).toContain('<strong>AI-powered</strong>');
    expect(html).toContain('<li><strong>Spaced Repetition</strong>');
    expect(html).toContain('<a href="/auth/signup">the sign-up page</a>');
    expect(html).not.toMatch(/(^|>)\s*#/m);
    expect(html).not.toContain('**');
  });

  it('drops the leading heading that repeats the title, so the page keeps one h1', async () => {
    const html = await renderHelpMarkdown(BODY, 'What Is FlashLearnAI?');
    expect(html).not.toContain('<h1');
    expect(html).not.toContain('What Is FlashLearnAI?');
  });

  it('demotes a level-1 heading that is not the title instead of dropping it', async () => {
    const html = await renderHelpMarkdown('# Something Else\n\nText', 'Title');
    expect(html).toContain('<h2>Something Else</h2>');
    expect(html).not.toContain('<h1');
  });

  it('shows a script tag typed into a body as text, never as a script', async () => {
    const html = await renderHelpMarkdown('Before\n\n<script>alert(1)</script>\n\nAfter');
    expect(html).not.toMatch(/<script/i);
    expect(html).toMatch(/&#x3C;script>alert\(1\)&#x3C;\/script>/);
  });

  it('never emits event handlers, javascript: links or inline HTML elements', async () => {
    const html = await renderHelpMarkdown(
      [
        '<img src=x onerror="alert(1)">',
        '',
        'An <b onmouseover="alert(1)">inline</b> tag.',
        '',
        '[click](javascript:alert(1))',
      ].join('\n'),
    );
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toMatch(/<b[\s>]/i);
    expect(html).not.toMatch(/href="javascript:/i);
  });
});

describe('/help/[slug] page', () => {
  it('renders the stored Markdown as HTML with an h2 outline', async () => {
    mockArticle = {
      _id: 'a1',
      slug: 'what-is-flashlearnai',
      title: 'What Is FlashLearnAI?',
      category: 'getting-started',
      excerpt: 'An overview.',
      content: BODY,
      tags: [],
    };
    const element = await HelpArticlePage({ params: Promise.resolve({ slug: 'what-is-flashlearnai' }) } as any);
    const html = renderToStaticMarkup(element);

    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).toContain('<h2>Key Features</h2>');
    expect(html).toContain('<strong>AI-powered</strong>');
    expect(html).not.toContain('# What Is');
    expect(html).not.toContain('## Key Features');
    expect(html).not.toContain('**AI-powered**');
  });

  it('does not let a script in a stored body reach the page as markup', async () => {
    mockArticle = {
      _id: 'a2',
      slug: 'x',
      title: 'X',
      category: 'account',
      excerpt: '',
      content: 'Hello <script>alert(document.cookie)</script>',
      tags: [],
    };
    const element = await HelpArticlePage({ params: Promise.resolve({ slug: 'x' }) } as any);
    expect(renderToStaticMarkup(element)).not.toMatch(/<script>alert/i);
  });
});
