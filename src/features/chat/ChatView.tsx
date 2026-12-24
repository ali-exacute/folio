import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, Plus } from 'lucide-react';
import { useApp } from '../../store/app';
import type { MessageNode, Thread } from '../../types';
import { getPath, hasStreamingNode } from '../../lib/chat/tree';
import { Message } from './Message';
import { Composer, type EditingMessage } from './Composer';
import { ComparePanel } from './ComparePanel';
import { formatCount } from '../../lib/format';
const LazyProjectHome = lazy(() => import('../projects/ProjectHome').then((module) => ({ default: module.ProjectHome })));

function WelcomeBody({ thread }: { thread: Thread | null }) {
  const connections = useApp((state) => state.connections);
  const openConnectionEditor = useApp((state) => state.openConnectionEditor);
  const storageMode = useApp((state) => state.storageMode);
  if (connections.length === 0) {
    return (
      <div className="welcome">
        <div className="welcome-copy">
          <h1>What are you working on?</h1>
          <p>Bring your own key and endpoint. Folio keeps the thread, the context, and the controls in one quiet workspace.</p>
        </div>
        <section className="onboarding">
          <h2>Connect a model</h2>
          <p>Paste an API URL and key. OpenAI-compatible, Anthropic, and Google Gemini endpoints work. No hosted proxy sits in the middle.</p>
          <button type="button" className="btn btn-primary" onClick={() => openConnectionEditor(null)}><Plus size={16} /> Add a connection</button>
          <div className="onboarding-notes">
            <p>The browser calls your endpoint directly. If it blocks cross-origin requests, use a gateway that allows this page's origin.</p>
            <p>Keys stay in this tab unless you choose to remember them. Threads and images are saved locally in this browser.</p>
            {storageMode === 'memory' ? <p className="warning-line">Local storage is unavailable in this tab, so nothing will be saved after it closes.</p> : null}
          </div>
        </section>
      </div>
    );
  }
  return (
    <div className="welcome">
      <div className="welcome-copy">
        <h1>What are you working on?</h1>
        <p>Paste text or an image, or start typing. Nothing leaves this page until you send.</p>
      </div>
      <Composer thread={thread} />
    </div>
  );
}

export function WelcomeView() {
  return <WelcomeBody thread={null} />;
}

export function ChatView() {
  const thread = useApp((state) => state.activeThreadId ? state.threads.find((item) => item.id === state.activeThreadId) || null : null);
  const activeProjectId = useApp((state) => state.activeProjectId);
  const connections = useApp((state) => state.connections);
  const nodes = useApp((state) => state.nodes);
  const compareView = useApp((state) => state.compareView);
  const setActiveLeaf = useApp((state) => state.setActiveLeaf);
  const pushToast = useApp((state) => state.pushToast);
  const [editing, setEditing] = useState<EditingMessage | null>(null);
  const [showJump, setShowJump] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);

  useEffect(() => {
    setEditing(null);
    setShowJump(false);
    atBottomRef.current = true;
    requestAnimationFrame(() => { if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; });
  }, [thread?.id]);

  const path = useMemo(() => thread ? getPath(nodes, thread.activeLeafId) : [], [thread, nodes]);
  const compare = thread && compareView && compareView.threadId === thread.id ? compareView : null;
  const displayPath = useMemo(() => {
    if (!compare) return path;
    const index = path.findIndex((node) => node.id === compare.parentId);
    return index >= 0 ? path.slice(0, index + 1) : path;
  }, [path, compare]);
  const compareNodes = useMemo(() => compare ? Object.values(nodes).filter((node) => node.threadId === compare.threadId && node.compareGroupId === compare.groupId) : [], [nodes, compare]);
  const signature = useMemo(() => {
    const visible = [...displayPath, ...compareNodes];
    return visible.map((node) => node.id + ':' + node.status + ':' + (node.text?.length || 0) + ':' + (node.reasoning?.length || 0)).join('|');
  }, [displayPath, compareNodes]);
  const streaming = thread ? hasStreamingNode(nodes, thread.id) : false;

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    if (atBottomRef.current) {
      scroller.scrollTop = scroller.scrollHeight;
      setShowJump(false);
    } else {
      setShowJump(true);
    }
  }, [signature]);

  const onScroll = () => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const distance = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    atBottomRef.current = distance < 90;
    if (distance < 90) setShowJump(false);
  };

  const jump = () => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    atBottomRef.current = true;
    setShowJump(false);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: reduced ? 'auto' : 'smooth' });
  };

  const onEdit = (node: MessageNode) => {
    setEditing({ nodeId: node.id, text: node.text, attachmentIds: node.attachments });
    requestAnimationFrame(() => {
      const area = document.querySelector('.composer textarea') as HTMLTextAreaElement | null;
      area?.focus();
    });
  };

  const onBranch = async (node: MessageNode) => {
    if (!thread) return;
    await setActiveLeaf(thread.id, node.id);
    pushToast('Branching from here. Send a new message to continue.', 'info');
    requestAnimationFrame(() => {
      const area = document.querySelector('.composer textarea') as HTMLTextAreaElement | null;
      area?.focus();
    });
  };

  if (!thread) return connections.length > 0 && activeProjectId ? <Suspense fallback={null}><LazyProjectHome /></Suspense> : <WelcomeView />;
  if (displayPath.length === 0 && !compare) {
    return (
      <div className="chat-pane is-empty">
        <WelcomeBody thread={thread} />
      </div>
    );
  }

  const lastAssistant = [...displayPath].reverse().find((node) => node.role === 'assistant');
  const visibleText = displayPath.reduce((sum, node) => sum + (node.text?.length || 0), 0);

  return (
    <div className="chat-pane">
      <div className="chat-scroll" ref={scrollRef} onScroll={onScroll}>
        <div className="chat-column">
          {displayPath.map((node) => (
            <Message key={node.id} node={node} onEdit={node.role === 'user' && !streaming ? onEdit : undefined} onBranch={!streaming ? onBranch : undefined} isLatestAssistant={node.id === lastAssistant?.id} />
          ))}
          {compare ? <ComparePanel threadId={compare.threadId} parentId={compare.parentId} groupId={compare.groupId} /> : null}
          <div className="chat-end" aria-hidden="true" />
        </div>
        <div className="sr-only" aria-live="polite">{streaming ? 'Generating reply' : lastAssistant ? 'Reply complete' : ''}</div>
      </div>
      {showJump ? <button type="button" className="jump-btn" onClick={jump}><ArrowDown size={15} /> Jump to latest</button> : null}
      <div className="chat-foot">
        <div className="chat-stats" aria-hidden="true">
          <span>{formatCount(visibleText)} characters in view</span>
          {lastAssistant?.usage?.totalTokens ? <span>· {formatCount(lastAssistant.usage.totalTokens)} tokens last reply</span> : null}
        </div>
        <Composer thread={thread} editing={editing} onCancelEdit={() => setEditing(null)} onSubmitted={() => setEditing(null)} />
      </div>
    </div>
  );
}
