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
import { ThemeSlotIcon } from '../../themes/ThemeSlotIcon';
import { useThemePack } from '../../themes/useThemePack';

/**
 * V4 Chat Home / Chat List (/chat).
 * Uses the unified corner-notch header skeleton: clean left side (visually hidden
 * heading, no button) and a top-right corner New Chat button.
 */
export function ChatHomePage() {
  useDocumentTitle('Chat');
  const activePack = useThemePack();
  const [dialogOpen, setDialogOpen] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const handleCreated = (result: CreateConversationResult) => {
    setDialogOpen(false);
    // Canonical conversation_id is contract-required (P1A-B0); navigate once.
    navigate(`/chat/${result.conversationId}`, { state: conversationEntryState('/chat', 'Chat Home') });
  };

  const openCreate = () => setDialogOpen(true);
  const closeCreate = () => {
    setDialogOpen(false);
    void queryClient.invalidateQueries({ queryKey: queryKeys.conversations });
  };

  return (
    <div className="app-page">
      <header
        className={`app-topbar app-topbar--chat-home${activePack.assets?.headerBanner ? ' app-topbar--has-banner' : ''}`}
      >
        {activePack.assets?.headerBanner ? (
          <div className="app-topbar-banner" aria-hidden="true">
            <img src={activePack.assets.headerBanner} alt="" className="app-topbar-banner-img" />
          </div>
        ) : null}

        <h1 className="app-sr-only">Chat</h1>

        <div className="app-topbar-chat-home-actions">
          {/* X1 mobile: avatar/More lives in the page top bar; desktop keeps it in the sidebar. */}
          <MoreMenu className="app-more--top" />
          <button
            type="button"
            className="app-icon-btn app-topbar-new-chat-btn"
            onClick={openCreate}
            aria-label="新建会话"
            title="新建会话"
          >
            <ThemeSlotIcon
              slot="newChat"
              size={22}
              fallback={<Plus size={18} aria-hidden="true" />}
            />
          </button>
        </div>
      </header>
      <RecentConversationList onRequestCreate={openCreate} />
      {dialogOpen ? <CreateConversationDialog onClose={closeCreate} onCreated={handleCreated} /> : null}
    </div>
  );
}
