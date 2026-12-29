import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { ConversationSummary, SettingsSection, UserProfile } from '../types'
import { formatCreatedLabel, isMacPlatform } from '../utils/format'
import { Avatar } from './Avatar'
import { GlassButton, GlassInput } from './GlassPrimitives'
import {
  ChevronDownIcon,
  LoginIcon,
  LogoutIcon,
  MoreIcon,
  PanelIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SettingsIcon,
  UserIcon,
} from './Icons'
import './Sidebar.css'

interface SidebarProps {
  conversations: ConversationSummary[]
  activeSessionId: string | null
  searchQuery: string
  isAuthenticated: boolean
  isSending: boolean
  isOpenMobile: boolean
  isCollapsedDesktop: boolean
  profile: UserProfile | null
  getTitle: (sessionId: string, fallback?: string | null) => string
  onSearchChange: (value: string) => void
  onNewChat: () => void
  onRefresh: () => void
  onSelectConversation: (sessionId: string) => void
  onRenameConversation: (sessionId: string) => void
  onDeleteConversation: (sessionId: string) => void
  onCollapseDesktop: () => void
  onCloseMobile: () => void
  onOpenSettings: (section: SettingsSection) => void
  onOpenAuth: (mode: 'login' | 'signup') => void
  onLogout: () => void
}

interface MenuState {
  sessionId: string
  top: number
  left: number
}

export function Sidebar({
  conversations,
  activeSessionId,
  searchQuery,
  isAuthenticated,
  isSending,
  isOpenMobile,
  isCollapsedDesktop,
  profile,
  getTitle,
  onSearchChange,
  onNewChat,
  onRefresh,
  onSelectConversation,
  onRenameConversation,
  onDeleteConversation,
  onCollapseDesktop,
  onCloseMobile,
  onOpenSettings,
  onOpenAuth,
  onLogout,
}: SidebarProps) {
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const [convMenu, setConvMenu] = useState<MenuState | null>(null)
  const footerRef = useRef<HTMLDivElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      const target = event.target as Node
      if (profileMenuOpen && footerRef.current && !footerRef.current.contains(target)) {
        setProfileMenuOpen(false)
      }
      if (convMenu && menuRef.current && !menuRef.current.contains(target)) {
        setConvMenu(null)
      }
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setProfileMenuOpen(false)
        setConvMenu(null)
      }
    }
    document.addEventListener('click', handleOutsideClick)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('click', handleOutsideClick)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [profileMenuOpen, convMenu])

  const filtered = conversations.filter((conv) =>
    getTitle(conv.session_id, conv.title).toLowerCase().includes(searchQuery.trim().toLowerCase()),
  )

  const openConvMenu = (sessionId: string, anchor: HTMLButtonElement) => {
    if (convMenu?.sessionId === sessionId) {
      setConvMenu(null)
      return
    }
    const rect = anchor.getBoundingClientRect()
    const menuWidth = 140
    const menuHeight = 80
    setConvMenu({
      sessionId,
      top: Math.min(rect.bottom + 4, window.innerHeight - menuHeight - 8),
      left: Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8)),
    })
  }

  return (
    <>
      <aside
        className={`sidebar${isOpenMobile ? ' is-open' : ''}`}
        aria-label="Conversation sidebar"
      >
        <div className="sidebar__top">
          <div className="sidebar__brand-row">
            <Link className="brand" to="/" aria-label="Hava home">
              <span className="brand-mark" aria-hidden="true">
                H
              </span>
              <span className="brand-wordmark">Hava</span>
            </Link>
            <button
              className="icon-button sidebar__collapse"
              type="button"
              aria-label="Collapse sidebar"
              aria-expanded={!isCollapsedDesktop}
              title="Collapse sidebar"
              onClick={onCollapseDesktop}
            >
              <PanelIcon />
            </button>
          </div>
          <GlassButton
            className="button button--new-chat"
            type="button"
            disabled={isSending}
            onClick={onNewChat}
          >
            <PlusIcon />
            <span>New chat</span>
            <kbd>{isMacPlatform() ? '⌘ K' : 'Ctrl K'}</kbd>
          </GlassButton>
          {isAuthenticated && (
            <label className="search-box" htmlFor="conversationSearch">
              <SearchIcon />
              <span className="sr-only">Search conversations</span>
              <GlassInput
                id="conversationSearch"
                type="search"
                placeholder="Search chats"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
              />
            </label>
          )}
        </div>

        <nav className="conversation-nav" aria-label="Conversation history">
          {isAuthenticated ? (
            <>
              <div className="conversation-nav__heading">
                <span>Recent</span>
                <button
                  className="icon-button"
                  type="button"
                  aria-label="Refresh conversations"
                  title="Refresh conversations"
                  onClick={onRefresh}
                >
                  <RefreshIcon />
                </button>
              </div>
              <div
                className="conversation-list"
                role="list"
                onScroll={() => setConvMenu(null)}
              >
                {filtered.map((conversation) => {
                  const title = getTitle(conversation.session_id, conversation.title)
                  return (
                    <div
                      key={conversation.session_id}
                      className={`conversation-item${conversation.session_id === activeSessionId ? ' is-active' : ''}`}
                      role="listitem"
                    >
                      <button
                        className="conversation-item__select"
                        type="button"
                        title={title}
                        onClick={() => onSelectConversation(conversation.session_id)}
                      >
                        <strong>{title}</strong>
                        <small>{formatCreatedLabel(conversation.created_at)}</small>
                      </button>
                      <button
                        type="button"
                        className="icon-button conversation-item__menu"
                        aria-label={`Conversation options for ${title}`}
                        onClick={(event) => {
                          event.stopPropagation()
                          openConvMenu(conversation.session_id, event.currentTarget)
                        }}
                      >
                        <MoreIcon />
                      </button>
                    </div>
                  )
                })}
              </div>
              {filtered.length === 0 && (
                <p className="conversation-list__empty">
                  {searchQuery.trim() && conversations.length > 0
                    ? 'No matching conversations.'
                    : 'Your conversations will appear here.'}
                </p>
              )}
            </>
          ) : (
            <div className="sidebar__guest-note">
              <strong>Guest mode</strong>
              <p>Sign in to save your chat history, access settings, and ask questions about PDFs.</p>
            </div>
          )}
        </nav>

        <div className="sidebar__footer" ref={footerRef}>
          {isAuthenticated ? (
            <div className="sidebar__footer-row">
              <button
                className="account-button"
                type="button"
                aria-haspopup="menu"
                aria-expanded={profileMenuOpen}
                onClick={() => setProfileMenuOpen((open) => !open)}
              >
                <Avatar name={profile?.name || 'Hava'} src={profile?.avatar} />
                <span className="account-button__copy">
                  <strong>{profile?.name || 'Your account'}</strong>
                  <small>{profile?.email || 'Loading…'}</small>
                </span>
                <ChevronDownIcon />
              </button>
            </div>
          ) : (
            <div className="sidebar__guest-actions">
              <button
                className="button button--primary sidebar__auth-btn"
                type="button"
                onClick={() => onOpenAuth('signup')}
              >
                Sign up
              </button>
              <button
                className="button button--secondary sidebar__auth-btn"
                type="button"
                onClick={() => onOpenAuth('login')}
              >
                <LoginIcon />
                <span>Log in</span>
              </button>
            </div>
          )}

          {profileMenuOpen && isAuthenticated && (
            <div className="profile-menu" role="menu">
              <div className="profile-menu__identity">
                <Avatar name={profile?.name || 'Hava'} src={profile?.avatar} large />
                <span>
                  <strong>{profile?.name || 'Your account'}</strong>
                  <small>{profile?.email || ''}</small>
                </span>
              </div>
              <div className="profile-menu__divider" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setProfileMenuOpen(false)
                  onOpenSettings('account')
                }}
              >
                <UserIcon />
                Profile
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setProfileMenuOpen(false)
                  onOpenSettings('ai')
                }}
              >
                <SettingsIcon />
                Settings
              </button>
              <div className="profile-menu__divider" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setProfileMenuOpen(false)
                  onLogout()
                }}
              >
                <LogoutIcon />
                Log out
              </button>
            </div>
          )}
        </div>
      </aside>

      {isOpenMobile && (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={onCloseMobile}
        />
      )}

      {convMenu && (
        <div
          ref={menuRef}
          className="conversation-menu"
          role="menu"
          style={{ top: convMenu.top, left: convMenu.left }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const sid = convMenu.sessionId
              setConvMenu(null)
              onRenameConversation(sid)
            }}
          >
            Rename
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const sid = convMenu.sessionId
              setConvMenu(null)
              onDeleteConversation(sid)
            }}
          >
            Delete
          </button>
        </div>
      )}
    </>
  )
}
