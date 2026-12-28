import type { ReactElement } from 'react';

interface CodeBlockProps {
  code: string;
  language?: string;
}

const KEYWORD_PATTERN =
  /\b(const|let|var|function|return|if|else|for|while|new|true|false|null|undefined|def|class|int|void)\b/g;

function highlightLine(line: string): ReactElement[] {
  if (line.trimStart().startsWith('//') || line.trimStart().startsWith('#')) {
    return [
      <span key="comment" className="text-emerald-400 italic">
        {line}
      </span>,
    ];
  }

  const parts: ReactElement[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  KEYWORD_PATTERN.lastIndex = 0;

  while ((match = KEYWORD_PATTERN.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push(
        <span key={`t-${lastIndex}`}>
          {line.slice(lastIndex, match.index)}
        </span>,
      );
    }
    parts.push(
      <span key={`k-${match.index}`} className="text-violet-300 font-semibold">
        {match[0]}
      </span>,
    );
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < line.length) {
    parts.push(<span key={`t-${lastIndex}`}>{line.slice(lastIndex)}</span>);
  }

  return parts.length > 0 ? parts : [<span key="empty">&nbsp;</span>];
}

export function CodeBlock({ code, language = 'ts' }: CodeBlockProps): ReactElement {
  const lines = code.replace(/\n$/, '').split('\n');

  return (
    <div className="my-2 overflow-hidden rounded-xl border border-slate-700/80 bg-slate-900 text-slate-100">
      <div className="flex items-center justify-between border-b border-slate-700/60 bg-slate-800/80 px-3 py-1.5 text-[11px] font-mono uppercase tracking-wider text-slate-300">
        <span>{language}</span>
      </div>
      <pre className="overflow-x-auto p-3 text-xs leading-relaxed font-mono">
        <code>
          {lines.map((line, index) => (
            <div key={index} className="whitespace-pre">
              {highlightLine(line)}
            </div>
          ))}
        </code>
      </pre>
    </div>
  );
}
