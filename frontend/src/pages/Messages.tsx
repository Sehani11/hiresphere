import React, { useEffect, useState, useRef, useCallback } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { useConversations, useMessages, useSendMessage, queryKeys } from '../hooks/useApi';
import { Conversation, Message } from '../types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';

function buildWsUrl(): string {
  const token = localStorage.getItem('hiresphere_token') ?? '';
  // When hosted on Amplify, window.location.host is the Amplify domain which
  // can't proxy WebSocket. Use VITE_API_URL (the CloudFront HTTPS URL) so the
  // WS always goes to the API backend regardless of which host serves the UI.
  const apiBase = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '');
  const wsBase = apiBase
    ? apiBase.replace(/^http/, 'ws')
    : `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}`;
  return `${wsBase}/api/messages/ws?token=${encodeURIComponent(token)}`;
}

export default function Messages() {
  const { userId } = useParams<{ userId?: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const navName = (location.state as { name?: string } | null)?.name;
  const qc = useQueryClient();
  const [activeConv, setActiveConv] = useState<string | null>(userId ?? null);
  const [newMsg, setNewMsg] = useState('');
  const [localConvs, setLocalConvs] = useState<Conversation[]>([]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const activeConvRef = useRef<string | null>(activeConv);

  const { data: fetchedConvs = [], isLoading: loading } = useConversations();
  const { data: messages = [] } = useMessages(activeConv);
  const sendMutation = useSendMessage();
  const { toast } = useToast();

  // Keep ref in sync so WebSocket handler can read current value without re-subscribing
  useEffect(() => { activeConvRef.current = activeConv; }, [activeConv]);

  // ── WebSocket: receive real-time messages ─────────────────────────────────
  const handleWsMessage = useCallback((event: MessageEvent<string>) => {
    try {
      const payload = JSON.parse(event.data) as { type: string; message?: Message };
      if (payload.type !== 'message' || !payload.message) return;

      const msg = payload.message;
      const uid = user?.userId ?? '';
      const peerId = msg.senderId === uid ? msg.receiverId : msg.senderId;

      // Update the messages cache for this conversation
      qc.setQueryData<Message[]>(queryKeys.messages(uid, peerId), (prev = []) => {
        if (prev.some((m) => m.messageId === msg.messageId)) return prev; // dedup
        return [...prev, msg];
      });

      // Refresh conversations list so lastMessage updates
      void qc.invalidateQueries({ queryKey: queryKeys.conversations(uid) });
    } catch {
      // ignore
    }
  }, [user, qc]);

  useEffect(() => {
    if (!user) return;

    const ws = new WebSocket(buildWsUrl());
    wsRef.current = ws;

    ws.onmessage = handleWsMessage;
    ws.onerror = () => console.warn('[messaging-ws] connection error');
    ws.onclose = (e) => {
      if (e.code !== 1000) console.warn('[messaging-ws] closed unexpectedly', e.code);
    };

    return () => {
      ws.close(1000, 'component unmounted');
      wsRef.current = null;
    };
  }, [user, handleWsMessage]);

  // ── Merge fetched conversations with local placeholders ───────────────────
  const conversations = (() => {
    const merged = [...fetchedConvs];
    for (const lc of localConvs) {
      if (!merged.find((c) => c.otherUserId === lc.otherUserId)) merged.unshift(lc);
    }
    return merged;
  })();

  // Auto-select conversation from URL param
  useEffect(() => {
    if (userId && userId !== activeConv) setActiveConv(userId);
    if (userId && !fetchedConvs.find((c) => c.otherUserId === userId)) {
      setLocalConvs((prev) => {
        if (prev.find((c) => c.otherUserId === userId)) return prev;
        return [{
          conversationId: userId, userId, otherUserId: userId,
          otherUserName: navName ?? userId, lastMessage: '',
          lastMessageAt: new Date().toISOString(),
        }, ...prev];
      });
    }
  }, [userId, fetchedConvs, activeConv]);

  // Scroll to bottom when messages change
  useEffect(() => {
    if (messages.length > 0) {
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
    }
  }, [messages]);

  const selectConv = (otherId: string) => {
    setActiveConv(otherId);
    navigate(`/messages/${otherId}`, { replace: true });
  };

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMsg.trim() || !activeConv) return;
    const text = newMsg.trim();
    setNewMsg('');
    const receiverName = conversations.find((c) => c.otherUserId === activeConv)?.otherUserName ?? navName;
    try {
      await sendMutation.mutateAsync({ receiverId: activeConv, content: text, receiverName });
    } catch {
      setNewMsg(text);
      toast('Failed to send message. Please try again.', 'error');
    }
  };

  return (
    <div className="p-0 max-w-full">
      <div className="flex h-screen overflow-hidden max-[480px]:flex-col">
        {/* Sidebar */}
        <div className="w-[300px] min-w-[220px] border-r border-slate-200 bg-white overflow-y-auto shrink-0 flex flex-col max-sm:w-[260px] max-sm:min-w-[200px] max-[480px]:w-full max-[480px]:max-h-[220px] max-[480px]:border-r-0 max-[480px]:border-b max-[480px]:border-slate-200 max-[480px]:min-w-0">
          <div className="px-[18px] py-5 pb-3.5 text-base font-extrabold border-b border-slate-200 sticky top-0 bg-white text-slate-900 z-[1]">Messages</div>
          {loading
            ? <div className="flex items-center justify-center gap-3 py-6 text-slate-500 text-sm"><div className="w-[22px] h-[22px] border-[2.5px] border-slate-200 border-t-indigo-500 rounded-full animate-spin shrink-0" /></div>
            : conversations.length === 0
              ? <div className="text-center py-6 text-[0.85rem] text-slate-500">No conversations yet.</div>
              : conversations.map((c) => (
                <div key={c.otherUserId}
                  className={cn(
                    'py-3.5 px-[18px] border-b border-slate-200 cursor-pointer transition-colors flex gap-3 items-center hover:bg-slate-50',
                    activeConv === c.otherUserId && 'bg-violet-50'
                  )}
                  onClick={() => selectConv(c.otherUserId)}>
                  <div className="w-[38px] h-[38px] rounded-full bg-gradient-to-br from-indigo-300 to-indigo-500 grid place-items-center text-[0.85rem] font-bold text-white shrink-0">
                    {c.otherUserName?.[0]?.toUpperCase() ?? '?'}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-sm text-slate-900 mb-0.5">{c.otherUserName || c.otherUserId}</div>
                    <div className="text-[0.78rem] text-slate-500 whitespace-nowrap overflow-hidden text-ellipsis">
                      {c.lastMessage?.slice(0, 45) || <em>No messages yet</em>}
                    </div>
                  </div>
                </div>
              ))
          }
        </div>

        {/* Chat panel */}
        <div className="flex-1 flex flex-col overflow-hidden bg-slate-50">
          {!activeConv ? (
            <div className="text-center py-20 px-6 text-slate-500 h-full flex flex-col items-center justify-center">
              <div className="text-[3.2rem] mb-3.5 block">💬</div>
              <h3 className="text-[1.1rem] font-bold text-slate-900 mb-1.5">Select a conversation</h3>
              <p className="text-sm max-w-[300px] mx-auto leading-relaxed">Choose someone to message or start from their profile.</p>
            </div>
          ) : (
            <>
              <div className="flex-1 px-5 pt-5 pb-2 overflow-y-auto flex flex-col gap-3">
                {messages.length === 0
                  ? <div className="text-center py-8 text-[0.85rem] text-slate-500">No messages yet. Say hello!</div>
                  : messages.map((m) => (
                    <div key={m.messageId}
                      className={cn(
                        'max-w-[60%] py-2.5 px-3.5 rounded-[18px] text-sm leading-relaxed break-words max-sm:max-w-[82%]',
                        m.senderId === user!.userId
                          ? 'self-end bg-gradient-to-br from-indigo-500 to-indigo-600 text-white rounded-br-[5px] shadow-[0_2px_8px_rgba(99,102,241,0.3)]'
                          : 'self-start bg-white border border-slate-200 text-slate-900 rounded-bl-[5px]'
                      )}>
                      <div>{m.content}</div>
                      <div className="text-[0.7rem] opacity-60 mt-1 text-right">
                        {new Date(m.sentAt || m.createdAt || '').toLocaleTimeString()}
                      </div>
                    </div>
                  ))
                }
                <div ref={bottomRef} />
              </div>
              <form className="py-3.5 px-[18px] border-t border-slate-200 flex gap-2.5 items-center bg-white max-sm:py-2.5 max-sm:px-3" onSubmit={sendMessage}>
                <Input
                  className="rounded-3xl px-[18px] py-2.5 bg-slate-50"
                  placeholder="Type a message..."
                  value={newMsg}
                  onChange={(e) => setNewMsg(e.target.value)}
                  disabled={sendMutation.isPending}
                  autoFocus
                />
                <Button type="submit" disabled={sendMutation.isPending || !newMsg.trim()}>
                  {sendMutation.isPending ? '...' : 'Send'}
                </Button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
