import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import Layout from './components/Layout';
import AuthPage from './pages/AuthPage';
import Dashboard from './pages/Dashboard';
import Profile from './pages/Profile';
import ResumeAnalyzer from './pages/ResumeAnalyzer';
import ResumeOptimizer from './pages/ResumeOptimizer';
import JobOpportunities from './pages/JobOpportunities';
import ApplicationAutomation from './pages/ApplicationAutomation';
import ApplicationRun from './pages/ApplicationRun';
import ApplicationHistory from './pages/ApplicationHistory';
import Settings from './pages/Settings';
import LiveBrowser from './pages/LiveBrowser';

export default function App() {
  const { user, loading } = useAuth();
  if (loading) return <div className="boot">Loading…</div>;
  if (!user) {
    return (
      <Routes>
        <Route path="*" element={<AuthPage />} />
      </Routes>
    );
  }
  return (
    <Routes>
      {/* The live browser tab is full-window, without the sidebar. */}
      <Route path="/live/:id" element={<LiveBrowser />} />
      <Route path="*" element={<MainApp />} />
    </Routes>
  );
}

function MainApp() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/resume/analyze" element={<ResumeAnalyzer />} />
        <Route path="/resume/optimize" element={<ResumeOptimizer />} />
        <Route path="/jobs" element={<JobOpportunities />} />
        <Route path="/apply" element={<ApplicationAutomation />} />
        <Route path="/applications/:id" element={<ApplicationRun />} />
        <Route path="/history" element={<ApplicationHistory />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
