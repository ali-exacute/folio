import { useEffect, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import 'katex/dist/katex.min.css';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import { Check, Copy } from 'lucide-react';
import { copyText } from '../lib/ui/clipboard';

function CodeBlock({ children }: { children?: ReactNode }) {
  const preRef = useRef<HTMLPreElement>(null);
  const [language, setLanguage] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const code = preRef.current?.querySelector('code');
    const match = code?.className.match(/language-([\w+#.-]+)/);
    setLanguage(match ? match[1] : '');
  }, [children]);
  const copy = async () => {
    const ok = await copyText(preRef.current?.innerText || '');
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };
  return (
    <div className="code-block">
      <div className="code-block-head">
        <span>{language || 'code'}</span>
        <button type="button" className="code-copy" onClick={() => void copy()} aria-label="Copy code block">
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre ref={preRef}>{children}</pre>
    </div>
  );
}

const components: Components = {
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
  a: ({ node: _node, children, ...props }) => (
    <a {...props} target="_blank" rel="noopener noreferrer">{children}</a>
  ),
  table: ({ node: _node, children, ...props }) => (
    <div className="table-wrap"><table {...props}>{children}</table></div>
  ),
};

export function MarkdownRenderer({ text, className = '' }: { text: string; className?: string }) {
  return (
    <div className={'markdown ' + className}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, trust: false }], [rehypeHighlight, { detect: false }]]}
        urlTransform={(url) => (/^(https?:|mailto:)/i.test(url) ? url : '')}
        skipHtml
        components={components}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}