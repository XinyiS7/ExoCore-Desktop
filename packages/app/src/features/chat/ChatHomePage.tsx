import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from './queries';
import type { CreateConversationResult } from './types';
import { RecentConversationList } from './RecentConversationList';
import { conversationEntryState } from './backTarget';
import { CreateConversationDialog } from './CreateConversationDialog';
import { MoreMenu } from '../../shell/PrimaryNavigation';
import { useDocumentTitle } from '../../shared/useDocumentTitle';

/**
 * V4 Chat Home — the package root.
 * P1A scope: Recent ordinary Conversations + the canonical create action.
 * No search, no Agent/Project Hub aggregation (those belong to P2).
 */
export function ChatHomePage() {
  useDocumentTitle('Chat');
  const [dialogOpen, setDialogOpen] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const handleCreated = (result: CreateConversationResult) => {
    setDialogOpen(false);
    // Canonical conversation_id is contract-required (P1A-B0); navigate once.
    navigate(`/chat/${result.conversationId}`, { state: conversationEntryState('/', 'Chat Home') });
  };

  const openCreate = () => setDialogOpen(true);
  const closeCreate = () => {
    setDialogOpen(false);
    void queryClient.invalidateQueries({ queryKey: queryKeys.conversations });
  };

  return (
    <div className="app-page">
      <header className="app-topbar">
        <div className="app-topbar-title">
          <h1 className="app-h1">Chat</h1>
          <span className="app-topbar-sub">最近会话</span>
        </div>
        <div className="app-topbar-actions">
          <button type="button" className="app-btn app-btn-sm" onClick={openCreate}>
            <Plus size={15} aria-hidden="true" />
            新建会话
          </button>
          {/* X1 mobile: avatar/More lives in the page top bar; desktop keeps it in the sidebar. */}
          <MoreMenu className="app-more--top" />
        </div>
      </header>
      <RecentConversationList onRequestCreate={openCreate} />
      {dialogOpen ? <CreateConversationDialog onClose={closeCreate} onCreated={handleCreated} /> : null}
    </div>
  );
}
