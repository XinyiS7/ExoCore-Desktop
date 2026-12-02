import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Bot, FolderKanban, Library, Waves } from 'lucide-react';
import { useConversationsQuery, useVisiblePresetsQuery } from '../chat/queries';
import { conversationEntryState } from '../chat/backTarget';
import { formatDateTime } from '../chat/time';
import { useUserProfileQuery } from '../account/queries';
import { MoreMenu } from '../../shell/PrimaryNavigation';
import { useDocumentTitle } from '../../shared/useDocumentTitle';
import { LoadingState } from '../../shared/AsyncState';
import { useNotifications } from '../notifications/notificationContext';
import './home.css';

const HUB_ENTRIES = [
  {
    to: '/agents',
    label: 'Taxon Hub',
    desc: '代理预设与身份配置',
    icon: Bot,
  },
  {
    to: '/projects',
    label: 'Project Hub',
    desc: '项目空间与工作目录',
    icon: FolderKanban,
  },
  {
    to: '/river',
    label: 'River',
    desc: '时间线、备忘与日程',
    icon: Waves,
  },
  {
    to: '/library',
    label: 'Library',
    desc: '收藏与记忆卡片墙',
    icon: Library,
  },
] as const;

export function HomePage() {
  useDocumentTitle('Home');
  const { user } = useUserProfileQuery();
  const conversationsQuery = useConversationsQuery();
  const presetsQuery = useVisiblePresetsQuery();
  const { unreadByConversation } = useNotifications();

  const displayName = user?.name?.trim() || 'Exo User';

  const presetById = useMemo(() => {
    const map = new Map<number, string>();
    for (const preset of presetsQuery.data ?? []) map.set(preset.id, preset.name);
    return map;
  }, [presetsQuery.data]);

  const recentFour = useMemo(
    () => (conversationsQuery.data ?? []).slice(0, 4),
    [conversationsQuery.data],
  );

  return (
    <div className="app-page app-home-page">
      <div className="app-scroll">
        <div className="app-home-shell">
          <section className="app-home-banner" aria-label="欢迎横幅">
            <h1 className="app-home-welcome">
              <span>Welcome,</span>
              <MoreMenu
                className="app-home-name-menu"
                triggerLabel={displayName}
                triggerClassName="app-home-name-trigger"
              />
            </h1>
          </section>

          <div className="app-home-columns">
            <section className="app-home-col" aria-labelledby="home-recent-heading">
              <div className="app-home-col-head">
                <h2 id="home-recent-heading" className="app-home-section-title">
                  最近活跃
                </h2>
                <Link to="/" className="app-home-all-link">
                  全部会话
                </Link>
              </div>

              {conversationsQuery.isPending ? (
                <LoadingState label="正在加载会话…" />
              ) : recentFour.length === 0 ? (
                <div className="app-home-empty">暂无活跃会话</div>
              ) : (
                <ul className="app-home-recent-list" aria-label="最近四个活跃会话">
                  {recentFour.map((conv) => {
                    const unread = unreadByConversation[conv.id] ?? 0;
                    const agentName =
                      conv.agentPresetId != null
                        ? presetById.get(conv.agentPresetId) ?? `Taxon #${conv.agentPresetId}`
                        : '未知 Taxon';
                    const timeText = formatDateTime(conv.lastMessageAt ?? conv.createdAt);
                    return (
                      <li key={conv.id}>
                        <Link
                          to={`/chat/${conv.id}`}
                          state={conversationEntryState('/home', 'Home')}
                          className="app-home-conv-card"
                        >
                          <div className="app-home-conv-top">
                            <span className="app-home-conv-name">
                              {conv.name?.trim() || `会话 #${conv.id}`}
                            </span>
                            {unread > 0 ? (
                              <span className="nav-badge">{unread > 99 ? '99+' : unread}</span>
                            ) : null}
                          </div>
                          <div className="app-home-conv-meta">
                            <span>{agentName}</span>
                            {conv.projectName ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{conv.projectName}</span>
                              </>
                            ) : null}
                            {timeText ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{timeText}</span>
                              </>
                            ) : null}
                          </div>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section className="app-home-col" aria-labelledby="home-hubs-heading">
              <div className="app-home-col-head">
                <h2 id="home-hubs-heading" className="app-home-section-title">
                  空间入口
                </h2>
              </div>

              <ul className="app-home-hub-list" aria-label="快捷空间入口">
                {HUB_ENTRIES.map(({ to, label, desc, icon: Icon }) => (
                  <li key={to}>
                    <Link to={to} className="app-home-hub-card">
                      <span className="app-home-hub-icon" aria-hidden="true">
                        <Icon size={18} />
                      </span>
                      <span className="app-home-hub-text">
                        <span className="app-home-hub-label">{label}</span>
                        <span className="app-home-hub-desc">{desc}</span>
                      </span>
                      <ArrowRight size={15} className="app-home-hub-arrow" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
