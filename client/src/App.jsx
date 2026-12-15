import { Component } from 'react';
import { hasAnyRole } from './utils/roles';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './hooks/useAuth';
import AppShell from './components/AppShell';
import Toaster from './components/Toaster';

import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import AttendanceFlow from './pages/AttendanceFlow/index';
import MakeupAttendancePage from './pages/MakeupAttendancePage';
import EnrollmentPage from './pages/EnrollmentPage';
import ParentPortalPage from './pages/parent/ParentPortalPage';
import MyPayrollPage from './pages/MyPayrollPage';
import StudentsPage from './pages/admin/StudentsPage';
import GroupsPage from './pages/admin/GroupsPage';
import ProfessorsPage from './pages/admin/ProfessorsPage';
import AssistantsPage from './pages/admin/AssistantsPage';
import EventsPage from './pages/admin/EventsPage';
import ReportsPage from './pages/admin/ReportsPage';
import PayrollPage from './pages/admin/PayrollPage';
import AccountingPage from './pages/admin/AccountingPage';
import StrategyPage from './pages/admin/StrategyPage';
import ConfigPage from './pages/admin/ConfigPage';
import MakeupsPage from './pages/admin/MakeupsPage';
import ExternalMakeupsPage from './pages/admin/ExternalMakeupsPage';
import UsersPage from './pages/admin/UsersPage';
import ValidationPage from './pages/admin/ValidationPage';
import ConflictsPage from './pages/admin/ConflictsPage';
import FestivalsPage from './pages/admin/FestivalsPage';
import FestivalAttendancePage from './pages/FestivalAttendancePage';
import AlertsPage from './pages/admin/AlertsPage';
import LedgerPage from './pages/admin/LedgerPage';
import HorariosPage from './pages/HorariosPage';
import ReportePage from './pages/ReportePage';
import AuditPage from './pages/admin/AuditPage';
import PublicValidationPage from './pages/ValidationPage';
import MakeupBookingPage from './pages/MakeupBookingPage';
import GroupReprogramPage from './pages/GroupReprogramPage';
import MakeupBookingAdminPage from './pages/admin/MakeupBookingAdminPage';
import ValidationAdminPage from './pages/admin/ValidationAdminPage';

class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 24, fontFamily: 'monospace', maxWidth: 600, margin: '40px auto' }}>
          <h2 style={{ color: '#dc2626', marginBottom: 12 }}>Error al cargar la aplicación</h2>
          <pre style={{ background: '#f3f4f6', padding: 16, borderRadius: 8, overflowX: 'auto', fontSize: 13, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {this.state.error.message}
            {'\n\n'}
            {this.state.error.stack}
          </pre>
          <button
            style={{ marginTop: 16, padding: '8px 16px', background: '#2563eb', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' }}
            onClick={() => window.location.reload()}
          >
            Recargar página
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function RequireAuth({ children, roles }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  // SUPERADMIN is the superset of ADMIN — it passes every role gate.
  // TEACHER_L = Profesor L (TEACHER con leadTeacher), ver utils/roles.js
  if (roles && !hasAnyRole(user, roles)) {
    return <Navigate to="/" replace />;
  }
  return children;
}

// Envuelve una página de gestión/dashboard en el shell (sidebar + topbar).
// Los flujos inmersivos de asistencia y las páginas públicas NO lo usan.
function Shell({ children }) {
  return <AppShell>{children}</AppShell>;
}

function AppRoutes() {
  const { user } = useAuth();

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" /> : <LoginPage />} />
      <Route path="/enrollment" element={<EnrollmentPage />} />
      <Route path="/validar" element={<PublicValidationPage />} />
      {/* Agendamiento de reposiciones: enlace personal del acudiente, sin login */}
      <Route path="/reponer/:token" element={<MakeupBookingPage />} />
      <Route path="/reprogramar/:token" element={<MakeupBookingPage purpose="REPROGRAMACION" />} />
      <Route path="/reprogramar/g/:groupToken" element={<GroupReprogramPage />} />

      <Route path="/" element={
        <RequireAuth>
          {user?.role === 'PARENT' ? <Navigate to="/parent" />
            : user?.role === 'RECEPTION' ? <Navigate to="/admin/students" />
            : user?.role === 'ADMIN' ? <Navigate to="/admin" />
            : <Shell><DashboardPage /></Shell>}
        </RequireAuth>
      } />

      {/* Reporte de asistencia (doble reporte): profesor y coordinador. ADMIN es
          solo-lectura; SUPERADMIN entra por superset. */}
      <Route path="/attendance/:groupId" element={
        <RequireAuth roles={['TEACHER', 'PHYSICAL_TRAINER']}>
          <AttendanceFlow />
        </RequireAuth>
      } />

      <Route path="/makeups/:id/attendance" element={
        <RequireAuth roles={['ADMIN', 'TEACHER', 'PHYSICAL_TRAINER']}>
          <MakeupAttendancePage />
        </RequireAuth>
      } />

      {/* Professors do NOT report festivals — only the coordinator/admin does.
          A professor who participates is still paid via payroll. */}
      <Route path="/festivals/:id/attendance" element={
        <RequireAuth roles={['ADMIN', 'PHYSICAL_TRAINER']}>
          <FestivalAttendancePage />
        </RequireAuth>
      } />

      {/* Horarios: malla de canchas, para TODOS los roles autenticados */}
      <Route path="/horarios" element={
        <RequireAuth>
          <Shell><HorariosPage /></Shell>
        </RequireAuth>
      } />

      {/* Reporte de clases (bitácora P/A/J) — profesor y gestión */}
      <Route path="/reporte" element={
        <RequireAuth roles={['TEACHER', 'ADMIN', 'PHYSICAL_TRAINER']}>
          <Shell><ReportePage /></Shell>
        </RequireAuth>
      } />

      <Route path="/parent" element={
        <RequireAuth roles={['PARENT', 'ADMIN']}>
          <Shell><ParentPortalPage /></Shell>
        </RequireAuth>
      } />

      <Route path="/my-payroll" element={
        <RequireAuth roles={['TEACHER', 'ASSISTANT']}>
          <Shell><MyPayrollPage /></Shell>
        </RequireAuth>
      } />

      <Route path="/admin" element={
        <RequireAuth roles={['ADMIN', 'PHYSICAL_TRAINER', 'RECEPTION', 'TEACHER_L']}>
          {/* Inicio de la gestión = Reposiciones y reprogramación. Recepción no lo usa: va a Estudiantes */}
          {user?.role === 'RECEPTION' ? <Navigate to="/admin/students" replace /> : <Shell><LedgerPage /></Shell>}
        </RequireAuth>
      } />
      <Route path="/admin/students" element={
        <RequireAuth roles={['ADMIN', 'PHYSICAL_TRAINER', 'RECEPTION']}>
          <Shell><StudentsPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/groups" element={
        <RequireAuth roles={['ADMIN', 'PHYSICAL_TRAINER', 'RECEPTION']}>
          <Shell><GroupsPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/makeups" element={
        <RequireAuth roles={['ADMIN', 'PHYSICAL_TRAINER']}>
          <Shell><MakeupsPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/external-makeups" element={
        <RequireAuth roles={['ADMIN', 'PHYSICAL_TRAINER']}>
          <Shell><ExternalMakeupsPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/makeup-booking" element={
        <RequireAuth roles={['ADMIN', 'PHYSICAL_TRAINER', 'TEACHER_L']}>
          <Shell><MakeupBookingAdminPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/events" element={
        <RequireAuth roles={['ADMIN', 'PHYSICAL_TRAINER']}>
          <Shell><EventsPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/reports" element={
        <RequireAuth roles={['ADMIN', 'PHYSICAL_TRAINER']}>
          <Shell><ReportsPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/validation" element={
        <RequireAuth roles={['ADMIN', 'PHYSICAL_TRAINER']}>
          <Shell><ValidationPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/conflicts" element={
        <RequireAuth roles={['ADMIN', 'PHYSICAL_TRAINER', 'TEACHER']}>
          <Shell><ConflictsPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/festivals" element={
        <RequireAuth roles={['ADMIN', 'PHYSICAL_TRAINER']}>
          <Shell><FestivalsPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/ledger" element={<Navigate to="/admin" replace />} />
      <Route path="/admin/alerts" element={
        <RequireAuth roles={['ADMIN', 'PHYSICAL_TRAINER']}>
          <Shell><AlertsPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/audit" element={
        <RequireAuth roles={['ADMIN']}>
          <Shell><AuditPage /></Shell>
        </RequireAuth>
      } />
      {/* ADMIN-only routes */}
      <Route path="/admin/payroll" element={
        <RequireAuth roles={['ADMIN']}>
          <Shell><PayrollPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/accounting" element={
        <RequireAuth roles={['ADMIN']}>
          <Shell><AccountingPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/strategy" element={
        <RequireAuth roles={['ADMIN']}>
          <Shell><StrategyPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/config" element={
        <RequireAuth roles={['ADMIN']}>
          <Shell><ConfigPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/enrollment" element={
        <RequireAuth roles={['ADMIN', 'PHYSICAL_TRAINER', 'RECEPTION']}>
          <Shell><ValidationAdminPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/professors" element={
        <RequireAuth roles={['ADMIN']}>
          <Shell><ProfessorsPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/assistants" element={
        <RequireAuth roles={['ADMIN']}>
          <Shell><AssistantsPage /></Shell>
        </RequireAuth>
      } />
      <Route path="/admin/users" element={
        <RequireAuth roles={['ADMIN']}>
          <Shell><UsersPage /></Shell>
        </RequireAuth>
      } />

      <Route path="*" element={<Navigate to="/" />} />
    </Routes>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider>
          <AppRoutes />
          <Toaster />
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
