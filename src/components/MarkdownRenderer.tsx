import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import 'katex/dist/katex.min.css';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import { Check, Copy, Layers } from 'lucide-react';
import { copyText } from '../lib/ui/clipboard';
import { useApp } from '../store/app';
import type { ArtifactBlockContext } from './Markdown';

function CodeBlock({ children, artifactContext }: { children?: ReactNode; artifactContext?: ArtifactBlockContext }) {
  const preRef = useRef<HTMLPreElement>(null);
  const [language, setLanguage] = useState('');
  const [copied, setCopied] = useState(false);
  const createArtifactFromCode = useApp((state) => state.createArtifactFromCode);
  const pushToast = useApp((state) => state.pushToast);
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
  const openAsArtifact = async () => {
    if (!artifactContext) return;
    const content = preRef.current?.querySelector('code')?.innerText || preRef.current?.innerText || '';
    const artifact = await createArtifactFromCode(artifactContext.threadId, artifactContext.nodeId, language || 'text', content);
    if (artifact) pushToast('Artifact created.', 'success');
  };
  return (
    <div className="code-block">
      <div className="code-block-head">
        <span>{language || 'code'}</span>
        <div className="code-block-actions">
          {artifactContext?.status === 'complete' ? (
            <button type="button" className="code-copy code-artifact" onClick={() => void openAsArtifact()} aria-label="Open as artifact">
              <Layers size={13} /> Open as artifact
            </button>
          ) : null}
          <button type="button" className="code-copy" onClick={() => void copy()} aria-label="Copy code block">
            {copied ? <Check size={13} /> : <Copy size={13} />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
      <pre ref={preRef}>{children}</pre>
    </div>
  );
}

export function MarkdownRenderer({ text, className = '', artifactContext }: { text: string; className?: string; artifactContext?: ArtifactBlockContext }) {
  const components = useMemo<Components>(() => ({
    pre: ({ children }) => <CodeBlock artifactContext={artifactContext}>{children}</CodeBlock>,
    a: ({ node: _node, children, ...props }) => (
      <a {...props} target="_blank" rel="noopener noreferrer">{children}</a>
    ),
    table: ({ node: _node, children, ...props }) => (
      <div className="table-wrap"><table {...props}>{children}</table></div>
    ),
  }), [artifactContext]);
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
