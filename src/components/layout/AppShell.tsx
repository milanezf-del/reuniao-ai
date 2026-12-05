import React, { useState } from 'react';
import {
  Calendar,
  CheckSquare,
  History,
  LayoutDashboard,
  Menu,
  MessageSquare,
  Plus,
  PlusCircle,
  Settings,
  X,
} from 'lucide-react';

export type NavSection =
  | 'dashboard'
  | 'new-meeting'
  | 'history'
  | 'action-plan'
  | 'calendar'
  | 'ai-chat'
  | 'settings';

interface NavItem {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'new-meeting', label: 'Nova reunião', icon: PlusCircle },
  { id: 'history', label: 'Histórico', icon: History },
  { id: 'action-plan', label: 'Plano de ação', icon: CheckSquare },
  { id: 'calendar', label: 'Agenda', icon: Calendar },
  { id: 'ai-chat', label: 'Chat com IA', icon: MessageSquare },
  { id: 'settings', label: 'Configurações', icon: Settings },
];

const SECTION_TITLES: Record<NavSection, string> = {
  dashboard: 'Dashboard',
  'new-meeting': 'Nova reunião',
  history: 'Histórico de reuniões',
  'action-plan': 'Plano de ação',
  calendar: 'Agenda',
  'ai-chat': 'Chat com IA',
  settings: 'Configurações',
};

interface AppShellProps {
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  workspaceName: string;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeSection,
  onNavigate,
  workspaceName,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleSelect = (section: NavSection) => {
    onNavigate(section);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#111215] text-[#ECEEF2] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-[#15171C] border-r border-[#242833] sticky top-0 h-screen">
        <div className="h-14 px-5 flex items-center border-b border-[#242833]">
          <button
            type="button"
            onClick={() => handleSelect('dashboard')}
            className="text-base font-bold tracking-tight text-[#ECEEF2] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8E92FF] rounded"
          >
            Meeting AI
          </button>
        </div>

        <nav
          aria-label="Navegação principal"
          className="flex-1 px-3 py-4 space-y-1 overflow-y-auto"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelect(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8E92FF] ${
                  isActive
                    ? 'bg-[#6366F1]/15 text-[#A5A8FF] border border-[#6366F1]/30'
                    : 'text-[#9CA3B4] hover:text-[#ECEEF2] hover:bg-[#1C1F27] border border-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="px-5 py-4 border-t border-[#242833] text-xs text-[#6B7285] truncate">
          {workspaceName}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/65"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-[#15171C] border-r border-[#242833] flex flex-col h-full z-50">
            <div className="h-14 px-5 flex items-center justify-between border-b border-[#242833]">
              <span className="text-base font-bold tracking-tight text-[#ECEEF2] whitespace-nowrap">
                Meeting AI
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Fechar menu"
                className="p-2 rounded-lg text-[#9CA3B4] hover:text-white hover:bg-[#1E222B]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelect(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-[#6366F1]/15 text-[#A5A8FF] border border-[#6366F1]/30'
                        : 'text-[#9CA3B4] hover:text-[#ECEEF2] hover:bg-[#1C1F27] border border-transparent'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="px-5 py-4 border-t border-[#242833] text-xs text-[#6B7285] truncate">
              {workspaceName}
            </div>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 px-4 sm:px-6 lg:px-8 border-b border-[#242833] bg-[#13151A] flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menu lateral"
              className="lg:hidden p-2 -ml-2 rounded-lg text-[#9CA3B4] hover:text-white hover:bg-[#1C1F27] transition-colors"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-sm sm:text-base font-semibold text-[#ECEEF2] truncate">
              {SECTION_TITLES[activeSection]}
            </h1>
          </div>

          {activeSection !== 'new-meeting' && (
            <button
              type="button"
              onClick={() => handleSelect('new-meeting')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6366F1] hover:bg-[#5558E3] text-white text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8E92FF]"
            >
              <Plus className="w-4 h-4" />
              <span>Nova reunião</span>
            </button>
          )}
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1280px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
};
