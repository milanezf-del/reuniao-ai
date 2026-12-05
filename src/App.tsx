import { useEffect, useState } from 'react';
import { MeetingDetailTab } from './components/meetings/MeetingDetailWorkspace';
import { AppShell, NavSection } from './components/layout/AppShell';
import { ActionPlanView } from './components/views/ActionPlanView';
import { AiChatView } from './components/views/AiChatView';
import { CalendarView } from './components/views/CalendarView';
import { DashboardView } from './components/views/DashboardView';
import { HistoryView } from './components/views/HistoryView';
import { NewMeetingView } from './components/views/NewMeetingView';
import { SettingsView } from './components/views/SettingsView';
import { getProviderSettings } from './services';

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [selectedMeetingId, setSelectedMeetingId] = useState<string | null>(null);
  const [selectedMeetingTab, setSelectedMeetingTab] =
    useState<MeetingDetailTab>('transcricao');
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);
  const [workspaceName, setWorkspaceName] = useState('Espaço de Trabalho');

  useEffect(() => {
    getProviderSettings()
      .then((s) => setWorkspaceName(s.workspaceName))
      .catch(() => {
        // default fallback
      });
  }, []);

  const handleNavigate = (section: NavSection) => {
    setActiveSection(section);
    if (section !== 'history') {
      setSelectedMeetingId(null);
      setSelectedMeetingTab('transcricao');
      setSelectedSegmentId(null);
    }
  };

  const handleOpenMeetingInHistory = (
    meetingId: string,
    tab: MeetingDetailTab = 'transcricao',
    segmentId: string | null = null
  ) => {
    setSelectedMeetingTab(segmentId ? 'transcricao' : tab);
    setSelectedSegmentId(segmentId);
    setSelectedMeetingId(meetingId);
    setActiveSection('history');
  };

  return (
    <AppShell
      activeSection={activeSection}
      onNavigate={handleNavigate}
      workspaceName={workspaceName}
    >
      {activeSection === 'dashboard' && (
        <DashboardView
          onNavigate={handleNavigate}
          onOpenMeeting={handleOpenMeetingInHistory}
        />
      )}

      {activeSection === 'new-meeting' && (
        <NewMeetingView
          onMeetingCreatedOrFinished={handleOpenMeetingInHistory}
        />
      )}

      {activeSection === 'history' && (
        <HistoryView
          selectedMeetingId={selectedMeetingId}
          initialTab={selectedMeetingTab}
          initialSegmentId={selectedSegmentId}
          onSelectMeeting={(id) => {
            setSelectedMeetingTab('transcricao');
            setSelectedSegmentId(null);
            setSelectedMeetingId(id);
          }}
          onCreateNewMeeting={() => handleNavigate('new-meeting')}
        />
      )}

      {activeSection === 'action-plan' && (
        <ActionPlanView
          onCreateNewMeeting={() => handleNavigate('new-meeting')}
          onOpenMeeting={handleOpenMeetingInHistory}
        />
      )}

      {activeSection === 'calendar' && (
        <CalendarView onOpenMeeting={handleOpenMeetingInHistory} />
      )}

      {activeSection === 'ai-chat' && (
        <AiChatView
          onNavigate={handleNavigate}
          onOpenMeeting={handleOpenMeetingInHistory}
        />
      )}

      {activeSection === 'settings' && (
        <SettingsView onWorkspaceSettingsUpdated={setWorkspaceName} />
      )}
    </AppShell>
  );
}
