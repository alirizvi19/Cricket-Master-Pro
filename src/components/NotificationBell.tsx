import React, { useState, useRef, useEffect } from 'react';
import { Bell, BellOff, Check, Trash2, X, ExternalLink, Radio } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import { useSharedNotifications, Notification } from '@/src/lib/notifications';

export default function NotificationBell() {
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const {
    notifications,
    unreadCount,
    markAsRead,
    markAllAsRead,
    deleteNotification,
    clearAll,
  } = useSharedNotifications();

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  const handleNotificationClick = async (notification: Notification) => {
    if (!notification.read) {
      await markAsRead(notification.id);
    }
    setIsOpen(false);

    if (notification.matchId) {
      if (notification.type === 'match_start') {
        navigate(`/scoring/${notification.matchId}`);
      } else {
        navigate(`/tournament/${notification.tournamentId}?liveMatchId=${notification.matchId}`);
      }
    } else if (notification.tournamentId) {
      if (notification.type === 'team_invite' && notification.teamId) {
        navigate(`/tournament/${notification.tournamentId}?joinTeam=${notification.teamId}`);
      } else {
        navigate(`/tournament/${notification.tournamentId}`);
      }
    }
  };

  return (
    <div className="relative inline-block" ref={dropdownRef}>
      <button
        id="notification-bell-btn"
        type="button"
        aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
        aria-expanded={isOpen}
        className={`w-11 h-11 inline-flex items-center justify-center rounded-lg transition-colors relative ${
          isOpen
            ? 'bg-bg-surface text-text-primary border border-border-strong'
            : 'text-text-dim hover:text-text-primary hover:bg-bg-elevated border border-transparent'
        }`}
        onClick={() => setIsOpen(!isOpen)}
      >
        <Bell className="w-5 h-5" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-brand border-2 border-bg-secondary" />
        )}
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            id="notification-dropdown"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            className="absolute right-0 mt-2 w-80 sm:w-96 max-h-[480px] bg-bg-secondary border border-border-strong rounded-xl shadow-2xl z-50 flex flex-col overflow-hidden max-sm:fixed max-sm:inset-x-4 max-sm:top-20 max-sm:w-auto max-sm:max-w-md max-sm:mx-auto max-sm:max-h-[70vh]"
            role="dialog"
            aria-label="Notifications"
          >
            <div className="px-4 py-3 border-b border-border-main flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="font-semibold text-sm text-text-primary">Notifications</h3>
                {unreadCount > 0 && (
                  <span className="px-2 py-0.5 rounded-md bg-brand-muted border border-brand-border text-xs font-medium text-amber-300 tabular-nums">
                    {unreadCount} new
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={() => markAllAsRead()}
                    className="min-h-[36px] px-2 text-xs font-medium text-brand hover:text-brand-hover transition-colors"
                  >
                    Mark all read
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  aria-label="Close notifications"
                  className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-text-dim hover:text-text-primary hover:bg-bg-surface transition-colors"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-border-main max-h-[350px]">
              {notifications.length === 0 ? (
                <div className="py-10 px-4 flex flex-col items-center justify-center text-center">
                  <div className="w-11 h-11 rounded-full bg-bg-elevated border border-border-main flex items-center justify-center text-text-dim mb-3">
                    <BellOff size={18} aria-hidden="true" />
                  </div>
                  <h4 className="text-sm font-semibold text-text-primary mb-1">No notifications</h4>
                  <p className="text-xs text-text-dim max-w-[220px]">
                    Match alerts and team invitations will appear here.
                  </p>
                </div>
              ) : (
                notifications.map((notification) => (
                  <div
                    key={notification.id}
                    className={`p-3.5 transition-colors flex gap-3 ${
                      notification.read ? 'bg-transparent' : 'bg-bg-elevated/60'
                    }`}
                  >
                    <div className="shrink-0 mt-0.5">
                      <div
                        className={`w-8 h-8 rounded-lg flex items-center justify-center border ${
                          notification.type === 'match_start'
                            ? 'bg-red-500/15 text-red-300 border-red-500/30'
                            : 'bg-bg-surface text-text-secondary border-border-main'
                        }`}
                      >
                        {notification.type === 'match_start' ? (
                          <Radio size={14} aria-hidden="true" />
                        ) : (
                          <Bell size={14} aria-hidden="true" />
                        )}
                      </div>
                    </div>

                    <div className="flex-1 min-w-0">
                      <button
                        type="button"
                        onClick={() => handleNotificationClick(notification)}
                        className="text-left block w-full"
                      >
                        <h4
                          className={`text-sm font-semibold mb-0.5 flex items-center gap-1.5 ${
                            notification.read ? 'text-text-secondary' : 'text-text-primary'
                          }`}
                        >
                          <span className="truncate">{notification.title}</span>
                          {!notification.read && (
                            <span className="shrink-0 w-2 h-2 rounded-full bg-brand" aria-label="Unread" />
                          )}
                        </h4>
                        <p className="text-xs text-text-dim leading-relaxed mb-1.5">
                          {notification.message}
                        </p>
                      </button>

                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs text-text-dim tabular-nums">
                          <span>
                            {new Date(notification.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleNotificationClick(notification)}
                            className="hover:text-brand inline-flex items-center gap-1 transition-colors"
                          >
                            Open <ExternalLink size={11} aria-hidden="true" />
                          </button>
                        </div>

                        <div className="flex items-center gap-1">
                          {!notification.read && (
                            <button
                              type="button"
                              onClick={() => markAsRead(notification.id)}
                              aria-label="Mark as read"
                              className="w-8 h-8 inline-flex items-center justify-center rounded-md bg-bg-surface hover:bg-brand hover:text-black text-text-dim transition-colors"
                              title="Mark as read"
                            >
                              <Check size={14} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => deleteNotification(notification.id)}
                            aria-label="Delete notification"
                            className="w-8 h-8 inline-flex items-center justify-center rounded-md bg-bg-surface hover:bg-red-500/20 hover:text-red-300 text-text-dim transition-colors"
                            title="Delete"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {notifications.length > 0 && (
              <div className="px-4 py-2.5 border-t border-border-main flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => clearAll()}
                  className="min-h-[36px] text-text-dim hover:text-red-300 font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  <Trash2 size={13} aria-hidden="true" /> Clear all
                </button>
                <span className="text-text-dim tabular-nums">
                  {notifications.length} total
                </span>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
