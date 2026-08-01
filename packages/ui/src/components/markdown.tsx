import type { JSX } from 'react';
import { useState } from 'react';

import { parseMarkdown, type Block, type Span } from '../state/markdown.js';

/**
 * Renders model output.
 *
 * React elements, never `dangerouslySetInnerHTML`. The text is written by a
 * language model and displayed inside a webview with a strict CSP; going
 * through the tokenizer means nothing it writes can become markup, and the
 * safety property holds by construction rather than by sanitising afterwards.
 */
function Spans({ spans }: { readonly spans: readonly Span[] }): JSX.Element {
  return (
    <>
      {spans.map((span, index) =>
        span.kind === 'code' ? (
          <code key={index} className="md-code">
            {span.text}
          </code>
        ) : span.kind === 'strong' ? (
          <strong key={index}>{span.text}</strong>
        ) : (
          <span key={index}>{span.text}</span>
        ),
      )}
    </>
  );
}

function CodeBlock({ language, text }: { readonly language: string; readonly text: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="md-block">
      <div className="md-block__bar">
        <span className="md-block__lang">{language === '' ? 'code' : language}</span>
        <button
          type="button"
          className="md-block__copy"
          onClick={() => {
            void navigator.clipboard.writeText(text).then(() => {
              setCopied(true);
              // Reverts rather than latching: a button stuck on "Copied" stops
              // telling you anything about the next click.
              setTimeout(() => {
                setCopied(false);
              }, 1200);
            });
          }}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="md-block__code">
        <code>{text}</code>
      </pre>
    </div>
  );
}

function BlockView({ block }: { readonly block: Block }): JSX.Element {
  switch (block.kind) {
    case 'code':
      return <CodeBlock language={block.language} text={block.text} />;

    case 'heading': {
      const Tag = `h${String(block.level)}` as 'h1' | 'h2' | 'h3';
      return (
        <Tag className="md-heading">
          <Spans spans={block.spans} />
        </Tag>
      );
    }

    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag className="md-list">
          {block.items.map((item, index) => (
            <li key={index}>
              <Spans spans={item} />
            </li>
          ))}
        </Tag>
      );
    }

    case 'paragraph':
      return (
        <p className="md-para">
          <Spans spans={block.spans} />
        </p>
      );
  }
}

export function Markdown({ text }: { readonly text: string }): JSX.Element {
  return (
    <div className="md">
      {parseMarkdown(text).map((block, index) => (
        <BlockView key={index} block={block} />
      ))}
    </div>
  );
}
