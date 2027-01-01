import React from "react";

interface LegalDocumentRendererProps {
  content: string;
}

function renderInlineFormatting(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em] text-foreground"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{token}</React.Fragment>;
  });
}

export function LegalDocumentRenderer({ content }: LegalDocumentRendererProps) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keyPrefix: string) => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul
        key={`${keyPrefix}-list`}
        className="list-disc space-y-1.5 pl-6 text-sm leading-relaxed text-muted-foreground"
      >
        {listItems.map((item, i) => (
          <li key={i}>{renderInlineFormatting(item)}</li>
        ))}
      </ul>
    );
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(`b-${idx}`);
      return;
    }

    if (line.startsWith("### ")) {
      flushList(`b-${idx}`);
      blocks.push(
        <h3 key={`h3-${idx}`} className="pt-3 text-base font-semibold text-foreground">
          {renderInlineFormatting(line.slice(4))}
        </h3>
      );
      return;
    }

    if (line.startsWith("## ")) {
      flushList(`b-${idx}`);
      blocks.push(
        <h2
          key={`h2-${idx}`}
          className="border-b border-border/60 pt-5 pb-1.5 text-lg font-bold text-foreground"
        >
          {renderInlineFormatting(line.slice(3))}
        </h2>
      );
      return;
    }

    if (line.startsWith("# ")) {
      flushList(`b-${idx}`);
      blocks.push(
        <h1 key={`h1-${idx}`} className="text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {renderInlineFormatting(line.slice(2))}
        </h1>
      );
      return;
    }

    if (line.startsWith("- ") || line.startsWith("* ")) {
      listItems.push(line.slice(2));
      return;
    }

    flushList(`b-${idx}`);
    blocks.push(
      <p key={`p-${idx}`} className="text-sm leading-relaxed text-muted-foreground">
        {renderInlineFormatting(line)}
      </p>
    );
  });

  flushList("end");

  return <article className="space-y-3">{blocks}</article>;
}
